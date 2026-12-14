// The owner's words kept, and decisions filed: brief.md Answer and Relayed blocks (the prompt hook, the question hook
// and `pixelriver wiki capture` write them word for word, as a request is), the "no decision: <why>" mark, and `pixelriver wiki
// decision`, which writes a filled decision page that cites the block it comes from (pixelriver_from), links it from the
// pages it changes, deprecates the one it replaces and logs it. `pixelriver wiki unfiled` (wiki-unfiled.mts) then counts the
// block as filed.
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { normalizeText } from './frontmatter.mts';
import { styled, textStyle } from './eol.mts';
import { CliError, count } from './output.mts';
import { BRIEF_FILE, appendLog, buildIndexes, fenceBlanked, newPage, normalizePagePath } from './wiki.mts';
import { addBlockLine, appendBriefBlock, cardsForRedaction as cardsFor, fencedWords, readBrief, redactedNote, redactRequest, requestStamp, significantWords } from './wiki-request.mts';
import { bearsDecision, blocksAt, briefBlocks, firstRequestBlock, headingSections } from './brief-blocks.mts';
import { chosenOptions } from './owner-words.mts';
import { DECISIONS_DIR, decisionPages } from './wiki-unfiled.mts';
import { localDate as localDay } from './dates.mts';

const normText = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
const oneLine = (s: unknown, n = 200) => {
  const t = normText(s);
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** The key of an answer: its questions and answers, so the same words to another question are a new answer. */
const answerKey = (questions: ReadonlyArray<{ question: string; answer: string }>) => normText(questions.map((q) => `${q.question}\n${q.answer}`).join('\n'));

/**
 * Record the owner's answers word for word under "Answer <time>" in brief.md, unless the same answers to the same
 * questions are there. `questions` (a question tool's [{ n, header, question, options, answer }]) or `words` with the
 * `question` lines the last assistant message asked.
 * @param root project root
 */
export function recordAnswer(root: string, { questions = null, words = null, question = null, by = 'the PixelRiver prompt hook', now = new Date(), env = process.env, cards }: {
  questions?: Array<{ n?: number; header?: string; question: string; options?: string[]; answer: string }> | null;
  words?: string | null; question?: string[] | string | null; by?: string; now?: Date; env?: Record<string, string | undefined>; cards?: any;
} = {}): { written: boolean; time: string | null; heading: string; redacted: number; questions: number } {
  const redactWith = cards === undefined ? cardsFor(root) : cards;
  let redacted = 0;
  const safe = (s: unknown) => {
    const r = redactRequest(String(s ?? '').replace(/\r\n?/g, '\n').trim(), { env, cards: redactWith });
    redacted += r.count;
    return r.text;
  };
  const asked = (Array.isArray(question) ? question : question ? [question] : []).map((l) => oneLine(l, 300)).filter(Boolean);
  const qs = questions?.length
    ? questions.map((q, i) => ({ n: q.n ?? i + 1, header: oneLine(q.header ?? '', 60).replace(/:/g, ' '), question: oneLine(q.question, 400), options: (q.options ?? []).map((o) => oneLine(o, 120)), answer: safe(q.answer) }))
    : [{ n: 1, header: '', question: asked.join(' '), options: [], answer: safe(words) }];
  if (!qs.some((q) => q.answer)) throw new CliError('an answer needs the owner\'s words', 2);
  const key = answerKey(qs);
  const tool = Boolean(questions?.length);
  const r = appendBriefBlock(root, {
    now,
    same: (text) => {
      const hit = briefBlocks(text).find((b) => b.kind === 'answer' && answerKey(b.questions) === key);
      return hit ? { time: hit.time, heading: hit.heading } : null;
    },
    heading: (time) => `Answer ${time}`,
    lines: (time) => {
      if (!tool) {
        return ['', `${time}, the owner, answering the question just asked (recorded by ${by}):`, '', ...(asked.length ? [...asked.map((l) => `> ${l}`), ''] : []), ...fencedWords(qs[0].answer, { redacted })];
      }
      const out = ['', `${time}, the owner answered ${qs.length} question${qs.length === 1 ? '' : 's'} (recorded by ${by}):`];
      for (const q of qs) {
        out.push('', `Q${q.n}${q.header ? ` ${q.header}` : ''}: ${q.question || '(the question was not recorded)'}`);
        if (q.options.length) out.push(`Options: ${q.options.join(' | ')}`);
        out.push('', ...fencedWords(q.answer));
      }
      if (redacted) out.push('', redactedNote(redacted));
      return out;
    },
  });
  return { ...r, redacted, questions: qs.length };
}

/**
 * Record what the owner wrote while the questions of an asynchronous question tool were open, word for word under
 * "Reply while questions were open <time>" in brief.md, unless the same words are there under that kind at the same
 * minute (the same event again; the same words on another day are another reply). It is neither
 * an answer (a hook cannot tell which question the words answer, if any) nor a request: the agent reads it and files
 * what it decides.
 * @param root project root
 * @param o `words`: the owner's message; `tool` and `count`: the question tool and how many questions it asked
 */
export function recordReply(root: string, { words, tool, count: asked = 0, by = 'the PixelRiver prompt hook', now = new Date(), env = process.env }: {
  words: string; tool: string; count?: number; by?: string; now?: Date; env?: Record<string, string | undefined>;
}): { written: boolean; time: string | null; heading: string; redacted: number } {
  const text = redactRequest(String(words ?? '').replace(/\r\n?/g, '\n').trim(), { env, cards: cardsFor(root) });
  if (!text.text) throw new CliError('a reply needs the owner\'s words', 2);
  const want = normText(text.text);
  const r = appendBriefBlock(root, {
    now,
    same: (brief) => {
      const hit = briefBlocks(brief).find((b) => b.kind === 'reply' && normText(b.texts.join('\n')) === want && b.time?.startsWith(requestStamp(now)) === true);
      return hit ? { time: hit.time, heading: hit.heading } : null;
    },
    heading: (time) => `Reply while questions were open ${time}`,
    lines: (time) => [
      '',
      `${time}, the owner, while ${asked > 0 ? count(asked, 'question') : 'questions'} asked through ${oneLine(tool, 60)} had no answer on record (recorded by ${by}; which of them these words answer, if any, is the agent's to read):`,
      '',
      ...fencedWords(text.text, { redacted: text.count }),
    ],
  });
  return { ...r, redacted: text.count };
}

/**
 * Record a message from another session that quotes the owner under "Relayed <time> from <name>": who relayed it,
 * the owner's words it quotes (listed apart: the rest of the message is the relaying session's), then the whole
 * message word for word. Not written when the same message is already in brief.md (any block kind: an older PixelRiver
 * recorded a session's first prompt as a request).
 * @param root project root
 */
export function recordRelay(root: string, { kind = 'cross-session', from = null, fromName = null, body, ownerWords = [], by = 'the PixelRiver prompt hook', now = new Date(), env = process.env, cards }: {
  kind?: string; from?: string | null; fromName?: string | null; body?: string; ownerWords?: string[]; by?: string;
  now?: Date; env?: Record<string, string | undefined>; cards?: any;
} = {}): { written: boolean; time: string | null; heading: string; redacted: number } {
  const redactWith = cards === undefined ? cardsFor(root) : cards;
  const text = redactRequest(String(body ?? '').replace(/\r\n?/g, '\n').trim(), { env, cards: redactWith });
  const words = ownerWords.map((w) => redactRequest(String(w), { env, cards: redactWith }).text.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const name = oneLine(fromName ?? from ?? 'another session', 80).replace(/[#\n]/g, ' ');
  const want = normText(text.text);
  const r = appendBriefBlock(root, {
    now,
    same: (brief) => {
      const hit = briefBlocks(brief).find((b) => b.texts.some((t) => normText(t) === want) || normText(b.texts.join('\n\n')) === want);
      return hit ? { time: hit.time, heading: hit.heading } : null;
    },
    heading: (time) => `Relayed ${time} from ${name}`,
    lines: (time) => [
      '',
      `${time}, a message from ${name}${from ? ` (${oneLine(from, 80)})` : ''}${relayKind(kind, name)}: its own words, quoting the owner (recorded by ${by}).`,
      '',
      'The owner\'s words it quotes:',
      '',
      ...words.map((w) => `- "${w}"`),
      '',
      ...fencedWords(text.text, { redacted: text.count }),
    ],
  });
  return { ...r, redacted: text.count };
}

/** ", another session" after the sender's name, unless the name already says what it is. */
function relayKind(kind: string, name: string) {
  const what = kind === 'started-by' ? 'the session that started this one' : 'another session';
  return name.toLowerCase().includes(what) ? '' : `, ${what}`;
}

/** Insert `add` after the last non-blank line of [from, to). */
function insertAtEnd(lines: string[], from: number, to: number, add: string[]) {
  let at = to;
  while (at > from && !lines[at - 1].trim()) at -= 1;
  lines.splice(at, 0, ...add, ...(at < lines.length && lines[at].trim() ? [''] : []));
}

/**
 * Write "no decision: <why>" under a block (its words decide nothing), unless one is there.
 * @returns written
 */
export function markNoDecision(root: string, block: Block, why: unknown): boolean {
  if (block.noDecision) return false;
  return addBlockLine(root, block, `no decision: ${oneLine(why, 300)}`, (text, head) => briefBlocks(text).find((b) => b.line === head.line + 1)?.noDecision != null);
}

/**
 * The block `--at` names among the blocks that bear owner words (any block kind when none does, then the First request
 * by the time on its "<date time>, <who>:" line).
 */
export function findBlock(root: string, at: unknown) {
  const text = readBrief(root) ?? '';
  const all = briefBlocks(text);
  const owned = all.filter(bearsDecision);
  let hits = blocksAt(owned, at);
  if (!hits.length) hits = blocksAt(all, at);
  if (!hits.length) {
    const first = firstRequestBlock(text);
    if (first) hits = blocksAt([first], at);
  }
  const list = (bs: Block[]) => bs.map((b) => `"${b.heading}"`).join(', ');
  if (!hits.length) throw new CliError(`no block at "${at}" in ${BRIEF_FILE} (blocks with the owner's words: ${list(owned) || 'none'}); give their words with --source "<their words>" instead`, 1);
  if (hits.length > 1) throw new CliError(`"${at}" matches ${hits.length} blocks (${list(hits)}): give the full time`, 1);
  return hits[0];
}

/** A file name from an explicit --slug: its own words kept (a "no" or a plural is the decision's meaning), kebab-case. */
export function givenSlug(slug: string): string {
  return String(slug).toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'decision';
}

/** A file name from the decision's words: its first meaning words (all its words when it has fewer than 3), kebab-case. */
export function decisionSlug(what: unknown) {
  const words = [...significantWords(what)].slice(0, 6);
  const raw = (words.length >= 3 ? words.join('-') : String(what).toLowerCase()).normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');
  return raw.slice(0, 50).replace(/-+$/, '') || 'decision';
}

/** A wiki page path from what a user may type: "tech/stack.md", "/tech/stack.md", "pixelriver/wiki/tech/stack.md". */
function pagePath(wikiRoot: string, p: unknown) {
  let rel = String(p).trim().replace(/\\/g, '/').replace(/^\/+/, '');
  const wikiRel = path.basename(wikiRoot);
  if (rel.startsWith(`pixelriver/${wikiRel}/`)) rel = rel.slice(`pixelriver/${wikiRel}/`.length);
  if (!rel.endsWith('.md')) rel = `${rel}.md`;
  return normalizePagePath(rel);
}

/** Add "- [<title>](/<page>)" under `## Decisions` on a page (the heading made before ## Open questions, else at the end). */
function linkFrom(wikiRoot: string, rel: string, title: string, target: string) {
  const file = path.join(wikiRoot, rel);
  const raw = readFileSync(file, 'utf8');
  const style = textStyle(raw);
  const lines = normalizeText(raw).split('\n');
  const link = `- [${title.replace(/[[\]]/g, '')}](/${target})`;
  if (lines.some((l) => l.includes(`(/${target})`))) return false;
  const heads = headingSections(fenceBlanked(lines.join('\n')));
  const sec = heads.find((h) => h.level === 2 && /^decisions\b/i.test(h.text));
  if (sec) insertAtEnd(lines, sec.line + 1, sec.end, [link]);
  else {
    const open = heads.filter((h) => h.level === 2).at(-1);
    const at = open && /^open questions\b/i.test(open.text) ? open.line : lines.length;
    let pos = at;
    while (pos > 0 && !lines[pos - 1].trim()) pos -= 1;
    lines.splice(pos, at - pos, '', '## Decisions', '', link, '');
  }
  const out = `${lines.join('\n').replace(/\n*$/, '')}\n`;
  writeFileSync(file, styled(out, style));
  return true;
}

/** Set status: deprecated and superseded_by on a page's frontmatter lines (the rest of it left as written). */
function deprecate(wikiRoot: string, rel: string, by: string) {
  const file = path.join(wikiRoot, rel);
  const raw = readFileSync(file, 'utf8');
  const style = textStyle(raw);
  const text = normalizeText(raw);
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return false;
  const set = (fm: string, key: string, value: string) => (new RegExp(`^${key}:.*$`, 'm').test(fm) ? fm.replace(new RegExp(`^${key}:.*$`, 'm'), `${key}: ${value}`) : `${fm}\n${key}: ${value}`);
  const fm = set(set(m[1], 'status', 'deprecated'), 'superseded_by', `/${by}`);
  const out = `---\n${fm}\n---\n${text.slice(m[0].length)}`;
  writeFileSync(file, styled(out, style));
  return true;
}

/** A block of brief.md as briefBlocks reads it. */
type Block = ReturnType<typeof briefBlocks>[number];

const BY_OWNER = new Set(['user', 'owner', 'human']);

/**
 * `pixelriver wiki decision`: write decisions/<date>-<slug>.md filled (status stable, no TODO(pixelriver)): Context (--why),
 * Decision (what, who and when, and the owner's words from the brief.md block it cites), Alternatives (--instead, or
 * the options of an answered question they did not pick), Consequences (the pages it changes), Open questions: None.
 * An owner decision needs their words: --at names the block (an Answer, a Relayed message, a request), or --source
 * gives the words, which are recorded first as an Answer block so they reach brief.md word for word. Several --source
 * (one decision resting on several of the owner's quotes) are each quoted; they need --at, the block that holds them.
 * A page for one question of an Answer block (--q) records it (pixelriver_q), so it files only that question's answer.
 * The same block and words already filed by a decision page (or, with no block, a page with the same title) is
 * refused with that page's path; `update` writes that page again in place instead.
 * @param root project root
 */
export function writeDecision(root: string, wikiRoot: string, { what, why, by = null, source = null, at = null, q = null, instead = [], changes = [], supersedes = null, slug = null, update = false, now = new Date(), env = process.env, cards }: {
    what: string; why: string; by?: string | null; source?: string | string[] | null; at?: string | null; q?: number | null;
    instead?: string[]; changes?: string[]; supersedes?: string | null; slug?: string | null; update?: boolean; now?: Date;
    env?: Record<string, string | undefined>; cards?: ReturnType<typeof cardsFor>;
  }) {
  // the page is committed: anything that looks like a key is replaced first, as in brief.md
  const redactWith = cards === undefined ? cardsFor(root) : cards;
  let redacted = 0;
  const safe = (s: unknown) => {
    const r = redactRequest(String(s ?? '').replace(/\r\n?/g, '\n').trim(), { env, cards: redactWith });
    redacted += r.count;
    return r.text;
  };
  const title = oneLine(safe(what), 160);
  if (!title) throw new CliError('say what was decided: pixelriver wiki decision "<what was decided>" --why "<why>"', 2);
  const context = safe(why);
  if (!context) throw new CliError('--why "<why it was decided: the question, the constraint>" is needed (it becomes the page\'s Context)', 2);
  const raw = (Array.isArray(source) ? source : source ? [source] : []).map((s) => String(s).trim()).filter(Boolean);
  const given = raw.map(safe);
  instead = instead.map(safe);
  if (slug) slug = safe(slug);
  const who = by == null ? (at || given.length ? 'owner' : 'agent') : BY_OWNER.has(String(by).toLowerCase()) ? 'owner' : String(by).toLowerCase() === 'agent' ? 'agent' : null;
  if (!who) throw new CliError(`--by takes user or agent (got "${oneLine(by, 30)}")`, 2);
  if (who === 'owner' && !at && !given.length) throw new CliError('an owner decision cites their words: --at "<the brief.md block time>" (an Answer or Relayed block the hooks recorded) or --source "<their words, word for word>"', 2);
  const pages = changes.map((p) => pagePath(wikiRoot, p));
  for (const p of pages) if (!existsSync(path.join(wikiRoot, p))) throw new CliError(`--changes ${p}: no such page in the wiki`, 1);
  const old = supersedes ? pagePath(wikiRoot, supersedes) : null;
  if (old && !existsSync(path.join(wikiRoot, old))) throw new CliError(`--supersedes ${old}: no such page in the wiki`, 1);
  if (given.length > 1 && !at) throw new CliError('several --source quotes need --at "<the brief.md block time>" (the block that holds them); with no block, give one --source and it is recorded first', 2);
  const notes = [];
  if (redacted) notes.push(`${count(redacted, 'value')} that looked like a key replaced with [redacted…] in the decision: keys stay out of the wiki`);
  let block = at ? findBlock(root, at) : null;
  let recorded = null;
  if (given.length && !block && who === 'owner') {
    recorded = recordAnswer(root, { words: raw[0], by: 'pixelriver wiki decision', now, env, cards: redactWith });
    block = findBlock(root, recorded.time);
  } else if (given.length && block) {
    const hay = normText([...block.texts, ...block.ownerWords].join('\n')).toLowerCase();
    for (const s of given) if (!hay.includes(normText(s).toLowerCase())) notes.push(`--source "${oneLine(s, 80)}" is not in ${BRIEF_FILE} "${block.heading}" word for word: the page quotes it as given`);
  }
  // an Answer block, or a request that answers the question just asked (brief-blocks.mts `answered`)
  const answers = block?.kind === 'answer' || block?.answered === true;
  const question = answers ? (q ? block!.questions.find((x) => x.n === Number(q)) : block!.questions.length === 1 ? block!.questions[0] : null) : null;
  if (q && answers && !question) throw new CliError(`--q ${q}: "${block!.heading}" has questions ${block!.questions.map((x) => x.n).join(', ')}`, 2);
  const words = given.length ? given : question ? [question.answer] : block?.ownerWords ?? [];
  // the same block and words filed again (a retried command, a resumed session): refuse, or rewrite that page with
  // --update; never a second page (decisions/<day>-<slug>-2.md)
  const same = filedBy(wikiRoot, { block, q: q && question ? question.n : null, words, title });
  if (same && !update) {
    throw new CliError(`${same.why} already filed by ${same.page.path} ("${oneLine(same.page.title, 100)}"): nothing written`, 1, {
      error: {
        code: 'decision-filed',
        page: same.page.path,
        fix: same.exact
          ? `${same.page.path} stays as it is; to rewrite it with this decision, run the same command with --update; a different decision from the same block cites its own words with --source "<the owner's words it decides>"`
          : `${same.page.path} stays as it is: it quotes ${same.quotes.length} of the block's words and this decision ${words.length}, so it already files them (--update rewrites a page only for the same words)`,
      },
    });
  }
  if (same && !same.exact) {
    // --update would drop the page's other quotes (another decision's words): never
    // (block is set: filedBy gives exact: false only from its block?.time branch)
    throw new CliError(`--update: ${same.page.path} ("${oneLine(same.page.title, 100)}") quotes other words of ${BRIEF_FILE} "${block!.heading}" too (${same.quotes.length} quotes, this decision ${words.length}): rewriting it would drop them; nothing written`, 1, {
      error: { code: 'decision-filed', page: same.page.path, fix: `--update rewrites a page with the same quoted words; to change ${same.page.path}, run its own command again with all of its --source words and --update` },
    });
  }
  const day = /^(\d{4}-\d{2}-\d{2})/.exec(block?.time ?? '')?.[1] ?? localDay(now);
  const relayed = block?.kind === 'relayed' || (block?.kind === 'request' && !block.answered && block.ownerWords.length > 0);
  const relayer = block?.kind === 'relayed' ? block.from : relayed ? 'the session that started this one' : null;
  const byText = who === 'owner' ? `the owner${relayer ? `, relayed by ${relayer}` : ''}` : 'the agent (an agent choice the owner can override)';
  const cite = block ? `${BRIEF_FILE} "${block.heading}"` : null;
  const picked = question ? chosenOptions(question) : [];
  const alts = instead.length
    ? instead.map((s) => `- ${oneLine(s, 400)}`)
    : question && question.options.length
      ? question.options.filter((o) => !picked.includes(o)).map((o) => `- ${o}: offered, not picked`)
      : [`- None recorded: ${who === 'owner' ? 'the owner was offered' : 'the agent weighed'} no other option in writing.`];
  const rel = same ? same.page.path : `${DECISIONS_DIR}/${uniqueFile(wikiRoot, `${day}-${slug ? givenSlug(slug) : decisionSlug(title)}`)}`;
  const links = pages.map((p) => `[${p.replace(/\.md$/, '')}](/${p})`);
  const body = [
    `# ${title}`,
    '',
    `Part of the [game wiki](/game.md). Listed in [Decisions](/decisions/index.md).${links.length ? ` Changes ${links.join(', ')}.` : ''}${old ? ` Replaces [${old.replace(/\.md$/, '')}](/${old}).` : ''}`,
    '',
    '## Context',
    '',
    context,
    ...(question?.question ? ['', `The question: ${question.question}`] : answers && block!.asked.length ? ['', `The question: ${block!.asked.join(' ')}`] : []),
    '',
    '## Decision',
    '',
    `${block?.time ?? localDay(now)}, ${byText}: ${title.replace(/[.\s]+$/, '')}.`,
    ...(words.length ? ['', `The owner's words${cite ? ` (${cite})` : ''}:`, '', ...words.map((w) => `> "${oneLine(w, 4000)}"`)] : []),
    '',
    '## Alternatives considered',
    '',
    ...alts,
    '',
    '## Consequences',
    '',
    ...(pages.length ? pages.map((p) => `- [${p.replace(/\.md$/, '')}](/${p}) follows it (linked from there under Decisions).`) : ['- No page named yet: link this record from the page it changes (pixelriver wiki decision … --changes <page> does it).']),
    ...(old ? [`- Replaces [${old.replace(/\.md$/, '')}](/${old}), now deprecated.`] : []),
    '',
    '## Open questions',
    '',
    'None.',
  ].join('\n');
  const sources = block
    ? [{ id: 'owner', resource: cite, title: block.heading, author: who === 'owner' ? (relayed ? `agent:${oneLine(relayer ?? 'another session', 60)} relaying human:project-owner` : 'human:project-owner') : 'agent' }]
    : [];
  // --update: the page is written again in place (its links from other pages and its file name stay); the old text
  // comes back when the new page cannot be written
  const file = path.join(wikiRoot, rel);
  const previous = same ? readFileSync(file) : null;
  if (same) unlinkSync(file);
  try {
    newPage(wikiRoot, rel, {
      type: 'Decision',
      title,
      description: `${who === 'owner' ? 'The owner decided' : 'An agent decided'} on ${day}: ${title.replace(/[.\s]+$/, '')}.`,
      body,
      status: 'stable',
      tags: ['decision'],
      now,
      extra: { superseded_by: '', ...(sources.length ? { sources } : {}), ...(block?.time ? { pixelriver_from: block.time } : {}), ...(q && question ? { pixelriver_q: question.n } : {}), pixelriver_decided_by: who },
    });
  } catch (err) {
    if (previous && !existsSync(file)) writeFileSync(file, previous);
    throw err;
  }
  const linked = pages.filter((p) => linkFrom(wikiRoot, p, title, rel));
  const deprecated = old ? deprecate(wikiRoot, old, rel) : false;
  buildIndexes(wikiRoot);
  appendLog(wikiRoot, `${same ? 'Updated: ' : ''}${title.replace(/[.\s]+$/, '')} (${who === 'owner' ? 'the owner' : 'agent choice'}; ${rel}${block ? `, from brief.md "${block.heading}"` : ''})`, { kind: 'Decision', date: now });
  return { page: rel, updated: Boolean(same), block: block ? { heading: block.heading, time: block.time, kind: block.kind } : null, recorded: recorded?.written ? recorded.heading : null, linked, deprecated, notes };
}

const flatWords = (s: unknown) => String(s ?? '').toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, '\'').replace(/\s+/g, ' ').replace(/[\s.!,;:]+$/, '').trim();

/** The owner's words a decision page quotes: its `> "…"` lines (the Decision section writes one per quote), flattened. */
const quotedLines = (text: unknown) => [...String(text ?? '').matchAll(/^>[ \t]*["“](.*)["”][ \t]*\r?$/gm)].map((m) => flatWords(m[1]));

/**
 * The decision page that already files this decision, or null: a live page written for the same brief.md block
 * (pixelriver_from its time; for one question of an Answer block, the same pixelriver_q) whose quoted lines hold every word this
 * one would quote, each as a whole quote (so "Yes" is never found in a page quoting "Yes, upgrade"); with no block, a
 * live page with the same title written by the same kind of decider. `exact`: the page quotes these words and no
 * others (only then may --update rewrite it). `why` names what is filed, for the refusal.
 */
function filedBy(wikiRoot: string, { block, q, words, title }: { block: Block | null; q: number | null; words: string[]; title: string }): { page: ReturnType<typeof decisionPages>[number]; why: string; exact: boolean; quotes: string[] } | null {
  const pages = decisionPages(wikiRoot).filter((p) => p.status !== 'deprecated');
  if (block?.time) {
    const want = [...new Set(words.map((w) => flatWords(oneLine(w, 4000))).filter(Boolean))];
    for (const p of pages) {
      if (p.from !== block.time || (q !== null && p.q !== null && p.q !== q)) continue;
      const has = [...new Set(quotedLines(p.text))];
      // a block with no owner words (an agent's decision on a request): the same title
      const hit = want.length ? want.every((w) => has.includes(w)) : flatWords(p.title) === flatWords(title);
      if (!hit) continue;
      return { page: p, exact: has.length === want.length, quotes: has, why: `${BRIEF_FILE} "${block.heading}"${q !== null ? ` question ${q}` : ''}${words.length ? ` (${words.map((w) => `"${oneLine(w, 60)}"`).join(', ')})` : ''} is` };
    }
    return null;
  }
  const want = flatWords(title);
  const page = pages.find((p) => !p.from && flatWords(p.title) === want);
  return page ? { page, exact: true, quotes: [], why: `the decision "${oneLine(title, 80)}" is` } : null;
}

function uniqueFile(wikiRoot: string, base: string) {
  for (let i = 1; i < 100; i++) {
    const name = `${base}${i === 1 ? '' : `-${i}`}.md`;
    if (!existsSync(path.join(wikiRoot, DECISIONS_DIR, name))) return name;
  }
  throw new CliError(`too many decision pages named ${base}: give --slug`, 1);
}

/**
 * `pixelriver wiki decision --at "<time>" --na "<why>"`: the block's words decide nothing.
 */
export function decideNothing(root: string, at: unknown, why: unknown): { heading: string; time: string | null; written: boolean } {
  const reason = String(why ?? '').trim();
  if (!reason) throw new CliError('--na needs the reason: --na "<why it decides nothing>"', 2);
  const block = findBlock(root, at);
  if (block.kind === 'first') throw new CliError(`"${at}" is the First request: it is the game's brief, not an answer to mark (--na marks an Answer, Relayed or request block)`, 1);
  return { heading: block.heading, time: block.time, written: markNoDecision(root, block, reason) };
}

