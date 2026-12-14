// The blocks of pixelriver/sources/brief.md, every kind: requests the prompt hook or `pixelriver wiki request` recorded, the owner's
// answers (Answer <time>), messages from other sessions that quote the owner (Relayed <time> from <name>), verdicts, and
// what the owner wrote while questions of an asynchronous question tool were open (Reply while questions were open
// <time>: their words, of which PixelRiver does not know what they answer; it bears no decision by itself and asks for
// no plan task, and a decision the agent reads in it cites it with `pixelriver wiki decision --at`).
// Reading only; wiki-request.mts appendBriefBlock writes them. A block bears owner decisions when it is an answer, a
// relay, or a request whose words are another session's message quoting the owner (how an older PixelRiver recorded a
// session's first prompt) or that answer the question just asked (`answered`: an answer that also asks for a change is
// recorded as a request): `pixelriver wiki unfiled` and lint's decision-unfiled check those against the decision pages.
import { normalizeText } from './frontmatter.mts';
import { BRIEF_STUB_MARK, HEADING_RE, fenceBlanked } from './wiki.mts';
import { relayOf } from './owner-words.mts';

/** A request block's heading: "Request during the build 2026-10-24 14:05", "Later request (2026-10-23, during the build)". */
export const REQUEST_HEADING_RE = /^(?:request\s+(?:during|after)\b|later\s+request\b)/i;
/** The heading of each kind of block. */
export const BLOCK_KINDS: readonly (readonly [string, RegExp])[] = Object.freeze([
  ['answer', /^answer\b/i],
  ['relayed', /^relayed\b/i],
  ['request', REQUEST_HEADING_RE],
  ['verdict', /^verdict\b/i],
  ['reply', /^reply\b/i],
]);
/** The line under a block that says its words decide nothing: "no decision: <why>". */
export const NO_DECISION_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?no decision(?:\*\*|__)?\s*:\s*(\S.*)$/i;
/** The line under a request block that says it asks for no change ("n/a: <why>"). */
export const NA_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:n\/a|no change asked)(?:\*\*|__)?\s*:\s*(\S.*)$/i;
/** An Answer block's question line: "Q2 Sourcing: How should I choose …?" (the header may be missing). */
const Q_LINE_RE = /^Q(\d{1,2})(?:\s+([^:\n]{1,60}?))?:\s+(.+)$/;
/** An Answer block's options line: "Options: a | b | c". */
const OPTIONS_RE = /^Options:\s+(.+)$/;
/** A relayed block's owner-words bullet: `- "Yes, tell it"`. */
const OWNER_BULLET_RE = /^\s*-\s+"(.*)"\s*$/;
/** The lead line of a block whose words answer the question just asked (an Answer, or a request that answers one). */
const ANSWERING_RE = /\banswering the question just asked\b/i;

/** The time stamp a heading carries: "2026-10-24 14:05[:09]" or a bare date, else null. */
export function blockStamp(text: unknown) {
  const m = /(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}(?::\d{2})?))?/.exec(String(text ?? ''));
  return m ? (m[2] ? `${m[1]} ${m[2].padStart(5, '0')}` : m[1]) : null;
}

/** The heading sections of the lines: `{ line (0-based), level, text, end }`. */
export function headingSections(lines: string[]) {
  const heads: Array<{ line: number; level: number; text: string; end?: number }> = [];
  lines.forEach((l: string, i: number) => {
    const h = HEADING_RE.exec(l);
    if (h) heads.push({ line: i, level: h[1].length, text: h[2].replace(/[*_`]/g, '').trim() });
  });
  for (const h of heads) h.end = heads.find((x) => x.line > h.line && x.level <= h.level)?.line ?? lines.length;
  // the loop above gave every section its end
  return heads as Array<{ line: number; level: number; text: string; end: number }>;
}

/**
 * Every block of brief.md with its kind, heading, line (1-based), time, fenced texts, and what each kind adds: an
 * answer's `questions` ([{ n, header, question, options, answer }]; a prompt answer has one with the asked lines as its
 * question), a relay's `from` and `ownerWords`, the `noDecision` reason of a "no decision: <why>" line and the `na`
 * reason of an "n/a: <why>" line. `ownerWords` of a request block are its words when it answers the question just
 * asked (`answered`, with `questions` and `asked` as an answer has), else the owner's words its text quotes when that
 * text is another session's message (owner-words.mts relayOf), else [].
 */
export function briefBlocks(text: string) {
  const lines = normalizeText(String(text ?? '')).split('\n');
  const blanked = fenceBlanked(lines.join('\n'));
  const out = [];
  for (const h of headingSections(blanked)) {
    const kind = BLOCK_KINDS.find(([, re]) => re.test(h.text))?.[0];
    if (!kind) continue;
    const body = lines.slice(h.line + 1, h.end);
    const texts = [];
    const questions = [];
    const asked = [];
    const bullets = [];
    let noDecision: string | null = null;
    let na: string | null = null;
    let answering = false;
    let fence: string | null = null;
    let cur: string[] = [];
    let q: { n: number; header: string; question: string; options: string[]; answer: string } | null = null;
    for (const l of body) {
      const f = /^\s{0,3}(`{3,}|~{3,})/.exec(l);
      if (fence) {
        if (f && f[1][0] === fence[0] && f[1].length >= fence.length) {
          const t = cur.join('\n');
          texts.push(t);
          if (q) q.answer = q.answer ? `${q.answer}\n${t}` : t;
          [fence, cur] = [null, []];
        } else cur.push(l);
        continue;
      }
      if (f) {
        fence = f[1];
        continue;
      }
      const nd = NO_DECISION_RE.exec(l);
      if (nd) {
        noDecision = noDecision ?? nd[1].trim();
        continue;
      }
      const n = NA_RE.exec(l);
      if (n) {
        na = na ?? n[1].trim();
        continue;
      }
      const ql = kind === 'answer' ? Q_LINE_RE.exec(l.trim()) : null;
      if (ql) {
        q = { n: Number(ql[1]), header: (ql[2] ?? '').trim(), question: ql[3].trim(), options: [], answer: '' };
        questions.push(q);
        continue;
      }
      const ol = kind === 'answer' && q ? OPTIONS_RE.exec(l.trim()) : null;
      if (ol) {
        q!.options = ol[1].split(/\s+\|\s+/).map((s) => s.trim()).filter(Boolean);
        continue;
      }
      if (ANSWERING_RE.test(l)) answering = true;
      if ((kind === 'answer' || kind === 'request') && /^>\s?/.test(l)) asked.push(l.replace(/^>\s?/, '').trim());
      const b = kind === 'relayed' ? OWNER_BULLET_RE.exec(l) : null;
      if (b) bullets.push(b[1]);
    }
    // a request that answers the question just asked (wiki-request.mts asksForChange) also bears that decision
    const answered = kind === 'request' && answering && texts.length > 0;
    if ((kind === 'answer' || answered) && !questions.length && texts.length) questions.push({ n: 1, header: '', question: asked.join(' '), options: [], answer: texts.join('\n') });
    const from = kind === 'relayed' ? (/\bfrom\s+(.+)$/i.exec(h.text)?.[1]?.trim() ?? null) : null;
    let ownerWords: string[] = [];
    if (kind === 'relayed') ownerWords = bullets.length ? bullets : (relayOf(texts.join('\n\n'))?.ownerWords ?? []);
    else if (answered) ownerWords = [texts.join('\n')];
    else if (kind === 'request') ownerWords = texts.flatMap((t) => relayOf(t)?.ownerWords ?? []);
    else if (kind === 'answer') ownerWords = questions.map((x) => x.answer).filter((a) => a.trim());
    else if (kind === 'reply') ownerWords = texts.filter((t) => t.trim());
    out.push({ kind, heading: h.text, line: h.line + 1, level: h.level, end: h.end, time: blockStamp(h.text), texts, questions, asked: kind === 'request' && !answered ? [] : asked, from, ownerWords, answered, noDecision, na });
  }
  return out;
}

/**
 * The `## First request` section as a block `pixelriver wiki decision --at` can cite (kind 'first'): its time from the
 * "<date time>, <who>:" line under the heading, its fenced texts as the owner's words; null when the section is missing,
 * has no time or still holds the init stub. It is no block of briefBlocks: the first request bears no decision to file
 * by itself (lint's decision-unfiled never counts it), it only lets a decision quote it without recording it again.
 */
export function firstRequestBlock(text: string) {
  const lines = normalizeText(String(text ?? '')).split('\n');
  const h = headingSections(fenceBlanked(lines.join('\n'))).find((s) => /^first request\b/i.test(s.text));
  if (!h) return null;
  const body = lines.slice(h.line + 1, h.end);
  const texts: string[] = [];
  let fence: string | null = null;
  let cur: string[] = [];
  let time: string | null = null;
  for (const l of body) {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(l);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) {
        texts.push(cur.join('\n').trim());
        [fence, cur] = [null, []];
      } else cur.push(l);
    } else if (f) fence = f[1];
    else time = time ?? (/^\s*\d{4}-\d{2}-\d{2}[ T]\d{1,2}:\d{2}/.test(l) ? blockStamp(l) : null);
  }
  const words = texts.filter((t) => t && t !== BRIEF_STUB_MARK);
  if (!time || !words.length) return null;
  return { kind: 'first', heading: h.text, line: h.line + 1, level: h.level, end: h.end, time, texts: words, questions: [], asked: [], from: null, ownerWords: words, answered: false, noDecision: null, na: null };
}

/** Does a block bear owner decisions: an answer, a relay, or a request that relays the owner's quoted words or answers a question? */
export const bearsDecision = (b: { kind: string; ownerWords: readonly unknown[] }) => b.kind === 'answer' || b.kind === 'relayed' || (b.kind === 'request' && b.ownerWords.length > 0);

/** The brief.md block a time names: its exact stamp, else the blocks whose stamp starts with it or whose heading holds it. */
export function blocksAt<B extends { time: string | null; heading: string }>(blocks: B[], at: unknown) {
  const want = String(at ?? '').trim();
  if (!want) return [];
  const exact = blocks.filter((b) => b.time === want);
  if (exact.length) return exact;
  return blocks.filter((b) => (b.time && b.time.startsWith(want)) || b.heading.includes(want));
}
