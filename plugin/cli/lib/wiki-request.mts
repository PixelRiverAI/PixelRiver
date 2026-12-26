// Requests made during the build: the owner's words recorded verbatim in pixelriver/sources/brief.md, the "(later request)"
// line in design/scope.md `## Asked for`, and the plan task with a measurable accept. The prompt-submit hook records a
// request, `pixelriver wiki request` plans it in one step, and lint's request-unplanned (lint-plan.mts) finds one that was
// never planned. Matching a request to its Asked-for line and task goes by the time stamp `pixelriver wiki request` writes,
// else by shared words.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { localDateTime } from './dates.mts';
import { normalizeText } from './frontmatter.mts';
import { styled, textStyle } from './eol.mts';
import { CliError, count as countOf } from './output.mts';
import { BRIEF_FILE, LIST_ITEM_RE, appendLog, checklistItems, fenceBlanked, search } from './wiki.mts';
import { claimOf, clip, planOutline } from './progress.mts';
import { redactKeyShapes } from './key-shapes.mts';
import { loadCards } from './services/cards.mts';
import { envRedactor } from './services/connect.mts';
import { LOCK_DIR, withLock } from './wiki-learn.mts';
import { NA_RE as NA_LINE_RE, REQUEST_HEADING_RE, bearsDecision, blockStamp as stampIn, blocksAt, briefBlocks, headingSections as sections } from './brief-blocks.mts';

/** The section `pixelriver init` writes for later requests ("## Later requests"). */
const LATER_SECTION_RE = /^later\s+requests\b/i;
/** An Asked-for line or task that comes from a later request: "(later request …)", a [^later] or [^request] footnote. */
export const LATER_MARK_RE = /\(later request\b[^)]*\)|\[\^(?:later|request)[\w-]*\]/i;
/** The line under a request block that says it was a tune: only a value changed ("tune: jump 12 → 13.5"), no plan task. */
export const TUNE_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?tune(?:\*\*|__)?\s*:\s*(\S.*)$/i;
/** The longest request copied into brief.md (a pasted log is cut there, with a note). */
export const MAX_REQUEST_CHARS = 20000;

/** A request's time stamp: local "YYYY-MM-DD HH:MM" (with ":SS" when `seconds`), dates.mts localDateTime. */
export function requestStamp(d = new Date(), { seconds = false } = {}) {
  return localDateTime(d, { seconds });
}

/** Text on one line, its runs of white space folded to one space: how a request's lines are written and compared. */
export const normText = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

/**
 * The words of a prompt that only acknowledges or says go on: "thanks, looks great!", "please continue where you left
 * off", "keep going until done", "resume the build". Change words ("back", "again", "stop", "undo", "more") are left
 * out on purpose.
 */
const GO_ON_WORDS = new Set(('ok okay k yes yep yeah yup sure no nope fine right alright good great cool nice perfect awesome amazing '
  + 'excellent wonderful brilliant fantastic lovely love like it it\'s its this that that\'s thats is was looks look looking sounds sound '
  + 'thanks thank thankyou thx ty cheers lgtm please pls plz go going ahead on keep keeping continue continuing carry carrying proceed '
  + 'proceeding resume resuming next do doing done finish finishing finished up you your you\'re youre we we\'re let\'s lets the a an and so '
  + 'now then just still where left off until till til there here as planned plan build building game work working job well very really '
  + 'much far all got understood noted step steps task tasks milestone milestones phase with to of for in i i\'m im me my wow yay hey hi').split(' '));

/** A slash command at the start of a prompt: "/pixelriver:done-audit {…}", "/goal …", "/model" (not a path: "/src/a.ts is …"). */
const SLASH_COMMAND_RE = /^\/[\w:.-]+(?=\s|$)/;
/** PixelRiver's front door ("/pixelriver:pixelriver <pitch>", Copilot's "/pixelriver <pitch>"): its arguments are the owner's own words. */
const FRONT_DOOR_RE = /^\/pixelriver(?::pixelriver)?(?=\s|$)/i;
/** Words that ask for a change: a question holding one ("can you make the houses bigger?") is still a request. */
const CHANGE_WORD_RE = /\b(?:make|makes|add|change|fix|remove|delete|drop|cut|use|increase|decrease|raise|lower|reduce|boost|move|replace|turn|set|switch|swap|put|give|show|hide|try|stop|undo|revert|redo|update|improve|rework|redesign|tweak|adjust|polish|implement|build|create|support|allow|let|want|need|needs|should|must|bigger|smaller|faster|slower|louder|quieter|brighter|darker|harder|easier|more|less|instead|again)\b/i;

/**
 * Is a submitted prompt a request worth recording: 3 or more words, not all of them go-on or acknowledgement words
 * (GO_ON_WORDS and milestone ids: "ok keep going", "thanks, looks great!", "continue with M3"), not a turn the host
 * started itself (a <task-notification> or other tagged text), not a slash command (PixelRiver's own, "/pixelriver:done-audit
 * {…}", or the host's: they run a command, they ask the game for nothing; PixelRiver's front door
 * "/pixelriver:pixelriver <words>" counts by its words), and not a pure question (it ends with "?" and holds no change word: "how
 * much time is left?").
 */
export function isRequestPrompt(prompt: unknown) {
  let t = String(prompt ?? '').trim();
  if (!t || /^<[a-z][\w-]*(?:\s[^>]*)?>/i.test(t)) return false;
  if (FRONT_DOOR_RE.test(t)) t = t.replace(FRONT_DOOR_RE, '').trim();
  else if (SLASH_COMMAND_RE.test(t)) return false;
  const words = t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  if (words.length < 3) return false;
  if (/\?\s*$/.test(t) && !CHANGE_WORD_RE.test(t)) return false;
  const plain = t.toLowerCase().replace(/[‘’]/g, '\'').replace(/[^\p{L}\p{N}\s']/gu, ' ').split(/\s+/).map((w) => w.replace(/^'+|'+$/g, '')).filter(Boolean);
  return !plain.every((w) => GO_ON_WORDS.has(w) || /^m\d{1,2}$/.test(w));
}

/**
 * Does an answer to the agent's question also ask for a change ("no, and make the waterfalls twice as wide", "Yes,
 * and add a pause menu"): a request by isRequestPrompt that holds a change word. A plain pick ("3D kit backdrop",
 * "Yes, upgrade") is no change request. The prompt hook and `pixelriver wiki capture` record such an answer as a request
 * block that quotes the question, so request-unplanned and the after-done milestone hold it like any request.
 */
export function asksForChange(words: unknown) {
  return isRequestPrompt(words) && CHANGE_WORD_RE.test(String(words ?? ''));
}

const REDACTED_RE = /\[redacted(?::[^\]\n]{1,60})?\]/g;

/** The provider cards redaction reads (connect.mts envRedactor: their env field names). */
type RedactionCards = { providers?: Map<string, unknown> };

/**
 * The owner's words with anything that looks like a key replaced before they go into a committed file: the key values
 * already in the environment (connect.mts envRedactor: the env vars the provider cards name, and any variable named
 * like a secret; its sk- backstop too), then every key shape PixelRiver knows (key-shapes.mts: OpenAI and Anthropic sk-,
 * ElevenLabs sk_, Tripo tsk_, Meshy msy_, Groq gsk_, Replicate r8_, Hugging Face hf_, fal's "<uuid>:<hex>", GitHub,
 * AWS, Google, Slack, a Bearer header). The OS keystore is not read: that is too slow for a prompt hook.
 * @param [opts] `cards`:
 *   loadCards() (their env field names), else only secret-named variables
 * @returns `count`: how many values were replaced
 */
export function redactRequest(text: string, { env = process.env, cards = null }: { env?: Record<string, string | undefined>; cards?: RedactionCards | null } = {}): { text: string; count: number } {
  const src = String(text ?? '');
  let out = envRedactor({ env: env ?? {}, cards: cards ?? undefined }).redact(src);
  out = redactKeyShapes(out).text;
  const count = (s: string) => (s.match(REDACTED_RE) ?? []).length;
  return { text: out, count: Math.max(0, count(out) - count(src)) };
}

/** The provider cards for redaction (their env field names), or null when they cannot be read. */
export function cardsForRedaction(root: string) {
  try {
    return loadCards({ projectRoot: root });
  } catch {
    return null;
  }
}

/** Words that say little about what a request is about. */
const STOP = new Set(('also really very much more less like just some than then them they their there these those what when where which while will would '
  + 'could should shall your yours about into onto from with that this have want wants need needs make makes made please still only even each every '
  + 'other been being does doing done dont didnt cant wont isnt think might take look looks thing things stuff game games player players feel '
  + 'kind sort able because before after again over under same such well okay sure maybe actually totally quite rather many most lots way').split(' '));

/** The words of a text that carry its meaning: 4+ letters, not a stop word, a plural or -ing cut back. */
export function significantWords(text: unknown) {
  const out = new Set<string>();
  for (const raw of String(text ?? '').toLowerCase().replace(/\(later request[^)]*\)/g, ' ').split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < 4 || STOP.has(raw) || /^\d+$/.test(raw)) continue;
    let w = raw;
    if (w.length > 6 && w.endsWith('ing')) w = w.slice(0, -3);
    else if (w.length > 4 && w.endsWith('es') && /(?:ch|sh|ss|x)es$/.test(w)) w = w.slice(0, -2);
    else if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
    if (!STOP.has(w)) out.add(w);
  }
  return out;
}

/** Do two texts share enough meaning: 4+ significant words, or 2+ that are half of the shorter one's? */
export function wordsMatch(a: string | Set<string>, b: string | Set<string>) {
  const [x, y] = [a instanceof Set ? a : significantWords(a), b instanceof Set ? b : significantWords(b)];
  if (!x.size || !y.size) return false;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared += 1;
  return shared >= 4 || (shared >= 2 && shared / Math.min(x.size, y.size) >= 0.5);
}

/**
 * The request blocks of brief.md: each heading that names a request made during the build, with its time stamp, the
 * request's parts (each fenced block, else each paragraph that is not the "<date>, <who>:" line), the reason of an
 * "n/a: <why>" line under it (a message that asks for no change) and what a "tune: <what changed>" line says changed (a
 * value tweak, which needs no plan task).
 */
export function requestBlocks(text: string): Array<{ heading: string; line: number; level: number; time: string | null; parts: string[]; na: string | null; tune: string | null }> {
  const lines = normalizeText(String(text ?? '')).split('\n');
  const blanked = fenceBlanked(lines.join('\n'));
  const out = [];
  for (const h of sections(blanked)) {
    if (!REQUEST_HEADING_RE.test(h.text)) continue;
    const body = lines.slice(h.line + 1, h.end);
    const fenced: string[] = [];
    let fence: string | null = null;
    let cur: string[] = [];
    let na: string | null = null;
    let tune: string | null = null;
    const paras: string[][] = [[]];
    for (const l of body) {
      const f = /^\s{0,3}(`{3,}|~{3,})/.exec(l);
      if (fence) {
        if (f && f[1][0] === fence[0] && f[1].length >= fence.length) {
          fenced.push(cur.join('\n'));
          [fence, cur] = [null, []];
        } else cur.push(l);
        continue;
      }
      if (f) {
        fence = f[1];
        continue;
      }
      const n = NA_LINE_RE.exec(l);
      if (n) {
        na = na ?? n[1].trim();
        continue;
      }
      const t = TUNE_RE.exec(l);
      if (t) {
        tune = tune ?? t[1].trim();
        continue;
      }
      if (!l.trim()) paras.push([]);
      else paras[paras.length - 1].push(l);
    }
    const prose = paras.map((p) => p.join('\n').trim()).filter((p) => p && !/^\S[^\n]{0,120}:\s*$/.test(p));
    const parts = (fenced.length ? fenced : prose).map((p) => p.trim()).filter(Boolean);
    out.push({ heading: h.text, line: h.line + 1, level: h.level, time: stampIn(h.text), parts, na, tune });
  }
  return out;
}

/** A page's text, or null when it does not exist. */
function readPage(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** pixelriver/sources/brief.md's text, or null when it does not exist. */
export const readBrief = (root: string): string | null => readPage(path.join(root, ...BRIEF_FILE.split('/')));

/** A fence longer than any backtick run in the text (at least 4). */
function fenceFor(text: string) {
  const longest = Math.max(0, ...[...String(text).matchAll(/`+/g)].map((m) => m[0].length));
  return '`'.repeat(Math.max(4, longest + 1));
}

/** A new brief.md for a project `pixelriver init` gave none (an onboarded game): no first-request stub. */
const NEW_BRIEF = ['# Brief', '', 'The owner\'s requests during the build, word for word, oldest first (the done audit reads them).', '', '## Later requests', ''].join('\n');

/** The fenced text of a block's body, cut at MAX_REQUEST_CHARS with a note, and the key-redaction note. */
export function fencedWords(text: unknown, { redacted = 0 }: { redacted?: number } = {}) {
  const full = String(text ?? '');
  const body = full.length > MAX_REQUEST_CHARS ? full.slice(0, MAX_REQUEST_CHARS) : full;
  const fence = fenceFor(body);
  return [
    `${fence}text`,
    body,
    fence,
    ...(body.length < full.length ? ['', `(cut at ${MAX_REQUEST_CHARS} of ${full.length} characters)`] : []),
    ...(redacted ? ['', redactedNote(redacted)] : []),
  ];
}

/** The line under a block whose words had `n` values that looked like keys replaced. */
export const redactedNote = (n: number) => `(${countOf(n, 'value')} that looked like a key replaced with [redacted…]: keys stay out of the wiki)`;

/**
 * Append one block to brief.md: inside `## Later requests` when the brief has that section (replacing its "None
 * yet.", as a ### block), else at the end (a ## block); a block older than the newest one there (a backfill at the
 * time the words were said) goes before the first block stamped after it, so the brief stays oldest first. Its time is
 * the minute of `now`, with seconds when a block of any kind already has that minute. Nothing is written when `same(text)` finds the words already recorded (it returns
 * that block's `{ time, heading }`). Holds .pixelriver/locks/brief.lock briefly, so a hook and a command never interleave
 * (a lock that stays taken is waited out, then the write goes ahead).
 * @param root project root
 * @param spec `lines`: the block's lines
 *   after its heading
 */
export function appendBriefBlock(root: string, { now = new Date(), heading, lines: bodyLines, same = null }: {
    now?: Date; heading: (time: string) => string; lines: (time: string) => string[];
    same?: ((text: string) => { time: string | null; heading: string } | null) | null;
  }): { written: boolean; time: string | null; heading: string } {
  const file = path.join(root, ...BRIEF_FILE.split('/'));
  return withLock(path.join(root, LOCK_DIR, 'brief.lock'), () => {
    const raw = readBrief(root);
    const style = textStyle(raw);
    const text = normalizeText(raw ?? NEW_BRIEF);
    const hit = same ? same(text) : null;
    if (hit) return { written: false, time: hit.time, heading: hit.heading };
    const lines = text.replace(/\s+$/, '').split('\n');
    const heads = sections(fenceBlanked(lines.join('\n')));
    const taken = new Set(heads.map((h) => stampIn(h.text)).filter(Boolean));
    const time = taken.has(requestStamp(now)) ? requestStamp(now, { seconds: true }) : requestStamp(now);
    const title = heading(time);
    const later = heads.find((h) => h.level === 2 && LATER_SECTION_RE.test(h.text));
    const block = [`${'#'.repeat(later ? 3 : 2)} ${title}`, ...bodyLines(time)];
    // oldest first: a block from before the newest one (a backfill) goes before the first block said after it
    const level = later ? 3 : 2;
    const after = heads.find((h) => {
      const stamp = stampIn(h.text);
      return h.level === level && (!later || (h.line > later.line && h.line < later.end)) && stamp?.includes(' ') && stamp > time;
    });
    if (after) {
      lines.splice(after.line, 0, ...(after.line > 0 && lines[after.line - 1].trim() ? [''] : []), ...block, '');
    } else if (later) {
      // the section's own "None yet." (outside fences, before its first block) goes; the block goes at the section's end
      const blanked = fenceBlanked(lines.join('\n'));
      const firstChild = heads.find((h) => h.line > later.line && h.line < later.end)?.line ?? later.end;
      const placeholder = (i: number) => i < firstChild && /^\s*none(?:\s+yet)?\.?\s*$/i.test(blanked[i]);
      const kept = lines.slice(later.line + 1, later.end).filter((_, k) => !placeholder(later.line + 1 + k));
      while (kept.length && !kept[kept.length - 1].trim()) kept.pop();
      lines.splice(later.line + 1, later.end - later.line - 1, ...kept, '', ...block, ...(later.end < lines.length ? [''] : []));
    } else {
      lines.push('', ...block);
    }
    const out = `${lines.join('\n')}\n`;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, styled(out, style));
    return { written: true, time, heading: title };
  }, { timeoutMs: 1500, orRun: true, what: BRIEF_FILE });
}

/**
 * Record a request word for word in brief.md under "Request during the build <time>" (inside `## Later requests` when
 * the brief has that section, replacing its "None yet."), unless the same words are already there. brief.md is
 * committed, so anything that looks like a key is replaced first (redactRequest) and the block says so.
 * @param root project root
 * @param [opts] `by`: what recorded it (the
 *   who line); `question`: the question lines the owner's words answer (asksForChange: an answer that also asks for a
 *   change), quoted above the words, which makes the block bear a decision too (brief-blocks.mts `answered`)
 */
export function recordRequest(root: string, prompt: string | null, { now = new Date(), stage = null, by = 'the PixelRiver prompt hook', env = process.env, cards, question = null }: {
    now?: Date; stage?: string | null; by?: string; env?: Record<string, string | undefined>; cards?: RedactionCards | null; question?: string[] | null;
  } = {}): { written: boolean; time: string | null; heading: string; redacted: number } {
  const safe = redactRequest(String(prompt ?? '').replace(/\r\n?/g, '\n').trim(), { env, cards: cards === undefined ? cardsForRedaction(root) : cards });
  const want = normText(safe.text);
  const asked = (Array.isArray(question) ? question : question ? [question] : []).map((l) => clip(normText(l), 300)).filter(Boolean);
  const r = appendBriefBlock(root, {
    now,
    same: (text) => {
      const hit = requestBlocks(text).find((b) => b.parts.some((p) => normText(p) === want) || normText(b.parts.join('\n\n')) === want);
      return hit ? { time: hit.time, heading: hit.heading } : null;
    },
    heading: (time) => `Request during the build ${time}${stage === 'done' ? ' (after done)' : ''}`,
    lines: (time) => (question != null
      ? ['', `${time}, the owner, answering the question just asked (recorded by ${by}):`, '', ...(asked.length ? [...asked.map((l) => `> ${l}`), ''] : []), ...fencedWords(safe.text, { redacted: safe.count })]
      : ['', `${time}, the owner (recorded by ${by}):`, '', ...fencedWords(safe.text, { redacted: safe.count })]),
  });
  return { ...r, redacted: safe.count };
}

/**
 * The items of design/scope.md `## Asked for`: `{ line (1-based), text, later, time }`; `later` for one marked as a later
 * request, `time` the stamp it carries. `## In` items that carry a [^request] footnote (how older builds put a
 * request in scope) come too, as later items with `inScope: true`: their plan is the In list itself.
 * @param text the page's whole text
 */
export function askedItems(text: string) {
  const lines = normalizeText(String(text ?? '')).split('\n');
  const heads = sections(fenceBlanked(lines.join('\n')));
  const sec = heads.find((h) => /^asked for\b/i.test(h.text));
  const out = [];
  if (sec) {
    for (let i = sec.line + 1; i < sec.end; i++) {
      if (!LIST_ITEM_RE.test(lines[i]) || /TODO\(pixelriver\)/.test(lines[i])) continue;
      const t = lines[i].replace(LIST_ITEM_RE, '').trim();
      const mark = LATER_MARK_RE.exec(t);
      out.push({ line: i + 1, text: t, later: Boolean(mark), time: mark ? stampIn(mark[0]) : null });
    }
  }
  const inSec = heads.find((h) => /^in(?:\s+scope)?$/i.test(h.text));
  if (inSec) {
    for (let i = inSec.line + 1; i < inSec.end; i++) {
      if (!LIST_ITEM_RE.test(lines[i]) || /TODO\(pixelriver\)/.test(lines[i])) continue;
      // the item with its wrapped lines
      let t = lines[i].replace(LIST_ITEM_RE, '').trim();
      for (let j = i + 1; j < inSec.end && /^\s{2,}\S/.test(lines[j]) && !LIST_ITEM_RE.test(lines[j]); j++) t += ` ${lines[j].trim()}`;
      if (!REQUEST_FOOTNOTE_RE.test(t)) continue;
      out.push({ line: i + 1, text: t, later: true, time: null, inScope: true });
    }
  }
  return out;
}

/** A [^request] footnote (or [^request-2], [^later]): the line records the owner's request during the build. */
const REQUEST_FOOTNOTE_RE = /\[\^(?:later|request)[\w-]*\]/i;

/** The Asked-for line a request part is planned as: the same time stamp, else shared words, among the later ones. */
export function askedFor(asked: ReturnType<typeof askedItems>, block: { time: string | null } | null, part: string) {
  const later = asked.filter((a) => a.later);
  const time = block?.time;
  if (time) {
    const stamped = later.find((a) => a.time && (a.time === time || (time.length > 10 && a.time === time.slice(0, 16))));
    if (stamped) return stamped;
  }
  const words = significantWords(part);
  return later.find((a) => !a.time && wordsMatch(words, a.text)) ?? null;
}

/** The plan task an Asked-for later line is planned as: the same time stamp in its text, else shared words. */
export function taskFor<T extends { text: string }>(tasks: T[], item: { time: string | null; text: string }): T | null {
  if (item.time) {
    const stamped = tasks.find((t) => stampIn((LATER_MARK_RE.exec(t.text) ?? [''])[0]) === item.time);
    if (stamped) return stamped;
  }
  const words = significantWords(item.text.replace(LATER_MARK_RE, ' '));
  return tasks.find((t) => wordsMatch(words, claimOf(t.text))) ?? null;
}

/**
 * Whether a request already has its Asked-for line and plan task (the hook's check right after recording it).
 */
export function requestCoverage<T extends { text: string; line: number; ticked?: boolean }>({ asked, tasks }: { asked: ReturnType<typeof askedItems>; tasks: T[] }, prompt: string) {
  const words = significantWords(prompt);
  const item = asked.filter((a) => a.later).find((a) => wordsMatch(words, a.text.replace(LATER_MARK_RE, ' '))) ?? null;
  const task = (item ? taskFor(tasks, item) : null) ?? tasks.find((t) => !t.ticked && wordsMatch(words, claimOf(t.text))) ?? null;
  return { asked: item, task };
}

/**
 * The wiki pages that cover a request best (wiki search over its significant words), index pages and log.md left out.
 */
export function coveringPages(wikiRoot: string, text: string, n: number = 3) {
  const query = [...significantWords(text)].slice(0, 40).join(' ');
  if (!query) return [];
  try {
    return search(wikiRoot, query, { limit: n + 8 }).filter((r) => !/(?:^|\/)index\.md$/.test(r.path) && r.path !== 'log.md').slice(0, n);
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------------------------
// pixelriver wiki request: the brief block, the Asked-for line and the plan task in one step

/** Read a page's text keeping its style (eol.mts: majority line ending, BOM); null when missing. */
function readKeep(file: string) {
  if (!existsSync(file)) return null;
  const raw = readFileSync(file, 'utf8');
  return { raw, style: textStyle(raw), text: normalizeText(raw) };
}
const writeKeep = (file: string, page: { style: { eol: string; bom?: boolean } }, text: string) => writeFileSync(file, styled(text, page.style));

/**
 * Insert `add` after the last non-blank line of [from, to) in `lines` (`from`: the line after a heading), with a blank
 * line after the heading of an empty section and before a heading that would follow at once.
 */
function insertAtEnd(lines: string[], from: number, to: number, add: string[]) {
  let at = to;
  while (at > from && !lines[at - 1].trim()) at -= 1;
  const lead = at === from ? [''] : [];
  lines.splice(at, 0, ...lead, ...add, ...(at < lines.length && lines[at].trim() ? [''] : []));
}

/**
 * Add an Asked-for line ("- <text> (later request <time>)") to design/scope.md, unless one with that time is there.
 */
export function addAskedFor(wikiRoot: string, { text, time }: { text: string; time: string | null }): { line: number; text: string; added: boolean } {
  const file = path.join(wikiRoot, 'design', 'scope.md');
  const page = readKeep(file);
  if (!page) throw new Error('design/scope.md does not exist in the wiki: run "pixelriver init" to restore it');
  const have = askedItems(page.text).find((a) => a.later && time && a.time === time);
  if (have) return { line: have.line, text: have.text, added: false };
  const entry = `${text.replace(/[.\s]+$/, '')} (later request${time ? ` ${time}` : ''})`;
  const lines = page.text.split('\n');
  const sec = sections(fenceBlanked(page.text)).find((h) => /^asked for\b/i.test(h.text));
  if (sec) {
    // a section still holding only its template marker gets the line in its place
    for (let i = sec.end - 1; i > sec.line; i--) if (/^\s*TODO\(pixelriver\)/.test(lines[i]) && !LIST_ITEM_RE.test(lines[i])) lines.splice(i, 1);
    const end = sections(fenceBlanked(lines.join('\n'))).find((h) => h.line === sec.line)?.end ?? lines.length;
    insertAtEnd(lines, sec.line + 1, end, [`- ${entry}`]);
  } else {
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    lines.push('', '## Asked for', '', `- ${entry}`);
  }
  writeKeep(file, page, `${lines.join('\n').replace(/\n*$/, '')}\n`);
  return { line: lines.findIndex((l) => l === `- ${entry}`) + 1, text: entry, added: true };
}

type Head = ReturnType<typeof sections>[number];
/** The milestone headings of a plan, each with its number, in the order they are written. */
const milestoneHeads = (heads: readonly Head[]) => heads.flatMap((h) => {
  const m = /^m(\d{1,2})\b/i.exec(h.text);
  return m ? [{ ...h, n: Number(m[1]) }] : [];
});

/**
 * Write a new milestone with its tasks into `lines`, after the last milestone: before the first later heading at the
 * milestones' level or above that is no milestone (## Finishing, ## Open questions stay last, also when milestones are ##
 * headings themselves).
 */
function newMilestone(lines: string[], heads: readonly Head[], title: string, tasks: readonly string[]) {
  const mHeads = milestoneHeads(heads);
  const level = mHeads[0]?.level ?? 3;
  const last = mHeads.at(-1);
  const tail = heads.find((h) => h.level <= 2 && /^(?:finishing|open questions)\b/i.test(h.text));
  const at = last ? (heads.find((h) => h.line > last.line && h.level <= level && !/^m\d{1,2}\b/i.test(h.text))?.line ?? lines.length) : (tail?.line ?? lines.length);
  let pos = at;
  while (pos > 0 && !lines[pos - 1].trim()) pos -= 1;
  lines.splice(pos, at - pos, '', `${'#'.repeat(level)} ${title}`, '', ...tasks, '');
}

/**
 * Add a task under a plan milestone: `milestone` (M<n>; made after the last milestone when the plan has no such
 * heading), else the current milestone (the first with open tasks), else a new one after the last. A task with the
 * same text is not added twice.
 */
export function addPlanTask(wikiRoot: string, { task, time, milestone = null, title = null, done = false }: {
    task: string; time: string | null; milestone?: string | null; title?: string | null; done?: boolean;
  }): { milestone: string; line: number; text: string; added: boolean; created: boolean } {
  const file = path.join(wikiRoot, 'plan.md');
  const page = readKeep(file);
  if (!page) throw new Error('plan.md does not exist in the wiki: run "pixelriver init" to restore it');
  const lineText = `- [ ] ${task}${time && !LATER_MARK_RE.test(task) ? ` (later request ${time})` : ''}`;
  const existing = checklistItems({ text: page.text }, null).find((it) => claimOf(it.text) === claimOf(lineText.slice(6)));
  const outline = planOutline({ text: page.text });
  if (existing) return { milestone: existing.milestone === null ? '-' : `M${existing.milestone}`, line: existing.line, text: existing.text, added: false, created: false };
  const lines = page.text.split('\n');
  const heads = sections(fenceBlanked(page.text));
  const mHeads = milestoneHeads(heads);
  const want = milestone ? Number(String(milestone).replace(/^m/i, '')) : !done && outline.current && outline.current.id !== 'Finishing' ? Number(outline.current.id.slice(1)) : null;
  const target = want !== null ? mHeads.find((h) => h.n === want) : null;
  if (target) {
    // after the milestone's last line before the next heading of any level
    const next = heads.find((h) => h.line > target.line)?.line ?? lines.length;
    insertAtEnd(lines, target.line + 1, next, [lineText]);
    writeKeep(file, page, `${lines.join('\n').replace(/\n*$/, '')}\n`);
    return { milestone: `M${want}`, line: lines.indexOf(lineText) + 1, text: lineText, added: true, created: false };
  }
  const n = want ?? (mHeads.length ? Math.max(...mHeads.map((h) => h.n)) + 1 : 1);
  newMilestone(lines, heads, `M${n}: ${title ?? 'Later request'}${time ? ` (later request ${time})` : ''}`, [lineText]);
  writeKeep(file, page, `${lines.join('\n').replace(/\n*$/, '')}\n`);
  return { milestone: `M${n}`, line: lines.indexOf(lineText) + 1, text: lineText, added: true, created: true };
}

/** The "(later request <time>)" stamp of a plan line or a milestone's title, or null. */
const laterStamp = (text: string) => /\(later request\b[^)]*\)/i.exec(text)?.[0].toLowerCase() ?? null;

type PlanMilestone = ReturnType<typeof planOutline>['milestones'][number];
/**
 * The open tasks of a milestone that the owner asked for later (their stamp) and that are not what it was opened for (its
 * heading carries the same stamp): they wait for the next milestone and never hold this one's close. None while the
 * milestone has no closed task: a close that only moves work on finished nothing.
 */
export function movableRequests(m: PlanMilestone): PlanMilestone['items'] {
  const own = laterStamp(m.title);
  return m.done === 0 ? [] : m.items.filter((it) => !it.closed && laterStamp(it.text) !== null && laterStamp(it.text) !== own);
}

/**
 * Move M<n>'s open later requests (movableRequests) to the end of the next milestone that is not finished, made after the
 * last one when there is none. Each line keeps its text, its stamp and the lines indented under it.
 * @returns the milestone they are in now and their claims, or null with none to move
 */
export function moveRequests(root: string, wikiRoot: string, n: number): { milestone: string; created: boolean; tasks: string[] } | null {
  // under the lock `pixelriver wiki tick` holds, as planRequest
  return withLock(path.join(root, LOCK_DIR, 'wiki-tick.lock'), () => {
    const file = path.join(wikiRoot, 'plan.md');
    const page = readKeep(file);
    const milestones = page ? planOutline({ text: page.text }).milestones : [];
    const from = milestones.find((m) => m.n === n);
    const moving = from ? movableRequests(from) : [];
    if (!page || !moving.length) return null;
    const lines = page.text.split('\n');
    const indent = (l: string) => /^\s*/.exec(l)![0].length;
    const blocks: Array<{ at: number; lines: string[] }> = [];
    for (const it of moving) {
      const at = it.line - 1;
      const last = blocks.at(-1);
      if (last && at < last.at + last.lines.length) continue; // a request under another one goes with it
      let end = it.line;
      while (end < lines.length && lines[end].trim() && indent(lines[end]) > indent(lines[at])) end += 1;
      blocks.push({ at, lines: lines.slice(at, end) });
    }
    for (const b of [...blocks].reverse()) lines.splice(b.at, b.lines.length);
    const add = blocks.flatMap((b) => b.lines);
    const heads = sections(fenceBlanked(lines.join('\n')));
    const mHeads = milestoneHeads(heads);
    const target = mHeads.filter((h) => h.n > n && milestones.find((m) => m.n === h.n)?.open !== 0).sort((a, b) => a.n - b.n)[0];
    const to = target?.n ?? Math.max(...mHeads.map((h) => h.n)) + 1;
    if (target) insertAtEnd(lines, target.line + 1, heads.find((h) => h.line > target.line)?.line ?? lines.length, add);
    else newMilestone(lines, heads, `M${to}: Later requests`, add);
    writeKeep(file, page, `${lines.join('\n').replace(/\n*$/, '')}\n`);
    return { milestone: `M${to}`, created: !target, tasks: moving.map((it) => it.claim) };
  }, { what: 'the plan page' });
}

/**
 * Write "n/a: <why>" under a request block (a message that asks for no change), unless one is there.
 * @returns written
 */
export function markRequestNa(root: string, block: { heading: string; line: number; na: string | null }, why: string): boolean {
  if (block.na) return false;
  return addBlockLine(root, block, `n/a: ${normText(why)}`, (text, head) => requestBlocks(text).find((b) => b.line === head.line + 1)?.na != null);
}

/**
 * Write "tune: <what changed>" under a request block (only a value changed: no plan task), unless one is there (also
 * under an Answer or Relayed block, which requestBlocks does not read).
 * @returns written, and `recorded`: what the tune line already there says when nothing was written (null when none was
 *   read: the brief is gone)
 */
export function markRequestTune(root: string, block: { heading: string; line: number; tune?: string | null }, what: string): { written: boolean; recorded: string | null } {
  if (block.tune) return { written: false, recorded: block.tune };
  let recorded: string | null = null;
  const written = addBlockLine(root, block, `tune: ${normText(what)}`, (text, head) => {
    const hit = fenceBlanked(text).slice(head.line + 1, head.end).map((l) => TUNE_RE.exec(l)).find((m) => m !== null);
    if (hit) recorded = hit[1].trim();
    return Boolean(hit);
  });
  return { written, recorded: written ? null : recorded };
}

/**
 * Add `line` at the end of a brief.md block, unless `has(text, head)` finds the block already carries one. The block is
 * found again by its heading under .pixelriver/locks/brief.lock (the one appendBriefBlock holds), so a block a hook
 * appends meanwhile is kept and a moved block is still found.
 * @param root project root
 * @param block as read earlier (`line` 1-based: preferred among same headings)
 * @returns written
 */
export function addBlockLine(root: string, block: { heading: string; line: number }, line: string, has: (text: string, head: { line: number; end: number }) => boolean = () => false): boolean {
  const file = path.join(root, ...BRIEF_FILE.split('/'));
  return withLock(path.join(root, LOCK_DIR, 'brief.lock'), () => {
    const page = readKeep(file);
    if (!page) return false;
    const heads = sections(fenceBlanked(page.text)).filter((h) => h.text === block.heading);
    const head = heads.find((h) => h.line === block.line - 1) ?? heads[0];
    if (!head || has(page.text, head)) return false;
    const lines = page.text.split('\n');
    insertAtEnd(lines, head.line + 1, head.end, ['', line]);
    writeKeep(file, page, `${lines.join('\n').replace(/\n*$/, '')}\n`);
    return true;
  }, { timeoutMs: 1500, orRun: true, what: BRIEF_FILE });
}

/** The brief.md block a time names: its exact stamp, or the one block on that date / with that text in its heading. */
export const blockAt = blocksAt;

/** How far a block may be from the time given and still be the one meant, in minutes: agents give the minute they answer, or misremember one. */
const NEAR_MINUTES = 10;

/** Milliseconds of a "2026-10-24 14:05[:09]" stamp, for a difference between two; null for anything else. */
function stampMs(time: string | null): number | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2})(:\d{2})?$/.exec(String(time ?? '').trim());
  const ms = m ? Date.parse(`${m[1]}T${m[2].padStart(5, '0')}${m[3] ?? ':00'}Z`) : NaN;
  return Number.isNaN(ms) ? null : ms;
}

/**
 * The blocks of brief.md nearest to the time `at`, each with how many minutes away it is, nearest first (ties in the
 * order they are written); empty when `at` is no time.
 */
function byNearness<B extends { time: string | null }>(blocks: readonly B[], at: string): { block: B; minutes: number }[] {
  const want = stampMs(at);
  if (want === null) return [];
  return blocks
    .map((block) => ({ block, ms: stampMs(block.time) }))
    .filter((x): x is { block: B; ms: number } => x.ms !== null)
    .map(({ block, ms }) => ({ block, minutes: Math.ceil(Math.abs(ms - want) / 60000) }))
    .sort((a, b) => a.minutes - b.minutes);
}

/**
 * `pixelriver wiki request`: find (or record) the request's block in brief.md, then write its "(later request <time>)"
 * Asked-for line and its plan task (or, with `na`, an "n/a: <why>" line under the block; with `tune`, a "tune: <what
 * changed>" line), and log it. A time no block has names the nearest request, at most NEAR_MINUTES away
 * (`nearest` says which and its words). When that one is planned or marked already, or two are as near, it is refused
 * instead: a wrong minute never moves on to another of the owner's requests.
 * @param root project root
 */
export function planRequest(root: string, wikiRoot: string, { verbatim = null, at = null, task = null, milestone = null, asked = null, na = null, tune = null, stage = null, now = new Date() }: {
    verbatim?: string | null; at?: string | null; task?: string | null; milestone?: string | null; asked?: string | null;
    na?: string | null; tune?: string | null; stage?: string | null; now?: Date;
  }) {
  let recorded = false;
  let redacted = 0;
  const requests = requestBlocks(readBrief(root) ?? '');
  let blocks: Array<{ heading: string; line: number; time: string | null; na: string | null; tune?: string | null }> = requests;
  let block: (typeof blocks)[number] | undefined;
  let nearest: { at: string; minutes: number; words: string } | null = null;
  if (at) {
    let hits: typeof blocks = blockAt(blocks, at);
    // an Answer or Relayed block that asks for a change is planned the same way (and then counts as filed)
    if (!hits.length) {
      const owner = briefBlocks(readBrief(root) ?? '').filter((b) => bearsDecision(b) && b.kind !== 'request');
      hits = blockAt(owner, at);
      if (hits.length) blocks = owner;
    }
    if (!hits.length) {
      const scope = readPage(path.join(wikiRoot, 'design', 'scope.md'));
      const asked = scope === null ? [] : askedItems(scope);
      const open = (b: (typeof requests)[number]) => !b.na && !b.tune && b.parts.some((part) => !askedFor(asked, b, part));
      const [near, next] = byNearness(requests, at).filter((x) => x.minutes <= NEAR_MINUTES);
      if (near) {
        if (next?.minutes === near.minutes) throw new CliError(`"${at}" is as near to "${near.block.heading}" as to "${next.block.heading}": give the full time of the one you mean`, 1);
        if (!open(near.block)) throw new CliError(`no request block at "${at}" in ${BRIEF_FILE}, and the nearest, "${near.block.heading}", is planned or marked already: give the time of the one you mean, or its words`, 1);
        hits = [near.block];
        nearest = { at, minutes: near.minutes, words: clip(near.block.parts.join(' ').replace(/\s+/g, ' '), 120) };
      }
    }
    if (!hits.length) {
      const close = byNearness(requests, at).map((x) => x.block);
      const listed = (close.length ? close : [...requests].reverse()).slice(0, 5).map((b) => `"${b.heading}"`).join(', ');
      throw new CliError(`no request block at "${at}" in ${BRIEF_FILE}, and none within ${NEAR_MINUTES} minutes (${requests.length > 5 ? `the nearest of ${requests.length}` : 'blocks'}: ${listed || 'none'}); give the request's words instead and it is recorded`, 1);
    }
    if (hits.length > 1) throw new CliError(`"${at}" matches ${hits.length} request blocks (${hits.map((b) => `"${b.heading}"`).join(', ')}): give the full time`, 1);
    [block] = hits;
  } else {
    const rec = recordRequest(root, verbatim, { now, stage, by: 'pixelriver wiki request' });
    recorded = rec.written;
    redacted = rec.redacted;
    blocks = requestBlocks(readBrief(root) ?? '');
    block = blocks.find((b) => b.heading === rec.heading);
  }
  if (!block) throw new Error(`the request just recorded is not in ${BRIEF_FILE}`);
  const base = { heading: block.heading, time: block.time, recorded, redacted, ...(nearest ? { nearest } : {}) };
  if (na) return { ...base, na: { written: markRequestNa(root, block, na) } };
  if (tune) return { ...base, tune: markRequestTune(root, block, tune) };
  if (task === null) throw new CliError('--task "<task> — accept: <in-game observable>" is what the request becomes in plan.md (or --na "<why>" for a message that asks for no change, --tune "<what> <old> → <new>" for a value tweak)', 1);
  const claim = claimOf(task);
  // under the lock `pixelriver wiki tick` holds, so a tick running meanwhile never loses this task or its box
  const { item, added } = withLock(path.join(root, LOCK_DIR, 'wiki-tick.lock'), () => ({
    item: addAskedFor(wikiRoot, { text: asked ?? claim, time: block.time }),
    added: addPlanTask(wikiRoot, { task, time: block.time, milestone, title: clip(asked ?? claim, 60), done: stage === 'done' }),
  }), { what: 'the plan page' });
  const logged = added.added ? appendLog(wikiRoot, `later request ${block.time ?? `"${block.heading}"`} planned in ${added.milestone}: ${claim}`, { kind: 'Update' }).entry : null;
  return { ...base, asked: item, task: added, logged };
}
