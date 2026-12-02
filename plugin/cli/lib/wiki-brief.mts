// `pixelriver wiki brief`: the wiki sections, learnings, decisions, open questions and target frames one task needs, as one
// markdown file a subagent or workflow prompt can name instead of rereading whole pages.
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { markdownSection } from './critic-packet.mts';
import { CONTEXT_SECTIONS as REVIEW_SECTIONS } from './review.mts';
import { normalizeText, parseFrontmatter } from './frontmatter.mts';
import { isoDateTime } from './dates.mts';
import { managedSpansOf } from './wiki.mts';
import { learningsFor, ownerIndex, ownersFrom, projectRel, wikiContext } from './wiki-owners.mts';
import { parseOpenProblems } from './wiki-learn.mts';
import { kitCopyDirs } from './kit.mts';
import { AGENT_OUTPUT_BUDGET, count as countOf } from './output.mts';

export const BRIEF_KINDS = Object.freeze(['code', 'assets', 'review']);
/** Characters per quoted section, per quoted whole page, and for the whole brief. */
export const SECTION_MAX = 3000;
export const PAGE_MAX = 6000;
export const BRIEF_MAX = AGENT_OUTPUT_BUDGET;
/** Characters of learnings quoted in full; the others are listed by title and line. */
export const LEARNINGS_MAX = 8000;
/** A quoted section cut to fewer characters than this is listed under "Not quoted" instead. */
export const SECTION_MIN = 600;
/** Owners quoted per file; files, decisions and list items shown. */
export const OWNERS_PER_FILE = 3;
const OWNED_FILES_MAX = 30;
const DECISIONS_MAX = 15;
const LIST_MAX = 20;
/** learnings.md's open questions the brief always quotes (the problems still open: what a resumed session reads first). */
const LEARNING_QUESTIONS_MAX = 10;

/** A quoted section: its page, heading (null: the page's excerpt), line, why it is quoted and its text. */
type Quote = { page: string; section: string | null; line: number | null; why: string; text: string; cut?: boolean };
/** A learning as the owner index holds it. */
type Learning = { title: string; line: number; text: string };
/** A decision as the owner index holds it. */
type Decision = { page: string; title: string; status: string | null; supersededBy?: string | null };

/** The day a decision page's name starts with (`pixelriver wiki decision` writes decisions/<YYYY-MM-DD>-<slug>.md), or ''. */
function decisionDay(page: string): string {
  return /(?:^|\/)(\d{4}-\d{2}-\d{2})[^/]*$/.exec(page)?.[1] ?? '';
}

/**
 * Decisions newest first: by the day in the page name, a dated page before an undated one, then later in the list
 * first (the bundle lists pages by path, so the later of two same-day pages is the later name).
 */
export function newestDecisionsFirst<T extends { page: string }>(list: readonly T[]): T[] {
  return list
    .map((d, i) => ({ d, i, day: decisionDay(d.page) }))
    .sort((a, b) => b.day.localeCompare(a.day) || b.i - a.i)
    .map((x) => x.d);
}

/** Area words → the pages that hold that area (missing pages are skipped). */
export const AREA_PAGES: Readonly<Record<string, string[]>> = Object.freeze({
  art: ['art/direction.md'],
  look: ['art/direction.md'],
  visuals: ['art/direction.md'],
  sprites: ['art/direction.md'],
  audio: ['audio/direction.md'],
  sound: ['audio/direction.md'],
  sfx: ['audio/direction.md'],
  music: ['audio/direction.md'],
  controls: ['design/controls.md'],
  input: ['design/controls.md'],
  feel: ['design/controls.md'],
  tuning: ['design/controls.md'],
  ui: ['ui/flow.md'],
  hud: ['ui/flow.md'],
  menus: ['ui/flow.md'],
  screens: ['ui/flow.md'],
  code: ['tech/stack.md'],
  tech: ['tech/stack.md'],
  stack: ['tech/stack.md'],
  verification: ['tech/verification.md'],
  scenarios: ['tech/verification.md'],
  tests: ['tech/verification.md'],
  design: ['design/core-loop.md', 'design/scope.md'],
  loop: ['design/core-loop.md'],
  scope: ['design/scope.md'],
  progression: ['design/progression.md'],
  content: ['design/progression.md'],
  economy: ['design/progression.md'],
  levels: ['design/progression.md'],
  plan: ['plan.md'],
  polish: ['polish/juice.md'],
  juice: ['polish/juice.md'],
});

/** The label of a quoted page description (a review section whose heading is null). */
export const DESCRIPTION_SECTION = 'page description';

const isFile = (abs: string) => {
  try {
    return statSync(abs).isFile();
  } catch {
    return false;
  }
};
/** Headings of a quoted page pushed below the brief's own "### page" heading (## → ####), outside code fences. */
function demote(text: string): string {
  let fence: string | null = null;
  return text
    .split('\n')
    .map((l: string) => {
      const f = /^\s{0,3}(`{3,}|~{3,})/.exec(l);
      if (fence) {
        if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
        return l;
      }
      if (f) {
        fence = f[1];
        return l;
      }
      const h = /^(#{1,6})(\s.*)$/.exec(l);
      return h ? `${'#'.repeat(Math.min(6, Math.max(4, h[1].length + 2)))}${h[2]}` : l;
    })
    .join('\n');
}
const clipBlock = (s: string, n: number) => (s.length > n ? `${s.slice(0, n).replace(/\s+\S*$/, '')}\n… (cut at ${n} characters: read the page for the rest)` : s);
const clipLine = (s: unknown, n: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** A wiki page's body with its managed blocks folded to one line each; null when missing. */
function pageBody(wikiRoot: string, rel: string): string | null {
  const file = path.join(wikiRoot, ...rel.split('/'));
  if (!existsSync(file)) return null;
  let text = parseFrontmatter(normalizeText(readFileSync(file, 'utf8'))).body;
  for (const s of managedSpansOf(text).sort((a, b) => b.at - a.at)) text = `${text.slice(0, s.at)}(managed block ${s.name}: generated records, see the page)${text.slice(s.to)}`;
  return text;
}

/** A page without its title line, "Part of …" line and Open questions section. */
function pageExcerpt(body: string): string {
  const lines = body.split('\n');
  const out: string[] = [];
  let skip = 0;
  for (const l of lines) {
    const h = /^(#{1,6})\s+(.*)$/.exec(l);
    if (h && skip && h[1].length <= skip) skip = 0;
    if (h && /^open questions\b/i.test(h[2].trim())) {
      skip = h[1].length;
      continue;
    }
    if (skip || (h && h[1].length === 1) || /^Part of \[/.test(l)) continue;
    out.push(l);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** The open questions of a page body ("None." left out). */
function openQuestions(body: string): string[] {
  const sec = markdownSection(body, 'Open questions');
  if (!sec) return [];
  return sec.split('\n').filter((l) => /^\s*[-*+]\s+/.test(l) && !/^\s*[-*+]\s+(?:\*\*|_)?none\b/i.test(l) && !/TODO\(pixelriver\)/.test(l)).map((l) => l.trim());
}

/**
 * What each target names: wiki pages (a page path, an area word, a wiki folder or a page name) or project files.
 */
export function resolveTargets(index: ReturnType<typeof ownerIndex>, projectRoot: string, targets: string[], cwd: string = projectRoot) {
  const pages = Object.keys(index.pages);
  const out: { pages: string[]; files: string[]; areas: string[]; unknown: string[] } = { pages: [], files: [], areas: [], unknown: [] };
  const addPage = (p: string) => out.pages.includes(p) || out.pages.push(p);
  for (const raw of targets) {
    const t = String(raw).trim().replace(/\\/g, '/');
    if (!t) continue;
    const inWiki = t.replace(/^\/+/, '').replace(new RegExp(`^${index.wikiRel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`), '');
    if (pages.includes(inWiki) || pages.includes(`${inWiki}.md`)) {
      addPage(pages.includes(inWiki) ? inWiki : `${inWiki}.md`);
      continue;
    }
    const rel = projectRel(projectRoot, t, cwd);
    if (rel && (isFile(path.join(projectRoot, rel)) || /^(?:src|public)\/.+\.[A-Za-z0-9]{1,8}$/.test(rel))) {
      if (!out.files.includes(rel)) out.files.push(rel);
      continue;
    }
    const word = inWiki.toLowerCase().replace(/\/$/, '');
    const byArea = (AREA_PAGES[word] ?? []).filter((p: string) => pages.includes(p));
    const byFolder = pages.filter((p) => p.startsWith(`${word}/`));
    const byName = pages.filter((p) => path.posix.basename(p, '.md') === word);
    const found = [...byArea, ...byFolder, ...byName];
    found.forEach(addPage);
    out.areas.push(word);
    if (!found.length) out.unknown.push(t);
  }
  return out;
}

/**
 * Build a brief. `for`: code (the owning sections and learnings), assets (also the art direction, target frames and
 * the area's asset pages), review (also the review context sections). The short parts (write-back, owners, learnings,
 * decisions, open questions, target frames) come first; the quoted sections fill the room left under BRIEF_MAX, and
 * any that do not fit are listed under "Not quoted" with their lines. `sections`, `learnings` and `decisions` count
 * what the markdown holds; `omitted` and `learningsListed` what it only names.
 * @param targets areas, wiki pages or project files
 */
export function buildBrief(projectRoot: string, targets: string[], { for: kind = 'code', now = new Date(), cache = true, cwd = projectRoot }: { for?: 'code' | 'assets' | 'review'; now?: Date; cache?: boolean; cwd?: string } = {}) {
  const ctx = wikiContext(projectRoot);
  const index = ownerIndex(projectRoot, { cache });
  const t = resolveTargets(index, projectRoot, targets, cwd);
  const wikiPath = (p: string) => `${ctx.wikiRel}/${p}`;
  const bodies = new Map<string, string | null>();
  const body = (p: string): string | null => {
    if (!bodies.has(p)) bodies.set(p, pageBody(ctx.wikiRoot, p));
    return bodies.get(p) ?? null;
  };
  const quoted: Quote[] = [];
  const quote = (page: string, section: string | null, line: number | null, why: string) => {
    if (quoted.some((q) => q.page === page && (q.section === section || q.section === null))) return;
    const b = body(page);
    if (b === null) return;
    const text = section ? markdownSection(b, section) : pageExcerpt(b);
    if (!text) return;
    quoted.push({ page, section, line, why, text: clipBlock(demote(text), section ? SECTION_MAX : PAGE_MAX) });
  };
  const owners = [];
  for (const file of t.files) {
    const o = ownersFrom(index, projectRoot, file);
    owners.push(o);
    for (const w of o.owners.slice(0, OWNERS_PER_FILE)) quote(w.page, w.section, w.line, `owns \`${file}\`: ${w.reason}`);
  }
  for (const p of t.pages) quote(p, null, null, 'named in the brief');
  if (kind === 'assets') {
    if (index.pages['art/direction.md']) quote('art/direction.md', null, null, 'the art direction every asset follows');
    for (const a of t.areas) for (const p of Object.keys(index.pages).filter((x) => x.startsWith('assets/') && path.posix.basename(x, '.md').includes(a))) quote(p, null, null, `asset page for ${a}`);
  }
  // a null review heading is the page's description (design/controls.md: the devices it promises): quoted on its own,
  // so it never stands in for the page's other sections, as a whole-page quote would
  const quoteDescription = (page: string) => {
    const d = index.pages[page]?.description;
    if (typeof d !== 'string' || !d.trim() || quoted.some((q) => q.page === page && (q.section === DESCRIPTION_SECTION || q.section === null))) return;
    quoted.push({ page, section: DESCRIPTION_SECTION, line: null, why: 'review context', text: d.trim() });
  };
  if (kind === 'review') {
    for (const [page, heading] of REVIEW_SECTIONS) {
      if (typeof page !== 'string') continue; // every review section names its page
      if (heading === null) quoteDescription(page);
      else quote(page, heading, null, 'review context');
    }
  }

  const seen = new Set<number>();
  const learnings: Learning[] = [];
  const addLearnings = (list: Learning[]) => list.forEach((l) => seen.has(l.line) || (seen.add(l.line), learnings.push(l)));
  if (t.files.length) addLearnings(learningsFor(projectRoot, { files: t.files, index }));
  for (const a of [...t.areas, ...(kind === 'assets' ? ['art'] : [])]) addLearnings(learningsFor(projectRoot, { area: a, index }));
  for (const p of t.pages) {
    const area = p.split('/')[0];
    if (area !== p) addLearnings(learningsFor(projectRoot, { area, index }));
  }

  const citing = new Set<string>(owners.flatMap((o) => o.decisions.map((d: Decision) => d.page)));
  // the ones citing a file of the brief first, then the newest: a long-lived game's first decisions are rarely the live ones
  const newest = newestDecisionsFirst<Decision>(index.decisions);
  const decisions = newest.filter((d) => citing.has(d.page)).concat(newest.filter((d) => !citing.has(d.page)));
  const questions: Array<{ page: string; line: string }> = [];
  // learnings.md's open problems are listed below by problem, never line by line
  for (const q of quoted) if (q.page !== 'learnings.md') for (const line of openQuestions(body(q.page) ?? '')) if (!questions.some((x) => x.line === line)) questions.push({ page: q.page, line });
  // learnings.md's open problems every time, whatever the targets: what is still open, which a whole-file read of a long
  // learnings.md never reaches (the section comes last). Counted by problem: the "Tried" lines `pixelriver wiki tried`
  // nests under one would otherwise crowd the next problems out of the brief
  const learningsFile = path.join(ctx.wikiRoot, 'learnings.md');
  const learningQuestions = existsSync(learningsFile) ? parseOpenProblems(readFileSync(learningsFile, 'utf8')) : [];

  const title = index.pages['game.md']?.title;
  const oneLiner = index.pages['game.md']?.description;
  const head = [
    `# Wiki brief: ${clipLine(targets.join(', '), 200)} (for ${kind})`,
    '',
    `${title ? `**${title}**: ` : ''}${oneLiner || '(game.md has no description yet)'}`,
    '',
    `Made ${isoDateTime(now)} by \`pixelriver wiki brief\` from ${ctx.wikiRel}/; the pages stay the source of truth.`,
    '',
    '## Write-back',
    '',
    ...[
      'When you change a fact a section below owns (a tuning value, a rule, a file), edit that row or section on its page.',
      // a code helper in a game with the playtest kit builds to the editor floor (pixelriver-editor.md §1) as the lead does
      ...(kind === 'code' && kitCopyDirs(projectRoot).length ? [`This game has the playtest kit, so the PixelRiver Editor: each value a feel row names (${wikiPath('design/feel.md')} ## Tuning, ${wikiPath('design/controls.md')} ## Feel parameters) goes into the game's knob set (\`defineKnobs\`), read where it is used, never copied into a const at startup; each kind of placed thing you add (an enemy, a crate, a pickup) is an entity type with its \`items\`, in the same edit (\`pixelriver guide pixelriver-editor\` §1).`] : []),
      'Record each gotcha or tool workaround with the exact command or location: `pixelriver wiki learn "<area>: <title>" --symptom "…" --cause "…" --fix "…" [--files a,b]`.',
      'End your report with one line per fact: `Learning: <area>: <gotcha and its fix>` or `Wiki: <page>: <what changed>`.',
    ].map((line, i) => `${i + 1}. ${line}`),
  ];
  if (t.unknown.length) head.push('', `No page matched ${clipLine(t.unknown.map((u) => `"${u}"`).join(', '), 300)}: name a page (\`design/controls.md\`), an area (${Object.keys(AREA_PAGES).slice(0, 8).join(', ')}, …) or a project file.`);
  if (owners.length) {
    head.push('', '## Owners');
    for (const o of owners.slice(0, OWNED_FILES_MAX)) {
      const top = o.owners.slice(0, OWNERS_PER_FILE).map((w) => `${wikiPath(w.page)}${w.line ? `:${w.line}` : ''}${w.section ? ` § ${w.section}` : ''} (${clipLine(w.reason, 200)})`);
      head.push(`- \`${o.file}\`${o.exists ? '' : ' (does not exist yet)'}: ${top.length ? top.join('; ') : 'no wiki page names it yet: add it to the Architecture map on tech/stack.md'}`);
    }
    if (owners.length > OWNED_FILES_MAX) head.push(`- … ${countOf(owners.length - OWNED_FILES_MAX, 'more file')}: pixelriver wiki owners <file>`);
  }
  // the short parts come before the quoted sections, so the cap never cuts them
  const ref = (l: Learning) => `(${wikiPath('learnings.md')}:${l.line})`;
  const full: Learning[] = [];
  const listed: Learning[] = [];
  let used = 0;
  for (const l of learnings) {
    const size = l.text.length + ref(l).length + 2;
    if (used + size <= LEARNINGS_MAX) {
      full.push(l);
      used += size;
    } else listed.push(l);
  }
  head.push('', '## Learnings', '');
  for (const l of full) head.push(`${l.text.replace(/^#{2,3}\s+/, '### ')}`, ref(l), '');
  if (listed.length) head.push(`More learnings for these targets (read them on the page): ${listed.slice(0, 30).map((l) => `${clipLine(l.title, 80)} ${ref(l)}`).join('; ')}${listed.length > 30 ? `; +${listed.length - 30} more` : ''}.`, '');
  if (!learnings.length) head.push(`No learning names these files or areas (${index.learnings.length} entr${index.learnings.length === 1 ? 'y' : 'ies'} in ${wikiPath('learnings.md')}).`, '');
  const shownDecisions = decisions.slice(0, DECISIONS_MAX);
  head.push('## Decisions', '');
  for (const d of shownDecisions) head.push(`- ${d.status ?? 'no status'}: ${clipLine(d.title, 160)} (${wikiPath(d.page)})${citing.has(d.page) ? ' — cites a file above' : ''}${d.supersededBy ? `, superseded by ${d.supersededBy}` : ''}`);
  if (decisions.length > DECISIONS_MAX) head.push(`- … ${decisions.length - DECISIONS_MAX} more in ${wikiPath('decisions/')}`);
  if (!decisions.length) head.push('None recorded.');
  if (questions.length || learningQuestions.length) {
    head.push('', '## Open questions', '', ...questions.slice(0, LIST_MAX).map((q) => `${clipLine(q.line, 300)} (${wikiPath(q.page)})`), ...(questions.length > LIST_MAX ? [`- … ${questions.length - LIST_MAX} more on the pages quoted`] : []));
    for (const p of learningQuestions.slice(0, LEARNING_QUESTIONS_MAX)) {
      head.push(`- ${clipLine(p.problem, 300)} (${wikiPath('learnings.md')}:${p.line})`);
      // the newest fix tried, so a helper does not try it again; the older ones stay on the page
      const last = p.tried[p.tried.length - 1];
      if (last) head.push(`  - ${countOf(p.tried.length, 'fix', 'fixes')} tried; newest${last.date ? ` ${last.date}` : ''}: ${clipLine(last.idea, 160)}${last.result ? ` — result: ${clipLine(last.result, 160)}` : ''}${p.tried.length > 1 ? ` (the others: ${wikiPath('learnings.md')}:${p.line})` : ''}`);
    }
    if (learningQuestions.length > LEARNING_QUESTIONS_MAX) head.push(`- … ${countOf(learningQuestions.length - LEARNING_QUESTIONS_MAX, 'more open problem')} in ${wikiPath('learnings.md')} ## Open questions`);
  }
  if ((kind === 'assets' || t.areas.includes('art') || t.pages.includes('art/direction.md')) && index.targets.length) head.push('', '## Target frames', '', ...index.targets.slice(0, LIST_MAX).map((f: string) => `- ${f}`), ...(index.targets.length > LIST_MAX ? [`- … ${index.targets.length - LIST_MAX} more in ${wikiPath('art/targets/')}`] : []));

  // the quoted sections fill the room left: each whole, or the one that no longer fits cut to the room, the rest listed
  const heading = (q: Quote) => `${wikiPath(q.page)}${q.section ? ` § ${q.section}` : ''}${q.line ? ` (line ${q.line})` : ''}`;
  const render = (picked: Quote[], rest: Quote[]) => {
    const md = [...head];
    if (picked.length) {
      md.push('', '## Sections');
      for (const q of picked) md.push('', `### ${heading(q)}`, '', `_${q.why}_`, '', q.text);
    }
    if (rest.length) md.push('', '## Not quoted', '', `The brief stops at ${BRIEF_MAX} characters; read these on their pages:`, ...rest.map((q) => `- ${heading(q)}: ${clipLine(q.why, 160)}`));
    return `${md.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
  };
  const picked: Quote[] = [];
  const rest = [...quoted];
  for (const q of quoted) {
    rest.shift();
    if (render([...picked, q], rest).length <= BRIEF_MAX) {
      picked.push(q);
      continue;
    }
    const room: number = BRIEF_MAX - render(picked, [q, ...rest]).length - heading(q).length - q.why.length - 120;
    const cut: Quote | null = room >= SECTION_MIN ? { ...q, text: clipBlock(q.text, room), cut: true } : null;
    if (cut && render([...picked, cut], rest).length <= BRIEF_MAX) picked.push(cut);
    else rest.push(q); // listed under Not quoted; a smaller section after it may still fit
  }
  const omitted = quoted.filter((q) => !picked.some((p) => p.page === q.page && p.section === q.section));
  let markdown = render(picked, omitted);
  if (markdown.length > BRIEF_MAX) markdown = `${markdown.slice(0, BRIEF_MAX - 80).replace(/\s+\S*$/, '')}\n\n… (cut at ${BRIEF_MAX} characters: give fewer targets)\n`; // only for very many targets
  const strip = ({ text, ...q }: Quote) => q;
  return {
    markdown,
    targets: t,
    owners,
    sections: picked.map(strip),
    omitted: omitted.map(strip),
    learnings: full.map(({ title, line }) => ({ title, line })),
    learningsListed: listed.map(({ title, line }) => ({ title, line })),
    decisions: shownDecisions.map(({ page, title, status }) => ({ page, title, status })),
  };
}

/**
 * The brief's markdown.
 */
export function wikiBrief(projectRoot: string, targets: string[], opts: { for?: 'code' | 'assets' | 'review'; now?: Date; cache?: boolean } = {}) {
  return buildBrief(projectRoot, targets, opts).markdown;
}
