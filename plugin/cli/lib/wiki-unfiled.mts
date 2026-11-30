// What the wiki does not hold yet (`pixelriver wiki unfiled`, lint-knowledge.mts, the wiki health line):
//   - owner decisions: a brief.md block that bears the owner's words (an Answer, a Relayed message, or a request whose
//     words are another session's message quoting the owner) that no decision page cites, no "(later request <time>)"
//     line in design/scope.md plans, and no "no decision: <why>" line marks;
//   - bake-offs: a bake-off under .pixelriver/bakeoffs/ that is not decided (`pixelriver bakeoff pick` never ran) and not given up
//     (`pixelriver bakeoff drop`), with the label a decision page or the owner's own words already name, so the exact pick
//     command can be given; one with no review yet gets the command its state allows (review it, add candidates, or
//     drop it).
// Reading only, a few small files: fast enough for the hooks.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { localStamp } from './dates.mts';
import { normalizeText, parseFrontmatter } from './frontmatter.mts';
import { BRIEF_FILE, wikiRootFor } from './wiki.mts';
import { readProject } from './project.mts';
import { bearsDecision, blockStamp, briefBlocks } from './brief-blocks.mts';
import { field } from './guards.mts';

/** The folder of decision pages in the wiki. */
export const DECISIONS_DIR = 'decisions';
const STAMP_DIR_RE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d+)?$/;
/** An owner quote shorter than this is too common to find a hand-written page by ("Yes", "OK"). */
const MIN_QUOTE_CHARS = 8;

const clip = (s: unknown, n: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
/** Text for containment checks: lower case, one space, straight quotes and apostrophes, no trailing punctuation. */
const flat = (s: unknown) => String(s ?? '').toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, '\'').replace(/\s+/g, ' ').replace(/[\s.!,;:]+$/, '').trim();

function readText(file: string) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/**
 * The project's wiki root (project.json paths.wiki), else pixelriver/wiki; pixelriver/wiki too when project.json cannot
 * be read. A paths.wiki that points outside the project is refused (wikiRootFor throws), never replaced by the default.
 */
function wikiOf(root: string, project: ReturnType<typeof readProject> | null | undefined) {
  let p = project;
  if (!p) {
    try {
      p = readProject(root);
    } catch {
      return path.join(root, 'pixelriver', 'wiki');
    }
  }
  return wikiRootFor(root, p);
}

/**
 * The decision pages: `{ path, file, title, description, status, from, q, sources, date, text }`; `from` is the
 * brief.md block time `pixelriver wiki decision` wrote (pixelriver_from), `q` the question of an Answer block it was written for
 * (pixelriver_q, from --q), `date` the page's day (its file name, else generated.at).
 */
export function decisionPages(wikiRoot: string) {
  const dir = path.join(wikiRoot, DECISIONS_DIR);
  let names = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.md') && n !== 'index.md' && !n.startsWith('_'));
  } catch {
    return [];
  }
  const out = [];
  for (const name of names.sort()) {
    const raw = readText(path.join(dir, name));
    if (raw === null) continue;
    const parsed = parseFrontmatter(normalizeText(raw));
    const data = parsed.error ? {} : parsed.data ?? {};
    const body = parsed.error ? normalizeText(raw) : parsed.body ?? '';
    const generated = typeof data.generated?.at === 'string' ? data.generated.at.slice(0, 10) : null;
    out.push({
      path: `${DECISIONS_DIR}/${name}`,
      file: name,
      title: typeof data.title === 'string' ? data.title : name.replace(/\.md$/, ''),
      description: typeof data.description === 'string' ? data.description : '',
      status: typeof data.status === 'string' ? data.status : null,
      from: data.pixelriver_from != null ? String(data.pixelriver_from) : null,
      q: Number.isInteger(Number(data.pixelriver_q)) && data.pixelriver_q != null && data.pixelriver_q !== '' ? Number(data.pixelriver_q) : null,
      sources: JSON.stringify(data.sources ?? ''),
      date: /^(\d{4}-\d{2}-\d{2})/.exec(name)?.[1] ?? generated,
      text: body,
    });
  }
  return out;
}

const dayMs = (d: string | null) => (d && /^\d{4}-\d{2}-\d{2}/.test(d) ? Date.parse(`${d.slice(0, 10)}T12:00:00Z`) : NaN);

/**
 * Which of a block's owner words the decision pages hold: `{ pages, missing }`.
 *   - A page written for the block (pixelriver_from is its time, or its sources cite brief.md and its heading) holds the
 *     words it quotes. A short word ("Yes", "Both") is held by such a page when it is the block's only word, when the
 *     page was written for that word's question (pixelriver_q, from --q), or when the page quotes it in quotation marks: one
 *     question of a multi-question Answer filed never files the others.
 *   - Any other live decision page holds the words of MIN_QUOTE_CHARS or more that it quotes in quotation marks, from
 *     any day (a session that starts or resumes another repeats the standing decisions each time), or anywhere in its text
 *     when it is from within a day of the block.
 *   - A word a "(later request <time>)" plan already holds (`planned`: the words of the blocks `pixelriver wiki request --at`
 *     planned) is filed by design/scope.md.
 * A block several decisions came in (a resumed session's first prompt) is filed once each of its words is.
 * @param [opts] `planned`: the flattened words of the planned blocks
 */
export function blockCoverage(block: { time: string | null; heading?: string; kind?: string; answered?: boolean; ownerWords: string[]; questions?: Array<{ n: number; answer: string }> }, pages: ReturnType<typeof decisionPages>, { planned = [] }: { planned?: string[] } = {}) {
  const answers = (block.kind === 'answer' || block.answered === true) && Array.isArray(block.questions) && block.questions.length;
  const items = answers ? block.questions!.filter((x) => String(x.answer ?? '').trim()).map((x) => ({ w: x.answer, n: x.n })) : block.ownerWords.map((w) => ({ w, n: null }));
  if (!block.time) return { pages: [], missing: items.map((i) => i.w) };
  const cites = pages.filter((p) => p.from === block.time || (!p.from && p.sources.includes('brief.md') && p.sources.includes(`"${block.heading}`)));
  const day = dayMs(block.time);
  const live = pages.filter((p) => p.status !== 'deprecated');
  const near = live.filter((p) => Math.abs(dayMs(p.date) - day) <= 86_400_000);
  const hay = (p: ReturnType<typeof decisionPages>[number]) => flat(`${p.title}\n${p.description}\n${p.text}`);
  // a quotation that opens with the words (a short word: the whole quotation, "no" is not "none")
  const quotes = (p: ReturnType<typeof decisionPages>[number], q: string) => new RegExp(`"${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${q.length < MIN_QUOTE_CHARS ? '(?![\\p{L}\\p{N}])' : ''}`, 'u').test(hay(p));
  const single = items.length === 1;
  const plan = { path: 'design/scope.md' };
  const by = new Set<{ path: string }>();
  const missing = [];
  for (const { w, n } of items) {
    const q = flat(w);
    const short = q.length < MIN_QUOTE_CHARS;
    const hit = short
      ? (single && cites[0]) || cites.find((p) => n !== null && p.q === n) || cites.find((p) => quotes(p, q))
      : cites.find((p) => hay(p).includes(q)) || near.find((p) => hay(p).includes(q)) || live.find((p) => quotes(p, q)) || (planned.some((t) => t.includes(q)) ? plan : null);
    if (hit) by.add(hit);
    else missing.push(w);
  }
  return { pages: [...by], missing };
}

/** The time stamps of design/scope.md's "(later request <time>)" lines: blocks `pixelriver wiki request --at` planned. */
function plannedStamps(wikiRoot: string) {
  const text = readText(path.join(wikiRoot, 'design', 'scope.md')) ?? '';
  return new Set([...text.matchAll(/\(later request\b([^)]*)\)/gi)].map((m) => blockStamp(m[1])).filter(Boolean));
}

/** The command lines that file a block. */
export function fileCommands(block: ReturnType<typeof briefBlocks>[number]) {
  const at = `--at "${block.time ?? block.heading}"`;
  const q = block.kind === 'answer' && block.questions.length > 1 ? ' --q <n>' : '';
  // several decisions in one message: each page cites the words it rests on, so the block is filed word by word
  const src = block.kind !== 'answer' && block.ownerWords.length > 1 ? ' --source "<the owner\'s words it decides, word for word>"' : '';
  return {
    decide: `pixelriver wiki decision "<what was decided>" --why "<why>" ${at}${q}${src} [--changes <page>]`,
    none: `pixelriver wiki decision ${at} --na "<why it decides nothing>"`,
  };
}

/**
 * The brief.md blocks with owner words that are not filed yet, oldest first: `{ kind, heading, line, time, ownerWords,
 * missing (the words no decision page holds), filedBy (the pages that hold the others), questions, commands }`.
 * @param root project root
 */
export function unfiledDecisions(root: string, { wikiRoot, project, brief, pages }: { wikiRoot?: string; project?: ReturnType<typeof readProject> | null; brief?: string | null; pages?: ReturnType<typeof decisionPages> } = {}) {
  const wiki = wikiRoot ?? wikiOf(root, project);
  const text = brief === undefined ? readText(path.join(root, ...BRIEF_FILE.split('/'))) : brief;
  if (!text) return [];
  const decisions = pages ?? decisionPages(wiki);
  const planned = plannedStamps(wiki);
  const blocks = briefBlocks(text);
  // the words of the planned blocks: the same words relayed again in another block are planned too
  const plannedWords = blocks.filter((b) => b.time && planned.has(b.time)).flatMap((b) => [...b.ownerWords, ...(b.kind === 'request' && !b.ownerWords.length ? b.texts : [])]).map(flat);
  const out = [];
  for (const b of blocks) {
    if (!bearsDecision(b) || b.noDecision || (b.time && planned.has(b.time))) continue;
    const c = blockCoverage(b, decisions, { planned: plannedWords });
    if (c.missing.length) out.push({ ...b, missing: c.missing, filedBy: c.pages.map((p) => p.path), commands: fileCommands(b) });
  }
  return out;
}

/** Words of a label or a text: lower case, letters and digit runs apart ("kit3d" → kit, 3d; "3D kit" → 3d, kit). */
function tokens(s: unknown) {
  const out = new Set<string>();
  for (const w of String(s ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u)) for (const t of w.match(/\p{L}+|\p{N}+\p{L}?/gu) ?? []) if (t.length >= 2 || /\d/.test(t)) out.add(t);
  return out;
}
const labelIn = (label: string, text: unknown) => {
  const want = tokens(label);
  if (!want.size) return false;
  const have = tokens(text);
  return [...want].every((t) => have.has(t));
};
const mentions = (text: unknown, aspect: string) => new RegExp(`(^|[^\\w-])${aspect.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i').test(String(text ?? ''));

/**
 * The candidate an open bake-off's pick is already named as: the owner's own words in a brief.md block that mentions
 * the aspect, else the title, then the description, of a decision page that mentions it. Only a text that names
 * exactly one label counts. `{ label, why, where }` or null.
 */
export function namedPick(aspect: string, labels: string[], { blocks, pages }: { blocks: ReturnType<typeof briefBlocks>; pages: ReturnType<typeof decisionPages> }) {
  const owned = blocks.filter((b) => bearsDecision(b) && mentions(b.texts.join('\n'), aspect));
  const deciding = pages.filter((p) => p.status !== 'deprecated' && mentions(`${p.title}\n${p.description}\n${p.text}`, aspect));
  const one = (text: unknown) => {
    const hit = labels.filter((l) => labelIn(l, text));
    return hit.length === 1 ? hit[0] : null;
  };
  for (const b of owned) {
    for (const w of b.ownerWords) {
      const label = one(w);
      if (!label) continue;
      const page = deciding.find((p) => one(p.title) === label || one(p.description) === label);
      return { label, words: w, where: page ? page.path : `brief.md "${b.heading}"` };
    }
  }
  for (const field of ['title', 'description'] as const) {
    for (const p of deciding) {
      const label = one(p[field]);
      if (label) return { label, words: null, where: p.path };
    }
  }
  return null;
}

/**
 * The command for an open bake-off that works in its state: with no review yet, review it (two candidates or more) or
 * add candidates, or drop it when it was given up; once reviewed, the pick with the named label and the owner's words,
 * else their page.
 */
function pickCommand(aspect: string, labels: string[], named: ReturnType<typeof namedPick>, judged = true) {
  const drop = `pixelriver bakeoff drop ${aspect} --why "<why it was given up>"`;
  if (!judged) {
    return labels.length >= 2
      ? `run its review: pixelriver bakeoff review ${aspect}; or, if it was given up: ${drop}`
      : `${labels.length ? 'one candidate' : 'no candidates'}, so no review can run: add candidates (pixelriver bakeoff add ${aspect} --label <name> --source <id> --files <paths>) and review them; or, if it was given up (made another way): ${drop}`;
  }
  if (!named) return `the owner has not picked yet: pixelriver bakeoff review ${aspect} (their page), or once they say which: pixelriver bakeoff pick ${aspect} <${labels.join('|') || 'label'}> --by human --why "<their words>"`;
  const why = named.words && !named.words.includes('\'') ? `the owner: "${clip(named.words, 120)}" (${named.where})` : `the owner's pick, recorded in ${named.where}`;
  return `${named.where} names ${named.label}: pixelriver bakeoff pick ${aspect} ${named.label} --by human --why '${why.replace(/'/g, '')}'`;
}

/**
 * The bake-offs not decided yet: `{ aspect, since, status, labels, judged, waiting, agent, named, command }`. `judged`:
 * a review ran (the owner's pick is what is missing); one with no review yet is still being run.
 * @param root project root
 */
export function openBakeoffs(root: string, { blocks = [], pages = [] }: { blocks?: ReturnType<typeof briefBlocks>; pages?: ReturnType<typeof decisionPages> } = {}) {
  const dir = path.join(root, '.pixelriver', 'bakeoffs');
  let aspects = [];
  try {
    aspects = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  } catch {
    return [];
  }
  const out = [];
  for (const aspect of aspects) {
    const stamp = (readText(path.join(dir, aspect, 'current')) ?? '').trim();
    if (!STAMP_DIR_RE.test(stamp)) continue;
    let data;
    try {
      data = JSON.parse(readFileSync(path.join(dir, aspect, stamp, 'bakeoff.json'), 'utf8'));
    } catch {
      out.push({ aspect, since: null, status: 'unreadable', labels: [], judged: false, waiting: false, agent: null, named: null, command: `pixelriver bakeoff show ${aspect} (its bakeoff.json does not read)` });
      continue;
    }
    // decided (pixelriver bakeoff pick), or given up with a reason (pixelriver bakeoff drop)
    if (!data || typeof data !== 'object' || data.status === 'decided' || data.status === 'dropped') continue;
    const labels = (Array.isArray(data.candidates) ? data.candidates : []).map((c: unknown) => field(c, 'label')).filter((l: unknown) => typeof l === 'string');
    const reviews = Array.isArray(data.reviews) ? data.reviews : [];
    const last = [...reviews].reverse().find((r) => r?.agent && r?.blind?.labels) ?? null;
    let agent = null;
    if (last) {
      const map = last.blind.labels;
      const means = Object.entries(last.agent.means ?? {}).map(([k, v]) => `${map[k] ?? k} ${v}`).join(', ');
      agent = { pick: map[last.agent.pick] ?? last.agent.pick ?? null, tie: last.agent.tie === true, positional: last.agent.positional === true, means };
    }
    const named = labels.length ? namedPick(aspect, labels, { blocks, pages }) : null;
    const judged = reviews.length > 0;
    out.push({
      aspect,
      // "2026-11-02 07:23" (local) for its ISO time, the text as given when it does not parse, "?" when it has none
      since: data.createdAt === undefined || data.createdAt === null ? '?' : localStamp(data.createdAt),
      status: String(data.status ?? 'open'),
      labels,
      judged,
      waiting: reviews.some((r: unknown) => field(r, 'status') === 'pending'),
      agent,
      named,
      command: pickCommand(aspect, labels, named, judged),
    });
  }
  return out;
}

/** One line for an open bake-off. */
export function bakeoffLine(b: ReturnType<typeof openBakeoffs>[number]) {
  const judge = b.agent ? `; agent judge ${b.agent.tie ? 'tie' : `picked ${b.agent.pick}`}: ${b.agent.means}${b.agent.positional ? ', positional' : ''}` : '';
  const state = b.status === 'unreadable' ? 'unreadable' : b.judged ? `${b.waiting ? 'waiting for the owner\'s pick' : 'not picked'} since ${b.since}` : `no review yet (since ${b.since})`;
  return `${b.aspect}: ${state} (${b.labels.join(' vs ') || 'no candidates'}${judge}); ${b.command}`;
}

/**
 * Everything not filed: `{ decisions, bakeoffs, count }` (count: the owner decisions plus the judged bake-offs; one
 * still being run is listed, not counted).
 * @param root project root
 */
export function unfiledItems(root: string, { wikiRoot, project }: { wikiRoot?: string; project?: ReturnType<typeof readProject> | null } = {}) {
  const wiki = wikiRoot ?? wikiOf(root, project);
  const brief = readText(path.join(root, ...BRIEF_FILE.split('/')));
  const pages = decisionPages(wiki);
  const decisions = unfiledDecisions(root, { wikiRoot: wiki, brief, pages });
  const bakeoffs = openBakeoffs(root, { blocks: brief ? briefBlocks(brief) : [], pages });
  return { decisions, bakeoffs, count: decisions.length + bakeoffs.filter((b) => b.judged).length };
}

/** The counts for the wiki health line: `{ count, decisions, bakeoffs }`; zeros when nothing can be read. */
export function unfiledCount(root: string, opts: Parameters<typeof unfiledItems>[1] = {}) {
  if (!existsSync(path.join(root, ...BRIEF_FILE.split('/'))) && !existsSync(path.join(root, '.pixelriver', 'bakeoffs'))) return { count: 0, decisions: 0, bakeoffs: 0 };
  const u = unfiledItems(root, opts);
  const bakeoffs = u.bakeoffs.filter((b) => b.judged).length;
  return { count: u.decisions.length + bakeoffs, decisions: u.decisions.length, bakeoffs };
}

/** "3 (2 owner decisions, 1 bake-off)" for the health line. */
export function unfiledSummary(u: ReturnType<typeof unfiledCount>) {
  const parts = [u.decisions ? `${u.decisions} owner decision${u.decisions === 1 ? '' : 's'}` : '', u.bakeoffs ? `${u.bakeoffs} bake-off${u.bakeoffs === 1 ? '' : 's'}` : ''].filter(Boolean);
  return `${u.count}${parts.length ? ` (${parts.join(', ')})` : ''}`;
}

/**
 * The owner words of a block no decision page holds yet, the first quoted and clipped, for a listing line: `"Yes, tell
 * it" (+1 more)`, or `"…" (1 of 7 words unfiled; the rest in decisions/a.md)` when pages hold the others.
 */
export function blockWords(b: ReturnType<typeof unfiledDecisions>[number], n = 100) {
  const left = b.missing ?? b.ownerWords;
  const w = left[0] ?? b.texts[0] ?? '';
  const part = b.missing && b.missing.length < b.ownerWords.length
    ? ` (${b.missing.length} of ${b.ownerWords.length} quoted words in no decision page${b.filedBy?.length ? `; the rest in ${b.filedBy.join(', ')}` : ''})`
    : left.length > 1 ? ` (+${left.length - 1} more)` : '';
  return `"${clip(w, n)}"${part}`;
}
