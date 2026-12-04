// OKF v0.2 wiki bundle operations: load, index, log, lint, new page, search, status.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeText, parseFrontmatter, stringifyFrontmatter } from './frontmatter.mts';
import { styled, textStyle } from './eol.mts';
import { fenceBlanked } from './fences.mts';
import { checkTargets, readTargets } from './game-targets.mts';
import { isIsoDateTime, isoDateTime, localDate, toDateString } from './dates.mts';
import { fillTemplate, isIndexEntry, loadTemplates } from './templates.mts';
import { generatedBy } from './paths.mts';
import { findGit, gitSync, repositoryFiltersOf } from './git-exec.mts';
import { PROJECT_FILE, findProjectRoot, readProject, wikiFolderProblem } from './project.mts';
import { grantedProject } from './machine-record.mts';
import { CliError, count } from './output.mts';
import { errorMessage, field, isFiniteNumber, isRecord } from './guards.mts';
import { SHIPPED_SOURCE_DIRS, isUnderDirs, readAllAssetMeta } from './services/provenance.mts';
import { projectPaths } from './services/home.mts';
import { AUDIO_KINDS, audioKindOf } from './aspect-names.mts';
import type { BudgetClock } from './budget.mts';
import { CRITIC_MAX_ROUNDS, FILLED_ROW, budgetReport, citesBudget, earlyFinishRule, fmtClock, fmtHours, forcedEntry, forcedReasonKind, forcedReasonProblem, nextCriticRound } from './budget.mts';
import { artInTime, evidenceIndex, freshnessOf, kindOf, latestEntryFor, refsIn, resolveRef, SCENARIO_RUNS_DIR, LATEST_DIR, shortTime, STAMP_RE } from './evidence.mts';

const OKF_VERSION = '0.2';
export const LOG_KINDS = ['Initialization', 'Update', 'Creation', 'Decision', 'Lint', 'Session', 'Deprecation'];

export type BundlePage = { path: string, data: Record<string, any>, body: string, error: null | { message: string, line: number },
  bodyLine: number, text: string };

/** All bundle directories ('' = root), '/'-separated, dot-directories skipped. */
export function listDirs(root: string) {
  const out = [''];
  const visit = (rel: string) => {
    let entries;
    try {
      entries = readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort(byName)) {
      if (!e.isDirectory() || e.name.startsWith('.')) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      out.push(r);
      visit(r);
    }
  };
  visit('');
  return out;
}

/**
 * Concept pages of the bundle (skips index.md, log.md, non-.md and files starting with "_").
 */
export function loadBundle(root: string): BundlePage[] {
  const pages = [];
  for (const dir of listDirs(root)) {
    let entries;
    try {
      entries = readdirSync(path.join(root, dir), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!e.isFile()) continue;
      const name = e.name;
      if (!name.toLowerCase().endsWith('.md') || name.startsWith('_') || name.startsWith('.')) continue;
      if (name === 'index.md' || name === 'log.md') continue;
      const rel = dir ? `${dir}/${name}` : name;
      const text = normalizeText(readFileSync(path.join(root, rel), 'utf8'));
      const { data, body, error } = parseFrontmatter(text);
      const bodyLine = text.slice(0, text.length - body.length).split('\n').length;
      pages.push({ path: rel, data, body, error, bodyLine, text });
    }
  }
  return pages.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Title for a page: frontmatter title, else prettified file name. */
export function pageTitle(page: BundlePage) {
  return typeof page.data?.title === 'string' && page.data.title.trim() ? page.data.title.trim() : prettify(path.posix.basename(page.path, '.md'));
}

const ACRONYMS = new Set(['ui', 'ux', 'ai', 'hud', 'vfx', 'sfx', 'fx', 'npc', 'npcs', 'api', 'ci']);

export function prettify(slug: string) {
  return slug
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => (ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(' ');
}

const oneLine = (s: unknown) => String(s).replace(/\s+/g, ' ').trim();
/** `s` at most `n` characters long: a longer one is cut there and ends with an ellipsis. */
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const escLinkText = (s: string) => s.replace(/([[\]])/g, '\\$1');
/** A link destination for a file name: in <angle brackets> when it holds a space or parenthesis, URL-encoded when it holds one of <>. */
const linkTarget = (name: string) => (/[<>]/.test(name) ? encodeURI(name) : /[\s()]/.test(name) ? `<${name}>` : name);

/**
 * Regenerate index.md in every directory (OKF §8). Root index carries only `okf_version` frontmatter.
 * @param root wiki bundle root
 * @returns bundle-relative index paths that were (re)written
 */
export function buildIndexes(root: string): string[] {
  mkdirSync(root, { recursive: true });
  const pages = loadBundle(root);
  const dirs = listDirs(root);
  const written = [];
  for (const dir of dirs) {
    const own = pages.filter((p) => path.posix.dirname(p.path) === (dir || '.'));
    if (dir === '') own.sort((a, b) => (a.path === 'game.md' ? -1 : b.path === 'game.md' ? 1 : 0));
    const subs = dirs.filter((d) => d !== '' && parentDir(d) === dir);
    const lines = [];
    if (dir === '') lines.push('---', `okf_version: "${OKF_VERSION}"`, '---');
    lines.push('# Pages', '');
    if (own.length === 0) lines.push('_No pages yet._');
    for (const p of own) {
      const desc = typeof p.data?.description === 'string' && p.data.description.trim() ? ` - ${oneLine(p.data.description)}` : '';
      lines.push(`* [${escLinkText(pageTitle(p))}](${linkTarget(path.posix.basename(p.path))})${desc}`);
    }
    if (subs.length) {
      lines.push('', '# Sections', '');
      for (const s of subs) {
        const n = pages.filter((p) => p.path.startsWith(`${s}/`)).length;
        const name = path.posix.basename(s);
        lines.push(`* [${escLinkText(prettify(name))}](${linkTarget(`${name}/`)}) - ${n} ${n === 1 ? 'page' : 'pages'}`);
      }
    }
    const content = lines.join('\n') + '\n';
    const rel = dir ? `${dir}/index.md` : 'index.md';
    const abs = path.join(root, rel);
    const before = existsSync(abs) ? readFileSync(abs, 'utf8') : null;
    // compared as LF text and written back in the file's own line endings (a CRLF checkout is not rewritten)
    if (before === null || normalizeText(before) !== content) {
      writeFileSync(abs, before === null ? content : styled(content, textStyle(before)));
      written.push(rel);
    }
  }
  return written;
}

function parentDir(rel: string) {
  const i = rel.lastIndexOf('/');
  return i < 0 ? '' : rel.slice(0, i);
}

/**
 * The kind a log text opens with ("Decision: …", "**Lint:** …", "* **Update**: …", as `pixelriver status` shows the recent
 * log), or null.
 */
export function logKindLead(text: string) {
  const m = /^\s*(?:[-*+]\s+)?(?:\d{4}-\d\d-\d\d\s+)?(?:\*\*|__)?([A-Za-z]+)(?:\*\*|__)?\s*:/.exec(String(text ?? ''));
  return m ? LOG_KINDS.find((k) => k.toLowerCase() === m[1].toLowerCase()) ?? null : null;
}

/**
 * A regex source for a label and its colon: "Kind:", "**Kind:**", "**Kind**:" or "__Kind__:". A bold marker after the
 * colon is taken only when it closes the label's own, never one that opens the text after it ("Update: **M2** done").
 * Two capture groups.
 * @param words a regex alternation of the label's words ("Update", "left open|n\\/a")
 */
export const labelLeadSource = (words: string) => `(?:(\\*\\*|__)\\s*(?:${words})\\s*:\\s*\\1|(\\*\\*|__)\\s*(?:${words})\\s*\\2\\s*:|\\b(?:${words})\\s*:)`;

/** A log text without leading words that repeat its kind (never "**Update**: Update: …"). */
function withoutKindLead(text: string, kind: string) {
  let t = String(text);
  const re = new RegExp(`^\\s*(?:[-*+]\\s+)?(?:\\d{4}-\\d\\d-\\d\\d\\s+)?${labelLeadSource(kind)}\\s*`, 'i');
  for (let m = re.exec(t); m && m[0]; m = re.exec(t)) t = t.slice(m[0].length);
  return t.trim();
}

/** Normalize a log kind (case-insensitive) or throw. */
function normalizeKind(kind = 'Update') {
  const k = LOG_KINDS.find((x) => x.toLowerCase() === String(kind).toLowerCase());
  if (!k) throw new Error(`Unknown log kind "${kind}" (expected one of: ${LOG_KINDS.join(', ')})`);
  return k;
}

/**
 * Append an OKF §9 log entry: `# Wiki Log`, `## YYYY-MM-DD` sections newest first, newest entry first.
 * @param root wiki bundle root
 */
export function appendLog(root: string, text: string, { kind = 'Update', date }: { kind?: string; date?: string | Date } = {}) {
  const k = normalizeKind(kind);
  const day = toDateString(date);
  const entryText = withoutKindLead(oneLine(text), k);
  if (!entryText) throw new Error('Log text is empty');
  const entry = `* **${k}**: ${entryText}`;
  const file = path.join(root, 'log.md');
  mkdirSync(root, { recursive: true });
  // a CRLF log stays CRLF (eol.mts): edited as LF, written back in its own style
  const raw = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const style = textStyle(raw);
  let lines = raw !== null ? normalizeText(raw).split('\n') : [];

  let h = lines.findIndex((l) => /^#\s+Wiki Log\s*$/i.test(l));
  if (h < 0) {
    lines = ['# Wiki Log', '', ...lines];
    h = 0;
  }
  const dayIdx = lines.findIndex((l) => l.trim() === `## ${day}`);
  if (dayIdx >= 0) {
    let i = dayIdx + 1;
    while (i < lines.length && lines[i].trim() === '') i++;
    lines.splice(i, 0, entry);
  } else {
    // Insert before the first older date section (sections are newest first); else at the end.
    let at = lines.length;
    for (let i = h + 1; i < lines.length; i++) {
      const m = /^##\s+(\d{4}-\d{2}-\d{2})\s*$/.exec(lines[i]);
      if (m && m[1] < day) {
        at = i;
        break;
      }
    }
    lines.splice(at, 0, '', `## ${day}`, '', entry, '');
  }
  // one blank line at most between blocks, except inside a code block, which stays as written
  const kept = [];
  let fence = null;
  for (const l of lines) {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(l);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
    } else if (f) {
      fence = f[1];
    } else if (l === '' && kept.length && kept.at(-1) === '') {
      continue;
    }
    kept.push(l);
  }
  const out = kept.join('\n').replace(/\s*$/, '\n');
  // ensure a blank line right after the main heading
  writeFileSync(file, styled(out.replace(/^(# Wiki Log)\n(?!\n)/, '$1\n\n'), style));
  return { path: 'log.md', date: day, entry };
}

function byName(a: { name: string }, b: { name: string }) {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

// ---------------------------------------------------------------------------------------------
// Markdown scanning helpers

/** Lines with fenced code blocks blanked and inline code spans replaced by spaces. */
function proseLines(text: string) {
  let fence: string | null = null;
  return String(text).split(/\r?\n/).map((line) => {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null;
      return '';
    }
    if (m) {
      fence = m[1];
      return '';
    }
    return line.replace(/(`+)[^`]*?\1/g, (s) => ' '.repeat(s.length));
  });
}

/**
 * The {{names}} a page template is filled with (newPage and pixelriver init pass exactly these): one left on a page is an
 * unfilled marker. Other braces ("Hello, {{player}}!", a dialogue or i18n variable) are page text.
 */
export const TEMPLATE_VARS = Object.freeze(['title', 'date', 'datetime', 'generated_by', 'mode']);
const MARKER_RE = new RegExp(`TODO\\(pixelriver\\)|\\{\\{\\s*(?:${TEMPLATE_VARS.join('|')})\\s*\\}\\}`, 'g');
const INLINE_LINK_RE = /!?\[(?:[^\]\\]|\\.)*\]\(\s*(<[^>]*>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g;
const REF_DEF_RE = /^\s{0,3}\[(?!\^)[^\]]+\]:\s*(<[^>]*>|\S+)/;

/** Unfilled template markers per line (file line numbers). */
function scanMarkers(page: BundlePage) {
  const out: { line: number, count: number, text: string }[] = [];
  const original = String(page.text).split('\n');
  proseLines(page.text).forEach((l, i) => {
    const n = (l.match(MARKER_RE) || []).length;
    if (n) out.push({ line: i + 1, count: n, text: original[i].trim() }); // counted on prose, quoted verbatim
  });
  return out;
}

/** Links in the page body: { target, line } with file line numbers. */
function extractLinks(page: BundlePage) {
  const links: { target: string, line: number }[] = [];
  proseLines(page.body).forEach((l, i) => {
    const line = page.bodyLine + i;
    for (const m of l.matchAll(INLINE_LINK_RE)) links.push({ target: m[1], line });
    const ref = REF_DEF_RE.exec(l);
    if (ref) links.push({ target: ref[1], line });
  });
  return links;
}

/**
 * Resolve a link to a bundle-relative path; null for external links, anchors and paths that leave
 * the bundle (code references relative to the page). Bundle-absolute `/x.md` resolves at the wiki root.
 */
export function resolveLink(pagePath: string, target: string) {
  let t = String(target).trim().replace(/^<|>$/g, '').trim();
  if (!t || t.startsWith('#') || t.startsWith('//')) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(t)) return null;
  t = t.split('#')[0].split('?')[0];
  if (!t) return null;
  try {
    t = decodeURI(t);
  } catch {
    // keep raw
  }
  let rel = t.startsWith('/') ? path.posix.normalize(t.slice(1) || '.') : path.posix.normalize(path.posix.join(path.posix.dirname(pagePath), t));
  if (rel === '..' || rel.startsWith('../')) return null;
  rel = rel.replace(/\/+$/, '');
  if (rel === '.') rel = '';
  return rel;
}

/**
 * Does a bundle-relative path exist under `root` with exactly this spelling, whatever the file system's case rules?
 * Names are compared in Unicode NFC: a volume that stores an accented letter decomposed still holds the page a link names composed.
 * `spelled`: the path as named on disk when only the case differs, else null.
 * @param rel '/'-separated ('' is the root)
 * @param [dirNames] a cache of folder → entry names
 */
export function exactPath(root: string, rel: string, dirNames: Map<string, string[] | null> = new Map()): { ok: boolean; spelled: string | null } {
  if (!rel) return { ok: true, spelled: null };
  const names = (dir: string) => {
    if (!dirNames.has(dir)) {
      let list: string[] | null = null;
      try {
        list = readdirSync(path.join(root, ...dir.split('/').filter(Boolean)));
      } catch {
        list = null;
      }
      dirNames.set(dir, list);
    }
    return dirNames.get(dir);
  };
  const disk = [];
  let differs = false;
  for (const part of rel.split('/')) {
    const list = names(disk.join('/'));
    if (!list) return { ok: false, spelled: null };
    if (list.includes(part)) {
      disk.push(part);
      continue;
    }
    const nfc = part.normalize('NFC');
    const same = list.find((n) => n.normalize('NFC') === nfc);
    if (same !== undefined) {
      disk.push(same);
      continue;
    }
    const near = list.find((n) => n.normalize('NFC').toLowerCase() === nfc.toLowerCase());
    if (!near) return { ok: false, spelled: null };
    disk.push(near);
    differs = true;
  }
  return differs ? { ok: false, spelled: disk.join('/') } : { ok: true, spelled: null };
}

/** A bullet that says there is nothing open ("None.", "*None yet*"): not a question. */
const NONE_RE = /^(?:\*\*|__|\*|_)?none(?:\s+(?:yet|so far|for now))?[.!]?(?:\*\*|__|\*|_)?$/i;

function openQuestionsOf(body: string) {
  let count = 0;
  let line = 0;
  let level = 0;
  let inSection = false;
  proseLines(body).forEach((l, i) => {
    const h = HEADING_RE.exec(l);
    if (h) {
      if (inSection && h[1].length <= level) inSection = false;
      if (/^open questions\b/i.test(h[2])) {
        inSection = true;
        level = h[1].length;
        if (!line) line = i + 1;
      }
      return;
    }
    if (!inSection) return;
    const m = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(l);
    if (!m) return;
    let c = m[1].trim();
    if (!c || /^\[[xX]\]/.test(c)) return;
    c = c.replace(/^\[ \]\s*/, '');
    if (/^~~.*~~[.!?]?$/.test(c) || /TODO\(pixelriver\)/.test(c) || NONE_RE.test(c)) return;
    count += 1;
  });
  return { count, line };
}

/** Number of open questions: bullets under `## Open questions` that are not struck through/checked. */
export function countOpenQuestions(body: string) {
  return openQuestionsOf(body).count;
}

/** Aggregate page statistics shared by lint and status. */
function computeStats(pages: BundlePage[]) {
  const byType: Record<string, number> = {};
  let drafts = 0;
  let openQuestions = 0;
  let todos = 0;
  const draftPages = [];
  for (const p of pages) {
    const type = typeof p.data?.type === 'string' && p.data.type.trim() ? p.data.type.trim() : '(none)';
    byType[type] = (byType[type] ?? 0) + 1;
    if (p.data?.status === 'draft') {
      drafts += 1;
      draftPages.push(p.path);
    }
    openQuestions += openQuestionsOf(p.body).count;
    todos += scanMarkers(p).reduce((n, m) => n + m.count, 0);
  }
  return { pages: pages.length, byType, drafts, openQuestions, todos, draftPages };
}

// ---------------------------------------------------------------------------------------------
// Lint

export type Issue = { path: string, line?: number, rule: string, message: string, gate?: boolean, historical?: boolean };

/**
 * @param root wiki bundle root
 * @param [opts] mode defaults to the project's (pixelriver/project.json,
 *   nearest ancestor of the wiki root), else "new"; `finishing` (the CLI's --finishing) forces the done-gate rules,
 *   otherwise they follow `projectStage`; `commitTimes` (tests) replaces the git lookup of the commit that wrote each
 *   page's current generated.at value (`wikiStampTimes`; null: none); `rules` are the rule modules
 *   (`await loadLintRules()`, which `lintWiki` and `pixelriver wiki lint` pass): without them only the rules in this file run
 */
export function lint(root: string, { strict = false, now = new Date(), templatesRoot, mode, finishing, commitTimes, rules: ruleModules }: {
  strict?: boolean; now?: Date; templatesRoot?: string; mode?: 'new' | 'existing'; finishing?: boolean;
  commitTimes?: Map<string, number> | null; rules?: LintModule[];
} = {}): {
  errors: Issue[]; warnings: Issue[]; notes: Issue[]; stage: ReturnType<typeof projectStage> & { gate: boolean; onboarded: boolean };
  budget: ReturnType<typeof budgetReport> | null;
  stats: { pages: number; byType: Record<string, number>; drafts: number; openQuestions: number; todos: number };
} {
  const pages = loadBundle(root);
  const templates = loadTemplates(templatesRoot ? { templatesRoot } : undefined);
  const errors = [];
  const warnings = [];
  let project = null;
  try {
    project = wikiProject(root);
  } catch (err) {
    // an unreadable project.json is no project.json: say so, and fail the process gate (its stage and budget are unknown)
    errors.push({ path: 'pixelriver/project.json', line: 1, rule: 'project-unreadable', gate: true, message: `${errorMessage(err)} Until then lint runs without it: no stage, budget or done-gate rules` });
  }
  const projectRoot = findProjectRoot(root);
  const said = projectStage(project, pages);
  const stage: ReturnType<typeof projectStage> = finishing === true ? { ...said, stage: 'finishing', from: '--finishing' } : said;
  // Whether the game is onboarded comes from what one command cannot change (rulesContext: log.md's init line and the
  // first committed project.json, not only project.json): an onboarded game's critic log, design and checklists are
  // the owner's, so they are warnings there. --strict enforces them.
  const rules = rulesContext(project, root, { projectRoot });
  for (const n of rules.notes) warnings.push(n);
  const proj = project ? { ...project, mode: rules.onboarded ? 'existing' : project.mode === 'existing' ? 'new' : project.mode } : project;
  const gate = stage.stage === 'finishing';
  const done = gate;
  const ownRules = done && (strict || !rules.onboarded);
  const commits = commitTimes !== undefined ? commitTimes : wikiStampTimes(root, projectRoot, pages);
  const evidence = evidenceIndex(projectRoot);
  let records: ReturnType<typeof readAllAssetMeta> | null = null;
  const allRecords = () => {
    if (records === null) {
      try {
        records = readAllAssetMeta(projectRoot);
      } catch {
        records = [];
      }
    }
    return records;
  };
  const artIn = gate ? artInTime(projectRoot, allRecords()) : null;
  // the last commit that changed the game, read once and only when a ticked item cites a committed picture
  let gameAt: GameCommit | null | undefined;
  const gameCommit = () => (gameAt === undefined ? (gameAt = lastGameCommit(projectRoot)) : gameAt);
  // one evidence-picture-stale per picture across the pages, naming every ticked item that cites it
  const picturesSeen: PicturesSeen = new Map();

  for (const entry of templates.standard) {
    if (path.posix.basename(entry).startsWith('_')) continue;
    const rel = entry.endsWith('/') ? `${entry}index.md` : entry;
    if (!existsSync(path.join(root, rel))) {
      const hint = isIndexEntry(entry) ? 'run "pixelriver wiki index"' : 'run "pixelriver init" to restore it, then fill it in';
      errors.push({ path: rel, rule: 'standard-missing', message: `Standard page ${rel} is missing (${hint})` });
    }
  }
  checkServicesPage(root, project, warnings);

  const inbound = new Set();
  /** wiki folder → its entry names (exactPath) */
  const dirNames = new Map();
  for (const page of pages) {
    const where = page.path;
    if (page.error) {
      errors.push({ path: where, line: page.error.line, rule: 'frontmatter-parse', message: page.error.message });
    } else if (!(typeof page.data.type === 'string' && page.data.type.trim())) {
      errors.push({ path: where, line: 1, rule: 'type-missing', message: 'Frontmatter has no "type" (required by OKF), e.g. type: Mechanic' });
    }
    const isDraft = page.data?.status === 'draft';
    if (isDraft) warnings.push({ path: where, line: lineOfKey(page.text, 'status'), rule: 'draft', message: 'Page is status: draft; confirm its content, then set status: stable' });

    const markers = scanMarkers(page);
    if (markers.length) {
      const total = markers.reduce((n, m) => n + m.count, 0);
      const first = markers[0];
      const issue = {
        path: where,
        line: first.line,
        rule: 'todo-unfilled',
        message: `${count(total, 'unfilled template marker')} (TODO(pixelriver) or a {{template variable}}); first: ${cut(first.text, 100)}`,
      };
      (isDraft && !strict ? warnings : errors).push(issue);
    }

    if (!page.error) checkDatetimes(page, errors, warnings, now, commits?.get(page.path));
    // a committed picture older than the game's last change: a warning at Finishing, an error once the stage is done
    const pictureSink = gate && EVIDENCE_PAGE_RE.test(page.path) ? (done && stage.raw === 'done' ? errors : warnings) : null;
    checkEvidence(page, { root, projectRoot, sink: done ? errors : warnings, done, warnings, evidence, gate, artIn, pictureSink, gameCommit, picturesSeen });
    if (done && isDraft && page.path.startsWith(`${ASSET_DIR}/`)) {
      errors.push({ path: where, line: lineOfKey(page.text, 'status'), rule: 'asset-page-draft', message: 'Asset page is still status: draft at Finishing: fill its Files, Source, Prompt or recipe, License and Integration (the screenshot that shows it in the running game), then set status: stable' });
    }

    for (const link of extractLinks(page)) {
      const rel = resolveLink(page.path, link.target);
      if (rel === null) continue;
      // the exact spelling on disk: a link that only differs in case works on Windows and macOS, not on Linux or in git
      const found = exactPath(root, rel, dirNames);
      if (!found.ok) {
        errors.push({ path: where, line: link.line, rule: 'broken-link', message: found.spelled ? `Link target "${link.target}" differs in case from ${found.spelled} on disk (links are case-sensitive on Linux): spell it as the file is named` : `Link target "${link.target}" does not exist in the wiki` });
      } else if (rel !== page.path) {
        inbound.add(rel);
      }
    }

    const oq = openQuestionsOf(page.body);
    if (oq.count) warnings.push({ path: where, line: page.bodyLine + oq.line - 1, rule: 'open-questions', message: `${count(oq.count, 'open question')}` });
  }

  const art = pages.find((p) => p.path === 'art/direction.md');
  if (art) {
    const colors = new Set((art.text.match(/#[0-9a-fA-F]{6}\b/g) || []).map((c) => c.toLowerCase()));
    if (colors.size < 3) {
      warnings.push({ path: art.path, rule: 'palette-too-small', message: `Palette lists ${count(colors.size, 'distinct #RRGGBB color')}; list at least 3 with their roles` });
    }
  }

  const progression = pages.find((p) => p.path === 'design/progression.md');
  if (progression && !progression.error) {
    checkGameplayDesign(progression, pages.find((p) => p.path === 'design/scope.md'), {
      errors,
      warnings,
      strict,
      mode: mode ?? proj?.mode ?? 'new',
    });
  }

  for (const page of pages) {
    if (page.path === 'game.md' || inbound.has(page.path)) continue;
    warnings.push({ path: page.path, rule: 'orphan', message: 'No other wiki page links here; link it from a related page (e.g. game.md or its section page)' });
  }

  checkAssetPages({ projectRoot, project: proj, pages, sink: done ? errors : warnings, done, records: allRecords() });
  for (const page of pages) {
    if (page.error) continue;
    checkAssetPrompt(page, warnings);
    checkManagedBlocks(page, warnings);
    if (gate) checkBakeoffRecords(page, done ? errors : warnings);
  }
  checkFinalNote(pages, project, warnings);
  const juice = pages.find((p) => p.path === 'polish/juice.md' && !p.error) ?? null;
  const scopePage = pages.find((p) => p.path === 'design/scope.md' && !p.error);
  // the time budget (pixelriver/project.json budget): none set, and every rule below is as it was
  const budget = budgetReport(project, { now, ...budgetFacts(pages, project, projectRoot) });
  checkBudget(budget, { errors, warnings, stage, plan: pages.find((p) => p.path === 'plan.md' && !p.error) ?? null, project, wikiRoot: root });
  // a missing critic pass is always reported at Finishing: an error, or a warning in an onboarded game
  // the critic dimensions the user's brief caps (design/scope.md "## Capped by the brief"): met at their cap
  const caps = briefCaps(scopePage?.body ?? null, readBriefText(projectRoot), scopePage?.body ?? null);
  if (scopePage) for (const c of caps.problems) warnings.push({ path: scopePage.path, line: scopePage.bodyLine + c.line, rule: 'brief-cap-invalid', message: c.message });
  checkCriticLog(juice, { project: proj, projectRoot, errors, warnings, enforce: ownRules, gate, scope: scopePage, budget, capped: caps.capped });
  checkCriticEvidence(juice, { projectRoot, warnings, gate });
  // the done audit follows what the project says (project.json stage or a Stage line in game.md), also under --finishing
  checkDesignDepth(pages, { root, projectRoot, project: proj, errors, warnings, done, ownRules, gate, stage });
  checkPlaceholders(pages, { errors, warnings, done, gate });
  checkBrief(projectRoot, { warnings, gate });
  checkLookBreakdown(pages, { projectRoot, project: proj, errors, warnings, ownRules, gate, stage });
  checkDoneConsistency(pages, { errors, warnings, done: ownRules, gate, stage, budget });
  const notes: Issue[] = [];
  if (Array.isArray(ruleModules)) {
    // the rule modules read a hands-off build as the user's yes on this machine stands (machine-record.mts): one a
    // cloned or copied project.json names, and nobody confirmed here, waits for the owner like any other build
    const ctx = lintContext(root, { pages, project: grantedProject(projectRoot, proj), root: projectRoot, finishing: done, now, stage: stage.stage, rawStage: stage.raw });
    runRuleModules(ruleModules, ctx, { errors, warnings, notes });
  }
  demoteRecordRules(budget, { errors, warnings });

  const { draftPages, ...stats } = computeStats(pages);
  return { errors: errors.sort(byIssue), warnings: warnings.sort(byIssue), notes: notes.sort(byIssue), stage: { ...stage, gate: done, onboarded: rules.onboarded }, stats, budget: budget.set ? budget : null };
}

// ---------------------------------------------------------------------------------------------
// Rule modules (cli/lib/lint-<area>.mts): each exports lintRules(ctx) → findings in the Issue shape plus
// `severity: 'error'|'warning'|'note'`. A missing module, one that fails to load and a rule that throws are lint
// notes, never a crash: the other rules still run.

/** The areas of the rule modules `pixelriver wiki lint` loads: cli/lib/lint-<area>.mts. */
export const LINT_MODULES = Object.freeze(['plan', 'drift', 'budget', 'inputs', 'assets', 'feel', 'owner', 'targets', 'knowledge', 'verify', 'editor']);

export type LintModule = { area: string, file: string, lintRules?: (ctx: LintContext) => any, note?: string };
export type LintContext = { root: string, wikiDir: string, project: Record<string, any>|null, finishing: boolean, now: Date,
  stage: string, rawStage?: string | null, readPage: (rel: string) => (BundlePage & { frontmatter: Record<string, any> })|null,
  listPages: () => string[] };

let loadingRules = null;

/**
 * Load the rule modules, once per process. Each entry is `{ area, file, lintRules }`, or `{ area, file, note }` for a
 * module that is missing, fails to load or exports no lintRules function. Never rejects.
 */
export function loadLintRules(): Promise<LintModule[]> {
  loadingRules ??= Promise.all(LINT_MODULES.map(async (area) => {
    const file = `lint-${area}.mts`;
    const url = new URL(`./${file}`, import.meta.url);
    if (!existsSync(fileURLToPath(url))) return { area, file, note: `rule module cli/lib/${file} is not installed, so its rules did not run` };
    try {
      const mod = await import(url.href);
      if (typeof mod.lintRules !== 'function') return { area, file, note: `rule module cli/lib/${file} exports no lintRules(ctx) function, so its rules did not run` };
      return { area, file, lintRules: mod.lintRules };
    } catch (err) {
      return { area, file, note: `rule module cli/lib/${file} failed to load (${oneLine(errorMessage(err) ?? err).slice(0, 200)}), so its rules did not run` };
    }
  }));
  return loadingRules;
}

/** `lint` with the rule modules loaded: what `pixelriver wiki lint` and `pixelriver wiki gate` run. */
export async function lintWiki(root: string, opts = {}) {
  return lint(root, { ...opts, rules: await loadLintRules() });
}

/**
 * The context a rule module's lintRules(ctx) gets: the project root, the wiki root, pixelriver/project.json (or null),
 * `finishing` (the done-gate rules are errors), the clock, the stage, `readPage(rel)` (a page with `frontmatter`, or
 * null) and `listPages()` (the concept pages: no index.md, log.md or `_` files), and `rawStage` (the stage as the
 * project says it: done, finishing, …). Tests build one with this too.
 * @param [opts] `pages` (default: the bundle on disk),
 *   `project` (default: the wiki's project.json)
 */
export function lintContext(wikiDir: string, { pages, project, root, finishing = false, now = new Date(), stage = 'building', rawStage }: {
  pages?: BundlePage[]; project?: Record<string, any> | null; root?: string; finishing?: boolean; now?: Date;
  stage?: string; rawStage?: string | null;
} = {}): LintContext {
  const byPath = new Map((pages ?? loadBundle(wikiDir)).map((p) => [p.path, p]));
  const proj = project === undefined ? wikiProject(wikiDir) : project;
  return {
    root: root ?? findProjectRoot(wikiDir),
    wikiDir,
    project: proj,
    finishing,
    now,
    stage,
    rawStage: rawStage ?? (typeof proj?.stage === 'string' ? proj.stage : null),
    readPage(rel) {
      const key = String(rel ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
      if (!key || key.split('/').includes('..')) return null;
      const p = byPath.get(key) ?? readWikiPage(wikiDir, key);
      return p ? { ...p, frontmatter: p.data } : null;
    },
    listPages: () => [...byPath.keys()],
  };
}

/** Run the loaded rule modules into lint's lists; a missing module, a throw or a bad finding is a note. */
function runRuleModules(modules: LintModule[], ctx: LintContext, { errors, warnings, notes }: { errors: Issue[]; warnings: Issue[]; notes: Issue[] }) {
  for (const m of modules) {
    if (!m || typeof m.lintRules !== 'function') {
      if (m?.note) notes.push({ path: m.file, rule: 'lint-module-missing', message: m.note });
      continue;
    }
    let found;
    try {
      found = m.lintRules(ctx);
    } catch (err) {
      notes.push({ path: m.file, rule: 'lint-module-failed', message: `cli/lib/${m.file} threw (${oneLine(errorMessage(err) ?? err).slice(0, 200)}): its rules did not run; the other rules did` });
      continue;
    }
    if (found && typeof found.then === 'function') {
      found.then(null, () => {});
      notes.push({ path: m.file, rule: 'lint-module-failed', message: `cli/lib/${m.file} returned a promise: lintRules(ctx) must return its findings synchronously, so its rules did not run` });
      continue;
    }
    if (!Array.isArray(found)) continue;
    let dropped = 0;
    for (const f of found) {
      if (!f || typeof f.path !== 'string' || typeof f.rule !== 'string' || typeof f.message !== 'string') {
        dropped += 1;
        continue;
      }
      const issue = { path: f.path, ...(Number.isInteger(f.line) && f.line > 0 ? { line: f.line } : {}), rule: f.rule, message: f.message, ...(f.gate === true ? { gate: true } : {}) };
      (f.severity === 'error' ? errors : f.severity === 'note' ? notes : warnings).push(issue);
    }
    if (dropped) notes.push({ path: m.file, rule: 'lint-module-failed', message: `cli/lib/${m.file} returned ${count(dropped, 'finding')} without a path, rule or message; they were left out` });
  }
}

// ---------------------------------------------------------------------------------------------
// The process gate (`pixelriver wiki gate`): a read-only view of lint's critic, budget, stage and done-audit rules. Lint
// itself is unchanged: the same rules, the same errors.

/** Rule ids that are process rules (the build's stage, pacing, critic rounds and done audit), not wiki health. */
const GATE_RULE_RE = /^(?:critic|stage|budget|done-audit)-|^(?:finish-before-floor|past-budget|milestone-late|status-stale|final-note-stale)$/;

/** Is a lint finding a process rule: its id matches GATE_RULE_RE, or a rule module marked it `gate: true`? */
export function isGateRule(issue: Pick<Issue, 'rule' | 'gate'> | null | undefined) {
  return issue?.gate === true || GATE_RULE_RE.test(String(issue?.rule ?? ''));
}

/**
 * A lint result split into the process gate and wiki health.
 */
export function gateView<I extends Pick<Issue, 'rule' | 'gate'>>(result: { errors: I[]; warnings: I[] }) {
  const split = (list: I[]) => [list.filter(isGateRule), list.filter((i) => !isGateRule(i))];
  const [gateErrors, healthErrors] = split(result.errors ?? []);
  const [gateWarnings, healthWarnings] = split(result.warnings ?? []);
  return { gate: { errors: gateErrors, warnings: gateWarnings }, health: { errors: healthErrors, warnings: healthWarnings } };
}

/**
 * Why the stage was set before the quality floor, in the project's records: the newest budget.forced entry for the
 * stage (pixelriver project set --reason "user: …"), else the newest log.md line that says it was forced. Null when neither.
 */
function forcedReason(project: Record<string, unknown> | null, stage: string, wikiRoot: string | null): { text: string; from: 'budget.forced' | 'log.md'; user: boolean } | null {
  const entry = forcedEntry(project, stage);
  if (entry) return { text: String(entry.reason ?? ''), from: 'budget.forced', user: Boolean(entry.userApproved) && forcedReasonKind(entry.reason) === 'user' };
  let log = '';
  try {
    log = wikiRoot ? readFileSync(path.join(wikiRoot, 'log.md'), 'utf8') : '';
  } catch {
    log = '';
  }
  const word = stage === 'done' ? /\b(?:done|stage\s*=\s*done)\b/i : /\bfinishing\b/i;
  const line = normalizeText(log).split('\n').find((l) => /\bforced\b|--force\b/i.test(l) && word.test(l));
  if (!line) return null;
  const text = line.replace(/^\s*[-*+]\s+(?:\*\*\w+\*\*:\s*)?/, '').trim();
  return { text, from: 'log.md', user: forcedReasonKind(text) === 'user' };
}

/**
 * The time budget's own checks. finish-before-floor while the stage says finishing or done before the quality floor
 * and the last critic round has a dimension below the bar: nothing when the user asked for it (a budget.forced entry
 * from the user, or a logged reason quoting the user); an error when the reason recorded (budget.forced, or a log.md
 * "forced" line) cites only the round cap or the budget; a warning for any other reason and when none is recorded
 * (the floor is judged on today's clock, and a pause or more hours recorded after a stage set at the floor move it
 * later). While the game is not done, the warnings
 * milestone-late while a plan milestone is past its "(by H:MM)" target with tasks open; budget-finish once Finishing
 * is due (finishingMinute: 87.5% of the budget, under 2 h 15 min before the end but not before 70%) and the stage is still building; past-budget once the budget is used up.
 */
function checkBudget(budget: ReturnType<typeof budgetReport>, { errors = [], warnings, stage, plan, project = null, wikiRoot = null }: { errors?: Issue[]; warnings: Issue[]; stage: ReturnType<typeof projectStage>; plan: BundlePage | null; project?: Record<string, unknown> | null; wikiRoot?: string | null }) {
  const c = budget?.set ? budget.clock : null;
  if (!c?.known) return;
  const f = budget.floor;
  if (f?.known && !f.passed && !f.exception.applies && (stage?.raw === 'finishing' || stage?.raw === 'done')) {
    const e = f.exception;
    const why = forcedReason(project, stage.raw, wikiRoot);
    if (!why?.user) {
      const where = `${fmtClock(c.elapsed)} budget time, ${f.toGo} min before the quality floor (${fmtClock(f.at)}), with ${e.why}`;
      const problem = forcedReasonProblem(why?.text);
      const quoted = why ? `${why.from}: "${why.text.slice(0, 90)}${why.text.length > 90 ? '…' : ''}"` : '';
      const said = !why ? 'no user request is recorded for it' : problem ? `the reason (${quoted}) is no user request: ${problem}` : `the reason (${quoted}) is not the user's request`;
      const capOrBudget = Boolean(why) && ['cap', 'budget'].includes(forcedReasonKind(why!.text));
      (capOrBudget ? errors : warnings).push({
        path: 'plan.md',
        rule: 'finish-before-floor',
        message: c.done
          ? `marked done at ${where}, and ${said}: the time was there; reopen it (pixelriver project set stage=building) and use it on the dimensions below the bar; only the user finishes before the floor (pixelriver project set stage=done --reason "user: <their words>")`
          : `stage ${stage.raw} at ${where}, and ${said}: until the floor, work the last round's fixes (and the next critic round when it fits), then the target match (pixelriver compare); Finishing starts at the floor unless ${earlyFinishRule(e.bar)} (pixelriver-build references/budget-mode.md); reopen it with pixelriver project set stage=building`,
      });
    }
  }
  if (c.done || stage?.raw === 'done') return;
  if (c.past) {
    // c is set only under budget.set, whose report carries hours
    warnings.push({ path: 'plan.md', rule: 'past-budget', message: `past budget: finish now: ${c.elapsed} of ${c.total} min used (${fmtHours(budget.hours!)} budget${c.paused ? `, ${c.paused} min paused` : ''}): stop adding anything; commit what works, run the done audit's behaviour checks, record the rest as known gaps, "pixelriver project set stage=done" and write the final note (pixelriver-build references/budget-mode.md)` });
  } else if (c.finishingDue && stage?.stage !== 'finishing') {
    warnings.push({ path: 'plan.md', rule: 'budget-finish', message: `Finishing is due: ${c.elapsed} of ${c.total} min used, ${c.left} left: stop adding anything; "pixelriver project set stage=finishing"; move what is not built to design/scope.md ## Out or the known gaps; only the done audit, the ship checks, stage=done and the final note remain (pixelriver-build references/budget-mode.md)` });
  } else if (stage?.stage !== 'finishing') {
    for (const m of lateMilestones(plan, c, { budgetSet: true })) {
      warnings.push({ path: 'plan.md', line: m.line, rule: 'milestone-late', message: lateText(m, c) });
    }
  }
}

/** "M2 (by 1:00) is late: 3 tasks open at 1:20 (first: …): cut scope now: …" */
function lateText(m: { n: number; by: number; open: number; first: string }, c: Extract<BudgetClock, { known: true }>) {
  return `M${m.n} (by ${fmtClock(m.by)}) is late: ${count(m.open, 'task')} open at ${fmtClock(c.elapsed)} (first: "${cut(m.first, 70)}"): cut scope now: move the rest to design/scope.md ## Out, or merge it into a later milestone`;
}

/**
 * Plan milestones past their target time with tasks still open: a `### M<n>: … (by H:MM)` heading (pixelriver-new-game puts
 * the budget's schedule there) whose unticked tasks are not "n/a:"/"left open:" or under a bulk left-open line.
 * @param clock budgetClock
 */
export function lateMilestones(plan: BundlePage | null, clock: BudgetClock | null, { budgetSet = true } = {}): Array<{ n: number; by: number; open: number; first: string; line: number }> {
  if (!plan || !clock?.known || clock.done) return [];
  const targets: { n: number; by: number; line: number }[] = [];
  // a heading inside a code block ("### M2 (by 1:00)" in an example) is no milestone
  fenceBlanked(plan.text).forEach((l, i) => {
    const h = HEADING_RE.exec(l);
    if (!h) return;
    const t = h[2].replace(/[*_`]/g, '').trim();
    const m = /^m(\d{1,2})\b/i.exec(t);
    const by = /\(\s*by\s+(\d{1,2}):([0-5]\d)\s*\)/i.exec(t);
    if (m && by) targets.push({ n: Number(m[1]), by: Number(by[1]) * 60 + Number(by[2]), line: i + 1 });
  });
  if (!targets.length) return [];
  const items = checklistItems(plan, null);
  const covered = bulkOpenCover(plan, { budgetSet });
  const out = [];
  for (const t of targets) {
    if (clock.elapsed <= t.by) continue;
    const open = items.filter((it) => it.milestone === t.n && !it.ticked && !OPEN_OK_RE.test(it.text) && !covered(it.line));
    if (open.length) out.push({ ...t, open: open.length, first: open[0].text });
  }
  return out;
}

/**
 * Record rules: paperwork about the build, not how it plays. Under a time budget, once Finishing is due (finishingMinute) or the
 * budget is past, they are warnings that point at the done audit's "Known gaps:" line (records are fixed if quick, else
 * known gaps: they never block done). Errors stay errors for what guards behaviour and truth: the stage and the done
 * audit's Result, critic-log-missing while round 1 still fits, placeholder-left, art-record-placeholder (one line answers
 * it), status-stale, and the wiki's integrity (frontmatter, links, template markers, standard pages).
 */
const BUDGET_RECORD_RULES = Object.freeze([
  'evidence-missing', 'evidence-stale', 'tick-uncited', 'checklist-open',
  'asset-page-missing', 'asset-page-draft', 'bakeoff-record-missing',
  'look-breakdown-missing', 'look-breakdown-incomplete', 'target-match-missing',
  'difficulty-curve-missing', 'signature-hook-missing',
  'critic-dimension-missing', 'critic-repeat', 'critic-log-incomplete', 'critic-stuck', 'critic-table-unreadable', 'critic-below-bar',
]);

function demoteRecordRules(budget: ReturnType<typeof budgetReport>, { errors, warnings }: { errors: Issue[]; warnings: Issue[] }) {
  const c = budget?.set ? budget.clock : null;
  if (!c?.known || !(c.finishingDue || c.past)) return;
  // c is set only under budget.set, whose report carries hours
  const when = c.past ? `past the ${fmtHours(budget.hours!)} time budget` : `${c.elapsed} of ${c.total} min used, Finishing time`;
  for (let i = errors.length - 1; i >= 0; i--) {
    if (!BUDGET_RECORD_RULES.includes(errors[i].rule)) continue;
    const [e] = errors.splice(i, 1);
    warnings.push({ ...e, message: `${e.message} [a record gap, not a blocker (${when}): fix it if quick, else name it on the done audit's "Known gaps:" line]` });
  }
}

// ---------------------------------------------------------------------------------------------
// The done-gate: the project's stage, and asset pages for every chosen source and shipped generated file.

/** The values pixelriver/project.json `stage` may hold (`pixelriver project set stage=…` refuses others). */
const STAGES: readonly unknown[] = Object.freeze(['interviewing', 'building', 'finishing', 'done']);
/** Stages at which the done-gate rules apply (lint errors instead of warnings). */
const FINISHING_STAGES: readonly unknown[] = Object.freeze(['finishing', 'done']);
/** Words that mean the game is done, as a status says it. */
const DONE_WORD_RE = /^(?:done|finished|complete|completed|shipped|released)$/i;
/** "Stage: done", "**Status:** finishing", "Current stage — done", "- stage: complete" at the start of a line. */
const STAGE_LINE_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:current\s+)?(?:stage|status)\b(?:\*\*|__)?\s*[:=—–-]\s*(?:\*\*|__|`)?\s*([a-z][a-z-]*)/i;
/**
 * A status line that opens with done: "Done (2026-10-17).", "**Done.**", "Done: all 18 holes play", "**Done:**",
 * "✅ Done", "Done 2026-10-17:", "Finished — all modes play." (not "Done (M1)", not "Done with the core loop").
 */
const DONE_LEAD_RE = /^\s*(?:[-*+]\s+)?(?:\p{Extended_Pictographic}\uFE0F?\s*|[\u2611\u2713\u2714]\uFE0F?\s*)?(?:\*\*|__)?(?:the\s+game\s+is\s+)?(?:done|finished|complete|completed|shipped)(?:\*\*|__)?\s*(?:\d{4}-\d\d-\d\d\s*)?(?:\*\*|__)?\s*(?:[.!:,—–]|\((?!\s*m\d)|-\s|$)/iu;
/** "The game is done", "all milestones are done". A milestone range ("M1-M6 done") is never the whole game. */
const DONE_PHRASE_RE = /\bthe\s+game\s+is\s+(?:done|finished|complete)\b|\ball\s+(?:the\s+)?milestones\s+(?:are\s+)?(?:done|complete)\b/i;
/** Words that say work is still going on: a status line with one never reads as done. */
const NOT_DONE_RE = /\b(?:building|in progress|wip|remaining|left to do|todo|to do|not yet|pending|unfinished|incomplete|next)\b/i;
/** Negated not-done words: "nothing left to do", "no remaining known issues", "no pending work", "remaining: none". */
const NEGATED_NOT_DONE_RE = /\b(?:nothing|no|none|zero)\s+(?:(?:more|other|known|open|further|real)\s+)*(?:\w+\s+)?(?:left(?:\s+to\s+do)?|remaining|pending|todo|to\s?dos?|unfinished|incomplete)\b|\b(?:remaining|pending|left|todo)\s*[:=]\s*(?:none|nothing|0)\b|\bnone\s+(?:remaining|pending|left)\b/gi;
/** Does the text say work is still going on (a not-done word that is not negated)? */
export function saysNotDone(text: string) {
  return NOT_DONE_RE.test(String(text).replace(NEGATED_NOT_DONE_RE, ' '));
}
/** A status line about what is left out, not what is being built: "Known issues: …", "Out of scope: …", "Later: …". */
const ASIDE_LINE_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:known\s+(?:issues?|bugs?|limitations?)|limitations?|out\s+of\s+scope|not\s+in\s+scope|cut|future(?:\s+ideas?)?|ideas?|later|post-?launch|nice\s+to\s+have)\b/i;
/** A first status line that opens with done and takes it back at once: "Done, but the boss is missing." */
const DONE_BUT_RE = /^[^.;:]*?\b(?:done|finished|complete|completed|shipped)\b(?:\*\*|__)?\s*,\s*(?:but|except|still|apart|until|missing)\b/i;
/** Words that, next to "the game is done" on one line, take it back ("complete except the boss"). */
const WEAK_NOT_DONE_RE = /\b(?:except|but|still|missing|apart from|until)\b/i;

/**
 * What game.md's `## Current status` says. `explicit`: the value of a "Stage: <x>" / "Status: <x>" line (`done` for
 * done, finished, complete, shipped; `finishing`; else `building`), or null. Only the value word decides (how-to-play
 * text later on the line, such as "open the next chamber", does not), except "done with M1" / "done for M2", a
 * milestone. `text`: `done` when there is no such line and the status's first line opens with done ("Done (2026-10-17).",
 * "Done: …", "✅ Done") or says "the game is done" / "all milestones are done", with no not-done word (building, next, in
 * progress, not yet…; "nothing left to do" is no such word) on that line. Only `explicit` (or pixelriver/project.json stage)
 * turns the done-gate on; `text` is a hint that the stage was never set (an error at Finishing).
 */
function gameMdStage(pages: ReadonlyArray<Pick<BundlePage, 'path' | 'body' | 'error'>>): { explicit: 'done' | 'finishing' | 'building' | null; text: 'done' | null } {
  const game = (pages ?? []).find((p) => p.path === 'game.md');
  const sec = game && !game.error ? sectionOf(game.body, /^current status\b/i, { inline: true }) : null;
  const lines = (sec?.lines ?? []).map((l) => l.replace(/`/g, '')).filter((l) => l.trim() && !/TODO\(pixelriver\)/.test(l) && !HEADING_RE.test(l));
  for (const l of lines) {
    const m = STAGE_LINE_RE.exec(l);
    if (!m) continue;
    const v = m[1].toLowerCase();
    // "Status: done with M1; M2 is next" is a milestone, not the game: only the words right after the value count
    const milestone = /^\s*(?:\*\*|__)?\s*(?:(?:with|for|through|thru|up\s+to|until)\s+(?:m\d|milestones?\b|phase)|with\s+the\b)/i.test(l.slice(m.index + m[0].length));
    return { explicit: DONE_WORD_RE.test(v) && !milestone ? 'done' : v === 'finishing' ? 'finishing' : 'building', text: null };
  }
  const first = lines[0];
  // a not-done word on the first line, or on a later line that is not a known-issues / out-of-scope aside
  if (!first || lines.some((l, i) => (i === 0 || !ASIDE_LINE_RE.test(l)) && saysNotDone(l))) return { explicit: null, text: null };
  const done = (DONE_LEAD_RE.test(first) && !DONE_BUT_RE.test(first)) || (DONE_PHRASE_RE.test(first) && !WEAK_NOT_DONE_RE.test(first));
  return { explicit: null, text: done ? 'done' : null };
}

/**
 * Where the project stands for lint. The done-gate is on (`finishing`) only when pixelriver/project.json `stage` is
 * finishing or done, or game.md's Current status has an explicit "Stage: finishing|done" line; `raw` is `done` when
 * either says done. Free text that reads as done (game.md without a Stage line, or plan.md's Current milestone) never
 * turns it on: `readsDone` makes lint warn that the stage was never set. `unknown`: a stage value lint does not know.
 */
export function projectStage(project: Record<string, any> | null, pages: ReadonlyArray<Pick<BundlePage, 'path' | 'body' | 'error'>>): { stage: 'building' | 'finishing'; raw: string; from: string; project: string | null; gameMd: string | null; explicit: 'done' | 'finishing' | 'building' | null; readsDone: boolean; unknown: string | null } {
  const given = typeof project?.stage === 'string' && project.stage.trim() ? project.stage.trim().toLowerCase() : null;
  // a done word written by hand ("complete", "shipped") is done: the done-gate runs, as it does for "done"
  const proj = given && DONE_WORD_RE.test(given) ? 'done' : given;
  const md = gameMdStage(pages);
  const projFin = FINISHING_STAGES.includes(proj);
  const mdFin = md.explicit === 'done' || md.explicit === 'finishing';
  const stage = projFin || mdFin ? 'finishing' : 'building';
  const from = projFin ? 'pixelriver/project.json stage' : mdFin ? 'game.md Stage line' : proj ? 'pixelriver/project.json stage' : 'default';
  const raw = proj === 'done' || md.explicit === 'done' ? 'done' : projFin ? proj! : mdFin ? md.explicit! : (proj ?? '');
  const readsDone = raw !== 'done' && (md.text === 'done' || planSaysDone(pages));
  return { stage, raw, from, project: proj, gameMd: md.explicit ?? md.text, explicit: md.explicit, readsDone, unknown: proj && !STAGES.includes(proj) ? proj : null };
}

/** The lines of plan.md's `## Current milestone` (inline code kept), or null. */
export function planCurrentFirst(pages: ReadonlyArray<Pick<BundlePage, 'path' | 'body' | 'error'>>) {
  const plan = (pages ?? []).find((p) => p.path === 'plan.md' && !p.error);
  const lines = (plan ? sectionOf(plan.body, /^current milestone\b/i, { inline: true })?.lines ?? [] : []).map((l) => l.replace(/`/g, '')).filter((l) => l.trim() && !/TODO\(pixelriver\)/.test(l) && !HEADING_RE.test(l));
  return lines.length ? { first: lines[0], lines } : null;
}

/** Does plan.md's Current milestone read as done ("All milestones done", "Done (2026-10-17)")? A hint, never the gate. */
export function planSaysDone(pages: ReadonlyArray<Pick<BundlePage, 'path' | 'body' | 'error'>>) {
  const cur = planCurrentFirst(pages);
  // "All tasks of M6 are checked; M7 (final pass) starts now." moves on to the next milestone
  if (!cur || cur.lines.some((l) => saysNotDone(l) || /\b(?:starts|begins|started|under\s?way|ongoing)\b/i.test(l))) return false;
  const { first } = cur;
  return DONE_LEAD_RE.test(first) || ((DONE_PHRASE_RE.test(first) || /\b(?:all|every)\s+(?:the\s+)?(?:milestones|tasks)\b[^.]*\b(?:done|complete|checked)\b/i.test(first)) && !WEAK_NOT_DONE_RE.test(first));
}

/** The init line `pixelriver init` writes into log.md: its mode (and the PixelRiver version that made the wiki). */
const INIT_LOG_RE = /Scaffolded the PixelRiver wiki \(mode: (new|existing)\b[^)]*\) with pixelriver-cli\/(\d+\.\d+\.\d+)/g;

/** The record `pixelriver init --mode existing` writes (git-ignored, local): only that command makes an onboarded project. */
export const ONBOARDED_MARKER = '.pixelriver/onboarded.json';

/**
 * pixelriver/project.json as it was first committed ({ mode, pixelriver_version }), or null when the project has no git history
 * for it. Hand edits since cannot change it. Two read-only git calls (shell: false, git outside the project, 5 s).
 */
export function projectOrigin(projectRoot: string | null): { mode: string | null; pixelriver_version: string | null } | null {
  if (!projectRoot) return null;
  // the project may sit in a folder of a larger repository (gitCall's inRepository)
  const added = gitCall(projectRoot, ['log', '--diff-filter=A', '--format=%H', '--', 'pixelriver/project.json'], { maxBuffer: 4 * 1024 * 1024 });
  if (added === null) return null;
  const sha = added.split(/\r?\n/).filter((l) => /^[0-9a-f]{7,64}$/i.test(l.trim())).at(-1)?.trim();
  if (!sha) return null;
  const shown = gitCall(projectRoot, ['show', `${sha}:./pixelriver/project.json`], { maxBuffer: 4 * 1024 * 1024 });
  if (shown === null) return null;
  try {
    const first = JSON.parse(shown.replace(/^\uFEFF/, ''));
    return { mode: typeof first?.mode === 'string' ? first.mode : null, pixelriver_version: typeof first?.pixelriver_version === 'string' ? first.pixelriver_version : null };
  } catch {
    return null;
  }
}

/** The onboarding record `pixelriver init --mode existing` wrote, or null. */
function onboardedMarker(projectRoot: string | null) {
  if (!projectRoot) return null;
  try {
    const data = JSON.parse(readFileSync(path.join(projectRoot, ...ONBOARDED_MARKER.split('/')), 'utf8'));
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

/**
 * Whether a wiki is linted as onboarded, from what cannot be changed by one command: only when pixelriver/project.json
 * says mode "existing", no init line in log.md says mode "new", and pixelriver init --mode existing made it (the first
 * committed project.json says so, or, with no git history yet, its record). `notes`: a warning for a project.json that
 * says "existing" when it is not (a hand edit).
 * @param wikiRoot the wiki whose log.md is read
 * @param [opts] origin:
 *   the first committed project.json (default: read from git; null: none)
 */
export function rulesContext(project: Record<string, any> | null, wikiRoot: string | null, { projectRoot, origin }: { projectRoot?: string | null; origin?: { mode: string | null; pixelriver_version: string | null } | null } = {}) {
  const root = projectRoot !== undefined ? projectRoot : wikiRoot ? findProjectRoot(wikiRoot) : null;
  const first = origin !== undefined ? origin : projectOrigin(root);
  let logText = '';
  try {
    logText = wikiRoot ? readFileSync(path.join(wikiRoot, 'log.md'), 'utf8') : '';
  } catch {
    logText = '';
  }
  const log = logText ? { text: logText } : null;
  const inits = log ? [...String(log.text).matchAll(INIT_LOG_RE)] : [];
  // any init line saying "new" makes it a new game (a forged or edited "existing" line does not win)
  const initMode = inits.length ? (inits.every((m) => m[1] === 'existing') ? 'existing' : 'new') : null;
  // onboarded only when pixelriver init --mode existing made it: its git-committed project.json said so, or (no git history
  // yet) the record that command wrote; editing project.json and log.md never grants it
  const marker = onboardedMarker(root);
  const recorded = first ? first.mode === 'existing' : marker?.mode === 'existing';
  const onboarded = project?.mode === 'existing' && initMode !== 'new' && recorded;
  const notes = [];
  if (project?.mode === 'existing' && !onboarded) {
    const why = initMode === 'new' ? 'pixelriver init made this wiki as mode "new" (log.md)' : first ? 'the first committed pixelriver/project.json says mode "new"' : `pixelriver init --mode existing did not make it (no ${ONBOARDED_MARKER})`;
    notes.push({ path: 'log.md', rule: 'project-mode-changed', message: `pixelriver/project.json says mode "existing", but ${why}: it is linted as a new game; an onboarded project is made with pixelriver init --mode existing` });
  }
  return { initMode, onboarded, notes };
}

// ---------------------------------------------------------------------------------------------
// The critic log (polish/juice.md `## Critic pass`): rounds as `### Round <n>` with a `Dimension | Score | … |` table.

/** The lowest bar a critic dimension must reach: pixelriver/project.json critic.bar or a "Bar:" line may raise it, never lower it. */
export const CRITIC_BAR = 8;
/** Below this in its last two rounds, Finishing needs a "Could not raise" record. */
const CRITIC_FLOOR = 7;
/** Rounds the critic pass runs at most with no budget (pixelriver-build Finishing 4); a budget derives its own cap (budget.mts). */
export { CRITIC_MAX_ROUNDS };

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** The 13 dimensions of PixelRiver's game-quality rubric (their ids) and the names a critic log may give them, normalized. */
const DIMENSION_ALIASES = Object.freeze({
  coreLoop: ['coreloop', 'loop'],
  controlsFeel: ['controlsfeel', 'controlsandfeel', 'controls', 'feel', 'gamefeel'],
  challengePacing: ['challengepacing', 'challengeandpacing', 'challenge', 'pacing', 'difficulty', 'difficultyandpacing'],
  contentVariety: ['contentvariety', 'contentandvariety', 'variety', 'content'],
  progressionGoals: ['progressiongoals', 'progressionandgoals', 'progression', 'goals'],
  completeness: ['completeness'],
  graphicsArt: ['graphicsart', 'graphicsandart', 'graphics', 'art', 'visuals'],
  effectsJuice: ['effectsjuice', 'effectsandjuice', 'juice', 'effects', 'vfx'],
  audio: ['audio', 'sound', 'soundandmusic', 'audioandmusic'],
  uiUx: ['uiux', 'uiandux', 'ui', 'ux'],
  stabilityPerf: ['stabilityperf', 'stabilityandperformance', 'stabilityperformance', 'stability', 'performance'],
  mobileReadiness: ['mobilereadiness', 'mobile'],
  briefFidelity: ['brieffidelity', 'fidelity', 'brief'],
});
const ALIAS_TO_ID = new Map(Object.entries(DIMENSION_ALIASES).flatMap(([id, aliases]) => aliases.map((a) => [a, id])));

/**
 * One key per critic dimension whatever it is called: a rubric id (`coreLoop`), its display name ("Core loop",
 * "Challenge & pacing", "UI and UX"), in backticks or bold, with a parenthetical ("Audio (unverified by ear)"). Other
 * names (an old "First minute" row) are kept as their letters and digits.
 */
export function canonDim(name: unknown) {
  const s = String(name ?? '').replace(/[`*_]/g, '').replace(/\([^)]*\)/g, ' ').replace(/&/g, ' and ').replace(/\//g, ' and ').trim();
  const key = norm(s);
  if (ALIAS_TO_ID.has(key)) return ALIAS_TO_ID.get(key)!;
  // the parts in another order ("UX/UI", "Performance & stability"): every part names the same dimension
  const parts = s.split(/\band\b/i).map((p) => norm(p)).filter(Boolean);
  const ids = new Set(parts.map((p) => ALIAS_TO_ID.get(p) ?? null));
  return parts.length > 1 && ids.size === 1 && !ids.has(null) ? [...ids][0]! : key;
}

const CRITIC_HEADING_RE = /^critic pass\b/i;
const ROUND_RE = /^round\s+(\d+)\b/i;
const COULD_NOT_RAISE_RE = /^could not raise\b/i;
const MANDATORY_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?mandatory first(?:\*\*|__)?\s*:?\s*(?:\*\*|__)?\s*(.*\S)?\s*$/i;
const LIST_ITEM_TEXT_RE = /^\s*(?:[-*+]|\d+[.)])\s+(.*\S)/;
/**
 * A "Last round's flaw" cell: "addressed: <what changed>", "partly addressed: <what changed and what is left>" (also
 * "partially addressed", "addressed in part", "addressed (in part)") or "not addressed: <why>".
 */
const ADDRESSED_RE = /^\s*(?:\*\*|__)?(not addressed|(?:partly|partially) addressed|addressed\s*\(?in part\)?|addressed)(?!\w)(?:\*\*|__)?\s*[:—–-]?\s*(.*)$/i;
/** The accepted forms of a "Last round's flaw" cell, for the lint message and the critic-round guide. */
export const ADDRESSED_FORMS = '"addressed: <what changed>", "partly addressed: <what changed and what is left>" or "not addressed: <why>"';
/**
 * Words that say nothing in a table cell: n/a, none, tbd, todo, later, same, see above, a round label, and stock phrases
 * ("not applicable", "not measured", "ran out of time", "did not help much", "tried several things"; "no time" is a reason).
 */
const FILLER_WORDS_RE = /\b(?:n\/?a|tbd|todo|none|nothing|unknown|same|see\s+above|later|r\d+|round\s*\d+|x+|etc|not\s+applicable|not\s+(?:measured|tried|tested)|(?:ran\s+)?out\s+of\s+time|did\s+not\s+help(?:\s+much)?|tried\s+(?:several|some|many|various|a\s+few)\s+things)\b|\?+|-{2,}/gi;
const BAR_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?bar(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(\d+(?:\.\d+)?)/i;
/** "Rated commit: 1a2b3c4" under a round: the commit the round's packet was built from (the brief says it). */
const RATED_COMMIT_RE = /^\s*(?:[-*+]\s+)?rated\s+commit\s*:\s*([0-9a-f]{7,40})\b/i;
/** "Scoped round: audio, uiUx" under a round: the scoped extra round's dimensions (`pixelriver critic record` writes it). */
const SCOPED_ROUND_RE = /^\s*(?:[-*+]\s+)?scoped\s+round\s*:\s*(\S.*)$/i;
/** "Depth: <the furthest point>; ending: …" under a round (a critic's handoff line). */
const DEPTH_LINE_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:critic\s+\d+\s+)?depth(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(\S.*)$/i;
/** The 13 rubric dimensions every last critic round scores. */
export const CRITIC_DIMENSIONS = Object.freeze(Object.keys(DIMENSION_ALIASES));

/** A cell's words of 3+ letters (`words`) and of 2+ letters (`short`) once filler (n/a, tbd, later, R1…) is taken out, and whether a number is left. */
function cellContent(cell: unknown) {
  const rest = String(cell ?? '').replace(/[*_`]/g, ' ').replace(FILLER_WORDS_RE, ' ');
  return { words: (rest.match(/[a-z]{3,}/gi) ?? []).length, short: (rest.match(/[a-z]{2,}/gi) ?? []).length, number: /\d/.test(rest) };
}

// Lines with fenced code blocks blanked (fences.mts; inline code is kept: critic logs write dimension ids in backticks).
export { fenceBlanked };

/** One critic round as `criticLog` reads it. */
type CriticRound = { n: number, line: number, mandatory: string[] | null, hasLastColumn: boolean, unreadable: boolean,
  scores: Map<string, { name: string, score: number, last: string | null, line: number }>, unscored: Set<string>,
  commit: string | null, handoff: CriticHandoff[], scoped: string[] | null };
type CriticHandoff = { critic: string, furthest: string, endingSeen: boolean | null, topFun: string | null, topBug: string | null, line: number };

/** Every markdown table in `lines`: `[{ header: string[], rows: Array<{ cells: string[], line: number }> }]`. */
function allTables(lines: string[], offset = 0) {
  const tables: { header: string[], rows: { cells: string[], line: number }[] }[] = [];
  let cur: (typeof tables)[number] | null = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (!/^\s*\|/.test(l)) {
      cur = null;
      continue;
    }
    const cells = tableCells(l);
    if (!cur) {
      cur = { header: cells.map((c) => c.toLowerCase().replace(/[*_`]/g, '').trim()), rows: [] };
      tables.push(cur);
      continue;
    }
    if (isSeparatorRow(cells)) continue;
    cur.rows.push({ cells, line: offset + i });
  }
  return tables;
}

/** The rows of the first markdown table in `lines`: `{ header: string[], rows: Array<{ cells: string[], line: number }> }` or null. */
function firstTable(lines: string[], offset = 0) {
  return allTables(lines, offset)[0] ?? null;
}

/**
 * A critic score cell as a number from 0 to 10: the lowest such number in it ("7.5/10" is 7.5, "8 / 5" from two
 * critics is 5), or null when it holds none ("good", "60%", "60/100").
 */
export function criticScore(cell: unknown) {
  let c = String(cell ?? '').replace(/[*_`]/g, '');
  const arrow = /(?:→|->)\s*(\d+(?:\.\d+)?)/.exec(c); // "7 → 8.5": the new score
  if (arrow) c = arrow[1];
  c = c.replace(/\([^)]*\)/g, ' ').split(/\s+[—–]\s*|\s+-\s+/)[0]; // "9 (+1)", "9 — 2 critics agree"
  const inRange = (n: number) => (n >= 0 && n <= 10 ? n : null);
  const pair = /^\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)(?!\s*%)/.exec(c);
  if (pair) {
    const [a, b] = [Number(pair[1]), Number(pair[2])];
    if (b === 10) return inRange(a); // "7.5/10"
    return a <= 10 && b <= 10 ? Math.min(a, b) : null; // "8 / 5": two critics, the lower; "60/100": no score
  }
  const first = /(\d+(?:\.\d+)?)(\s*%)?/.exec(c);
  return first && !first[2] ? inRange(Number(first[1])) : null;
}

/** Every "Mandatory first:" item of a round: each line's text, and the list items under a bare "Mandatory first:". */
function mandatoryItems(block: string[]) {
  const items: string[] = [];
  let listing = false;
  for (const l of block) {
    const m = MANDATORY_RE.exec(l);
    if (m) {
      if (m[1]) items.push(m[1]);
      listing = !m[1];
      continue;
    }
    if (!listing) continue;
    const li = LIST_ITEM_TEXT_RE.exec(l);
    if (li) items.push(li[1]);
    else if (l.trim()) listing = false;
  }
  return items;
}

/**
 * The critic rounds of a page body: `[{ n, line, mandatory: string[]|null, unreadable, scores: Map<dim, { name, score,
 * last, line }>, unscored: Set<dim> }]` in round order (dim from `canonDim`), plus `couldNotRaise` (dimensions with a
 * filled "Could not raise" row: Tried and Why in words, the Measured result in words or numbers), `couldNotRaiseShort`
 * (dimensions whose row is there but not filled: its line and the cells that fall short), `bar` (the highest
 * "Bar: N" line, else null) and `na` (the reason of an "n/a: <reason>" line in the section, else null). Every table of a
 * round is read; its score column is "Score"/"Rating", else the column named after the round ("R2", "Round 2"). Two
 * rows for one dimension (aliases) keep the LOWER score. A row with no score from 0 to 10 is `unscored`. Null when the
 * page has no `## Critic pass` section.
 */
export function criticLog(body: string) {
  const lines = fenceBlanked(body);
  let start = -1;
  let level = 0;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const h = HEADING_RE.exec(lines[i]);
    if (!h) continue;
    if (start >= 0 && h[1].length <= level) {
      end = i;
      break;
    }
    if (start < 0 && CRITIC_HEADING_RE.test(h[2])) [start, level] = [i, h[1].length];
  }
  if (start < 0) return null;
  const rounds: CriticRound[] = [];
  const couldNotRaise = new Set<string>();
  /** dimension → its filled Could-not-raise row's "Why" text */
  const couldNotRaiseWhy = new Map<string, { why: string, line: number }>();
  /** dimension → its Could-not-raise row that does not count yet: the cells that fall short (FILLED_ROW), as written */
  const couldNotRaiseShort = new Map<string, { line: number, cells: Array<{ label: string, text: string }> }>();
  let bar: number | null = null;
  let na: string | null = null;
  const heads: { i: number, depth: number, title: string }[] = [];
  for (let i = start + 1; i < end; i++) {
    const h = HEADING_RE.exec(lines[i]);
    // "### **Round 2**": the title without emphasis or code marks
    if (h && h[1].length > level) heads.push({ i, depth: h[1].length, title: h[2].replace(/[*_`]/g, '').trim() });
    const b = BAR_RE.exec(lines[i]);
    if (b) bar = Math.max(bar ?? 0, Number(b[1]));
    const n = /^\s*(?:[-*+]\s+)?n\/a\s*:\s*(\S.*)$/i.exec(lines[i]);
    if (n && na === null) na = n[1].trim();
  }
  // a block per sub-heading at the section's shallowest sub-level, and per round or Could-not-raise heading at any
  // level: a deeper heading under a round ("#### Scores") is part of that round
  const top = heads.length ? Math.min(...heads.map((h) => h.depth)) : 0;
  const subs = heads.filter((h) => h.depth === top || ROUND_RE.test(h.title) || COULD_NOT_RAISE_RE.test(h.title));
  subs.forEach((s, k) => {
    const to = k + 1 < subs.length ? subs[k + 1].i : end;
    const block = lines.slice(s.i + 1, to);
    const round = ROUND_RE.exec(s.title);
    if (round) {
      const n = Number(round[1]);
      const scores = new Map<string, { name: string, score: number, last: string | null, line: number }>();
      const unscored = new Set<string>();
      let hasLastColumn = false;
      const handoff: CriticHandoff[] = [];
      for (const table of allTables(block, s.i + 1)) {
        const col = (re: RegExp) => table.header.findIndex((h) => re.test(h));
        // the critics' handoff table (Critic | Furthest point | Ending | Top fun issue | Top bug): no scores in it
        const furthestCol = col(/furthest|depth|reached/);
        if (furthestCol >= 0 && col(/^(?:score|rating)\b|dimension|category/) < 0) {
          const [critic, ending, fun, bug] = [col(/^critic/), col(/ending/), col(/fun/), col(/bug/)];
          for (const r of table.rows) {
            const cellAt = (c: number) => (c < 0 ? '' : (r.cells[c] ?? '').trim());
            if (!cellAt(furthestCol) || /TODO\(pixelriver\)/.test(r.cells.join('|'))) continue;
            const e = cellAt(ending).toLowerCase();
            // "seen (injected)": an end screen only a setup showed is no ending reached in play
            handoff.push({ critic: cellAt(critic) || String(handoff.length + 1), furthest: cellAt(furthestCol), endingSeen: /^(?:not|no|unseen|never)\b/.test(e) || /\binjected\b/.test(e) ? false : /^(?:seen|yes|reached)\b/.test(e) ? true : null, topFun: cellAt(fun) || null, topBug: cellAt(bug) || null, line: r.line });
          }
          continue;
        }
        const dimCol = col(/dimension|category/);
        let scoreCol = col(/^(?:score|rating)\b/);
        if (scoreCol < 0) scoreCol = col(new RegExp(`^(?:r|round\\s*)${n}$`));
        if (scoreCol < 0) continue;
        const lastCol = col(/last|previous|prior|addressed/);
        if (lastCol >= 0) hasLastColumn = true;
        for (const r of table.rows) {
          const name = (r.cells[dimCol < 0 ? 0 : dimCol] ?? '').replace(/[*_`]/g, '').trim();
          if (!name) continue;
          const dim = canonDim(name);
          if (dimCol < 0 && !CRITIC_DIMENSIONS.includes(dim)) continue; // a sweep table (Hole | Score | Par) is no critic table
          const score = criticScore(r.cells[scoreCol]);
          if (score === null) {
            unscored.add(dim);
            continue;
          }
          const was = scores.get(dim);
          if (was && was.score <= score) continue; // one dimension twice: the lower score counts
          scores.set(dim, { name, score, last: lastCol < 0 ? null : (r.cells[lastCol] ?? '').trim(), line: r.line });
        }
      }
      for (const dim of scores.keys()) unscored.delete(dim);
      const items = mandatoryItems(block);
      const rated = block.map((l) => RATED_COMMIT_RE.exec(l.replace(/[`*_]/g, ''))?.[1]).find(Boolean) ?? null;
      // the scoped extra round's own mark: the dimensions it was asked to score (criticRoundScope)
      const scopedLine = block.map((l) => SCOPED_ROUND_RE.exec(l.replace(/[`*_]/g, ''))?.[1]).find(Boolean) ?? null;
      const scopedDims = scopedLine === null ? [] : scopedLine.split(/\s*[,;]\s*|\s+and\s+/).map((d) => canonDim(d)).filter((d): d is string => typeof d === 'string' && CRITIC_DIMENSIONS.includes(d));
      // "Depth: …" lines (a critic's handoff pasted as written) count as a handoff too
      if (!handoff.length) for (const [k, l] of block.entries()) if (DEPTH_LINE_RE.test(l)) handoff.push({ critic: String(handoff.length + 1), furthest: DEPTH_LINE_RE.exec(l)![1].trim(), endingSeen: null, topFun: null, topBug: null, line: s.i + 1 + k });
      rounds.push({ n, line: s.i, mandatory: items.length || block.some((l) => MANDATORY_RE.test(l)) ? items : null, hasLastColumn, unreadable: scores.size === 0, scores, unscored, commit: rated ? rated.toLowerCase() : null, handoff, scoped: scopedDims.length ? [...new Set(scopedDims)] : null });
    } else if (COULD_NOT_RAISE_RE.test(s.title)) {
      for (const table of allTables(block, s.i + 1)) {
        const col = (re: RegExp, fallback: number) => {
          const c = table.header.findIndex((h) => re.test(h));
          return c < 0 ? fallback : c;
        };
        const [tried, measured, why] = [col(/tried/, 1), col(/measured|result/, 2), col(/why|reason/, 3)];
        for (const r of table.rows) {
          if (r.cells.some((c) => /TODO\(pixelriver\)/.test(c))) continue;
          const t = cellContent(r.cells[tried]);
          const m = cellContent(r.cells[measured]);
          const w = cellContent(r.cells[why]);
          const dim = canonDim(r.cells[0]);
          if (t.words >= 2 && (m.number || m.words >= 2) && w.words >= 2) {
            couldNotRaise.add(dim);
            couldNotRaiseWhy.set(dim, { why: r.cells[why] ?? '', line: r.line });
            couldNotRaiseShort.delete(dim);
          } else if (dim && !couldNotRaise.has(dim)) {
            // a row that is there but does not count yet: which cells fall short, as written
            const short = [['Tried', t.words < 2, tried], ['Measured result', !m.number && m.words < 2, measured], ['Why', w.words < 2, why]] as const;
            couldNotRaiseShort.set(dim, { line: r.line, cells: short.filter(([, fails]) => fails).map(([label, , col]) => ({ label, text: (r.cells[col] ?? '').replace(/[*_`]/g, '').trim() })) });
          }
        }
      }
    }
  });
  rounds.sort((a, b) => a.n - b.n);
  return { line: start, rounds, couldNotRaise, couldNotRaiseWhy, couldNotRaiseShort, bar, na };
}

/** pixelriver/project.json critic.bar as a number, else NaN. */
function projectBarOf(project: Record<string, unknown> | null) {
  const raw = field(field(project, 'critic'), 'bar');
  return typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN;
}

/** The critic bar: 8, raised (never lowered) by pixelriver/project.json critic.bar or the log's "Bar:" line. */
export function criticBarOf(project: Record<string, unknown> | null, log: ReturnType<typeof criticLog>) {
  const projectBar = projectBarOf(project);
  return Math.max(CRITIC_BAR, Number.isFinite(projectBar) ? projectBar : 0, isFiniteNumber(log?.bar) ? log.bar : 0);
}

/**
 * The last critic round by its number (as lint reads the rounds, not in file order), for the quality floor (budget.mts
 * floorException): `{ n, bar, below }`, `below` the 13 dimensions it scores under the bar (`score`) or not at all
 * (`score: null`). With no round logged: null, or round 0 with nothing below and `waived` (the reason) when the critic
 * pass is waived and the waiver is accepted (`criticWaiverAt`, through `criticReading`).
 */
export function criticLastRound(log: ReturnType<typeof criticLog>, project: Record<string, any> | null, { capped = new Map<string, string>(), scoped, waived = null }: { capped?: ReadonlyMap<string, string>; scoped?: string[] | null; waived?: string | null } = {}) {
  if (!log) return null;
  const last = log.rounds?.at(-1);
  if (!last) {
    if (waived === null) return null;
    const none: Array<{ dim: string; score: number | null }> = [];
    return { n: 0, bar: criticBarOf(project, log), below: none, capped: [], carried: [], couldNotRaise: [], waived };
  }
  const bar = criticBarOf(project, log);
  const below = [];
  const held: Array<{ dim: string; score: number | null; quote: string }> = [];
  // the scoped extra round leaves out the dimensions it was not asked to score: their last score holds (roundScores)
  const scores = roundScores(log, last, scoped === undefined ? last.scoped : scoped);
  for (const dim of CRITIC_DIMENSIONS) {
    const s = scores.get(dim);
    // a dimension the brief caps is met at its cap (briefCaps)
    const quote = capped.get(dim);
    if (quote !== undefined) {
      if (!s || s.score < bar) held.push({ dim, score: s?.score ?? null, quote });
      continue;
    }
    if (!s) below.push({ dim, score: null });
    else if (s.score < bar) below.push({ dim, score: s.score });
  }
  const carried = [...scores].filter(([, s]) => s.from !== last.n).map(([dim]) => dim);
  // the dimensions with a filled Could not raise row (the floor's exception once every round is spent: budget.mts floorException)
  return { n: last.n, bar, below, capped: held, carried, couldNotRaise: [...log.couldNotRaise].filter((d): d is string => typeof d === 'string') };
}

/**
 * The scores critic round `r` stands for: its own, and when it is the scoped extra round (`scoped`: the dimensions it
 * was asked to score) each dimension it left out at its last earlier score (`from`: the round that gave it).
 */
export function roundScores(log: ReturnType<typeof criticLog>, r: { n: number; scores: Map<string, { score: number }> }, scoped: readonly string[] | null): Map<string, { score: number; from: number }> {
  const out = new Map<string, { score: number; from: number }>();
  for (const dim of CRITIC_DIMENSIONS) {
    const own = r.scores.get(dim);
    if (own) {
      out.set(dim, { score: own.score, from: r.n });
      continue;
    }
    if (!scoped || scoped.includes(dim)) continue;
    const earlier = (log?.rounds ?? []).filter((x) => x.n < r.n && x.scores.has(dim)).at(-1);
    const was = earlier?.scores.get(dim);
    if (earlier && was) out.set(dim, { score: was.score, from: earlier.n });
  }
  return out;
}

/**
 * The dimensions critic round `n` was scoped to when it is the scoped extra round after the round cap: its own
 * "Scoped round: …" line in polish/juice.md (durable: `pixelriver critic record` writes it), else its packet's
 * `window.extra.dims` (.pixelriver/critic/r<n>/packet.json, git-ignored scratch). Null for a full round.
 */
export function criticRoundScope(log: ReturnType<typeof criticLog>, projectRoot: string | null, n: number): string[] | null {
  const r = log?.rounds.find((x) => x.n === n);
  if (!r) return null;
  return r.scoped ?? scopedRoundDims(projectRoot, n);
}

/**
 * How a project's critic rounds are read: the dimensions its brief caps (`briefCapsAt`: dimension → the user's quoted
 * words), the scope of the last round (`criticRoundScope`) and an accepted waiver of the pass (`criticWaiverAt`).
 */
export function criticReading(projectRoot: string | null, project: Record<string, unknown> | null, log: ReturnType<typeof criticLog>): { capped: Map<string, string>; scoped: string[] | null; waived: string | null } {
  const lastN = log?.rounds.at(-1)?.n;
  return { capped: briefCapsAt(projectRoot, project), scoped: typeof lastN === 'number' ? criticRoundScope(log, projectRoot, lastN) : null, waived: criticWaiverAt(projectRoot, project, log) };
}

/**
 * The dimensions the "Mandatory first:" items of a round lead with: per item, the head before its first dash, arrow,
 * colon or parenthesis, as a whole and split on ",", "and" and "&" (each through `canonDim`). A dimension named only
 * inside another item's change or evidence does not count, nor an item that names no change or still holds a
 * `<placeholder>` (code in backticks, such as `<canvas>`, is not one).
 */
function mandatoryDims(items: string[] | null) {
  const out = new Set();
  for (const raw of items ?? []) {
    for (const item of String(raw).split(';')) {
      if (/<[A-Za-z][^<>]*>/.test(item.replace(/`[^`]*`/g, ''))) continue; // the suggested line's <placeholders> left in
      const plain = item.replace(/[*_`]/g, '');
      const head = plain.split(/\s+[—–-]{1,2}\s+|\s*(?:→|->|:|\()/)[0];
      const change = cellContent(plain.slice(head.length).replace(/\b(?:evidence|change|fix|before|after)\b/gi, ' '));
      if (change.words < 1 && !change.number) continue; // only the dimension (or filler): no change named
      const whole = canonDim(head);
      if (whole) out.add(whole);
      for (const token of head.split(/,|\band\b|&|\//)) {
        const t = canonDim(token);
        if (t) out.add(t);
      }
    }
  }
  return out;
}

/** Shape-of-work words that call for the critic pass (pixelriver-build Finishing 4). */
const CRITIC_SHAPE_RE = /\b(?:one[- ]?shot|vertical[- ]slice|polish(?:ed)?|full game|complete game|finished game)\b/i;

/**
 * Is "n/a: <reason>" an honest waiver of the critic pass: a reason of at least three words, and design/scope.md's
 * `## Shape of work` filled and not a one-shot, a vertical slice or a polished or full (complete, finished) game?
 * Returns null when it is, else why not.
 */
function criticWaiverProblem(reason: string, scope: BundlePage | undefined) {
  if (cellContent(reason).words < 3) return `"n/a: ${String(reason).slice(0, 60)}" gives no reason`;
  const shape = scope ? filledLines(scope.body, /^shape of work\b/i) : null;
  if (!shape || !shape.length) return 'design/scope.md has no filled "## Shape of work" that says why no critic pass is needed';
  const text = shape.join(' ');
  if (CRITIC_SHAPE_RE.test(text)) return `design/scope.md Shape of work says "${CRITIC_SHAPE_RE.exec(text)![0]}", which needs the critic pass`;
  return null;
}

/**
 * The reason of a project's accepted critic waiver: "## Critic pass" has no round and an "n/a: <reason>" that
 * `criticWaiverProblem` accepts against design/scope.md. Null otherwise. The quality floor counts it as the critic pass
 * done (budget.mts floorException). A scope page that does not read accepts no waiver (the floor holds), as briefCapsAt.
 */
export function criticWaiverAt(projectRoot: string | null, project: Record<string, unknown> | null, log: ReturnType<typeof criticLog>): string | null {
  if (!projectRoot || !log || log.rounds.length || log.na === null) return null;
  let scope: BundlePage | null;
  try {
    scope = readWikiPage(wikiRootFor(projectRoot, project), 'design/scope.md');
  } catch {
    return null;
  }
  return criticWaiverProblem(log.na, scope && !scope.error ? scope : undefined) === null ? log.na : null;
}

/**
 * The dimensions a critic round was scoped to when it is the scoped extra round after the round cap: its packet's
 * `window.extra.dims` (.pixelriver/critic/r<n>/packet.json, written by pixelriver critic packet). Null for a full round,
 * a round with no packet, or a packet that does not read.
 */
export function scopedRoundDims(projectRoot: string | null, n: number): string[] | null {
  if (!projectRoot || !Number.isInteger(n)) return null;
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path.join(projectRoot, '.pixelriver', 'critic', `r${n}`, 'packet.json'), 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  const window = data !== null && typeof data === 'object' && 'window' in data ? data.window : null;
  const extra = window !== null && typeof window === 'object' && 'extra' in window ? window.extra : null;
  const dims = extra !== null && typeof extra === 'object' && 'dims' in extra ? extra.dims : null;
  if (!Array.isArray(dims) || !dims.length || !dims.every((d) => typeof d === 'string')) return null;
  return dims.map((d) => canonDim(d)).filter((d): d is string => typeof d === 'string');
}

/** The critic dimensions a brief may cap (design/scope.md "## Capped by the brief"): the ones about how much content there is. */
export const CAPPABLE_DIMENSIONS = Object.freeze(['contentVariety', 'progressionGoals', 'completeness']);

/**
 * Text compared for a quote, with its clause ends kept: lower case, curly quotes plain, letters and digits of any
 * script, a sentence end, comma, colon, semicolon, dash, bracket, quote mark or line break (CJK ones too) as " | "
 * (a clause end), anything else as one space.
 */
const quoteKey = (t: string) => t.toLowerCase().replace(/[‘’]/g, "'")
  .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '|')
  .replace(/[.!?,;:()。、！？；：「」（）[\]{}\n\r—–"“”]|\s-\s/g, '|')
  .replace(/[^\p{L}\p{N}'|]+/gu, ' ')
  .replace(/\s*\|[\s|]*/g, ' | ')
  .replace(/^[\s|]+|[\s|]+$/g, '');

/** Words that narrow how much content there is: a count, or a limiting word ("one", "only", "a single", "small"). */
const LIMIT_RE = /(?<![\p{L}\p{N}])(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|single|only|just|few|couple|small|short|tiny|little|minimal|simple|limited|brief|quick|max|maximum|at most|no more than|nothing more|demo|prototype|slice)(?![\p{L}\p{N}])|\p{N}/iu;

/** pixelriver/sources/brief.md (the user's requests, word for word), or null. */
export function readBriefText(projectRoot: string | null): string | null {
  if (!projectRoot) return null;
  try {
    return readFileSync(path.join(projectRoot, ...BRIEF_FILE.split('/')), 'utf8');
  } catch {
    return null;
  }
}

/**
 * The critic dimensions the user's brief caps: design/scope.md "## Capped by the brief", one line per dimension with the
 * user's words in quotes (`- completeness: "One full battle you can win or lose"`). A cap holds only for a dimension
 * about how much content there is (CAPPABLE_DIMENSIONS), and only on words that are the user's and narrow it: a whole
 * sentence, clause or list item of pixelriver/sources/brief.md (else of design/scope.md "## Asked for"), quoted from
 * one clause end to the next, of three words or more, with a count or a limiting word in it ("one", "only", "a
 * single", "small"; English words: a quote in another language needs the clause rule alone, and four letters
 * where its script has no spaces). A capped dimension is met at its cap: no critic rule, no quality floor and no Looks lane holds it
 * to the bar; the critics are told not to ask for content outside "## Asked for", and the Looks lane and the Final note
 * name each cap with its words. `capped`: dimension → the quoted words. `problems`: each line that does not hold (lint
 * brief-cap-invalid), with its line in `scope`. A line that is no list item ("None.", a TODO(pixelriver) hint) caps
 * nothing.
 * @param scope design/scope.md's body
 * @param brief pixelriver/sources/brief.md's text
 */
export function briefCaps(scope: string | null, brief: string | null, asked: string | null = scope): { capped: Map<string, string>; problems: Array<{ line: number; message: string }> } {
  const capped = new Map<string, string>();
  const problems: Array<{ line: number; message: string }> = [];
  const sec = scope ? sectionOf(scope, /^capped by the brief\b/i) : null;
  if (!sec) return { capped, problems };
  const askedLines = asked ? sectionOf(asked, /^asked for\b/i)?.lines.join('\n') ?? '' : '';
  const source = quoteKey(brief ?? askedLines);
  const where = brief !== null ? BRIEF_FILE : 'design/scope.md "## Asked for"';
  sec.lines.forEach((l, i) => {
    if (/TODO\(pixelriver\)/.test(l)) return;
    const m = /^\s*[-*+]\s+(.+?)\s*(?::|\s[—–-])\s*(.*)$/.exec(l);
    if (!m) return;
    const dim = canonDim(m[1]);
    const line = sec.line + 1 + i;
    if (typeof dim !== 'string' || !CAPPABLE_DIMENSIONS.includes(dim)) {
      problems.push({ line, message: `"${m[1].slice(0, 40)}" cannot be capped by the brief: only ${CAPPABLE_DIMENSIONS.join(', ')} (how much content there is) can; every other dimension is held to the bar` });
      return;
    }
    const quote = /["“](.+?)["”]/.exec(m[2])?.[1] ?? '';
    const key = quoteKey(quote);
    // a quote in another language: the limit words below are English, and a script without spaces has no word count
    const foreign = /[^\x00-\x7f]/.test(key);
    const words = key.split(/\s+/).filter((w) => w && w !== '|').length;
    if (words < 3 && !(foreign && key.replace(/[^\p{L}\p{N}]/gu, '').length >= 4)) {
      problems.push({ line, message: `${dim}: quote the user's own words that narrow it, in quotes (e.g. "one full battle you can win or lose"): without them the cap does not hold` });
      return;
    }
    if (!source || !` | ${source} | `.includes(` | ${key} | `)) {
      problems.push({ line, message: `${dim}: "${quote.slice(0, 80)}" is not a whole sentence, clause or list item of ${where}: a cap holds only on the user's own words, quoted as they wrote them from one clause end to the next` });
      return;
    }
    if (!foreign && !LIMIT_RE.test(quote)) {
      problems.push({ line, message: `${dim}: "${quote.slice(0, 80)}" names no count or limit (one, only, a single, small, a number): a cap holds only on words that narrow how much content there is` });
      return;
    }
    capped.set(dim, quote.trim());
  });
  return { capped, problems };
}

/** The dimensions a project's brief caps (`briefCaps` on its design/scope.md and brief.md), each with its quoted words; empty when none. */
export function briefCapsAt(projectRoot: string | null, project: Record<string, unknown> | null): Map<string, string> {
  if (!projectRoot) return new Map();
  try {
    const page = readWikiPage(wikiRootFor(projectRoot, project), 'design/scope.md');
    return page && !page.error ? briefCaps(page.body, readBriefText(projectRoot)).capped : new Map();
  } catch {
    return new Map();
  }
}

/**
 * The critic-loop rules on polish/juice.md (errors once the done-gate is enforced, warnings otherwise; critic-flat and
 * critic-bar-lowered always warnings). The bar is 8, raised (never lowered) by pixelriver/project.json critic.bar or a
 * "Bar:" line. Dimensions are matched through `canonDim`.
 *   - critic-log-missing: at Finishing (`gate`), no "## Critic pass", no round, or an "n/a: <reason>" waiver that is not
 *     honest (`criticWaiverProblem`): always reported, as an error or (onboarded) a warning; under a time budget,
 *     a warning (a known gap) once round 1 no longer fits (Finishing due or the budget past: budget.mts nextCriticRound);
 *   - critic-dimension-missing: the last round has no 0-10 score for one of the 13 dimensions (left out, written in
 *     words, out of range) and no filled "Could not raise" row covers it; the scoped extra round after the round cap
 *     (its packet's window.extra.dims, `scopedRoundDims`) needs only its dimensions, the others keep an earlier score;
 *   - critic-repeat: a dimension below the bar in two consecutive rounds is named on the next round's "Mandatory
 *     first:" line (the concrete change and its measured evidence);
 *   - critic-below-bar: a dimension whose latest score is below the bar needs another round that leads with it (up
 *     to 4 rounds) or a filled `### Could not raise` row; under a time budget (pixelriver/project.json `budget`), once no
 *     further round fits (the budget's round cap, too little time left, or past the budget) it is a warning that asks
 *     for the Could-not-raise row citing the budget;
 *   - critic-budget-cited (a warning, under a budget): a Could-not-raise row gives the time budget as the reason while
 *     another round still fits (the time was there: run it, or give the real reason);
 *   - critic-stuck: a dimension below 7 in its last two rounds needs a `### Could not raise` row;
 *   - critic-log-incomplete: from round 2 on, every row says what happened to the last round's flaw ("addressed: <what>",
 *     "partly addressed: <what and what is left>" or "not addressed: <why>") in a "Last round's flaw" column;
 *   - critic-table-unreadable: a round with no score read;
 *   - critic-flat: a dimension below the bar whose score never moved over three or more rounds (final report).
 */
function checkCriticLog(page: BundlePage | null, { project, projectRoot, errors, warnings, enforce, gate, scope, budget, capped }: { project: Record<string, unknown> | null; projectRoot: string | null; errors: Issue[]; warnings: Issue[]; enforce: boolean; gate: boolean; scope: BundlePage | undefined; budget: ReturnType<typeof budgetReport>; capped: ReadonlyMap<string, string> }) {
  const sink = enforce ? errors : warnings;
  const budgeted = Boolean(budget?.set);
  // under a time budget, once round 1 no longer fits (Finishing is due, or the budget is past), a missing critic pass is
  // a known gap, not a blocker: the agent and PixelRiver decided there was no time for it
  const first = budgeted ? nextCriticRound(budget.caps, budget.clock, 0) : null;
  const noLog = (issue: Issue) => {
    if (first && !first.fits) {
      // first is set only when budgeted (budget.set), whose report carries hours
      warnings.push({ ...issue, message: `${issue.message.replace(/: run the critic pass.*$/, '')}, and the ${fmtHours(budget.hours!)} time budget allows no critic round now (${first.why}): skip it and name "no critic round (time budget)" on the done audit's "Known gaps:" line (pixelriver wiki note final lists it)` });
    } else sink.push(issue);
  };
  if (!page) {
    if (gate) noLog({ path: 'polish/juice.md', rule: 'critic-log-missing', message: 'Finishing, but there is no polish/juice.md: run the critic pass (pixelriver-build references/critic-round.md) and log it under "## Critic pass"' });
    return;
  }
  const log = criticLog(page.body);
  if (!log) {
    if (gate) noLog({ path: page.path, rule: 'critic-log-missing', message: 'Finishing, but polish/juice.md has no "## Critic pass" section: run the critic pass (pixelriver-build references/critic-round.md) and log it there' });
    return;
  }
  const at = (line: number) => page.bodyLine + line;
  // a dimension's Could not raise row that is there but does not count yet: where, and the cells that fall short (what
  // filled means is said once per rule, below)
  const shortRow = (dim: string) => {
    const r = log.couldNotRaiseShort.get(dim);
    if (!r) return '';
    const cells = r.cells.map((c) => `${c.label} ${c.text ? `"${c.text.length > 40 ? `${c.text.slice(0, 39)}…` : c.text}"` : 'empty'}`);
    return `; its row at ${page.path}:${at(r.line)} does not count yet (${cells.join(', ')})`;
  };
  // the critic-stuck and critic-below-bar issues, each of which asks for a Could not raise row: the first of each rule as
  // lint prints it (by line; a sink holds one rule's issues) says what filled means, the rest do not repeat it
  const rowAsked = new Map<string, Issue[]>();
  const askRow = (list: Issue[], issue: Issue) => {
    list.push(issue);
    rowAsked.set(issue.rule, [...(rowAsked.get(issue.rule) ?? []), issue]);
  };
  const { rounds } = log;
  if (!rounds.length) {
    if (gate) {
      const why = log.na === null ? null : criticWaiverProblem(log.na, scope);
      if (log.na === null || why) {
        noLog({ path: page.path, line: at(log.line), rule: 'critic-log-missing', message: `Finishing, but "## Critic pass" has no "### Round <n>" table${why ? ` and the waiver is not accepted: ${why}` : ''}: run the critic pass (pixelriver-build references/critic-round.md); "n/a: <reason>" only when design/scope.md's Shape of work is not a one-shot, vertical slice, polished or full (complete, finished) game, and the build is not Tiny (budget.hours=1 with budget.playtimeMinutes=2, whose offer named one critic round)` });
      }
    }
    return;
  }
  const projectBar = projectBarOf(project);
  const bar = criticBarOf(project, log);
  for (const [where, value] of [['pixelriver/project.json critic.bar', projectBar], ['the "Bar:" line', log.bar]]) {
    if (isFiniteNumber(value) && value < CRITIC_BAR) {
      warnings.push({ path: page.path, line: at(log.line), rule: 'critic-bar-lowered', message: `${where} is ${value}, below ${CRITIC_BAR}: ignored (the bar can be raised, never lowered); the bar is ${bar}` });
    }
  }
  const names = new Map();
  for (const r of rounds) for (const [k, v] of r.scores) if (!names.has(k)) names.set(k, v.name);
  for (const r of rounds) {
    if (r.unreadable) sink.push({ path: page.path, line: at(r.line), rule: 'critic-table-unreadable', message: `Critic round ${r.n}: no score could be read (no table, or no "Score" column nor one named R${r.n}, or no score from 0 to 10), so no critic rule could check it: log a | Dimension | Score | … | table` });
  }
  const last = rounds.at(-1)!;
  // the scoped extra round after the round cap scores only the dimensions it was asked to (its "Scoped round:" line,
  // else its packet's window.extra.dims): the others keep the score they last had, so only those are read from it
  const scoped = criticRoundScope(log, projectRoot, last.n);
  const carried = (d: string) => scoped !== null && !scoped.includes(d) && !last.unscored.has(d) && rounds.slice(0, -1).some((r) => r.scores.has(d));
  const missing = CRITIC_DIMENSIONS.filter((d) => !last.scores.has(d) && !log.couldNotRaise.has(d) && !carried(d));
  if (missing.length && !last.unreadable) {
    const words = missing.filter((d) => last.unscored.has(d));
    const rule = scoped === null
      ? `the critics score all 13 dimensions every round (references/critic-round.md); when round ${last.n} was the scoped extra round after the round cap, its "Scoped round: <dimensions>" line under the heading says so (pixelriver critic record --round ${last.n} writes it from the packet)`
      : `round ${last.n} is the scoped extra round (${last.scoped ? 'its "Scoped round:" line' : `.pixelriver/critic/r${last.n}/packet.json`}: it scores ${scoped.join(', ')}; the others keep their last scores), so the dimensions it names need a score, and one it leaves out needs a score in an earlier round`;
    sink.push({ path: page.path, line: at(last.line), rule: 'critic-dimension-missing', message: `Critic round ${last.n} has no score from 0 to 10 for ${missing.join(', ')}${words.length ? ` (${words.join(', ')} scored in words or out of range)` : ''}: ${rule}, or a filled "### Could not raise" row explains one` });
  }
  const lead = (dim: string) => `Mandatory first: ${names.get(dim)} — <the concrete change> — evidence: <measured before and after, e.g. a clumsy-bot sweep on design/progression.md> (several items on one line, separated by ";", or as a list under a bare "Mandatory first:")`;
  for (let k = 1; k < rounds.length; k++) {
    const [prev, cur, next] = [rounds[k - 1], rounds[k], rounds[k + 1]];
    for (const [dim, s] of cur.scores) {
      const said = ADDRESSED_RE.exec(s.last ?? '');
      if (!cur.hasLastColumn || !said || cellContent(said[2]).short < 2) {
        sink.push({ path: page.path, line: at(s.line), rule: 'critic-log-incomplete', message: `Critic round ${cur.n}: ${s.name} does not say what happened to round ${prev.n}'s flaw; add a "Last round's flaw" column with ${ADDRESSED_FORMS} (a bare "addressed" says nothing)` });
      }
      const before = prev.scores.get(dim);
      if (!next || !before || before.score >= bar || s.score >= bar || capped.has(dim)) continue;
      if (!mandatoryDims(next.mandatory).has(dim)) {
        sink.push({ path: page.path, line: at(next.line), rule: 'critic-repeat', message: `${s.name} stayed below the bar (${bar}) in rounds ${prev.n} and ${cur.n}, so round ${next.n} must start with it: "${lead(dim)}"` });
      }
    }
  }
  const stuck = new Set();
  for (const dim of names.keys()) {
    // a dimension the brief caps is met at its cap: no round is owed for it
    if (capped.has(dim)) continue;
    const seen = rounds.filter((r) => r.scores.has(dim));
    const lastTwo = seen.slice(-2);
    if (lastTwo.length === 2 && lastTwo.every((r) => r.scores.get(dim)!.score < CRITIC_FLOOR) && !log.couldNotRaise.has(dim)) {
      stuck.add(dim);
      askRow(sink, { path: page.path, line: at(lastTwo[1].line), rule: 'critic-stuck', message: `${names.get(dim)} stayed below ${CRITIC_FLOOR} in rounds ${lastTwo[0].n} and ${lastTwo[1].n} (its last two): raise it, or record it under "### Could not raise" (Dimension | Tried | Measured result | Why it could not be raised)${enforce ? '; Finishing cannot pass without it' : ''}${shortRow(dim)}` });
    }
    if (seen.length >= 3 && seen.every((r) => r.scores.get(dim)!.score < bar) && new Set(seen.map((r) => r.scores.get(dim)!.score)).size === 1) {
      warnings.push({ path: page.path, line: at(seen.at(-1)!.line), rule: 'critic-flat', message: `${names.get(dim)} scored ${seen[0].scores.get(dim)!.score} in all ${seen.length} critic rounds, below the bar: it never moved; list it in the final report with what was tried` });
    }
  }
  // another round: below the round cap and, under a time budget, only while one fits in the time left
  const next = nextCriticRound(budget?.caps ?? { criticMaxRounds: CRITIC_MAX_ROUNDS }, budgeted ? budget.clock : null, rounds.length);
  const row = '"### Could not raise" (Dimension | Tried | Measured result | Why it could not be raised)';
  // under a time budget, whether filled rows would let Finishing start before the quality floor: the budget report's
  // floor (the same rounds and rows) has every critic round spent, the exception not met yet, and a score for each
  // dimension below the bar (a dimension with none has no row that counts), as budget.mts rowsEndWait words it
  const f0 = budgeted ? budget.floor : null;
  const rowsEndWait = Boolean(f0?.spent && f0.exception.round !== null && !f0.exception.applies && f0.exception.below.every((d) => d.score !== null));
  // each dimension's latest score (a dimension the last round leaves out keeps the score it last had)
  for (const dim of names.keys()) {
    // names holds only the dimensions some round scores (built from the rounds above)
    const r = rounds.filter((x) => x.scores.has(dim)).at(-1)!;
    const s = r.scores.get(dim)!;
    if (s.score >= bar || stuck.has(dim) || log.couldNotRaise.has(dim) || capped.has(dim)) continue;
    const when = r === last ? `in the last critic round (${last.n})` : `in round ${r.n}, its last score (round ${last.n} left it out)`;
    if (budgeted && next.notBefore != null) {
      // the last round waits for its time (budget.caps.lastRoundAt), so it rates the shipped game: fixes until then
      // past the quality floor (a lastRoundAt set later than it) it never blocks Finishing
      askRow(budget.floor?.passed ? warnings : sink, { path: page.path, line: at(s.line), rule: 'critic-below-bar', message: `${s.name} is ${s.score} ${when}, below the bar (${bar}): ${next.why}; round ${last.n + 1} leads with it ("${lead(dim)}"), or record it under ${row}${shortRow(dim)}` });
      continue;
    }
    if (budgeted && !next.fits) {
      // the agent and PixelRiver decided: the budget allows no further round, so the record is what is left (never blocking);
      // with no round left before the quality floor (the round cap, or the last round's window closed), the time until
      // it goes to the last round's fixes first. Once every round is spent, filled rows let Finishing start before the
      // floor: a condition, never a reason to stop fixing (the stage refusal says when it is open now)
      const f = budget.floor;
      const cite = `with the budget as the why ("the time budget allows no further critic round: ${next.why}")`;
      const waiting = f?.known && !f.passed && !budget.clock?.done;
      const then = !waiting
        ? `: record it under ${row}, ${cite}`
        : rowsEndWait
          ? `; fix the last round's items first, then record it under ${row}, ${cite}; every critic round is spent, so once each dimension below the bar has a filled row, stage=finishing may start before the quality floor (${fmtClock(f.at)} budget time)`
          : `; fix the last round's items until the quality floor (${fmtClock(f.at)} budget time), then record it under ${row}, ${cite}`;
      // budgeted (budget.set): its report carries hours
      askRow(warnings, { path: page.path, line: at(s.line), rule: 'critic-below-bar', message: `${s.name} is ${s.score} ${when}, below the bar (${bar}), and the ${fmtHours(budget.hours!)} time budget allows no round ${last.n + 1} (${next.why})${then}${shortRow(dim)}` });
      continue;
    }
    const more = next.fits ? `run round ${last.n + 1} leading with it ("${lead(dim)}")${budgeted ? ` (the time budget allows it: ${next.why})` : ''}, or ` : '';
    askRow(sink, { path: page.path, line: at(s.line), rule: 'critic-below-bar', message: `${s.name} is ${s.score} ${when}, below the bar (${bar}): ${more}record it under ${row}${shortRow(dim)}` });
  }
  // what filled means, once per rule: on its first issue as lint prints it (the lowest line; on a tie the first pushed)
  for (const list of rowAsked.values()) {
    const first = list.reduce((a, x) => ((x.line ?? 0) < (a.line ?? 0) ? x : a));
    first.message += `; a "### Could not raise" row counts once it is ${FILLED_ROW}`;
  }
  // a Could-not-raise row that blames the time budget while the time is there (builds stopped with 96-150 min left)
  const later = budgeted && next.notBefore != null;
  const blamed = budgeted && (next.fits || later) ? [...log.couldNotRaiseWhy].filter(([, row]) => citesBudget(row.why)) : [];
  if (blamed.length) {
    const dims = blamed.map(([dim]) => names.get(dim) ?? dim).join(', ');
    const fits = budget.clock?.done
      ? `round ${last.n + 1} still fit when the game was marked done (${next.why}): next time run it`
      : later ? `round ${last.n + 1} is still to come (next at ${fmtClock(next.notBefore)} budget time, start it by ${fmtClock(next.startBy)}): run it then` : `round ${last.n + 1} still fits (${next.why}): run it`;
    warnings.push({ path: page.path, line: at(blamed[0][1].line), rule: 'critic-budget-cited', message: `"Could not raise" gives the time budget as the reason for ${dims}, but ${fits}, scoped to the dimensions below the bar, or give the real reason` });
  }
}

// ---------------------------------------------------------------------------------------------
// Design depth and the done audit: the signature hook (design/scope.md), the measured difficulty curve
// (design/progression.md), the target match and the art trial's record (art/direction.md) and the fresh-context done
// audit (tech/verification.md).

/** A section's prose lines with real content: not blank, not a heading, not a TODO(pixelriver) hint. */
function filledLines(body: string, re: RegExp) {
  const sec = sectionOf(body, re);
  if (!sec) return null;
  return sec.lines.filter((l) => l.trim() && !HEADING_RE.test(l) && !/TODO\(pixelriver\)/.test(l));
}

/** Rows of a section's first table whose cells (after the first) are all filled: not empty, not "-", no TODO(pixelriver). */
function filledRows(body: string, re: RegExp) {
  const sec = sectionOf(body, re);
  if (!sec) return null;
  const table = firstTable(sec.lines);
  if (!table) return { rows: [], total: 0, header: [] };
  const rows = table.rows.filter((r) => !/TODO\(pixelriver\)/.test(r.cells.join('|')));
  const full = rows.filter((r) => r.cells.slice(1).every((c) => c.replace(/[-*_`\s]/g, '').length > 0));
  return { rows: full, total: rows.length, header: table.header };
}

function checkDesignDepth(pages: BundlePage[], { root, projectRoot, project, errors, warnings, done, ownRules, gate, stage }: { root: string; projectRoot: string | null; project: Record<string, unknown> | null; errors: Issue[]; warnings: Issue[]; done: boolean; ownRules: boolean; gate: boolean; stage: ReturnType<typeof projectStage> }) {
  const page = (p: string) => pages.find((x) => x.path === p && !x.error);
  // errors once the done-gate is enforced on a game whose design is PixelRiver's; warnings otherwise (onboarded)
  const sinkFor = () => (ownRules ? errors : warnings);
  const scope = page('design/scope.md');
  if (scope) {
    const hook = filledLines(scope.body, /^signature hook\b/i);
    if (!hook || !hook.length) {
      sinkFor().push({ path: scope.path, rule: 'signature-hook-missing', message: `No filled "## Signature hook" section: name the one thing that makes this more than the reference game it resembles, and the main mode (behind the big Play button) it lives in` });
    }
  }
  const progression = page('design/progression.md');
  if (progression && !proseLines(progression.body).some((l) => MINIMAL_RE.test(l))) {
    const waived = (filledLines(progression.body, /^difficulty curve\b/i) ?? []).some((l) => /^\s*(?:[-*+]\s+)?n\/a\s*:\s*\S/i.test(l));
    const curve = filledRows(progression.body, /^difficulty curve\b/i);
    if (!waived) {
      const measuredCol = curve ? curve.header.findIndex((h) => /measured|result|actual|outcome \(measured\)/.test(h)) : -1;
      const measured = curve && measuredCol >= 0 ? curve.rows.filter((r) => /\d/.test(r.cells[measuredCol] ?? '')) : [];
      if (curve && curve.total > 0 && measuredCol < 0) {
        if (gate) sinkFor().push({ path: progression.path, rule: 'difficulty-curve-missing', message: `The "## Difficulty curve" table has no Measured column (its header: ${curve.header.filter(Boolean).join(' | ').slice(0, 120)}): add "Measured" (or "Result") with each band's clumsy-bot outcome` });
      } else if (!curve || curve.total === 0) {
        sinkFor().push({ path: progression.path, rule: 'difficulty-curve-missing', message: `No filled "## Difficulty curve" table (Band | Target clumsy-bot outcome | Measured | Knobs): set the target per level band (early mostly cleared, middle 30-60% wins, late 10-30%; or time/score bands for endless play) and measure it with bot sweeps; "n/a: <reason>" when the game has no failure` });
      } else if (gate && measured.length < curve.total) {
        sinkFor().push({ path: progression.path, rule: 'difficulty-curve-missing', message: `Difficulty curve: ${curve.total - measured.length} of ${count(curve.total, 'band')} ${curve.total - measured.length === 1 ? 'has' : 'have'} no measured clumsy-bot result: run the sweeps (several seeds) and write the numbers` });
      }
    }
  }
  const art = page('art/direction.md');
  let frames: string[] = [];
  try {
    frames = readdirSync(path.join(root, 'art', 'targets')).filter((n) => /\.(png|jpe?g|webp|gif)$/i.test(n));
  } catch {
    frames = [];
  }
  // the target match: checked at Finishing, and (a warning) while building once the art is in (a visual aspect has
  // its source) or the wiki reads as done, so it never first shows up at the last step
  const aspects = project && typeof project.aspects === 'object' && project.aspects !== null && !Array.isArray(project.aspects) ? Object.entries(project.aspects) : [];
  const artIn = aspects.some(([a, rec]) => ASPECT_NAME_RE.test(a) && !audioKindOf(a) && typeof rec?.source === 'string' && rec.source && !AUDIO_SOURCE_RE.test(rec.source));
  // Game Targets whose check is complete: the Target match section then points to them
  let targetsChecked = false;
  if (art && frames.length && (gate || stage?.readsDone || artIn)) {
    // with Game Targets (a lock), the target checks replace the table: met once `pixelriver targets check` is complete
    const targets = projectRoot ? readTargets(projectRoot) : { ok: true, data: null };
    const match = filledRows(art.body, /^target match\b/i);
    if (!targets.ok || targets.data?.locks?.length) {
      const check = targets.ok ? checkTargets(targets.data) : null;
      targetsChecked = Boolean(check?.complete);
      if (!check?.complete) {
        const early = gate ? '' : ` (checked at Finishing; ${stage?.readsDone ? 'the wiki reads as done' : 'the art is in'})`;
        const left = check ? [check.unscored.length ? `${count(check.unscored.length, 'accepted target')} unscored` : '', check.openFindings.length ? `${count(check.openFindings.length, 'open finding')}` : '', check.unjudged?.length ? `hero techniques unjudged on ${check.unjudged.slice(0, 3).join(', ')}${check.unjudged.length > 3 ? ', …' : ''} (the next target check or a scene round that gives their statuses judges them)` : '', check.aim.set ? (check.aim.met ? '' : `${check.aim.failing.length} below the aim`) : 'no aim set'].filter(Boolean).join(', ') : 'the Game Targets file does not read';
        sinkFor().push({ path: art.path, rule: 'target-match-missing', message: `Game Targets are not checked yet (${left || 'not complete'}): run the target checks until pixelriver targets check is complete (a fresh scorer, pixelriver targets score), or record the decision at diminishing returns (pixelriver targets decide)${early}` });
      }
    } else if (!match || match.rows.length < 3) {
      const early = gate ? '' : ` (checked at Finishing; ${stage?.readsDone ? 'the wiki reads as done' : 'the art is in'}: compare a capture of the running game with each target frame now)`;
      sinkFor().push({ path: art.path, rule: 'target-match-missing', message: `No "## Target match" table with at least 3 filled rows (Axis | Gap | Game change) from a capture-vs-target sheet (pixelriver compare <capture> <target>) on the gradeable axes${early}` });
    }
  }
  // the template's own line left at Finishing: the art trial's always, the target match's where there is no target
  // frame or the Game Targets check is complete (otherwise target-match-missing reads the section)
  if (art && gate) {
    const records: ArtRecord[] = !frames.length || targetsChecked ? ['art trial', 'target match'] : ['art trial'];
    for (const record of records) {
      const r = artRecordState(art.body, record);
      if (r.state !== 'placeholder') continue;
      const exit = record === 'art trial'
        ? 'record each family\'s trial ("### <family>" with its "- accepted: <evidence>"), or write "n/a: <reason>" (art drawn in code: "n/a: drawn in code, no bulk spend; look judged in the critic round"; pixelriver-target-art references/art-trial.md)'
        : frames.length ? 'the Game Targets check is complete, so replace it with a link to it, /targets/game-targets.md' : 'art/targets/ holds no target frame, so write "n/a: no target frame"';
      sinkFor().push({ path: art.path, line: art.bodyLine + r.line, rule: 'art-record-placeholder', message: `"## ${record === 'art trial' ? 'Art trial' : 'Target match'}" still holds the template's placeholder line at Finishing: ${exit}` });
    }
  }
  // a wiki made before the audit existed, whose game.md said done before it, only gets warnings (`done` is off there)
  const gateSink = done ? errors : warnings;
  if (stage?.explicit === 'done' && stage?.project !== 'done') {
    gateSink.push({ path: 'game.md', rule: 'stage-mismatch', message: `game.md Current status says "Stage: done", but pixelriver/project.json stage is ${stage.project ? `"${stage.project}"` : 'not set'}: finish the done audit, then "pixelriver project set stage=done", or change game.md back to "Stage: finishing"` });
  } else if (stage?.project === 'done' && stage?.explicit !== 'done') {
    gateSink.push({ path: 'game.md', rule: 'stage-mismatch', message: `pixelriver/project.json stage is "done", but game.md Current status ${stage.gameMd === 'done' ? 'only reads as done (no "Stage: done" line)' : stage.gameMd ? `says ${stage.gameMd}` : 'does not say done'}: make its first line "Stage: done" with how to play` });
  }
  // free text that reads as done never turns the done-gate on: say how to set the stage on purpose. At Finishing it is an
  // error when pixelriver/project.json says finishing (unless game.md says "Stage: finishing"), so prose cannot claim done
  // while the done audit is skipped.
  if (stage?.readsDone && stage.project === 'finishing' && stage.explicit !== 'finishing') {
    gateSink.push({ path: 'game.md', rule: 'stage-unset', message: `${stage.gameMd === 'done' ? 'game.md Current status' : "plan.md's Current milestone"} reads as done, but the project is at ${stage.raw || 'finishing'}: run the done audit, then "pixelriver project set stage=done" (the done-gate then runs) and start Current status with "Stage: done"; or, if it is not done, start Current status with "Stage: finishing"` });
  } else if (stage?.readsDone && stage.explicit !== 'finishing') {
    warnings.push({ path: 'game.md', rule: 'stage-unset', message: 'game.md or plan.md reads as if the game is done, but the stage is not set: when it is, run "pixelriver project set stage=done" and start Current status with "Stage: done" (the done-gate, with the done audit, then applies)' });
  }
  if (stage?.unknown) {
    warnings.push({ path: 'game.md', rule: 'stage-unknown', message: `pixelriver/project.json stage is "${stage.unknown}", which lint does not know (${STAGES.join(', ')}): it counts as building; set it with "pixelriver project set stage=<stage>"` });
  }
  if (stage?.raw === 'done') {
    const verification = page('tech/verification.md');
    const result = verification ? lastAuditResult(verification.body) : null;
    if (result !== 'pass') {
      gateSink.push({
        path: 'tech/verification.md',
        rule: 'done-audit-missing',
        message: `The project says done, but the last "Result:" line of tech/verification.md "## Done audit" is ${result ? `"${result}"` : 'missing'}: a fresh-context audit (pixelriver-build references/done-audit.md) must end with "Result: pass"; run it, fix what it finds, then record it`,
      });
    } else {
      // a game whose input map binds a gamepad: the record says how the pad was tested, and the final note repeats it
      const controls = page('design/controls.md');
      const gamepad = auditRecord(verification!.body).gamepad;
      if (controls && mapsGamepad(controls.body) && !(gamepad && REAL_CONTROLLER_RE.test(gamepad))) {
        gateSink.push({
          path: 'tech/verification.md',
          rule: 'done-audit-gamepad',
          message: `design/controls.md maps a gamepad, but tech/verification.md "## Done audit" has ${gamepad ? `a Gamepad line that does not say whether a real controller was tested ("${gamepad.slice(0, 80)}")` : 'no Gamepad line'}: write it as tested, ${GAMEPAD_LINE_FORM} (pixelriver-build references/done-audit.md, Record); pixelriver wiki note final repeats it`,
        });
      }
      // game code that landed after the audit was never audited (done-audit-stale, a warning only)
      const stale = auditStale(verification!, { root, projectRoot });
      if (stale?.files.length) {
        const list = stale.files.slice(0, 5).join(', ');
        warnings.push({ path: 'tech/verification.md', rule: 'done-audit-stale', message: `${count(stale.files.length, 'game file')} changed after the commit the done audit covered (${stale.commit}): ${list}${stale.files.length > 5 ? `, … ${stale.files.length - 5} more` : ''}: the audit never saw them; re-run the audit's behaviour checks scoped to those changes (one auditor, pixelriver-build references/done-audit.md) and record "Audited commit: <sha>", or revert them (no new work after the audit starts)` });
      }
    }
  }
  // a pass written over an audit recorded with checks not reached (pixelriver critic record --audit): incomplete
  if (gate && projectRoot) {
    const verification = page('tech/verification.md');
    const result: unknown = verification ? lastAuditResult(verification.body) : null;
    const open = typeof result === 'string' && result.startsWith('pass') ? incompleteAudits(projectRoot) : [];
    for (const a of open) {
      gateSink.push({
        path: 'tech/verification.md',
        rule: 'done-audit-incomplete',
        message: `The done audit ends "Result: ${result}", but ${a.file} records it as incomplete: checks ${a.notReached.join(', ')} were not reached. A pass needs every check run: run them (one more auditor for those only, or their mechanical form yourself, past the budget too: pixelriver-build references/budget-mode.md), add a line per check to the audit's notes, and run pixelriver critic record --audit again; until then the last line is "Result: fail (checks not reached: ${a.notReached.join(', ')})"`,
      });
    }
    // a pass written over an auditor's fail that a later line of the lead's passed, recorded as standing
    for (const o of typeof result === 'string' && result.startsWith('pass') ? overriddenAudits(projectRoot) : []) {
      const lines = o.auditor && o.lead ? ` (the auditor's "${o.auditor}", then the lead's "${o.lead}")` : o.auditor ? ` ("${o.auditor}")` : '';
      const reaudit = `re-audit its fix with a fresh auditor (/pixelriver:done-audit with {"recheck": "<the fix>", "checks": [${o.id}], "round": <k>}), recorded with pixelriver critic record --audit --round <k> --checks ${o.id}`;
      const clear = o.id <= 8
        ? `A behaviour or security fail is a blocker: ${reaudit}`
        : `Name it on the Known gaps: line of this section ("Known gaps: check ${o.id}: <what the auditor found>"), or fix it and cite on your line a capture or run report made after the auditor stopped, then run pixelriver critic record --audit again (a 14 or 15 fail that blocks: ${reaudit})`;
      gateSink.push({
        path: 'tech/verification.md',
        rule: 'done-audit-overridden',
        message: `The done audit ends "Result: ${result}", but ${o.file} records an auditor's fail on check ${o.id} that ${o.lead ? 'a later line of the lead\'s passes' : 'no later line passes'}${lines}: it stands. ${clear} (pixelriver-build references/done-audit.md, Record)`,
      });
    }
  }
}

/** A done audit's record.json (pixelriver critic record --audit) as the done gate reads it. */
type AuditRecordFile = { file: string; at: number; checks: number[]; notReached: number[]; incomplete: boolean; overridden: Array<{ id: number; auditor: string | null; lead: string | null }>; failed: Array<{ id: number; auditor: string | null }> };

/** The done audits' records: .pixelriver/audit/record.json, and r<k>/record.json for re-audit k; unreadable ones skipped. */
function auditRecordFiles(projectRoot: string): AuditRecordFile[] {
  const dir = path.join(projectRoot, '.pixelriver', 'audit');
  let rounds: string[] = [];
  try {
    rounds = readdirSync(dir).filter((n) => /^r\d{1,3}$/.test(n));
  } catch {
    return [];
  }
  const ints = (v: unknown) => (Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n)) : []);
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const out: AuditRecordFile[] = [];
  for (const rel of ['record.json', ...rounds.map((r) => `${r}/record.json`)]) {
    let rec: unknown;
    try {
      rec = JSON.parse(readFileSync(path.join(dir, rel), 'utf8'));
    } catch {
      continue;
    }
    if (!isRecord(rec)) continue;
    const overridden = (Array.isArray(rec.overridden) ? rec.overridden : []).flatMap((o: unknown) => (isRecord(o) && Number.isInteger(o.id) ? [{ id: Number(o.id), auditor: text(o.auditor), lead: text(o.lead) }] : []));
    const failed = (Array.isArray(rec.failed) ? rec.failed : []).flatMap((o: unknown) => (isRecord(o) && Number.isInteger(o.id) ? [{ id: Number(o.id), auditor: text(o.auditor) }] : []));
    out.push({ file: `.pixelriver/audit/${rel}`, at: typeof rec.at === 'string' ? Date.parse(rec.at) : NaN, checks: ints(rec.checks), notReached: ints(rec.notReached), incomplete: rec.result === 'incomplete', overridden, failed });
  }
  return out;
}

/**
 * The done audits recorded as incomplete (pixelriver critic record --audit wrote `result: "incomplete"` and the checks
 * not reached into .pixelriver/audit/record.json, or r<k>/record.json for re-audit k): `{ file, notReached }` each.
 */
function incompleteAudits(projectRoot: string): Array<{ file: string; notReached: number[] }> {
  return auditRecordFiles(projectRoot).filter((r) => r.incomplete && r.notReached.length).map((r) => ({ file: r.file, notReached: r.notReached }));
}

/**
 * The auditors' fails a record lists as standing (pixelriver critic record --audit `overridden`: under a later pass of
 * the lead's; `failed`: under no later pass, lead null), less each one a later audit record cleared: a newer record (by
 * its time) that owed that check (`checks`), did not leave it not reached and lists it under neither (a re-audit whose
 * fresh auditor passed the fix, or the same audit recorded again once the gap was named or a newer capture cited; a
 * re-audit that failed it again lists it, so it stays).
 */
function overriddenAudits(projectRoot: string): Array<{ file: string; id: number; auditor: string | null; lead: string | null }> {
  const all = auditRecordFiles(projectRoot);
  const cleared = (r: AuditRecordFile, id: number) => all.some((x) => x !== r && x.at > r.at && x.checks.includes(id) && !x.notReached.includes(id) && !x.overridden.some((y) => y.id === id) && !x.failed.some((y) => y.id === id));
  const standing = (r: AuditRecordFile) => [...r.overridden, ...r.failed.map((f) => ({ ...f, lead: null }))];
  return all.flatMap((r) => standing(r).filter((o) => !cleared(r, o.id)).map((o) => ({ file: r.file, ...o })));
}

// ---------------------------------------------------------------------------------------------
// The Look breakdown (art/direction.md, pixelriver-target-art references/matching-the-look.md): per art aspect, what makes
// the target look that way, the methods weighed, the decision, the winner and what still differs.

/** The five lines of a `### <aspect>` entry. */
const LOOK_LABELS = Object.freeze(['Look', 'Methods', 'Decision', 'Winner', 'Still differs']);
/**
 * How an art family is made, in plain words (a seed list, never a closed one: any other words on a "Class:" line are
 * accepted). A target image does not decide the class: the user is told which one each family gets.
 */
export const ART_METHOD_CLASSES = Object.freeze(['reference only', 'drawn in code', 'imported model', 'rigged and animated model', 'textured production model']);
/** "- Class: …", "**Method class:** …", "Class — …" on its own line inside an entry. */
const METHOD_CLASS_LINE_RE = /^\s{0,3}(?:(?:[-*+]|\d+[.)])\s+)?(?:\*\*|__)?(?:method |art )?class(?:\*\*|__)?\s*(?::|[—–](?=\s))\s*(?:\*\*|__)?(.*)$/im;
/** An entry that makes 3D art: its name, Decision, Winner or recorded source names a 3D model, a provider or a rig. */
const THREE_D_RE = /\b3d\b|\b3-d\b|meshy|tripo|\.glb\b|\bgltf\b|\bblender\b|\brigg(?:ed|ing)\b|\bmesh(?:es)?\b/i;
/** Entry names that stay 2D in a 3D-engine game (the HUD, icons, title art, effects). */
const FLAT_ENTRY_RE = /\b(?:ui|hud|icons?|fonts?|logo|title|menus?|cards?|text|portraits?|backgrounds?|sky(?:box)?|vfx|particles?|effects?|decals?)\b/;
/**
 * One of the five lines: "- Look: …", "Look: …", "1. Look: …", "**Look:** …", "- **Decision** (decide): …",
 * "Winner — …".
 */
const LOOK_LINE_RE = /^\s{0,3}(?:(?:[-*+]|\d+[.)])\s+)?(?:\*\*|__)?(look|methods|decision|winner|still differs)(?:\*\*|__)?(?:\s*\([^)\n]*\))?(?:\*\*|__)?\s*(?::|[—–](?=\s))\s*(?:\*\*|__)?(.*)$/i;
/** A label after a sentence end inside another line's value, as in "- Decision: a bake-off. Winner: B." */
const MID_LOOK_RE = /([.!?])\s+(?:\*\*|__)?(look|methods|decision|winner|still differs)(?:\*\*|__)?(?:\s*\([^)\n]*\))?(?:\*\*|__)?\s*(?::|[—–](?=\s))\s*(?:\*\*|__)?/gi;
/** A value not known yet: "pending (art trial)", "not decided yet", "TBD", "?". */
const LOOK_PENDING_RE = /^(?:pending\b|not (?:decided|checked|known|filled|chosen|written) yet\b|tbd\b|todo\b|\?+$|[-–—.…]+$)/i;
/** The waiver of a game with no art aspects: "n/a: <reason>", "**n/a:** …", "N/A - …", "n/a (…)", "- n/a — …". */
const LOOK_WAIVED_RE = /^\s{0,3}(?:(?:[-*+]|\d+[.)])\s+)?(?:\*\*|__)?n\/a(?:\*\*|__)?\s*(?::|[-—–]|(?=\())\s*(?:\*\*|__)?\s*[^\s*_]/i;

/** The art/direction.md sections the template opens with a placeholder line, filled by a record later. */
export type ArtRecord = 'art trial' | 'target match';
/** The opening words of each placeholder line (templates/wiki/art/direction.md and the built-in copy). */
const ART_RECORD_PLACEHOLDERS: Readonly<Record<ArtRecord, string>> = Object.freeze({
  'art trial': 'Not run yet (keep this line until the first art trial',
  'target match': 'Not filled yet (Finishing 3; keep this line until then',
});

/**
 * What an art/direction.md record section holds: `missing` (no such section, or nothing in it), `placeholder` (only
 * the template's line), `waived` (an "n/a: <reason>" line; `reason` is the reason) or `filled`. `line` is the
 * heading's index in `body`. Lint (art-record-placeholder) and `pixelriver gates` read it.
 */
export function artRecordState(body: string, record: ArtRecord): { state: 'missing' | 'placeholder' | 'waived' | 'filled'; line: number; reason: string | null } {
  const sec = sectionOf(body, record === 'art trial' ? /^art trial\b/i : /^target match\b/i);
  const content = sec ? sec.lines.map((l) => l.trim()).filter(Boolean) : [];
  if (!sec || !content.length) return { state: 'missing', line: sec?.line ?? -1, reason: null };
  const na = content.find((l) => LOOK_WAIVED_RE.test(l));
  if (na) return { state: 'waived', line: sec.line, reason: na.replace(/^.*?n\/a(?:\*\*|__)?\s*[:\-—–]?\s*/i, '').replace(/[*_]/g, '').trim() };
  const start = ART_RECORD_PLACEHOLDERS[record];
  return { state: content.every((l) => l.replace(/^(?:[-*+]|\d+[.)])\s+/, '').startsWith(start)) ? 'placeholder' : 'filled', line: sec.line, reason: null };
}
/** An aspect whose name or recorded source is audio: it has no Look breakdown entry. */
const AUDIO_SOURCE_RE = /(?:^|[.-])(?:sfx|music|voice|tts|audio|sound|sounds)(?:[.-]|$)/i;
/** How the named lines are written: `as "- Look: …", "- Methods: …" lines`. */
const lookForm = (labels = LOOK_LABELS) => `as ${labels.map((l) => `"- ${l}: …"`).join(', ')} line${labels.length > 1 ? 's' : ''}`;
const slugOf = (s: unknown) => String(s).toLowerCase().replace(/[`*_]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

type LookEntry = { name: string, slug: string, line: number, level: number, values: Record<string, string>, text: string };

/**
 * The `### <aspect>` entries of a Look breakdown section: `[{ name, slug, line, level, values: { Look: '…', … } }]`.
 * Only headings at the first entry's level (or above) start an entry; a deeper heading is part of the current one. A
 * line's value goes on over wrapped lines, lazy continuation lines and sub-items indented under it.
 */
function lookEntries(sec: NonNullable<ReturnType<typeof sectionOf>>) {
  const entries: LookEntry[] = [];
  let level = 0;
  let cur: LookEntry | null = null;
  let label: string | null | undefined = null;
  let indent = 0;
  let gap = false;
  // a second label after a sentence end on the same line ("- Decision: a bake-off. Winner: B.") is its own line;
  // add runs only for a line of the current entry with its label set: both calls below come after the `if (!cur) return`,
  // the first right after LOOK_LINE_RE named one of LOOK_LABELS, the second after testing label
  const add = (text: string) => {
    let rest = String(text);
    for (;;) {
      MID_LOOK_RE.lastIndex = 0;
      const m = MID_LOOK_RE.exec(rest);
      const next = m ? LOOK_LABELS.find((l) => l.toLowerCase() === m[2].toLowerCase()) : null;
      if (!m || !next || next === label) break;
      cur!.values[label!] = `${cur!.values[label!] ?? ''} ${rest.slice(0, m.index + m[1].length)}`.trim();
      label = next;
      rest = rest.slice(m.index + m[0].length);
    }
    cur!.values[label!] = `${cur!.values[label!] ?? ''} ${rest}`.trim();
  };
  sec.lines.forEach((line, i) => {
    const h = HEADING_RE.exec(line);
    if (h && (!level || h[1].length <= level)) {
      level ||= h[1].length;
      cur = { name: h[2].replace(/[`*_]/g, '').trim(), slug: slugOf(h[2]), line: sec.line + 1 + i, level: h[1].length, values: {}, text: '' };
      entries.push(cur);
      label = null;
      return;
    }
    if (!cur) return;
    cur.text += `${line}\n`;
    if (h) {
      label = null; // a deeper heading: notes inside the current entry
      return;
    }
    const m = LOOK_LINE_RE.exec(line);
    if (m) {
      label = LOOK_LABELS.find((l) => l.toLowerCase() === m[1].toLowerCase());
      indent = /^\s*/.exec(line)![0].length;
      gap = false;
      add(m[2]);
      return;
    }
    if (!line.trim()) {
      gap = true;
      return;
    }
    const lead = /^\s*/.exec(line)![0].length;
    // indented under the line (a wrapped line, a sub-item), or a lazy continuation of its paragraph
    if (label && (lead > indent || (!gap && !LIST_ITEM_RE.test(line)))) add(line.replace(LIST_ITEM_RE, '').trim());
    else label = null;
    gap = false;
  });
  return entries;
}

/** The bakeoff.json files in a folder and up to `depth` folders below it (links are not followed). */
function bakeoffFiles(dir: string, depth: number): string[] {
  let list;
  try {
    list = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return list.flatMap((d) => (d.isFile() && d.name === 'bakeoff.json' ? [path.join(dir, d.name)] : d.isDirectory() && depth > 0 ? bakeoffFiles(path.join(dir, d.name), depth - 1) : []));
}

/** Aspects with an audio bake-off record: a `.pixelriver/bakeoffs/<aspect>/…/bakeoff.json` whose kind (or every candidate's) is audio. */
function audioBakeoffAspects(projectRoot: string | null) {
  const out = new Set<string>();
  if (!projectRoot) return out;
  const base = projectPaths(projectRoot).bakeoffsDir;
  let list;
  try {
    list = readdirSync(base, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const d of list) {
    if (!d.isDirectory() || !ASPECT_NAME_RE.test(d.name)) continue;
    const audio = bakeoffFiles(path.join(base, d.name), 3).some((file) => {
      try {
        const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        const kinds = Array.isArray(data?.candidates) ? data.candidates.map((c: unknown) => field(c, 'kind')) : [];
        return AUDIO_KINDS.includes(data?.kind) || (!data?.kind && kinds.length > 0 && kinds.every((k: unknown) => (AUDIO_KINDS as readonly unknown[]).includes(k)));
      } catch {
        return false;
      }
    });
    if (audio) out.add(d.name);
  }
  return out;
}

/**
 * look-breakdown-missing and look-breakdown-incomplete. While building (warnings): no `## Look breakdown` section, or a
 * visual `pixelriver/project.json` aspect with no `### <aspect>` (a decision is recorded after its breakdown). At Finishing
 * (errors where the done-gate rules are the game's own, else warnings): those, a section with no entry, and an entry
 * whose Look, Methods, Decision, Winner or Still differs is missing, empty or pending. "n/a: <reason>" in the section
 * (a game with no art aspects) waives it. Audio aspects (by name, recorded source or an audio bake-off) need no entry.
 */
function checkLookBreakdown(pages: BundlePage[], { projectRoot, project, errors, warnings, ownRules, gate, stage }: { projectRoot: string | null; project: Record<string, unknown> | null; errors: Issue[]; warnings: Issue[]; ownRules: boolean; gate: boolean; stage: ReturnType<typeof projectStage> }) {
  const art = pages.find((p) => p.path === 'art/direction.md' && !p.error);
  if (!art) return;
  const sink = gate && ownRules ? errors : warnings;
  const how = 'pixelriver-target-art references/matching-the-look.md';
  const waiver = 'a game with no art aspects: the line "n/a: <reason>" under the heading';
  const sec = sectionOf(art.body, /^look breakdown\b/i, { inline: true });
  if (!sec) {
    sink.push({ path: art.path, rule: 'look-breakdown-missing', message: `No "## Look breakdown" section: add it with one "### <aspect>" per art aspect, each with its five lines ${lookForm()}: what makes the target look that way, each method and why it can or cannot reach it, the decision (one clear fit, or a bake-off of the credible ones), the winner and what still differs (${how}); ${waiver}` });
    return;
  }
  const head = art.bodyLine + sec.line;
  const entries = lookEntries(sec);
  const hashes = '#'.repeat(entries[0]?.level ?? 3);
  const firstEntry = entries.length ? entries[0].line - sec.line - 1 : sec.lines.length;
  if (sec.lines.slice(0, firstEntry).some((l) => LOOK_WAIVED_RE.test(l) && !/TODO\(pixelriver\)/.test(l))) return;
  const audioBakeoffs = audioBakeoffAspects(projectRoot);
  const isAudio = (aspect: string) => Boolean(audioKindOf(aspect)) || audioBakeoffs.has(aspect);
  const aspects = project && typeof project.aspects === 'object' && project.aspects !== null && !Array.isArray(project.aspects)
    ? Object.entries(project.aspects).filter(([a, rec]) => ASPECT_NAME_RE.test(a) && rec !== null && !isAudio(a) && !AUDIO_SOURCE_RE.test(String(rec?.source ?? ''))).map(([a]) => a)
    : [];
  for (const aspect of aspects) {
    if (entries.some((e) => `-${e.slug}-`.includes(`-${aspect}-`))) continue;
    sink.push({ path: art.path, line: head, rule: 'look-breakdown-missing', message: `pixelriver/project.json aspects has "${aspect}", but "## Look breakdown" has no "${hashes} ${aspect}": add it with its five lines ${lookForm()} (${how}); an aspect decided before its breakdown gets the honest record (the method used and why), never new candidates` });
  }
  checkMethodClass(entries, { art, project, errors, warnings, ownRules, gate, stage, isAudio, hashes });
  // a label written inside another line (not after a sentence end, which counts): "put it on its own line"
  const inside = (e: LookEntry, l: string) => !(l in e.values) && new RegExp(`(?:^|[^\\w])(?:\\*\\*|__)?${l}(?:\\*\\*|__)?\\s*:`, 'i').test(e.text);
  if (!gate) {
    // while building, only an entry with none of the five lines (shared notes under a ### heading) and a label
    // hidden inside another line: each reads as missing at Finishing
    for (const e of entries) {
      if (isAudio(e.slug)) continue;
      if (!Object.keys(e.values).length && !/TODO\(pixelriver\)/.test(e.text) && !LOOK_LABELS.some((l) => inside(e, l))) {
        warnings.push({ path: art.path, line: art.bodyLine + e.line, rule: 'look-breakdown-incomplete', message: `Look breakdown "${hashes} ${e.name.slice(0, 60)}" has none of the five lines (${LOOK_LABELS.join(', ')}): every ${hashes} under Look breakdown is an aspect entry, so shared notes go above the first ${hashes} entry; an aspect entry gets its five lines ${lookForm()} (${how}); at Finishing this is an error` });
        continue;
      }
      const hidden = LOOK_LABELS.filter((l) => inside(e, l));
      if (hidden.length) warnings.push({ path: art.path, line: art.bodyLine + e.line, rule: 'look-breakdown-incomplete', message: `Look breakdown "${hashes} ${e.name.slice(0, 60)}": ${hidden.join(', ')} ${hidden.length > 1 ? 'are' : 'is'} written inside another line, so ${hidden.length > 1 ? 'they read' : 'it reads'} as missing: put ${hidden.length > 1 ? 'each' : 'it'} on its own line ${lookForm(hidden)}` });
    }
    return;
  }
  if (!entries.length) {
    sink.push({ path: art.path, line: head, rule: 'look-breakdown-missing', message: `"## Look breakdown" has no "### <aspect>" entry: add one per art aspect, each with its five lines ${lookForm()} (${how}); ${waiver}` });
    return;
  }
  for (const e of entries) {
    if (isAudio(e.slug)) continue;
    const open = LOOK_LABELS.filter((l) => {
      const v = String(e.values[l] ?? '').replace(/[*_]/g, '').trim();
      return !v || /TODO\(pixelriver\)/.test(v) || LOOK_PENDING_RE.test(v);
    });
    if (!open.length) continue;
    const none = Object.keys(e.values).length ? '' : `; every ${hashes} under Look breakdown is an aspect entry; put shared notes above the first one`;
    const hidden = open.filter((l) => inside(e, l));
    const own = hidden.length ? `; ${hidden.join(', ')} ${hidden.length > 1 ? 'are' : 'is'} written inside another line: put ${hidden.length > 1 ? 'each' : 'it'} on its own line` : '';
    sink.push({ path: art.path, line: art.bodyLine + e.line, rule: 'look-breakdown-incomplete', message: `Look breakdown "${hashes} ${e.name.slice(0, 60)}": ${open.join(', ')} ${open.length > 1 ? 'are' : 'is'} missing, empty or pending: fill ${open.length > 1 ? 'them' : 'it'} ${lookForm(open)} (Still differs from an in-game capture beside the target, and what was done; ${how})${none}${own}` });
  }
}

/**
 * The method class of a Look breakdown entry: its "Class:" line (any words; a seed class or the user's own), else a
 * seed class named in its Decision; null when it has none or it is pending.
 */
export function methodClassOf(entry: { text?: string, values?: Record<string, string> }) {
  const m = METHOD_CLASS_LINE_RE.exec(entry.text ?? '');
  const own = m ? m[1].replace(/[*_]/g, '').trim() : '';
  if (own && !/TODO\(pixelriver\)/.test(own) && !LOOK_PENDING_RE.test(own)) return own;
  const decision = String(entry.values?.Decision ?? '').toLowerCase();
  return ART_METHOD_CLASSES.find((c) => decision.includes(c)) ?? null;
}

/**
 * look-method-class-missing: a 3D family (its name, Decision, Winner or recorded source names a 3D model, a provider or
 * a rig; in a three or babylon game, every entry that is not UI, title art, a background or an effect) whose entry names
 * no method class. A warning while building; at Finishing an error where the done-gate rules are the game's own.
 */
function checkMethodClass(entries: LookEntry[], { art, project, errors, warnings, ownRules, gate, stage, isAudio, hashes }: { art: BundlePage; project: Record<string, unknown> | null; errors: Issue[]; warnings: Issue[]; ownRules: boolean; gate: boolean; stage: ReturnType<typeof projectStage>; isAudio: (aspect: string) => boolean; hashes: string }) {
  const sink = gate && ownRules ? errors : warnings;
  const engine3d = /^(?:three|babylon)/i.test(String(project?.engine ?? project?.stack ?? ''));
  const aspects = project && typeof project.aspects === 'object' && project.aspects !== null && !Array.isArray(project.aspects) ? project.aspects : {};
  for (const e of entries) {
    if (isAudio(e.slug) || /TODO\(pixelriver\)/.test(e.text)) continue;
    const source = String(field(field(aspects, e.slug), 'source') ?? '');
    const said = [e.name, e.values.Decision ?? '', e.values.Winner ?? '', source].join(' ');
    if (!THREE_D_RE.test(said) && !(engine3d && !FLAT_ENTRY_RE.test(e.slug.replace(/-/g, ' ')))) continue;
    if (methodClassOf(e)) continue;
    const tail = !gate ? '; at Finishing this is an error' : '';
    sink.push({ path: art.path, line: art.bodyLine + e.line, rule: 'look-method-class-missing', message: `Look breakdown "${hashes} ${e.name.slice(0, 60)}" is a 3D family with no method class: add the line "- Class: <${ART_METHOD_CLASSES.join(' | ')}, or your own words>" and tell the user which it is (a target image does not decide the method; pixelriver-target-art references/matching-the-look.md)${tail}` });
  }
}

// ---------------------------------------------------------------------------------------------
// Done consistency: what the plan, the checklists and game.md say agree with "done".

/** The checklists a done game has worked through: the plan, the polish plan, and the progression page's gameplay checklist. */
export const CHECKLIST_PAGES = Object.freeze([
  { path: 'plan.md', section: null },
  { path: 'polish/juice.md', section: null },
  { path: 'design/progression.md', section: /^gameplay checklist\b/i },
]);
export const CHECKBOX_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX~\-/])\]\s+(.*)$/;
/** Sections whose items were never promised: stretch goals, backlog, wishlist, ideas, later, out of scope. */
const NOT_PROMISED_RE = /\b(?:stretch|backlog|wish ?list|ideas|later|someday|nice to have|out of scope|future|parking lot)\b/i;
/** An open item marked as deliberately not done: "n/a: <reason>", "left open: <what was tried>", or a user-judgment task. */
export const OPEN_OK_RE = /\b(?:n\/a|left open)\s*:\s*\S.{2,}|\(user judgment\)/i;
/**
 * A citation in a ticked item: a file (a name with an extension), a scenario or its PASS, a state value
 * (`game.boss.phase = 2`), inline code (a command or a value), a measured number (`55%`, `8 of 10 seeds`, `60 fps`),
 * or script output (report.json, an exit code).
 */
const CITE_RES = [
  /\d/, // a measured number in any unit, a count, a range, a date, a seed
  /[\w*}\]>-]\.(?:png|jpe?g|webp|gif|webm|mp4|json|jsonl|txt|log|md|ts|tsx|js|mjs|wav|mp3|ogg|html|csv|glb|gltf)\b/i, // a file, a glob or brace pattern
  /[\w.*{}<>-]\/[\w.*{}<>-]/, // a path or a folder
  /`[^`]+`/, // a command, a state value
  /\b(?:scenarios?|playtest|pass(?:ed|es)?|fail(?:ed|s)?|report|output|captures?|screenshots?|logs?|bot|sweeps?|probe|tests?|seeds?|measured|compare|sheet)\b/i,
];

/** Does a ticked item cite something evidence-like (its "evidence:" part, else the item without its "accept:" part)? */
function citesEvidence(text: string) {
  const ev = /\bevidence\b/i.exec(text);
  if (ev) return CITE_RES.some((re) => re.test(text.slice(ev.index + ev[0].length)));
  // what follows the claim (after a dash: "— done: …", "— accept: … (3 rounds; …)") is read for evidence
  const sep = /\s[—–]\s|\s--?\s/.exec(text);
  if (sep) return CITE_RES.some((re) => re.test(text.slice(sep.index + sep[0].length)));
  // only the claim ("Add 3 holes"): its own numbers are no evidence
  return CITE_RES.slice(1).some((re) => re.test(text));
}

/** The checkbox items of a checklist page (in its section when it has one): `[{ line, ticked, text }]`, fences skipped. */
export function checklistItems(page: Pick<BundlePage, 'text'> & Partial<Pick<BundlePage, 'path'>>, section: RegExp | null) {
  const out: { line: number, ticked: boolean, text: string, milestone: number | null }[] = [];
  let fence: string | null = null;
  let inSection = section === null;
  let level = 0;
  let skipLevel = 0;
  let milestone: number | null = null;
  page.text.split('\n').forEach((line, i) => {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      return;
    }
    if (f) {
      fence = f[1];
      return;
    }
    const h = HEADING_RE.exec(line);
    if (h && section) {
      if (inSection && h[1].length <= level) inSection = false;
      if (!inSection && section.test(h[2])) [inSection, level] = [true, h[1].length];
      return;
    }
    if (h && !section) {
      const title = h[2].replace(/[*_`]/g, '').trim();
      const m = /^m(\d{1,2})\b/i.exec(title);
      // a heading that is just Finishing (a schedule allowed), at any level, ends the milestones: its tasks are not the
      // last M's (progress.mts reads the plan the same way); "#### Finishing touches" stays inside its milestone
      milestone = m ? Number(m[1]) : h[1].length <= 2 || FINISHING_HEAD_RE.test(title) ? null : milestone;
      // a stretch list, backlog or wishlist is not work the plan promised
      if (skipLevel && h[1].length <= skipLevel) skipLevel = 0;
      if (!skipLevel && !m && NOT_PROMISED_RE.test(h[2])) skipLevel = h[1].length;
      return;
    }
    if (!inSection || skipLevel) return;
    const m = CHECKBOX_RE.exec(line);
    if (!m || /TODO\(pixelriver\)/.test(line)) return;
    out.push({ line: i + 1, ticked: m[1] === 'x' || m[1] === 'X', text: m[2].trim(), milestone });
  });
  return out;
}

/** A plan heading that is the fixed Finishing section: "Finishing" or "Finishing (by 3:30)" (as progress.mts reads it). */
const FINISHING_HEAD_RE = /^finishing\s*(?:\([^)]*\))?\s*:?\s*$/i;

/** One bulk line for the items left open: "left open: past the time budget, see the final note", not a checkbox. */
const BULK_OPEN_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?left open(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*\S.{2,}/i;

/**
 * The file lines (1-based) a bulk "left open: <reason>" line covers: its section (from the heading above it to the next
 * heading of the same or a higher level), the whole page when it sits under the page title or above every heading.
 * Only under a time budget (pixelriver/project.json budget.hours), and only a line whose reason names the budget ("past the
 * time budget", "out of time"): without a budget each open item gives its own reason (`pixelriver wiki tick <page> --gap
 * "<reason>" --all-open` writes them all at once).
 */
export function bulkOpenCover(page: Pick<BundlePage, 'text'>, { budgetSet = false }: { budgetSet?: boolean } = {}): (line: number) => boolean {
  if (!budgetSet) return () => false;
  const lines = fenceBlanked(page.text);
  const spans: [number, number][] = [];
  const heads: { i: number, level: number }[] = [];
  lines.forEach((l, i) => {
    const h = HEADING_RE.exec(l);
    if (h) heads.push({ i, level: h[1].length });
  });
  lines.forEach((l, i) => {
    if (!BULK_OPEN_RE.test(l) || CHECKBOX_RE.test(l) || /TODO\(pixelriver\)/.test(l) || !citesBudget(l)) return;
    const above = heads.filter((h) => h.i < i).at(-1);
    if (!above || above.level === 1) {
      spans.push([0, lines.length]);
      return;
    }
    const end = heads.find((h) => h.i > above.i && h.level <= above.level)?.i ?? lines.length;
    spans.push([above.i, end]);
  });
  return (line: number) => spans.some(([a, b]) => line - 1 > a && line - 1 < b);
}

/** The milestone numbers a text names (M3, "milestone 3"). */
const milestonesIn = (text: unknown) => [...String(text).matchAll(/\bM(\d{1,2})\b|\bmilestone\s+(\d{1,2})\b/gi)].map((m) => Number(m[1] ?? m[2]));

/**
 * Done consistency (a game must not pass "done" with its polish and gameplay-checklist items unticked or its
 * ticks uncited):
 *   - checklist-open: an unticked item on plan.md, polish/juice.md or the progression page's `## Gameplay checklist`,
 *     unless it says "n/a: <reason>" or "left open: <what was tried>" (or is a "(user judgment)" task): a warning, an
 *     error once the project says done;
 *   - tick-uncited: a ticked item there that cites nothing (a file, a scenario, a state value, inline code, a measured
 *     number or script output): a warning while building, an error at Finishing;
 *   - status-stale: plan.md's Current milestone says done while game.md's Current status does not, or game.md names an
 *     earlier milestone than plan.md (unless it says "Stage: finishing" or "Stage: done"): a warning while building, an
 *     error at Finishing.
 */
function checkDoneConsistency(pages: BundlePage[], { errors, warnings, done, gate, stage, budget }: { errors: Issue[]; warnings: Issue[]; done: boolean; gate: boolean; stage: ReturnType<typeof projectStage>; budget: ReturnType<typeof budgetReport> }) {
  const page = (p: string) => pages.find((x) => x.path === p && !x.error);
  const atDone = done && stage?.raw === 'done';
  const current = milestonesIn(planCurrentFirst(pages)?.first ?? '')[0] ?? null;
  for (const { path: p, section } of CHECKLIST_PAGES) {
    const pg = page(p);
    if (!pg) continue;
    const items = checklistItems(pg, section);
    // under a time budget, one "left open: <why, naming the budget>" line covers the items of its section (or page) not reached
    const covered = bulkOpenCover(pg, { budgetSet: Boolean(budget?.set) });
    const open = items.filter((it) => !it.ticked && !OPEN_OK_RE.test(it.text) && !covered(it.line));
    if (open.length && !gate) {
      // while building only the current milestone's tasks are due; later milestones and the polish lists wait
      const due = p === 'plan.md' && current !== null ? open.filter((it) => it.milestone === current) : [];
      if (due.length) {
        warnings.push({ path: p, line: due[0].line, rule: 'checklist-open', message: `${count(due.length, 'unticked task')} in the current milestone M${current} (first: "${cut(due[0].text, 80)}"): tick each with its evidence when it is done, before the milestone closes` });
      }
    } else if (open.length) {
      (atDone ? errors : warnings).push({
        path: p,
        line: open[0].line,
        rule: 'checklist-open',
        message: `${count(open.length, 'unticked item')}${section ? ' in ## Gameplay checklist' : ''} (first: "${cut(open[0].text, 80)}"): tick each with its evidence, or mark it "n/a: <reason>" or "left open: <what was tried>" (and list it in the final report)${budget?.set ? '; under the time budget, one line "left open: past the time budget, see the final note" covers the items not reached in its section (the whole page when it sits under the title)' : ''}${atDone ? '; the project says done' : ''}`,
      });
    }
    const uncited = items.filter((it) => it.ticked && !OPEN_OK_RE.test(it.text) && !citesEvidence(it.text));
    if (uncited.length) {
      (done ? errors : warnings).push({
        path: p,
        line: uncited[0].line,
        rule: 'tick-uncited',
        message: `${count(uncited.length, 'ticked item')} ${uncited.length === 1 ? 'cites' : 'cite'} no evidence (first: "${cut(uncited[0].text, 80)}"): add " — evidence: <screenshot path, scenario PASS, state value or script output>"${done ? ' (Finishing: required)' : ''}`,
      });
    }
  }
  const plan = page('plan.md');
  const game = page('game.md');
  if (!plan || !game) return;
  const cur = planCurrentFirst(pages);
  if (!cur) return;
  const currentLines = cur.lines;
  const mdStage = gameMdStage(pages);
  const md = mdStage.explicit ?? mdStage.text;
  const first = cur.first;
  const planDone = planSaysDone(pages);
  const sink = done ? errors : warnings;
  if (planDone && md !== 'done' && mdStage.explicit !== 'finishing') {
    sink.push({ path: 'game.md', rule: 'status-stale', message: `plan.md's Current milestone says done ("${cut(first, 80)}"), but game.md Current status ${md ? `says ${md}` : 'does not say done'}: update game.md (first line "Stage: done" with how to play) or plan.md` });
    return;
  }
  const planM = milestonesIn(currentLines.join(' '));
  const gameSec = (sectionOf(game.body, /^current status\b/i, { inline: true })?.lines ?? []).filter((l) => !/TODO\(pixelriver\)/.test(l)).join(' ');
  const gameM = milestonesIn(gameSec);
  // an explicit "Stage: finishing" or "Stage: done" is current, whatever milestone it names ("M1-M4 content is
  // in" while plan.md's current milestone is the Finishing one, M5)
  if (planM.length && gameM.length && Math.max(...gameM) < planM[0] && md !== 'done' && md !== 'finishing') {
    sink.push({ path: 'game.md', rule: 'status-stale', message: `game.md Current status names M${Math.max(...gameM)}, but plan.md's Current milestone is M${planM[0]}: update Current status at every milestone end (what is playable now, how to start it)` });
  }
}

/** The pages a final report lives on: an agent's own placeholder left there at Finishing is an unfinished report. */
const REPORT_PAGES = Object.freeze(['game.md', 'plan.md', 'design/scope.md']);
/** `END_TIME_TBD`, `__PLAYER_NAME__` (capitals only: `__Winner__` is bold text). */
const PLACEHOLDER_CAPS_RE = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_(?:TBD|TBC|TODO|FIXME)\b|(?<![\w])__[A-Z][A-Z0-9_]+__(?![\w])/;
/** TBD, TBC, FIXME on their own, and lorem ipsum. */
const PLACEHOLDER_WORD_RE = /\b(?:TBD|TBC|FIXME)\b|\blorem ipsum\b/i;

/**
 * placeholder-left: at Finishing, an agent's own placeholder token (END_TIME_TBD, TBD, __NAME__, lorem ipsum) on
 * game.md, plan.md or design/scope.md, outside code and `## Open questions`. An error once the done-gate is enforced,
 * else a warning; nothing while building.
 */
function checkPlaceholders(pages: BundlePage[], { errors, warnings, done, gate }: { errors: Issue[]; warnings: Issue[]; done: boolean; gate: boolean }) {
  if (!gate) return;
  const sink = done ? errors : warnings;
  for (const rel of REPORT_PAGES) {
    const page = pages.find((p) => p.path === rel && !p.error);
    if (!page) continue;
    const hits: { line: number, token: string }[] = [];
    let skipLevel = 0;
    proseLines(page.body).forEach((l, i) => {
      const h = HEADING_RE.exec(l);
      if (h) {
        if (skipLevel && h[1].length <= skipLevel) skipLevel = 0;
        if (!skipLevel && /^open questions\b/i.test(h[2])) skipLevel = h[1].length;
        return;
      }
      if (skipLevel || /TODO\(pixelriver\)/.test(l)) return;
      const m = PLACEHOLDER_CAPS_RE.exec(l) ?? PLACEHOLDER_WORD_RE.exec(l);
      if (m) hits.push({ line: page.bodyLine + i, token: m[0] });
    });
    if (!hits.length) continue;
    sink.push({
      path: rel,
      line: hits[0].line,
      rule: 'placeholder-left',
      message: `placeholder "${hits[0].token}" left at Finishing${hits.length > 1 ? ` (${hits.length} on this page)` : ''}: fill it or remove it (the build time, what is in and the spend: "pixelriver wiki note final" writes them from the records)`,
    });
  }
}

/** The stub line `pixelriver init` writes into pixelriver/sources/brief.md until the first request is pasted. */
export const BRIEF_STUB_MARK = '(paste the first request here, word for word)';
export const BRIEF_FILE = 'pixelriver/sources/brief.md';

/** brief-unfilled (a warning at Finishing): pixelriver/sources/brief.md still holds the stub, so the done audit has no verbatim request. */
function checkBrief(projectRoot: string | null, { warnings, gate }: { warnings: Issue[]; gate: boolean }) {
  if (!gate || !projectRoot) return;
  let text;
  try {
    text = readFileSync(path.join(projectRoot, ...BRIEF_FILE.split('/')), 'utf8');
  } catch {
    return;
  }
  if (!text.includes(BRIEF_STUB_MARK)) return;
  warnings.push({ path: BRIEF_FILE, rule: 'brief-unfilled', message: `${BRIEF_FILE} still holds the stub: paste the first request and every later request word for word (the done audit reads the request from it)` });
}

/** The value of the last line that starts with "Result:" in the `## Done audit` section (lower case), or null. */
function lastAuditResult(body: string) {
  return auditRecord(body).result;
}

/** "Audited commit: 1a2b3c4" (also "Commit: <sha>", "Audit commit", "Commit audited") in the Done audit section. */
const AUDITED_COMMIT_RE = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:audited\s+commit|audit\s+commit|commit\s+audited|commit)\b\s*(?:\([^)]*\))?\s*[:=—–-]+\s*([0-9a-f]{7,40})\b/i;

/** The done audit record's gamepad line: "Gamepad: emulated standard pad (…); real controller: not tested". */
const GAMEPAD_LINE_RE = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\*\*|__)?gamepad(?:\*\*|__)?\s*[:—–]\s*(?:\*\*|__)?\s*(\S.*)$/i;
/** A gamepad line that says whether a real controller was tested ("real controller: not tested", "…: tested (device:…)"). */
const REAL_CONTROLLER_RE = /\breal controller\s*:\s*(?:not tested|tested\b)/i;
/** The words of the gamepad line references/done-audit.md asks for. */
const GAMEPAD_LINE_FORM = '"Gamepad: emulated standard pad (behaviour script, pad-menu-* scenarios); real controller: not tested", or "real controller: tested (device:<what was pressed>)" only when that device evidence exists';

/** An input map cell that binds nothing: n/a and its kin, a dash, or nothing. */
const NO_BINDING_RE = /^(?:(?:n\s*\/\s*a|na|none|not supported|unsupported)\b|[-–—]*$)/i;

/**
 * Whether design/controls.md's "## Input map" maps a gamepad: a Gamepad (Pad, Controller) column with a binding in some
 * row (not n/a, none, a dash or empty; a TODO(pixelriver) row left out).
 */
export function mapsGamepad(controlsBody: string): boolean {
  const sec = sectionOf(controlsBody, /^input map\b/i, { inline: true });
  if (!sec) return false;
  // the gamepad column of the table being read: null before its header, -1 for a table without one
  let col: number | null = null;
  for (const raw of sec.lines) {
    if (!raw.trim().startsWith('|')) {
      col = null;
      continue;
    }
    const cells = tableCells(raw).map((c) => c.replace(/[*_`]/g, '').trim());
    if (isSeparatorRow(cells)) continue;
    if (col === null) {
      col = cells.findIndex((c) => /^(?:gamepads?|pads?|controllers?)\b/i.test(c));
      continue;
    }
    if (col < 0 || /TODO\(pixelriver\)/.test(raw)) continue;
    const v = cells[col] ?? '';
    if (v && !NO_BINDING_RE.test(v)) return true;
  }
  return false;
}

/**
 * The `## Done audit` record: the last overall "Result:" (`result`, lower case, or null), the body line index of that
 * line (`index`, -1 when none), the last "Audited commit: <sha>" line's sha (`commit`, or null) and the last
 * "Gamepad: …" line's text after the label (`gamepad`, or null).
 */
export function auditRecord(body: string): { result: string | null; index: number; commit: string | null; gamepad: string | null } {
  // an HTML comment is no record
  const lines = fenceBlanked(String(body).replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' ')));
  let result: string | null = null;
  let index = -1;
  let commit: string | null = null;
  let gamepad: string | null = null;
  let inAudit = false;
  let level = 0;
  lines.forEach((raw, i) => {
    const h = HEADING_RE.exec(raw);
    if (h) {
      if (inAudit && h[1].length <= level) inAudit = false;
      if (!inAudit && /^done audit\b/i.test(h[2])) [inAudit, level] = [true, h[1].length];
      return;
    }
    if (!inAudit || /^\s*not run yet\b/i.test(raw) || /^(?: {4,}|\t)/.test(raw)) return; // indented code is no record
    const l = raw.replace(/[`*_]/g, '').replace(/[\u2600-\u27BF\u2B00-\u2BFF\u{1F000}-\u{1FAFF}\uFE0F]/gu, ' ');
    const c = AUDITED_COMMIT_RE.exec(l);
    if (c) commit = c[1].toLowerCase();
    // the text as written ("pad-menu-* scenarios" keeps its star)
    const g = GAMEPAD_LINE_RE.exec(raw);
    if (g) gamepad = g[1].trim();
    // a line that opens with the overall result ("Result: pass", "- Overall result — FAIL", "Result (re-audit): fail");
    // a check's own result ("Check 2 result: pass") or a quoted one ("> Result: pass") is not the audit's
    const m = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:overall\s+|final\s+)?result\b\s*(?:\([^)]*\))?\s*(?:[:=—–-]+|\bis\b)\s*(pass(?:ed)?|fail(?:ed)?)\b(.*)$/i.exec(l);
    if (!m) return;
    const word = /^pass/i.test(m[1]) ? 'pass' : 'fail';
    result = word === 'pass' && /^\s*(?:\(?\s*)?(?:with|except)\b/i.test(m[2]) ? 'pass with exceptions' : word;
    index = i;
  });
  return { result, index, commit, gamepad };
}

/**
 * done-audit-stale (a warning once the project says done): game files (src/, public/, index.html) changed after the
 * commit the done audit covered: its "Audited commit: <sha>" line, else the commit that wrote its last "Result:" line
 * (git blame). Null when there is no git, the audit did not pass, or its result line is not committed yet. Read-only
 * git calls (shell: false, git found outside the project, a reduced environment, 5 s each).
 * @param page tech/verification.md
 */
function auditStale(page: BundlePage, { root, projectRoot }: { root: string; projectRoot: string | null }): { commit: string; files: string[] } | null {
  if (!projectRoot) return null;
  const rec = auditRecord(page.body);
  if (rec.result !== 'pass' || rec.index < 0) return null;
  let commit = rec.commit;
  if (!commit) {
    const file = path.relative(projectRoot, path.join(root, page.path)).split(path.sep).join('/');
    const line = page.bodyLine + rec.index;
    const blame = gitCall(projectRoot, ['blame', '--porcelain', '-L', `${line},${line}`, '--', file]);
    if (blame === null) return null;
    commit = /^([0-9a-f]{40})\s/.exec(blame)?.[1] ?? null;
    if (!commit || /^0+$/.test(commit)) return null; // not committed yet: the audit is still being recorded
  }
  const files = changedSince(projectRoot, commit, GAME_COVERS);
  return files === null ? null : { commit: commit.slice(0, 7).toLowerCase(), files };
}

/** The commit the last done audit covered: its last "Audited commit: <sha>" (or "Commit: <sha>") line, or null. */
export function lastAuditCommit(body: string) {
  return auditRecord(body).commit;
}

/**
 * asset-prompt-scratch (a warning): an assets/ page whose "Prompt or recipe" is only a link or path into `.pixelriver/`. That
 * folder is git-ignored, so a fresh clone has no such file and the prompt is lost: copy the text onto the page (bake-off
 * decisions write it in a fenced block).
 */
function checkAssetPrompt(page: BundlePage, warnings: Issue[]) {
  if (!page.path.startsWith(`${ASSET_DIR}/`) || /(?:^|\/)(?:index|_template)\.md$/.test(page.path)) return;
  const lines = String(page.body).split('\n');
  let start = -1;
  let level = 0;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const h = HEADING_RE.exec(lines[i]);
    if (!h) continue;
    if (start >= 0 && h[1].length <= level) {
      end = i;
      break;
    }
    if (start < 0 && /^prompt or recipe\b|^prompts?\b/i.test(h[2])) [start, level] = [i, h[1].length];
  }
  if (start < 0) return;
  const sec = lines.slice(start + 1, end);
  if (sec.some((l) => /^\s*(`{3,}|~{3,})/.test(l))) return; // the text is on the page
  const text = sec.filter((l) => !/TODO\(pixelriver\)/.test(l)).join('\n');
  const SCRATCH = /(?:^|[\s(`'"[/\\])\.pixelriver[\\/]/;
  if (!SCRATCH.test(text)) return;
  // what is left once the links, code spans and paths into .pixelriver/ are taken out
  const rest = text
    .replace(/!?\[[^\]]*\]\([^)]*\.pixelriver\/[^)]*\)/g, '')
    .replace(/`[^`]*\.pixelriver\/[^`]*`/g, '')
    .replace(/\S*\.pixelriver[\\/]\S*/g, '')
    .replace(/\b(?:prompt|recipe|see|in|the|record|draft|file|sidecar|meta|images?-meta|json)\b/gi, '');
  if ((rest.match(/[a-z]/gi) ?? []).length >= 40) return;
  warnings.push({
    path: page.path,
    line: page.bodyLine + start,
    rule: 'asset-prompt-scratch',
    message: '"Prompt or recipe" only points into .pixelriver/, which is git-ignored (a fresh clone has no such file): copy the prompt or recipe text onto this page (a fenced block) so the asset can be regenerated',
  });
}

/** A managed block's markers (a bake-off's, `pixelriver wiki sync`'s): `<!-- pixelriver:<name>:start -->` … `<!-- pixelriver:<name>:end -->`. */
const MANAGED_START_RE = /<!-- pixelriver:([a-z0-9:-]+):start -->/g;
const lineAt = (text: string, index: number) => text.slice(0, index).split('\n').length;

/** The managed blocks of a text, each from its start marker to the end of its end marker: `[{ name, at, to }]`. */
export function managedSpansOf(text: string) {
  const spans: { name: string, at: number, to: number }[] = [];
  for (const m of String(text).matchAll(MANAGED_START_RE)) {
    const end = `<!-- pixelriver:${m[1]}:end -->`;
    const e = text.indexOf(end, m.index + m[0].length);
    if (e >= 0) spans.push({ name: m[1], at: m.index, to: e + end.length });
  }
  return spans;
}

/**
 * managed-block-nested (a warning): a managed block inside another one's markers. The next rewrite of the outer
 * block deletes it and the next sync adds it again, so sync never settles; `pixelriver wiki sync` moves it out.
 */
function checkManagedBlocks(page: BundlePage, warnings: Issue[]) {
  if (!page.text.includes('<!-- pixelriver:')) return;
  const spans = managedSpansOf(page.text);
  for (const inner of spans) {
    const outer = spans.find((s) => s !== inner && s.at < inner.at && s.to >= inner.to);
    if (!outer) continue;
    warnings.push({
      path: page.path,
      line: lineAt(page.text, inner.at),
      rule: 'managed-block-nested',
      message: `the managed block <!-- pixelriver:${inner.name}:start --> sits inside <!-- pixelriver:${outer.name}:start -->: the next rewrite of the outer block deletes it; run "pixelriver wiki sync" (it moves the block out), or move it below <!-- pixelriver:${outer.name}:end -->`,
    });
  }
}

const BAKEOFF_BLOCK_START = '<!-- pixelriver:bakeoff:start -->';
const BAKEOFF_BLOCK_END = '<!-- pixelriver:bakeoff:end -->';
/** What a bake-off block says when no provenance record links its winner's files (services/asset-page.mts). */
const NO_RECORD_LINE_RE = /^\s*-\s+(No provenance record for these files|Made in code \(no provenance record\))/m;

/** Does the page hold a prompt or recipe outside every managed block: a "Prompt or recipe" (or "Recipe") section with a fenced block or a real sentence? */
function recipeOutsideBlocks(body: string) {
  let text = String(body);
  for (const s of managedSpansOf(text).sort((a, b) => b.at - a.at)) text = text.slice(0, s.at) + text.slice(s.to);
  const lines = text.split('\n');
  const blanked = fenceBlanked(text);
  let start = -1;
  let level = 0;
  let end = lines.length;
  for (let i = 0; i < blanked.length; i++) {
    const h = HEADING_RE.exec(blanked[i]);
    if (!h) continue;
    if (start >= 0 && h[1].length <= level) {
      end = i;
      break;
    }
    if (start < 0 && /^(?:prompt or recipe|recipe|prompts?)\b/i.test(h[2].replace(/[*_`]/g, '').trim())) [start, level] = [i, h[1].length];
  }
  if (start < 0) return false;
  const sec = lines.slice(start + 1, end).filter((l) => !/TODO\(pixelriver\)/.test(l));
  if (sec.some((l) => /^\s*(`{3,}|~{3,})/.test(l))) return true;
  return (sec.join(' ').match(/[a-z]/gi) ?? []).length >= 30;
}

/**
 * bakeoff-record-missing: at Finishing, a bake-off block still holding its "No provenance record for these files"
 * or "Made in code (no provenance record)" line: nothing links the winner's files to what ships, so the asset cannot be
 * made again. An error where the done-gate rules are errors (a record gap, a warning, from a budget's Finishing time); a
 * prompt or recipe section outside the managed blocks (the candidate files are gone, or nothing ships as a file) clears it.
 */
function checkBakeoffRecords(page: BundlePage, sink: Issue[]) {
  if (!page.path.startsWith(`${ASSET_DIR}/`)) return;
  const body = page.body;
  const at = body.indexOf(BAKEOFF_BLOCK_START);
  const to = at >= 0 ? body.indexOf(BAKEOFF_BLOCK_END, at) : -1;
  if (at < 0 || to < 0) return;
  const m = NO_RECORD_LINE_RE.exec(body.slice(at, to));
  if (!m || recipeOutsideBlocks(body)) return;
  sink.push({
    path: page.path,
    line: page.bodyLine + lineAt(body, at + m.index) - 1,
    rule: 'bakeoff-record-missing',
    message: `the bake-off block still says "${m[1]}": no provenance record links the winner's files to what ships, and text written inside the block is lost at the next sync. Record them: a candidate made in code or by hand with pixelriver provenance add <file> --source <capability> --how "<recipe>", each shipped copy with pixelriver provenance derive <candidate> <shipped file>, then pixelriver wiki sync; when the candidate files are gone or nothing ships as a file, write the recipe under "## Prompt or recipe" outside the block`,
  });
}

/**
 * The Final note's Build time line: a list item ("- **Build time:** …") or a labelled paragraph ("**Build time:** …",
 * "Build time: …"; prose that only mentions the build time is none). Group 1, its indent and bullet, is kept on a rewrite.
 */
export const BUILD_TIME_LINE_RE = /^(\s*(?:[-*+]\s+(?=(?:\*\*|__)?build time\b)|(?=(?:\*\*|__)?build time\s*(?:\*\*|__)?\s*:)))(?:\*\*|__)?build time\b/i;

/**
 * final-note-stale (a warning): game.md's Final note gives the build time to another time than budget.doneAt (a note
 * drafted before stage=done, or a reopen): `pixelriver wiki note final --refresh-time` rewrites only that line.
 */
function checkFinalNote(pages: BundlePage[], project: Record<string, unknown> | null, warnings: Issue[]) {
  const doneAt = field(field(project, 'budget'), 'doneAt');
  const game = pages.find((p) => p.path === 'game.md' && !p.error);
  if (!game || typeof doneAt !== 'string' || !Number.isFinite(Date.parse(doneAt))) return;
  const sec = sectionOf(game.body, /^final note\b/i, { inline: true });
  const i = sec ? sec.lines.findIndex((l) => BUILD_TIME_LINE_RE.test(l)) : -1;
  if (i < 0) return;
  // the time it runs to, also when it is on the line the item wraps onto
  const next = sec!.lines[i + 1] ?? '';
  const text = /\bto\s+\d{4}-/.test(sec!.lines[i]) || !next.trim() || LIST_ITEM_RE.test(next) || HEADING_RE.test(next) ? sec!.lines[i] : `${sec!.lines[i]} ${next}`;
  const m = /\bto\s+(\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d))/.exec(text);
  if (!m || !Number.isFinite(Date.parse(m[1])) || Math.abs(Date.parse(m[1]) - Date.parse(doneAt)) <= 60_000) return;
  warnings.push({
    path: 'game.md',
    line: game.bodyLine + sec!.line + 1 + i,
    rule: 'final-note-stale',
    message: `the Final note's build time runs to ${m[1]}, but the clock stopped at ${doneAt} (budget.doneAt): "pixelriver wiki note final --refresh-time" rewrites that line from the records and keeps the rest of the note`,
  });
}

export const ASSET_DIR = 'assets';
const ASPECT_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const listOf = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : []);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text of the asset pages that can name a file: lower case, forward slashes, TODO(pixelriver) hint lines left out. */
function assetPagesText(pages: BundlePage[]) {
  return pages
    .map((p) => p.text.split('\n').filter((l) => !/TODO\(pixelriver\)/.test(l)).join('\n'))
    .join('\n')
    .replace(/\\/g, '/')
    .toLowerCase();
}

/** A path pattern with {a,b} alternations expanded (nested and several groups; at most `limit` results). */
export function expandBraces(pattern: string, limit = 1024): string[] {
  const m = /\{([^{}]*)\}/.exec(pattern);
  if (!m) return [pattern];
  const out: string[] = [];
  for (const alt of m[1].split(',')) {
    for (const e of expandBraces(pattern.slice(0, m.index) + alt + pattern.slice(m.index + m[0].length), limit)) {
      if (!out.includes(e)) out.push(e);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** File ranges an asset page writes: `sky-2.png` … `sky-5.png`, `sky-2.png to sky-5.png`, `h2..h6.png`, `f01..f12.webp`. */
const RANGE_PAIR_RE = /([\w./@-]*?)(\d+)(\.[a-z][a-z0-9]{0,7})`?\s*(?:…|\.{2,3}|–|—|-|to|through|thru)\s*`?([\w./@-]*?)(\d+)(\.[a-z][a-z0-9]{0,7})(?![\w])/g;
const RANGE_DOTS_RE = /[\w./@-]*\d+\.\.[^\s`'"(),;/]*?\d+\.[a-z][a-z0-9]{0,7}/g;
let expandedFor: string | null = null;
let expandedText = '';
/**
 * The files the ranges of an asset page's text write out: `sky-2.png` … `sky-5.png` gives sky-2.png to sky-5.png,
 * `h2..h6.png` h2.png to h6.png (each with the path written before it).
 */
export function assetRangeNames(text: string): string[] {
  const extra: string[] = [];
  const add = (head: string, from: number, to: number, width: number, ext: string) => {
    if (!(to > from) || to - from > 200) return;
    for (let i = from; i <= to; i++) extra.push(`${head}${String(i).padStart(width, '0')}${ext}`);
  };
  for (const m of text.matchAll(RANGE_PAIR_RE)) {
    const [, head1, a, ext1, head2, b, ext2] = m;
    if (ext1 !== ext2 || !(head1 === head2 || head1.endsWith(`/${head2}`) || (head2 === '' && /[^\d]$/.test(head1)))) continue;
    add(head1, Number(a), Number(b), a.length > 1 && a.startsWith('0') ? a.length : 0, ext1);
  }
  for (const m of text.matchAll(RANGE_DOTS_RE)) for (const file of rangeFiles(m[0]) ?? []) extra.push(file);
  return extra;
}

/**
 * The asset pages' text with placeholders that hold spaces (`<card id>`) read as `*` and file ranges written out, so a
 * page that lists `sky-2.png` … `sky-5.png` names sky-3.png and sky-4.png too.
 */
function expandAssetText(text: string) {
  if (expandedFor === text) return expandedText;
  const extra = assetRangeNames(text);
  expandedText = `${text.replace(/<[^<>/\n]{1,40}>/g, '*')}${extra.length ? `\n${extra.join('\n')}` : ''}`;
  expandedFor = text;
  return expandedText;
}

/**
 * Does the asset pages' text name this project file: its full path, its file name as a word, its folder as
 * `<folder>/` or `<folder>/*`, or a glob (`public/sfx/*.mp3`, `**`) that matches it?
 */
export function assetCovered(text: string, asset: string) {
  const a = asset.toLowerCase();
  if (text.includes(a)) return true;
  text = expandAssetText(text);
  const base = path.posix.basename(a);
  const dir = path.posix.dirname(a);
  const edge = '[\\s`\'"(\\[|,;:*)\\]]';
  if (new RegExp(`(^|[\\s\`'"(\\[|/])${escapeRe(base)}($|${edge}|\\.(?![a-z0-9]))`).test(text)) return true;
  if (dir !== '.' && new RegExp(`(^|[\\s\`'"(\\[|])${escapeRe(dir)}/($|[\\s\`'")\\]|,;*])`).test(text)) return true;
  // globs, brace alternations ({a,b}, nested, several) and <placeholder> segments, as the pixelriver-wiki skill allows. A
  // pattern without a folder (`act<1-3>-portrait.webp`) matches the file name when the file's folder is named too
  // and the pattern has a name part of its own (`*.png` alone names no file).
  const dirNamed = dir !== '.' && text.includes(`${dir}/`);
  for (const m of text.matchAll(/[\w./@{},<>*-]*[*{<][\w./@{},<>*-]*/g)) {
    const token = m[0];
    if (!token.includes('/') && !token.includes('.')) continue;
    // a run of stars is one `**` (each star would add a quantifier side by side, and the match could backtrack a long time)
    for (const glob of expandBraces(token.replace(/<[^<>/]*>/g, '*').replace(/\*{2,}/g, '**'))) {
      const re = new RegExp(`^${glob.split('**').map((part: string) => part.split('*').map(escapeRe).join('[^/]*')).join('.*')}$`);
      if (re.test(a)) return true;
      if (dirNamed && !glob.includes('/') && glob.replace(/\.[a-z0-9]+$/, '').replace(/[*{},]/g, '').length >= 3 && re.test(base)) return true;
    }
  }
  return false;
}

/** Formats one asset may ship in side by side (audio for browsers, images in several encodings). */
const ALT_EXTENSIONS = Object.freeze(['ogg', 'mp3', 'wav', 'm4a', 'webm', 'opus', 'png', 'webp', 'jpg', 'jpeg', 'avif']);

/** Is an aspect covered: the page named after it (or after it without a kind word), a page whose frontmatter names it, or one that names it in its text? */
export function aspectCovered(assetPages: BundlePage[], aspect: string) {
  const rel = `${ASSET_DIR}/${aspect}.md`;
  const named = new RegExp(`(?<![\\w-])${escapeRe(aspect)}(?![\\w-])`, 'i');
  // a page named after the aspect without a kind word ("prism-model" on assets/prism.md, "vegetation-models" on
  // assets/vegetation.md) covers it too
  const short = aspect.replace(/-(?:models?|meshes|mesh|sets?|art|sprites?|sheets?|textures?|images?|tracks?|files?|assets?|pack|kit|3d|2d)$/, '');
  return assetPages.some((p) => p.path === rel || (short !== aspect && p.path === `${ASSET_DIR}/${short}.md`) || listOf(p.data?.aspect).includes(aspect) || listOf(p.data?.aspects).includes(aspect) || (!/(?:^|\/)index\.md$/.test(p.path) && named.test(p.body ?? '')));
}

/**
 * The shipped files with a provenance record (under public/ or src/assets/, still in the project) that no asset page
 * names, by folder: Map folder → files (project-relative, posix).
 */
export function uncoveredShipped(projectRoot: string, assetPages: BundlePage[], records: Array<Record<string, any>>) {
  const text = assetPagesText(assetPages);
  const families: Map<string, string[]> = new Map();
  const seen = new Set();
  for (const rec of records ?? []) {
    const asset = typeof rec?.asset === 'string' ? rec.asset.replace(/\\/g, '/').replace(/^\.\//, '') : '';
    if (!asset || seen.has(asset) || asset.split('/').includes('..') || !isUnderDirs(asset, SHIPPED_SOURCE_DIRS)) continue;
    seen.add(asset);
    if (!existsSync(path.join(projectRoot, ...asset.split('/')))) continue;
    if (assetCovered(text, asset)) continue;
    // the same asset in another format next to it ("<name>.ogg + .mp3") counts as named
    const stem = asset.replace(/\.[a-z0-9]+$/i, '');
    if (ALT_EXTENSIONS.some((ext) => `${stem}.${ext}` !== asset && assetCovered(text, `${stem}.${ext}`))) continue;
    const dir = path.posix.dirname(asset);
    if (!families.has(dir)) families.set(dir, []);
    families.get(dir)!.push(asset);
  }
  return families;
}

/**
 * The aspects pixelriver/project.json lists (valid names only; a null entry, which `pixelriver project set aspects.<a>=null` wrote
 * before it removed the key, lists nothing).
 */
export function projectAspects(project: Record<string, unknown> | null) {
  return project && typeof project.aspects === 'object' && project.aspects !== null && !Array.isArray(project.aspects)
    ? Object.keys(project.aspects).filter((a) => ASPECT_NAME_RE.test(a) && field(project.aspects, a) !== null)
    : [];
}

/**
 * asset-page-missing: every `pixelriver/project.json aspects` entry needs `assets/<aspect>.md` (or an assets page whose
 * frontmatter `aspect`/`aspects` names it), and every shipped generated or downloaded file (a provenance record for a
 * file under public/ or src/assets/ that exists) must be named on some assets page; one issue per folder of files
 * that none names. Warnings while building, errors at Finishing (`done`).
 */
function checkAssetPages({ projectRoot, project, pages, sink, done, records: given }: { projectRoot: string; project: Record<string, unknown> | null; pages: BundlePage[]; sink: Issue[]; done: boolean; records: ReturnType<typeof readAllAssetMeta> }) {
  const assetPages = pages.filter((p) => p.path.startsWith(`${ASSET_DIR}/`));
  const when = done ? ' (Finishing: required before done)' : '';
  for (const aspect of projectAspects(project)) {
    if (aspectCovered(assetPages, aspect)) continue;
    const rel = `${ASSET_DIR}/${aspect}.md`;
    sink.push({
      path: rel,
      rule: 'asset-page-missing',
      message: `pixelriver/project.json aspects lists "${aspect}", but no assets/ page covers it${when}: a decided bake-off writes ${rel} (pixelriver bakeoff pick); otherwise "pixelriver wiki sync" writes it from the records for you to finish (or pixelriver wiki new ${rel} --type Asset --title "<name>"), or name the aspect on the page that covers it ("aspect: ${aspect}" in its frontmatter)`,
    });
  }
  let records = Array.isArray(given) ? given : [];
  if (!Array.isArray(given)) {
    try {
      records = readAllAssetMeta(projectRoot);
    } catch {
      records = [];
    }
  }
  for (const [dir, files] of uncoveredShipped(projectRoot, assetPages, records)) {
    const names = files.map((f) => path.posix.basename(f));
    sink.push({
      path: `${ASSET_DIR}/`,
      rule: 'asset-page-missing',
      message: `${count(files.length, 'shipped file')} in ${dir}/ ${files.length === 1 ? 'has' : 'have'} a provenance record but no assets/ page names ${files.length === 1 ? 'it' : 'them'} (${names.slice(0, 4).join(', ')}${names.length > 4 ? `, … ${names.length - 4} more` : ''})${when}: "pixelriver wiki sync" lists ${files.length === 1 ? 'it' : 'them'} on an assets/<family>.md page from ${files.length === 1 ? 'its record' : 'their records'} (Files, Source, Prompt or recipe, License); then fill its Integration`,
    });
  }
}

// ---------------------------------------------------------------------------------------------
// Evidence integrity: ticked items cite files that exist; page timestamps are not invented.

/** Pages whose ticked items are evidence claims: the plan, the polish pages, the progression checklist. */
const EVIDENCE_PAGE_RE = /^(?:plan\.md|polish\/[^/]+\.md|design\/progression\.md)$/;
const TICKED_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[[xX]\]\s+(.*)$/;
/** A relative file path with at least one folder and an extension that starts with a letter (`src/a.ts`, `.pixelriver/x/y.png`). */
export const PATH_TOKEN_RE = /(?<=^|[\s(`'"[])((?:\.{1,2}\/)?(?:[\w.@-]+\/)+[\w@-][\w.@-]*\.[A-Za-z][A-Za-z0-9]{0,7})(?=$|[\s)`'",;:\]])/g;

/** The files a range shorthand names: `shots/h2..h6.png` is h2.png … h6.png (at most 100), else null. */
export function rangeFiles(rel: string) {
  const m = /^(.*?)(\d+)\.\.([^/.\d]*)(\d+)(\.[a-z0-9]+)$/i.exec(rel);
  if (!m) return null;
  const [, head, a, again, b, ext] = m;
  const from = Number(a);
  const to = Number(b);
  if (!(to > from) || to - from > 100 || (again && !head.endsWith(again))) return null;
  const width = a.length > 1 && a.startsWith('0') ? a.length : 0;
  return Array.from({ length: to - from + 1 }, (_, i) => `${head}${String(from + i).padStart(width, '0')}${ext}`);
}

/** Files a capture can be: a still image or a clip. */
const CAPTURE_FILE_RE = /\.(?:png|jpe?g|webp|gif|webm|mp4)$/i;

/**
 * A committed picture of the game a ticked item can cite (a showcase shot, a docs screenshot): an image outside the
 * game's own files (src/, public/: art, not a picture of it), the wiki (target frames) and the scratch folders.
 */
function isGamePicture(rel: string): boolean {
  return /\.(?:png|jpe?g|webp|gif)$/i.test(rel) && !/^(?:src|public|pixelriver|\.pixelriver|dist|node_modules)\//.test(rel);
}

/** The last commit that touched `paths` (project-relative): its short sha and time (ms), or null (no git, never committed). */
function lastCommitOf(projectRoot: string | null, paths: readonly string[]): { sha: string; at: number } | null {
  const out = gitCall(projectRoot, ['log', '-1', '--format=%H %ct', '--', ...paths]);
  const m = /^([0-9a-f]{40,64}) (\d+)/i.exec(out?.trim() ?? '');
  return m ? { sha: m[1].slice(0, 7), at: Number(m[2]) * 1000 } : null;
}

/** The game's last commit (short sha, time in ms) and the time of its first one (`firstAt`: before it, no game existed). */
type GameCommit = { sha: string; at: number; firstAt: number };

/** One evidence-picture-stale issue per picture (by its path) and the ticked items citing it, across a lint's pages. */
type PicturesSeen = Map<string, { issue: Issue | null; cites: string[]; base: string }>;

/** The last commit that changed the game (src/, public/, index.html: GAME_COVERS that exist), with its first one's time; or null. */
export function lastGameCommit(projectRoot: string | null): GameCommit | null {
  if (!projectRoot) return null;
  const present = GAME_COVERS.filter((p) => existsSync(path.join(projectRoot, ...p.split('/'))));
  const last = present.length ? lastCommitOf(projectRoot, present) : null;
  if (!last) return null;
  const times = (gitCall(projectRoot, ['log', '--format=%ct', '--', ...present]) ?? '').split(/\s+/).filter(Boolean).map(Number).filter(Number.isFinite);
  return { ...last, firstAt: times.length ? Math.min(...times) * 1000 : last.at };
}

/**
 * evidence-picture-stale (at Finishing a warning, at stage done an error): a ticked item cites a committed picture of
 * the game (isGamePicture) whose last commit is older than the last commit that changed the game, so the picture shows
 * an older build (a showcase shot taken before the art that followed). One issue per picture, at its first citation,
 * naming every ticked item that cites it (`seen`, shared by the lint's pages). A picture last committed before the
 * game's first commit is a reference the user brought (reference.png), not a picture of the build: skipped. A picture
 * cited only by items marked "(as of <sha>)" is historical evidence: only a warning, tagged `historical` (pixelriver
 * audit ready leaves it out); once an item that is not marked cites it too, wherever that item comes, the issue is the
 * current build's (its severity, untagged). `gameCommit` reads the game's commits once per lint.
 */
function checkPictureFreshness(page: { path: string }, pictures: Array<{ rel: string; line: number; historical: boolean }>, { projectRoot, sink, warnings, gameCommit, seen }: { projectRoot: string | null; sink: Issue[]; warnings: Issue[]; gameCommit: (() => GameCommit | null) | null; seen: PicturesSeen }) {
  const game = gameCommit ? gameCommit() : null;
  if (!game) return;
  const HISTORY = '; the item is marked "(as of <sha>)", so it is history, not the current build: a warning';
  const write = (known: { issue: Issue; cites: string[]; base: string }) => {
    const cited = known.cites.length > 1 ? ` (cited by ${known.cites.length} ticked items: ${known.cites.slice(0, 6).join(', ')}${known.cites.length > 6 ? ', …' : ''})` : '';
    known.issue.message = `${known.base}${known.issue.historical ? HISTORY : ''}${cited}`;
  };
  for (const p of pictures) {
    const cite = `${page.path}:${p.line}`;
    const known = seen.get(p.rel);
    if (known) {
      const { issue } = known;
      if (!issue) continue;
      known.cites.push(cite);
      if (issue.historical && !p.historical) {
        // a current citation of a picture so far cited only as history: the issue is the current build's, at that item
        const at = warnings.indexOf(issue);
        if (at >= 0) warnings.splice(at, 1);
        delete issue.historical;
        issue.path = page.path;
        issue.line = p.line;
        sink.push(issue);
      }
      write({ issue, cites: known.cites, base: known.base });
      continue;
    }
    const shot = lastCommitOf(projectRoot, [p.rel]);
    if (!shot || shot.at >= game.at || shot.at < game.firstAt) {
      seen.set(p.rel, { issue: null, cites: [cite], base: '' });
      continue;
    }
    const base = `Ticked item cites ${p.rel.slice(0, 160)}, a picture committed in ${shot.sha} (${shortTime(shot.at)}), but the game changed after it (the last change to src/, public/ or index.html: ${game.sha}, ${shortTime(game.at)}), so it shows an older build: take it again on the current build, look at it, commit it and tick the item again`;
    const issue: Issue = { path: page.path, line: p.line, rule: 'evidence-picture-stale', message: base, ...(p.historical ? { historical: true } : {}) };
    (p.historical ? warnings : sink).push(issue);
    seen.set(p.rel, { issue, cites: [cite], base });
    write({ issue, cites: [cite], base });
  }
}

/**
 * Evidence on the evidence pages (plan, polish, progression): each ticked item's cited paths exist and its typed
 * references (`scenario:`, `capture:`, `unit:` …) resolve (evidence-missing, `sink`). A reference whose newer result
 * undercuts it, a cited `.pixelriver/scenarios/latest/` shot whose scenario now fails, and (at Finishing) captures
 * older than the shipped art are evidence-stale warnings. On other pages an unresolved reference is a warning. Nothing under a missing `.pixelriver/` is checked (a fresh clone).
 *
 * evidence-missing (a warning while building, an error at Finishing): a ticked item on an evidence page cites a file
 * path, after its "evidence:" when it has one, that exists neither in the project, nor in the wiki, nor next to the
 * page, or exists only under another spelling (exactPath: `src/player.ts` for src/Player.ts is found on Windows and
 * macOS and missing on Linux). Paths under dist/ and node_modules/ are not checked, nor paths whose top folder is not in this checkout at all
 * (a fresh clone has no `.pixelriver/` or other git-ignored capture folder).
 */
function checkEvidence(page: BundlePage, { root, projectRoot, sink, done, warnings = [], evidence = null, gate = false, artIn = null, pictureSink = null, gameCommit = null, picturesSeen = null }: {
  root: string; projectRoot: string; sink: Issue[]; done: boolean; warnings?: Issue[];
  evidence?: ReturnType<typeof evidenceIndex> | null; gate?: boolean; artIn?: number | null;
  pictureSink?: Issue[] | null; gameCommit?: (() => GameCommit | null) | null; picturesSeen?: PicturesSeen | null;
}) {
  if (!EVIDENCE_PAGE_RE.test(page.path)) {
    checkPageRefs(page, { evidence, warnings });
    return;
  }
  // a cited path is looked up, with its exact spelling, in the project, in the wiki and next to the page
  const listings = new Map([[projectRoot, new Map()], [root, new Map()]]);
  const pageDir = path.posix.dirname(page.path).split('/').filter((p) => p !== '.');
  const placesOf = (cited: string) => {
    const rel = path.posix.normalize(cited).replace(/\/+$/, '');
    const places = [[projectRoot, rel], [root, rel]];
    const abs = path.resolve(root, ...pageDir, ...rel.split('/'));
    for (const base of [root, projectRoot]) {
      const within = path.relative(base, abs);
      if (!within || within === '..' || within.startsWith(`..${path.sep}`) || path.isAbsolute(within)) continue;
      places.push([base, within.split(path.sep).join('/')]);
      break;
    }
    return places.filter(([, p]) => p && p !== '.' && p !== '..' && !p.startsWith('../'));
  };
  /** The file a cited path names (`abs`), or its on-disk spelling when only the case differs (`spelled`). */
  const lookup = (cited: string) => {
    let spelled: string | null = null;
    for (const [base, rel] of placesOf(cited)) {
      const r = exactPath(base, rel, listings.get(base));
      if (r.ok) return { abs: path.join(base, ...rel.split('/')), spelled: null };
      spelled ??= r.spelled;
    }
    return { abs: null, spelled };
  };
  const topExists = new Map<string, boolean>();
  const hasTop = (top: string) => {
    if (!topExists.has(top)) {
      const r = lookup(top);
      topExists.set(top, Boolean(r.abs || r.spelled));
    }
    return topExists.get(top);
  };
  const old = new Map<string, number>(); // cited captures (under .pixelriver/: not the wiki's own target frames) made before the shipped art
  // committed pictures of the game a ticked item cites (a showcase shot): checked against the game's last commit below
  const pictures: Array<{ rel: string; line: number; historical: boolean }> = [];
  const tooOld = (file: string, at: number) => {
    if (gate && artIn !== null && file.startsWith('.pixelriver/') && CAPTURE_FILE_RE.test(file) && Number.isFinite(at) && at < artIn) old.set(file, at);
  };
  const mtime = (abs: string) => {
    try {
      return statSync(abs).mtimeMs;
    } catch {
      return NaN;
    }
  };
  let fence: string | null = null;
  page.text.split('\n').forEach((line, i) => {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      return;
    }
    if (f) {
      fence = f[1];
      return;
    }
    const m = TICKED_RE.exec(line);
    if (!m) return;
    // the evidence part of the item (after "evidence:") when it has one, else the whole item; its freshness stamp
    // ("(as of <sha>; covers: <files> #<digest>)") names covered files, not cited ones
    const ev = /\bevidence\b(?:\*\*|__)?\s*:/i.exec(m[1]);
    const cited = (ev ? m[1].slice(ev.index + ev[0].length) : m[1]).replace(STAMP_RE, ' ');
    const fresh = freshnessOf(projectRoot, m[1]);
    if (fresh?.historical) {
      warnings.push({ path: page.path, line: i + 1, rule: 'evidence-historical', message: `Ticked item's evidence is from ${fresh.commit}, and what it covers changed since (${fresh.covers.slice(0, 5).join(', ')}${fresh.covers.length > 5 ? ', …' : ''}): it is true of that build, not of today's; re-run the check and tick it again (pixelriver wiki tick ${page.path} "<item>" --evidence <ref> --covers <files>)` });
    }
    const seen = new Set();
    for (const t of cited.matchAll(PATH_TOKEN_RE)) {
      const rel = t[1].replace(/^\.\//, '');
      if (seen.has(rel)) continue;
      seen.add(rel);
      const top = rel.split('/')[0];
      if (top === 'dist' || top === 'node_modules' || top === '..' || !hasTop(top)) continue;
      const { abs, spelled } = lookup(rel);
      if (abs) {
        tooOld(rel, mtime(abs));
        if (pictureSink && isGamePicture(rel)) pictures.push({ rel, line: i + 1, historical: STAMP_RE.test(m[1]) });
        const latest = `${SCENARIO_RUNS_DIR.split(path.sep).join('/')}/${LATEST_DIR}/`;
        if (rel.startsWith(latest) && evidence) {
          const entry = latestEntryFor(evidence.latest(), path.posix.basename(rel));
          if (entry && entry.status !== 'pass') {
            warnings.push({ path: page.path, line: i + 1, rule: 'evidence-stale', message: `Ticked item cites ${rel.slice(0, 160)}, but scenario "${entry.name}" now fails there (its newest run, ${entry.run ?? 'latest'}): fix the game and re-run it, or untick the item` });
          }
        }
        continue;
      }
      const range = rangeFiles(rel);
      if (range && range.every((r) => lookup(r).abs)) continue;
      sink.push({
        path: page.path,
        line: i + 1,
        rule: 'evidence-missing',
        message: spelled
          ? `Ticked item cites ${rel.slice(0, 160)}, but the file is spelled ${spelled.slice(0, 160)} on disk (a case-sensitive file system does not find it): cite it as it is spelled${done ? ' (Finishing: required before done)' : ''}`
          : `Ticked item cites ${rel.slice(0, 160)}, which does not exist in the project or the wiki: re-run the check and cite the file it wrote (and open it), or untick the item${done ? ' (Finishing: required before done)' : ''}`,
      });
    }
    // the kinds that read .pixelriver/ (runs, captures, device records) are not checked in a fresh clone; unit:, browser:,
    // boot: and owner: live in git and are
    const scratch = Boolean(evidence?.hasScratch());
    for (const ref of refsIn(cited)) {
      if (seen.has(ref.raw)) continue;
      seen.add(ref.raw);
      if (!evidence || (kindOf(ref.kind)?.scratch && !scratch)) continue;
      const r = resolveRef(evidence, ref);
      if (!r.ok) {
        sink.push({ path: page.path, line: i + 1, rule: 'evidence-missing', message: `Ticked item cites ${ref.raw.slice(0, 120)}: ${r.reason}; or untick the item${done ? ' (Finishing: required before done)' : ''}` });
        continue;
      }
      if (r.stale) warnings.push({ path: page.path, line: i + 1, rule: 'evidence-stale', message: `Ticked item cites ${ref.raw.slice(0, 120)}, but ${r.stale}: fix the game and re-run it, or untick the item` });
      tooOld(r.file, r.at);
    }
  });
  if (pictureSink && pictures.length) checkPictureFreshness(page, pictures, { projectRoot, sink: pictureSink, warnings, gameCommit, seen: picturesSeen ?? new Map() });
  if (old.size) {
    // old gets an entry only while artIn is not null
    const list = [...old].sort((a, b) => a[1] - b[1]);
    warnings.push({
      path: page.path,
      rule: 'evidence-stale',
      message: `${count(list.length, 'cited capture')} ${list.length === 1 ? 'predates' : 'predate'} the shipped art (${shortTime(artIn!)}, the first generated shipped file), so ${list.length === 1 ? 'it' : 'they'} may show placeholder art${list.length === 1 ? '' : '; oldest'}: ${list.slice(0, 5).map(([f, at]) => `${f.slice(0, 100)} (${shortTime(at)})`).join(', ')}: open each, and for a visible effect capture the final build again and cite that (scenario:<name> and capture:<name> always cite the newest)`,
    });
  }
}

// ---------------------------------------------------------------------------------------------
// Evidence freshness: a tick, a critic round and the done audit say which commit they judged and which files they
// cover. Once those files change, the evidence is historical: still true of the build it judged, not of today's.

/** The game files a critic round or the done audit covers (the whole game): a change to one after it is not covered. */
export const GAME_COVERS = Object.freeze(['src', 'public', 'index.html']);

/** Project folder (with no `.git` of its own) → does a repository further up track it; asked once per process. */
const trackedProjects = new Map();

/**
 * Is the project in a git repository: `.git` at its root, or a repository further up whose HEAD commit holds the
 * project folder (a game in a subfolder of a larger repository). A repository above that has nothing committed in the
 * folder (a dotfiles repository in the home folder) does not count. The answer for a folder is kept for the process.
 */
function inRepository(projectRoot: string, git: string) {
  const root = path.resolve(projectRoot);
  if (existsSync(path.join(root, '.git'))) return true;
  if (trackedProjects.has(root)) return trackedProjects.get(root);
  let dir = root;
  for (;;) {
    const up = path.dirname(dir);
    if (up === dir) return false;
    dir = up;
    if (existsSync(path.join(dir, '.git'))) break;
  }
  // HEAD's tree of this folder: one object lookup, however long the history is
  const r = gitSync(git, root, ['rev-parse', '--verify', '--quiet', 'HEAD:./']);
  const tracked = !r.error && r.status === 0 && /^[0-9a-f]{40,64}$/i.test(r.stdout.trim());
  trackedProjects.set(root, tracked);
  return tracked;
}

/**
 * A read-only git call in the project (git-exec.mts gitSync: gitArgv with the repository's own content filters
 * switched off, shell: false, git found outside the project, a reduced environment, no optional locks, 5 s unless
 * `timeout` says otherwise): its stdout, or null with no git, no repository holding the project (inRepository),
 * filters that could not be listed or switched off, or a failed call.
 */
export function gitCall(projectRoot: string | null, args: string[], opts: { timeout?: number; maxBuffer?: number } = {}): string | null {
  if (!projectRoot) return null;
  const git = findGit(projectRoot);
  if (!git || !inRepository(projectRoot, git)) return null;
  const filters = repositoryFiltersOf(projectRoot, git);
  if (filters === null) return null;
  const r = gitSync(git, projectRoot, args, { ...opts, filters });
  return r.error || r.status !== 0 ? null : r.stdout;
}

/** The project's HEAD commit (40 hex characters), or null with no git, no commit or no repository holding the project. */
export function headCommit(projectRoot: string | null) {
  const out = gitCall(projectRoot, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  const sha = out?.trim();
  return sha && /^[0-9a-f]{40}$/i.test(sha) ? sha.toLowerCase() : null;
}

/**
 * The files under `paths` (project-relative) that differ from `commit` now: committed since, changed in the working
 * tree, or new and not ignored. Null when git cannot answer (no git, an unknown commit).
 */
export function changedSince(projectRoot: string | null, commit: string, paths: readonly string[] = GAME_COVERS): string[] | null {
  if (!commit || !/^[0-9a-f]{7,40}$/i.test(commit)) return null;
  const known = gitCall(projectRoot, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]);
  if (!known) return null;
  // gitCall answers null for a null root: known proves projectRoot is set
  const present = paths.filter((p) => existsSync(path.join(projectRoot!, ...p.split('/'))));
  if (!present.length) return [];
  // --relative: project-relative names also when the repository's top is above the project
  const diff = gitCall(projectRoot, ['diff', '--name-only', '--relative', known.trim(), '--', ...present]);
  if (diff === null) return null;
  const added = gitCall(projectRoot, ['ls-files', '--others', '--exclude-standard', '--', ...present]) ?? '';
  return [...new Set([...diff.split(/\r?\n/), ...added.split(/\r?\n/)].map((f) => f.trim()).filter(Boolean))];
}

/**
 * The build a measurement ran on, for its report: HEAD's commit and whether the game's files (GAME_COVERS) had changes
 * not in it (`dirty`; null when git cannot say). A report of a dirty tree is of no commit: it proves the audited commit
 * only when nothing was uncommitted.
 */
export function gameState(projectRoot: string): { commit: string | null; dirty: boolean | null } {
  const commit = headCommit(projectRoot);
  const changed = commit ? changedSince(projectRoot, commit) : null;
  return { commit, dirty: changed === null ? null : changed.length > 0 };
}

/** Where `pixelriver critic record` keeps a critic round's record, and the packet the round rated. */
const criticFile = (projectRoot: string, round: number, name: string) => path.join(projectRoot, '.pixelriver', 'critic', `r${round}`, name);

/**
 * The commit a critic round rated: its "Rated commit: <sha>" line on polish/juice.md, else the commit `pixelriver critic
 * record` stored (.pixelriver/critic/r<n>/record.json), else the packet's (packet.json git.commit). Null when none says.
 * @param round a criticLog round
 */
function criticRoundCommit(projectRoot: string | null, round: { n: number; commit?: string | null }) {
  if (round?.commit) return round.commit;
  if (!projectRoot) return null;
  for (const [name, pick] of [['record.json', (d: unknown) => field(d, 'commit')], ['packet.json', (d: unknown) => field(field(d, 'git'), 'commit')]] as const) {
    try {
      const v = pick(JSON.parse(readFileSync(criticFile(projectRoot, round.n, name), 'utf8')));
      if (typeof v === 'string' && /^[0-9a-f]{7,40}$/i.test(v)) return v.toLowerCase();
    } catch {
      // no record: the next source
    }
  }
  return null;
}

type HistoricalEvidence = {
  ticks: Array<{ page: string; line: number; claim: string; commit: string; covers: string[] }>;
  critic: { round: number; commit: string; files: string[] } | null; audit: { commit: string; files: string[] } | null;
};

/**
 * Historical evidence for `pixelriver status`: ticked items on the evidence pages whose covered files changed since their tick,
 * the last critic round when game files changed since the commit it rated, and the done audit when game files changed
 * since the commit .pixelriver/audit/record.json stored. Never throws.
 */
export function historicalEvidence(projectRoot: string): HistoricalEvidence {
  const out: HistoricalEvidence = { ticks: [], critic: null, audit: null };
  try {
    const project = readProject(projectRoot);
    const root = wikiRootFor(projectRoot, project);
    const pages = loadBundle(root);
    for (const page of pages) {
      if (!EVIDENCE_PAGE_RE.test(page.path) || page.error) continue;
      fenceBlanked(page.text).forEach((line, i) => {
        const m = TICKED_RE.exec(line);
        const fresh = m ? freshnessOf(projectRoot, m[1]) : null;
        if (fresh?.historical) out.ticks.push({ page: page.path, line: i + 1, claim: m![1].split(/\s+[—–-]{1,2}\s*evidence\s*:/i)[0].slice(0, 120), commit: fresh.commit, covers: fresh.covers });
      });
    }
    const juice = pages.find((p) => p.path === 'polish/juice.md' && !p.error);
    const last = juice ? criticLog(juice.body)?.rounds.at(-1) : null;
    const commit = last ? criticRoundCommit(projectRoot, last) : null;
    const files = commit ? changedSince(projectRoot, commit) : null;
    if (files?.length) out.critic = { round: last!.n, commit: commit!.slice(0, 7), files };
    let audit = null;
    try {
      audit = JSON.parse(readFileSync(path.join(projectRoot, '.pixelriver', 'audit', 'record.json'), 'utf8'));
    } catch {
      audit = null;
    }
    const auditFiles = typeof audit?.commit === 'string' ? changedSince(projectRoot, audit.commit, Array.isArray(audit.covers) && audit.covers.length ? audit.covers : GAME_COVERS) : null;
    if (auditFiles?.length) out.audit = { commit: audit.commit.slice(0, 7), files: auditFiles };
  } catch {
    // no project or wiki: nothing historical to say
  }
  return out;
}

/** The status lines for historical evidence (none when nothing is historical). */
export function historicalLines(h: HistoricalEvidence | null | undefined) {
  const lines: string[] = [];
  const list = (files: string[]) => `${files.slice(0, 4).join(', ')}${files.length > 4 ? `, … ${files.length - 4} more` : ''}`;
  if (h?.ticks?.length) {
    lines.push(`historical evidence: ${count(h.ticks.length, 'ticked item')} whose covered files changed since the tick: ${h.ticks.slice(0, 3).map((t) => `${t.page}:${t.line} "${cut(t.claim, 60)}" (as of ${t.commit}; ${list(t.covers)})`).join('; ')}${h.ticks.length > 3 ? '; …' : ''}: re-run each check and tick it again, or read it as true of that build only`);
  }
  if (h?.critic) lines.push(`historical evidence: critic round ${h.critic.round} rated ${h.critic.commit}; ${count(h.critic.files.length, 'game file')} changed since (${list(h.critic.files)}): its scores do not cover them until the next round`);
  if (h?.audit) lines.push(`historical evidence: the done audit covered ${h.audit.commit}; ${count(h.audit.files.length, 'game file')} changed since (${list(h.audit.files)})`);
  return lines;
}

/**
 * evidence-historical (a warning, at Finishing): game files changed since
 * the commit the last critic round rated, so its scores are of an older build. The final note lists the changes built
 * after the last round as unrated; this says it before done.
 */
function checkCriticFreshness(juice: BundlePage | null, { projectRoot, warnings, gate }: { projectRoot: string | null; warnings: Issue[]; gate: boolean }) {
  if (!gate || !juice) return;
  const log = criticLog(juice.body);
  const last = log?.rounds.at(-1);
  if (!last) return;
  const commit = criticRoundCommit(projectRoot, last);
  const files = commit ? changedSince(projectRoot, commit) : null;
  if (!files?.length) return;
  warnings.push({
    path: juice.path,
    line: juice.bodyLine + last.line,
    rule: 'evidence-historical',
    message: `Critic round ${last.n} rated commit ${commit!.slice(0, 7)}, and ${count(files.length, 'game file')} changed since (${files.slice(0, 5).join(', ')}${files.length > 5 ? ', …' : ''}): its scores are of the older build; run the last round on the shipped build when it fits (references/critic-round.md), or name the changes as unrated in the final note`,
  });
}

/**
 * critic-handoff-missing (a warning): the last critic round has no
 * handoff (a Critic | Furthest point | Ending | Top fun issue | Top bug table, or "Depth:" lines), so its scores do not
 * say how far each critic got.
 */
function checkCriticHandoff(juice: BundlePage | null, { warnings }: { warnings: Issue[] }) {
  if (!juice) return;
  const last = criticLog(juice.body)?.rounds.at(-1);
  if (!last || last.unreadable || last.handoff?.length) return;
  warnings.push({
    path: juice.path,
    line: juice.bodyLine + last.line,
    rule: 'critic-handoff-missing',
    message: `Critic round ${last.n} has no handoff: add a "| Critic | Furthest point | Ending | Top fun issue | Top bug |" table under it from each critic's "Depth:", "Top fun issue:" and "Top bug:" lines (references/critic-round.md section 3), so the scores say how far each critic got`,
  });
}

/** The critic-round evidence rules: freshness (evidence-historical at Finishing) and the handoff (critic-handoff-missing). */
function checkCriticEvidence(juice: BundlePage | null, opts: { projectRoot: string | null; warnings: Issue[]; gate: boolean }) {
  checkCriticFreshness(juice, opts);
  checkCriticHandoff(juice, opts);
}

/** An unresolved typed reference (`scenario:`, `capture:`, `unit:`…) on a page that is not an evidence page (an asset page's Integration…): a warning. */
function checkPageRefs(page: BundlePage, { evidence, warnings }: { evidence: ReturnType<typeof evidenceIndex> | null; warnings: Issue[] }) {
  if (!evidence || !refsIn(page.body).length) return;
  const scratch = evidence.hasScratch();
  const seen = new Set();
  fenceBlanked(page.body).forEach((line, i) => {
    for (const ref of refsIn(line)) {
      if (seen.has(ref.raw)) continue;
      seen.add(ref.raw);
      if (kindOf(ref.kind)?.scratch && !scratch) continue;
      const r = resolveRef(evidence, ref);
      if (!r.ok) warnings.push({ path: page.path, line: page.bodyLine + i, rule: 'evidence-missing', message: `${ref.raw.slice(0, 120)}: ${r.reason}` });
    }
  });
}

/** Clock skew allowed between a page's generated.at and the clock or its commit. */
export const FUTURE_SLACK_MS = 2 * 60_000;

/**
 * The time of the last commit that touched each wiki page (bundle-relative path → ms), for pages with no uncommitted
 * change; null when no repository holds the project or git cannot answer. Two read-only git calls (gitCall: shell: false, git found
 * on PATH outside the project, a reduced environment, 5 s timeout each).
 * @param root wiki root
 */
export function wikiCommitTimes(root: string, projectRoot: string): Map<string, number> | null {
  if (!projectRoot) return null;
  const rel = path.relative(projectRoot, root).split(path.sep).join('/') || '.';
  const big = { maxBuffer: 16 * 1024 * 1024 };
  const log = gitCall(projectRoot, ['log', '-n', '1000', '--format=%x01%cI', '--name-only', '--no-renames', '--relative', '--', rel], big);
  if (log === null) return null;
  const changed = gitCall(projectRoot, ['diff', '--name-only', '--relative', 'HEAD', '--', rel], big);
  if (changed === null) return null;
  const prefix = rel === '.' ? '' : `${rel}/`;
  const dirty = new Set(changed.split(/\r?\n/).filter(Boolean));
  const out = new Map<string, number>();
  for (const block of log.split('\x01')) {
    const [when, ...files] = block.split(/\r?\n/).filter((l) => l.trim());
    const ms = Date.parse(when ?? '');
    if (!Number.isFinite(ms)) continue;
    for (const f of files) {
      if (!f.startsWith(prefix) || dirty.has(f)) continue;
      const page = f.slice(prefix.length);
      if (!out.has(page)) out.set(page, ms); // newest first: the first time seen is the last commit
    }
  }
  return out;
}

/**
 * The time of the first commit that touched `rel` (a project-relative path, default `src`), in ms; null when the
 * project is in no repository, nothing under `rel` was committed, or git cannot answer. One read-only git call (gitCall: shell: false,
 * git found on PATH outside the project, a reduced environment, 5 s timeout).
 */
export function firstCommitTime(projectRoot: string, rel: string = 'src'): number | null {
  const out = gitCall(projectRoot, ['log', '--reverse', '--format=%cI', '--', rel], { maxBuffer: 16 * 1024 * 1024 });
  if (out === null) return null;
  const first = out.split(/\r?\n/).find((l) => l.trim());
  const ms = Date.parse(first ?? '');
  return Number.isFinite(ms) ? ms : null;
}

/** File extensions of game source code: src/ holding one of these means the code exists. */
export const CODE_FILE_RE = /\.(?:[cm]?[jt]sx?|gd|cs|lua|py|hx|dart|go|rs|c|cc|cpp|h|hpp)$/i;

/**
 * Does the project have game code: a source file (CODE_FILE_RE) under src/, searched up to 6 folders deep (dot
 * folders and node_modules skipped)?
 */
export function projectHasCode(projectRoot: string) {
  const visit = (dir: string, depth: number): boolean => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return false;
    }
    if (entries.some((e) => e.isFile() && CODE_FILE_RE.test(e.name))) return true;
    return depth < 6 && entries.some((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules' && visit(path.join(dir, e.name), depth + 1));
  };
  return visit(path.join(projectRoot, 'src'), 0);
}

/**
 * For each page whose current `generated.at` value is in the git history: the time of the commit that first wrote that
 * value (bundle-relative path → ms). A stamp later than that commit was made up, even when the page was edited in a
 * later commit (comparing with the page's last commit would hide it). One read-only git call over the wiki's history
 * (`git log -p --unified=0`, shell: false, git found on PATH outside the project, a reduced environment, 10 s); when it
 * fails, the last commit of each clean page (wikiCommitTimes). Null when no repository holds the project or git cannot answer.
 * @param root wiki root
 */
export function wikiStampTimes(root: string, projectRoot: string, pages: BundlePage[]): Map<string, number> | null {
  if (!projectRoot) return null;
  const rel = path.relative(projectRoot, root).split(path.sep).join('/') || '.';
  const log = gitCall(projectRoot, ['log', '-n', '1000', '--format=%x01%cI', '--no-renames', '--relative', '-p', '--unified=0', '--no-color', '--', rel], { timeout: 10_000, maxBuffer: 64 * 1024 * 1024 });
  if (log === null) return wikiCommitTimes(root, projectRoot);
  const prefix = rel === '.' ? '' : `${rel}/`;
  const stamps = new Map<string, string>();
  for (const p of pages ?? []) {
    const at = p.data?.generated && typeof p.data.generated === 'object' ? p.data.generated.at : undefined;
    if (isIsoDateTime(at)) stamps.set(`${prefix}${p.path}`, at);
  }
  /** file → the oldest commit time seen adding a line with its current stamp (the log is newest first). */
  const found = new Map<string, number>();
  let when = NaN;
  let file: string | null = null;
  for (const line of log.split('\n')) {
    if (line.startsWith('\x01')) {
      when = Date.parse(line.slice(1).trim());
      file = null;
      continue;
    }
    if (line.startsWith('+++ ')) {
      const name = line.slice(4).replace(/\t.*$/, '').trim();
      file = name.startsWith('b/') ? name.slice(2) : null;
      continue;
    }
    if (!file || !line.startsWith('+') || !Number.isFinite(when)) continue;
    const stamp = stamps.get(file);
    if (stamp && line.includes(stamp) && /\bat\s*:/.test(line)) found.set(file, when);
  }
  const out = new Map<string, number>();
  for (const [f, ms] of found) out.set(f.slice(prefix.length), ms);
  return out;
}

function byIssue(a: Issue, b: Issue) {
  if (a.path !== b.path) return a.path < b.path ? -1 : 1;
  return (a.line ?? 0) - (b.line ?? 0);
}

// ---------------------------------------------------------------------------------------------
// Services page (tech/services.md): every service pixelriver/project.json names is mentioned there.

export const SERVICES_PAGE = 'tech/services.md';
const SERVICE_ID_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

/**
 * `services-page-missing` (warning): a service id in `pixelriver/project.json` `services` that tech/services.md does not
 * mention as a whole word (case-insensitive; a missing page mentions nothing). One warning per service.
 */
function checkServicesPage(root: string, project: Record<string, unknown> | null, warnings: Issue[]) {
  const services = project && typeof project.services === 'object' && project.services !== null && !Array.isArray(project.services) ? project.services : {};
  // a null entry (what `pixelriver project set services.<id>=null` wrote before it removed the key) lists no service
  const ids = Object.keys(services).filter((id) => SERVICE_ID_RE.test(id) && field(services, id) !== null);
  if (!ids.length) return;
  const file = path.join(root, SERVICES_PAGE);
  let exists = false;
  let text = '';
  try {
    // lines still holding a template hint (TODO(pixelriver), with its example ids) mention nothing
    text = readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => !/TODO\(pixelriver\)/i.test(l)).join('\n').toLowerCase();
    exists = true;
  } catch {
    // missing or unreadable: it mentions nothing
  }
  for (const id of ids) {
    const word = new RegExp(`(^|[^a-z0-9-])${id.replace(/-/g, '\\-')}($|[^a-z0-9-])`);
    if (word.test(text)) continue;
    warnings.push({
      path: SERVICES_PAGE,
      rule: 'services-page-missing',
      message: `pixelriver/project.json services lists "${id}", but ${SERVICES_PAGE} ${exists ? 'does not mention it' : 'is missing'}: add a row for it (what it makes, why, allowance, license obligations)`,
    });
  }
}

// ---------------------------------------------------------------------------------------------
// Gameplay design checks (design/progression.md): the content roster and the gameplay checklist,
// the gameplay counterparts of palette-too-small and the polish/juice.md checklist.

const MIN_ROSTER_KINDS = 3;
const MIN_GAMEPLAY_CLAIMS = 6;

/**
 * An ATX heading (CommonMark): up to 3 spaces of indent, 1-6 hashes, the title; a closing run of hashes counts only
 * after a space ("## C#" keeps its title), and a line of CRLF text still ends in its "\r". [, hashes, title].
 * wiki-append.mts finds sections with it too.
 */
export const HEADING_RE = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*\r?$/;
const ROSTER_HEADING_RE = /^content roster\b/i;
const CHECKLIST_HEADING_RE = /^gameplay checklist\b/i;
export const LIST_ITEM_RE = /^\s*(?:[-*+]|\d+[.)])\s+/;
const CLAIM_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s+(.*\S)/;
const MINIMAL_RE = /^\s{0,3}(?:[-*+]\s+)?(?:\*\*|__)?minimal-by-request(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*[^\s*_]/i;
const DESIGN_REASON_RE = /design reason(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.*\S)/i;
// "Not asked / not requested / not in the brief", scope and "not needed" are never design reasons for
// cutting genre content. The user's own refusals ("the user does not want power-ups") are hard caps
// and stay valid.
const NOT_A_REASON_RE =
  /\b(?:not|never|nobody|no one|wasn'?t|weren'?t|didn'?t|isn'?t)\b[^.;]{0,30}?\b(?:ask|asks|asked|request|requests|requested|mention|mentioned|specify|specified|brief)\b|\bun(?:asked|requested)\b|\bscope\b|\bnot (?:needed|necessary|required)\b/i;
// Cosmetic rows never count as content kinds.
const COSMETIC_KIND_RE = /\b(?:skins?|cosmetics?|cosmetic-only)\b/i;

/** Prose lines of the first section whose heading matches `re`, up to the next heading of the same or a higher level. */
export function sectionOf(body: string, re: RegExp, { inline = false } = {}) {
  // CRLF text (a page read raw from a CRLF checkout) reads like LF text
  const text = String(body).replace(/\r\n/g, '\n');
  const lines = inline ? fenceBlanked(text) : proseLines(text);
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    const h = HEADING_RE.exec(lines[i]);
    if (!h) continue;
    if (start >= 0 && h[1].length <= level) return { line: start, lines: lines.slice(start + 1, i) };
    if (start < 0 && re.test(h[2])) {
      start = i;
      level = h[1].length;
    }
  }
  return start < 0 ? null : { line: start, lines: lines.slice(start + 1) };
}

const tableCells = (row: string) => row.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());
const isSeparatorRow = (cells: string[]) => cells.every((c) => c === '' || /^:?-+:?$/.test(c));

/**
 * Content kinds in the `## Content roster` table of design/progression.md: one per row whose count
 * cell (the "Count" column, else the second) holds a number, the first of which is at least 1.
 * Rows with TODO(pixelriver), zero or no count, cosmetic kinds (skins, cosmetics) and repeated kinds
 * are skipped.
 * @returns null when the section is absent
 */
export function contentRoster(body: string): Array<{ kind: string; count: number }> | null {
  const sec = sectionOf(body, ROSTER_HEADING_RE);
  if (!sec) return null;
  const rows = sec.lines.filter((l) => /^\s*\|/.test(l));
  if (!rows.length) return [];
  const header = tableCells(rows[0]).map((h) => h.toLowerCase());
  let countCol = header.findIndex((h) => /\bcount\b|how many/.test(h));
  if (countCol < 0) countCol = 1;
  const kinds = new Map<string, { kind: string; count: number }>();
  for (const row of rows.slice(1)) {
    const cells = tableCells(row);
    if (/TODO\(pixelriver\)/.test(row) || isSeparatorRow(cells)) continue;
    const kind = cells[0].replace(/[*_]/g, '').trim();
    const n = /(\d+)/.exec(cells[countCol] ?? '');
    if (!kind || COSMETIC_KIND_RE.test(kind) || !n || Number(n[1]) < 1 || kinds.has(kind.toLowerCase())) continue;
    kinds.set(kind.toLowerCase(), { kind, count: Number(n[1]) });
  }
  return [...kinds.values()];
}

/**
 * Checkable claims in the `## Gameplay checklist` section: checkbox items, ticked or not, excluding
 * TODO(pixelriver) hints, struck-through items and "n/a" lines.
 * @returns null when the section is absent
 */
export function gameplayClaims(body: string): number | null {
  const sec = sectionOf(body, CHECKLIST_HEADING_RE);
  if (!sec) return null;
  let n = 0;
  for (const l of sec.lines) {
    const m = CLAIM_RE.exec(l);
    if (!m || /TODO\(pixelriver\)/.test(m[1]) || /^~~/.test(m[1]) || /^n\/a\b/i.test(m[1])) continue;
    n += 1;
  }
  return n;
}

/** Content systems cut in design/scope.md `## Out` with a real design reason (`- Power-ups — design reason: …`). */
export function designReasonCuts(body: string) {
  const sec = sectionOf(body, /^out\b/i);
  if (!sec) return [];
  const out: string[] = [];
  for (const l of sec.lines) {
    if (!LIST_ITEM_RE.test(l)) continue;
    const m = DESIGN_REASON_RE.exec(l);
    const reason = m ? m[1].replace(/[*_]/g, '').trim() : '';
    if (reason.length >= 3 && !NOT_A_REASON_RE.test(reason)) out.push(reason);
  }
  return out;
}

/**
 * roster-too-small and gameplay-checklist-missing. Errors once the page is stable; warnings on a
 * draft (--strict promotes) and on an onboarded ("existing") project whose content is the owner's. A
 * `minimal-by-request: <the user's words>` line on the page waives both.
 */
function checkGameplayDesign(page: BundlePage, scope: BundlePage | undefined, { errors, warnings, strict, mode }: { errors: Issue[]; warnings: Issue[]; strict: boolean; mode: string }) {
  if (proseLines(page.body).some((l) => MINIMAL_RE.test(l))) return;
  const roster = contentRoster(page.body);
  const claims = gameplayClaims(page.body);
  const soft = !strict && (page.data?.status === 'draft' || mode === 'existing');
  const sink = soft ? warnings : errors;
  const lineOf = (re: RegExp) => {
    const sec = sectionOf(page.body, re);
    return sec ? page.bodyLine + sec.line : lineOfKey(page.text, 'status');
  };
  const escape = 'cut a genre-standard kind only with "- <kind> — design reason: <reason>" in design/scope.md ## Out ("not asked", "not needed", the brief or scope are not reasons; a user who asked for small or simple: minimal-by-request), or, when the user asked for a minimal game, add the line "minimal-by-request: <their words>"';

  const kinds = roster ? roster.length : 0;
  const cuts = scope && !scope.error ? designReasonCuts(scope.body).length : 0;
  if (kinds + cuts < MIN_ROSTER_KINDS) {
    const what = roster === null
      ? 'No "## Content roster" table (Kind | Count | how each changes play)'
      : `Content roster lists ${count(kinds, 'content kind')}${kinds === 0 ? ' (as a `| Kind | Count | … |` table)' : ''}${cuts ? ` + ${cuts} cut with a design reason` : ''}`;
    sink.push({
      path: page.path,
      line: lineOf(ROSTER_HEADING_RE),
      rule: 'roster-too-small',
      message: `${what}; list at least ${MIN_ROSTER_KINDS} kinds with a count of 1 or more (threat or obstacle kinds, power-ups, authored stages, bosses, missions or medals, never cosmetic skins: the user's own numbers, else the genre set in pixelriver-new-game references/genre-content.md), ${escape}`,
    });
  }
  if ((claims ?? 0) < MIN_GAMEPLAY_CLAIMS) {
    const what = claims === null ? 'No "## Gameplay checklist" section' : `Gameplay checklist has ${count(claims, 'claim')}`;
    sink.push({
      path: page.path,
      line: lineOf(CHECKLIST_HEADING_RE),
      rule: 'gameplay-checklist-missing',
      message: `${what}; list at least ${MIN_GAMEPLAY_CLAIMS} checkable claims with numbers ("- [ ] …", ticked "- [x] … — evidence: …") from the pixelriver-polish gameplay catalog (variety, goals, pacing, threat readability, multiplayer fairness)`,
    });
  }
}

/**
 * bad-datetime (error), stale (warning) and future-datetime (warning): `generated.at` later than now, or later than
 * the commit that wrote that stamp (`committedMs`, from wikiStampTimes): a made-up time. The fix names the exact time
 * to use, and `pixelriver wiki sync` writes it.
 */
function checkDatetimes(page: BundlePage, errors: Issue[], warnings: Issue[], now: Date, committedMs: number | undefined) {
  const d = page.data;
  const gen = d.generated && typeof d.generated === 'object' && !Array.isArray(d.generated) ? d.generated.at : undefined;
  if (isIsoDateTime(gen)) {
    const at = Date.parse(gen);
    const line = lineOfKey(page.text, 'generated', 'at');
    if (at > now.getTime() + FUTURE_SLACK_MS) {
      warnings.push({ path: page.path, line, rule: 'future-datetime', message: `generated.at ${gen} is later than now: write the time the page was written ("pixelriver wiki sync" sets it to the file's last write; pixelriver wiki new and pixelriver wiki new --batch stamp new pages for you)` });
    } else if (isFiniteNumber(committedMs) && at > committedMs + FUTURE_SLACK_MS) {
      const iso = isoDateTime(new Date(committedMs));
      warnings.push({ path: page.path, line, rule: 'future-datetime', message: `generated.at ${gen} is later than the commit that wrote it (${iso}), so it was made up: set it to the time the page was written, at the latest ${iso} ("pixelriver wiki sync" writes ${iso}; never the time of this fix)` });
    }
  }
  const checks: { label: string; value: unknown; line: number }[] = [];
  if (d.generated && typeof d.generated === 'object' && !Array.isArray(d.generated) && 'at' in d.generated) {
    checks.push({ label: 'generated.at', value: d.generated.at, line: lineOfKey(page.text, 'generated', 'at') });
  }
  if (Array.isArray(d.verified)) {
    d.verified.forEach((v: unknown, i: number) => {
      if (v && typeof v === 'object' && 'at' in v) checks.push({ label: `verified[${i}].at`, value: v.at, line: lineOfKey(page.text, 'verified', 'at', i) });
    });
  } else if (d.verified && typeof d.verified === 'object' && 'at' in d.verified) {
    checks.push({ label: 'verified.at', value: d.verified.at, line: lineOfKey(page.text, 'verified', 'at') });
  }
  if ('stale_after' in d) checks.push({ label: 'stale_after', value: d.stale_after, line: lineOfKey(page.text, 'stale_after') });

  for (const c of checks) {
    if (!isIsoDateTime(c.value)) {
      errors.push({
        path: page.path,
        line: c.line,
        rule: 'bad-datetime',
        message: `${c.label} ${JSON.stringify(c.value)} is not a full ISO 8601 datetime with offset (e.g. 2026-10-11T12:00:00Z)`,
      });
    } else if (c.label === 'stale_after' && Date.parse(c.value as string) < now.getTime()) {
      warnings.push({ path: page.path, line: c.line, rule: 'stale', message: `stale_after ${c.value} has passed; re-check this page against the game and bump stale_after` });
    }
  }
}

/** 1-based line of a frontmatter key (optionally a nested child, nth occurrence); 1 if not found. */
export function lineOfKey(text: string, key: string, child?: string, nth = 0) {
  const lines = String(text).split('\n');
  let end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l));
  if (!/^---\s*$/.test(lines[0] ?? '')) return 1;
  if (end < 0) end = lines.length;
  const keyRe = new RegExp(`^${key}\\s*:`);
  const p = lines.findIndex((l, i) => i > 0 && i < end && keyRe.test(l));
  if (p < 0) return 1;
  if (!child) return p + 1;
  const childRe = new RegExp(`^\\s+(?:-\\s+)?${child}\\s*:`);
  let seen = 0;
  for (let i = p + 1; i < end; i++) {
    if (/^\S/.test(lines[i])) break;
    if (childRe.test(lines[i])) {
      if (seen === nth) return i + 1;
      seen += 1;
    }
  }
  return p + 1;
}

// ---------------------------------------------------------------------------------------------
// New page

/** Normalize a user-supplied page path to a bundle-relative `.md` path or throw. */
export function normalizePagePath(p: unknown) {
  let s = String(p ?? '').trim().replace(/\\/g, '/');
  if (!s) throw new Error('Page path is empty');
  if (/^[A-Za-z]:/.test(s)) throw new Error(`Page path must be relative to the wiki root, inside the wiki (got "${p}")`);
  s = s.replace(/^(\.\/)+/, '').replace(/^\/+/, '').replace(/^pixelriver\/wiki\//, '');
  if (!s.toLowerCase().endsWith('.md')) s += '.md';
  const norm = path.posix.normalize(s);
  if (norm === '..' || norm.startsWith('../')) throw new Error(`Page path must stay inside the wiki (got "${p}")`);
  const base = path.posix.basename(norm);
  if (['index.md', 'log.md'].includes(base.toLowerCase()) || base.startsWith('_')) {
    throw new Error(`${base} is reserved (generated index/log or a template file); choose another name`);
  }
  return norm;
}

/**
 * Create a page from the type's template (or a generic page). Refuses to overwrite.
 * @param root wiki bundle root
 * @param opts `body` replaces the template's body (the
 *   frontmatter, with the real `generated.at`, is still built here); `tags`, `status` and `extra` (further frontmatter
 *   keys) override the template's
 * @returns bundle-relative path of the new page
 */
export function newPage(root: string, relPath: string, { type, title, description, now = new Date(), templatesRoot, body: givenBody, tags, status: givenStatus, extra }: {
  type?: string; title?: string; description?: string; now?: Date; templatesRoot?: string; body?: string;
  tags?: string[]; status?: string; extra?: Record<string, any>;
} = {}): string {
  const rel = normalizePagePath(relPath);
  const abs = path.join(root, rel);
  if (existsSync(abs)) throw new Error(`${rel} already exists; refusing to overwrite (edit it instead)`);
  const templates = loadTemplates(templatesRoot ? { templatesRoot } : undefined);

  let typeName = type ? String(type).trim() : '';
  let tpl = null;
  if (typeName) {
    const key = Object.keys(templates.templates).find((k) => k.toLowerCase() === typeName.toLowerCase());
    if (key) {
      typeName = key;
      tpl = templates.templateFor(key);
    }
  } else {
    const dir = path.posix.dirname(rel);
    const key = Object.keys(templates.templates).find((k) => path.posix.dirname(templates.templates[k]) === dir);
    if (!key) throw new Error(`--type is required (no page template lives in ${dir}/)`);
    typeName = key;
    tpl = templates.templateFor(key);
  }
  const pageTitleText = title ? String(title) : prettify(path.posix.basename(rel, '.md'));
  const vars = { title: pageTitleText, date: localDate(now), datetime: isoDateTime(now), generated_by: generatedBy(), mode: projectMode(root) };

  let data: Record<string, unknown> = {};
  let body = `# ${pageTitleText}\n\nTODO(pixelriver): describe ${pageTitleText}.\n\n## Open questions\n`;
  if (tpl) {
    const parsed = parseFrontmatter(fillTemplate(tpl.text, vars));
    if (parsed.error) {
      throw new CliError(`Template ${tpl.path} for type ${typeName} does not produce valid frontmatter: ${parsed.error.message}`, 1);
    }
    data = parsed.data;
    body = parsed.body;
  }
  // an entity page written before the game has code names no files: its Implementation section says so
  if (tpl && typeof givenBody !== 'string' && wikiProject(root) && !projectHasCode(findProjectRoot(root))) body = notBuiltYet(body);
  if (extra && typeof extra === 'object' && !Array.isArray(extra)) {
    for (const [k, v] of Object.entries(extra)) if (!['type', 'title', 'generated', '__proto__'].includes(k)) data[k] = v;
  }
  data.type = typeName;
  data.title = pageTitleText;
  if (description !== undefined && description !== null) data.description = String(description);
  if (Array.isArray(tags)) data.tags = tags.map(String);
  if (typeof givenStatus === 'string' && givenStatus.trim()) data.status = givenStatus.trim();
  if (!data.status) data.status = 'draft';
  if (!data.generated || typeof data.generated !== 'object') data.generated = { by: generatedBy(), at: isoDateTime(now) };
  if (typeof givenBody === 'string') body = givenBody.endsWith('\n') ? givenBody : `${givenBody}\n`;
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, stringifyFrontmatter(data, body));
  return rel;
}

/** What `pixelriver wiki new` writes in an entity page's Implementation section while the project has no code under src/. */
export const NOT_BUILT_LINE = 'Not built yet (planned: M<n>); name no files until they exist. TODO(pixelriver): write the plan milestone that builds it in place of <n>; once its code exists, replace this line with the code paths and how to reach it in a playtest.';

/** `body` with the first TODO(pixelriver) line of its `## Implementation` section replaced by NOT_BUILT_LINE (unchanged without one). */
function notBuiltYet(body: string) {
  const lines = String(body).split('\n');
  const at = lines.findIndex((l) => /^##\s+implementation\b/i.test(l));
  if (at < 0) return body;
  for (let i = at + 1; i < lines.length && !/^#{1,2}\s/.test(lines[i]); i++) {
    if (!/^\s*TODO\(pixelriver\)/.test(lines[i])) continue;
    lines[i] = NOT_BUILT_LINE;
    return lines.join('\n');
  }
  return body;
}

const BATCH_KEYS = Object.freeze(['path', 'type', 'title', 'description', 'body', 'bodyFile', 'tags', 'status', 'frontmatter']);
/** Most pages one `pixelriver wiki new --batch` creates. */
const MAX_BATCH = 200;
/** Largest `bodyFile` a batch page reads. */
const MAX_BODY_FILE = 1024 * 1024;

/** The text of a batch page's `bodyFile` (relative to `baseDir`, the batch file's folder); throws when it is not a readable file. */
function readBodyFile(file: string, baseDir: string, at: string) {
  const abs = path.resolve(baseDir, file);
  let st;
  try {
    st = statSync(abs);
  } catch {
    throw new Error(`${at}: bodyFile ${file} does not exist (a path relative to the batch file's folder)`);
  }
  if (!st.isFile()) throw new Error(`${at}: bodyFile ${file} is not a file`);
  if (st.size > MAX_BODY_FILE) throw new Error(`${at}: bodyFile ${file} is ${st.size} bytes; at most ${MAX_BODY_FILE}`);
  return normalizeText(readFileSync(abs, 'utf8'));
}

/**
 * Create many pages at once (`pixelriver wiki new --batch <file.json>`), each like `newPage` and stamped with the real time:
 * `specs` is a list of `{ path, type?, title?, description?, body? | bodyFile?, tags?, status?, frontmatter? }`.
 * `bodyFile` is a markdown file holding the body, relative to `baseDir` (the batch file's folder), so no body needs
 * JSON quoting. Every spec is checked first (shape, path, no duplicates, no existing page, each bodyFile read):
 * nothing is written unless all are valid.
 * @returns the bundle-relative paths created, in order
 */
export function newPages(root: string, specs: unknown, { now = new Date(), templatesRoot, baseDir = process.cwd() }: { now?: Date; templatesRoot?: string; baseDir?: string } = {}): string[] {
  const list = Array.isArray(specs) ? specs : isRecord(specs) && Array.isArray(specs.pages) ? specs.pages : null;
  if (!list) throw new Error('the batch must be a JSON array of pages ({ "path", "type", "title", "description", "body" or "bodyFile" }), or { "pages": [...] }');
  if (list.length === 0) throw new Error('the batch is empty');
  if (list.length > MAX_BATCH) throw new Error(`the batch has ${list.length} pages; at most ${MAX_BATCH} per call`);
  const seen = new Set();
  const templates = loadTemplates(templatesRoot ? { templatesRoot } : undefined);
  const plans = list.map((s, i) => {
    const at = `page ${i + 1}`;
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error(`${at} is not an object`);
    const unknown = Object.keys(s).filter((k) => !BATCH_KEYS.includes(k));
    if (unknown.length) throw new Error(`${at} has unknown key${unknown.length === 1 ? '' : 's'} ${unknown.slice(0, 5).join(', ')} (allowed: ${BATCH_KEYS.join(', ')})`);
    if (typeof s.path !== 'string' || !s.path.trim()) throw new Error(`${at} needs a "path"`);
    for (const k of ['type', 'title', 'description', 'body', 'bodyFile', 'status']) {
      if (s[k] !== undefined && typeof s[k] !== 'string') throw new Error(`${at}: "${k}" must be a string`);
    }
    if (s.body !== undefined && s.bodyFile !== undefined) throw new Error(`${at}: give "body" or "bodyFile", not both`);
    if (s.tags !== undefined && !(Array.isArray(s.tags) && s.tags.every((t: unknown) => typeof t === 'string'))) throw new Error(`${at}: "tags" must be a list of strings`);
    if (s.frontmatter !== undefined && (typeof s.frontmatter !== 'object' || s.frontmatter === null || Array.isArray(s.frontmatter))) throw new Error(`${at}: "frontmatter" must be an object`);
    const rel = normalizePagePath(s.path);
    if (seen.has(rel)) throw new Error(`${at}: ${rel} appears twice in the batch`);
    seen.add(rel);
    if (existsSync(path.join(root, rel))) throw new Error(`${at}: ${rel} already exists; refusing to overwrite (edit it instead)`);
    if (!s.type && !Object.values(templates.templates).some((t) => path.posix.dirname(t) === path.posix.dirname(rel))) {
      throw new Error(`${at}: "type" is required (no page template lives in ${path.posix.dirname(rel)}/)`);
    }
    const body = typeof s.bodyFile === 'string' ? readBodyFile(s.bodyFile, baseDir, at) : s.body;
    return { rel, s, body };
  });
  const created = [];
  for (const { rel, s, body } of plans) {
    created.push(newPage(root, rel, { type: s.type, title: s.title, description: s.description, body, tags: s.tags, status: s.status, extra: s.frontmatter, now, templatesRoot }));
  }
  return created;
}

/**
 * pixelriver/project.json of a project folder, or null when the folder has none. A project.json that is there but cannot
 * be read (not JSON, not an object) throws a CliError with readProject's message, which says how to fix it.
 */
export function projectIfAny(projectRoot: string): Record<string, any> | null {
  if (!existsSync(path.join(projectRoot, PROJECT_FILE))) return null;
  try {
    return readProject(projectRoot);
  } catch (err) {
    // readProject (project-root.mts) throws an Error saying how to fix the file
    throw new CliError((err as Error).message, 1, { error: { code: 'project-unreadable' } });
  }
}

/** pixelriver/project.json of the project holding a wiki root (nearest ancestor with one), or null; throws when it is unreadable. */
function wikiProject(wikiRoot: string) {
  return projectIfAny(findProjectRoot(wikiRoot));
}

/** The project mode for a wiki root; "new" when there is no project.json. */
function projectMode(wikiRoot: string) {
  return wikiProject(wikiRoot)?.mode ?? 'new';
}

// ---------------------------------------------------------------------------------------------
// Search

/**
 * Rank pages by query terms: title ×5, tags ×3, description ×2, body ×1 (per matching term).
 */
export function search(root: string, query: string, { limit = 10 } = {}): Array<{ path: string; title: string; description: string; score: number }> {
  const terms = [...new Set(String(query).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 2))];
  if (!terms.length) return [];
  const results: { path: string; title: string; description: string; score: number }[] = [];
  for (const p of loadBundle(root)) {
    const title = pageTitle(p);
    const description = typeof p.data?.description === 'string' ? p.data.description : '';
    const tagsRaw = p.data?.tags;
    const tags = (Array.isArray(tagsRaw) ? tagsRaw : typeof tagsRaw === 'string' ? [tagsRaw] : []).map((t) => String(t).toLowerCase());
    const t = title.toLowerCase();
    const d = description.toLowerCase();
    const b = p.body.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (t.includes(term)) score += 5;
      if (tags.some((tag) => tag.includes(term))) score += 3;
      if (d.includes(term)) score += 2;
      if (b.includes(term)) score += 1;
    }
    if (score > 0) results.push({ path: p.path, title, description, score });
  }
  results.sort((a, b) => b.score - a.score || (a.path < b.path ? -1 : 1));
  return results.slice(0, Math.max(0, Number(limit) || 10));
}

// ---------------------------------------------------------------------------------------------
// Status

/**
 * Wiki root for a project dir (from project.json paths.wiki, default pixelriver/wiki). A paths.wiki outside the project
 * (project.mts wikiFolderProblem, the rule `pixelriver project set` applies) is refused with a CliError: the wiki commands
 * write index.md and log.md files there.
 */
export function wikiRootFor(projectRoot: string, project: { paths?: { wiki?: unknown } } | null) {
  const given = project && typeof project.paths?.wiki === 'string' && project.paths.wiki ? project.paths.wiki : null;
  if (given === null) return path.join(projectRoot, 'pixelriver/wiki');
  // the checker's clause reads "it <verb> …": here it follows the quoted value
  const problem = wikiFolderProblem(given)?.replace(/^it /, '');
  if (problem) throw new CliError(`pixelriver/project.json paths.wiki "${given.slice(0, 120)}" ${problem} (it must be a folder inside the project); set it with: pixelriver project set paths.wiki=pixelriver/wiki`, 1, { error: { code: 'wiki-path-outside' } });
  return path.join(projectRoot, given);
}

/**
 * One-screen orientation for a PixelRiver project. `budget`: the time budget's report (budget.mts `budgetReport`, with the
 * critic rounds logged in polish/juice.md), `set: false` when the project has none.
 * @param dir any folder inside the project
 */
export function status(dir: string, { now = new Date() }: { now?: Date } = {}) {
  const root = findProjectRoot(dir);
  const project = readProject(root);
  const wikiRoot = wikiRootFor(root, project);
  const pages = existsSync(wikiRoot) ? loadBundle(wikiRoot) : [];
  const stats = computeStats(pages);
  const budget = budgetReport(project, { now, ...budgetFacts(pages, project, root) });
  // milestones past their "(by H:MM)" target with tasks open (while building, before Finishing is due)
  if (budget.set && budget.clock?.known && !budget.clock.finishingDue && project.stage !== 'finishing' && project.stage !== 'done') {
    const plan = pages.find((p) => p.path === 'plan.md' && !p.error) ?? null;
    budget.late = lateMilestones(plan, budget.clock).map((m) => ({ ...m, text: lateText(m, budget.clock as Extract<BudgetClock, { known: true }>) }));
  }
  return {
    stage: typeof project.stage === 'string' ? project.stage : null,
    budget,
    root,
    title: project.title ?? null,
    mode: project.mode ?? null,
    pages: stats.pages,
    byType: stats.byType,
    drafts: stats.drafts,
    draftPages: stats.draftPages,
    openQuestions: stats.openQuestions,
    todos: stats.todos,
    plan: planProgress(pages.find((p) => p.path === 'plan.md')),
    recentLog: recentLog(wikiRoot, 5),
  };
}

/**
 * The plan's milestones (`### M<n>` headings) done: every task ticked, or marked "n/a:" / "left open:" (or under a
 * bulk left-open line naming the budget). `first`: the lowest-numbered one is done; `all`: every one with tasks is.
 * Null when the plan has no milestone with tasks.
 */
export function milestoneProgress(plan: BundlePage | null): { first: boolean; all: boolean; done: number; total: number } | null {
  if (!plan) return null;
  const covered = bulkOpenCover(plan, { budgetSet: true });
  const done = new Map();
  for (const it of checklistItems(plan, null)) {
    if (it.milestone === null) continue;
    const ok = it.ticked || OPEN_OK_RE.test(it.text) || covered(it.line);
    done.set(it.milestone, (done.get(it.milestone) ?? true) && ok);
  }
  if (!done.size) return null;
  const nums = [...done.keys()].sort((a, b) => a - b);
  const n = nums.filter((m) => done.get(m)).length;
  return { first: done.get(nums[0]) === true, all: n === nums.length, done: n, total: nums.length };
}

/**
 * What the time budget reads from the wiki besides the clock (budget.mts budgetReport): the critic rounds logged in
 * polish/juice.md, the last of them (the quality floor's early-finish exception) and the plan's milestones done (the
 * phase now).
 */
export function budgetFacts(pages: BundlePage[], project: Record<string, any> | null, projectRoot: string | null) {
  const juice = pages.find((p) => p.path === 'polish/juice.md' && !p.error);
  const log = juice ? criticLog(juice.body) : null;
  const plan = pages.find((p) => p.path === 'plan.md' && !p.error) ?? null;
  // the brief's caps and the scoped extra round count (criticReading: with no project folder, the log's own marks)
  return { criticRounds: log ? log.rounds.length : 0, criticLast: criticLastRound(log, project, criticReading(projectRoot, project, log)), milestones: milestoneProgress(plan) };
}

/** One wiki page read on its own (null when the file is missing). */
export function readWikiPage(wikiRoot: string, rel: string): BundlePage | null {
  const file = path.join(wikiRoot, ...rel.split('/'));
  if (!existsSync(file)) return null;
  const text = normalizeText(readFileSync(file, 'utf8'));
  const { data, body, error } = parseFrontmatter(text);
  return { path: rel, data, body, error, bodyLine: text.slice(0, text.length - body.length).split('\n').length, text };
}

/**
 * `budgetFacts` for a project folder, reading only polish/juice.md and plan.md (the session-start hook's budget line,
 * `pixelriver budget pause`).
 */
export function budgetFactsAt(projectRoot: string, project: Record<string, any>) {
  const wikiRoot = wikiRootFor(projectRoot, project);
  return budgetFacts(['polish/juice.md', 'plan.md'].map((rel) => readWikiPage(wikiRoot, rel)).filter(Boolean) as BundlePage[], project, projectRoot);
}

/** The last critic round (`criticLastRound`) of a project folder: what `pixelriver project set stage=…` holds the quality floor with. */
export function criticLastAt(projectRoot: string, project: Record<string, unknown> | null) {
  const page = readWikiPage(wikiRootFor(projectRoot, project), 'polish/juice.md');
  if (!page || page.error) return null;
  const log = criticLog(page.body);
  return criticLastRound(log, project, criticReading(projectRoot, project, log));
}

function planProgress(page: BundlePage | undefined) {
  let done = 0;
  let total = 0;
  if (page) {
    for (const l of proseLines(page.body)) {
      const m = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]/.exec(l);
      if (!m) continue;
      total += 1;
      if (m[1] !== ' ') done += 1;
    }
  }
  return { done, total };
}

/** Newest-first log entries as "YYYY-MM-DD Kind: text". */
export function recentLog(wikiRoot: string, n = 5) {
  const file = path.join(wikiRoot, 'log.md');
  if (!existsSync(file)) return [];
  const out: string[] = [];
  let day = '';
  for (const l of normalizeText(readFileSync(file, 'utf8')).split('\n')) {
    const h = /^##\s+(.+?)\s*$/.exec(l);
    if (h) {
      day = h[1];
      continue;
    }
    const e = /^\s*[-*+]\s+(?:\*\*(.+?)\*\*:\s*)?(.*)$/.exec(l);
    if (!e) continue;
    out.push(`${day ? `${day} ` : ''}${e[1] ? `${e[1]}: ` : ''}${e[2].trim()}`);
    if (out.length >= n) break;
  }
  return out;
}
