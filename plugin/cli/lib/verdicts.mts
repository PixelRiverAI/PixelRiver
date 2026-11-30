// The owner's verdicts: what the owner said about an area of the game ("combat still isn't fun", "happy
// with the music"), word for word, in pixelriver/wiki/verdicts.md `## Verdicts` (| When | Area | Verdict | Owner's words |
// Build | Follow-up |) and under "Verdict <time>" in pixelriver/sources/brief.md. `pixelriver wiki verdict` records one (as
// `pixelriver wiki request` records a request: the prompt hook suggests the exact command), `pixelriver play wait` records the
// playtest window's checkpoint card, and lint-owner.mts, `pixelriver status` and the final note read them. An area is a free
// label (seeds: SEED_AREAS; `core-loop` is the M1 checkpoint): a new one is recorded as given, with a note. Two
// rejections of an area since its last accepted verdict or `reset` row ask for a design reset (lint
// verdict-reset-needed); `pixelriver wiki verdict --reset` records that decision as a `reset` row.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { normalizeText } from './frontmatter.mts';
import { styled, textStyle } from './eol.mts';
import { isoDateTime } from './dates.mts';
import { generatedBy } from './paths.mts';
import { readProject } from './project.mts';
import { CliError, count as countOf } from './output.mts';
import { fillTemplate, loadTemplates } from './templates.mts';
import { unattendedReason } from './unattended.mts';
import { BRIEF_FILE, HEADING_RE, appendLog, fenceBlanked, gitCall, wikiRootFor } from './wiki.mts';
import type { readBrief as readBriefFn } from './wiki-request.mts';

/** The record page, wiki-relative. */
export const VERDICTS_PAGE = 'verdicts.md';
/** What the owner can say of an area. */
export const VERDICTS = Object.freeze(['accepted', 'rejected', 'mixed', 'skipped']);
/** The row a design reset writes (not an owner verdict: the agent's decision after two rejections). */
export const RESET = 'reset';
/** The area of the M1 checkpoint: the core loop, judged by the owner before bulk art and paid generation. */
export const CORE_LOOP = 'core-loop';
/** Areas the CLI knows by name: seeds, never a closed list (any label of the same shape is recorded, with a note). */
export const SEED_AREAS = Object.freeze([CORE_LOOP, 'combat', 'controls', 'feel', 'difficulty', 'art', 'animation', 'music', 'sound', 'ui', 'story', 'levels']);
/** Rejections since the last accepted verdict or reset that ask for a design reset. */
export const RESET_AFTER = 2;
/** An area label: lower case words joined by dashes ("core-loop", "boss-music"). */
const AREA_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
/** The longest words a table cell holds (brief.md keeps them in full). */
export const MAX_CELL_WORDS = 1500;
/** How close the same words on an area's newest row count as one verdict recorded twice (the hook and the agent). */
export const SAME_WITHIN_MS = 10 * 60_000;
/** A row's "2026-10-26 14:05" (local time, as requestStamp writes it) in epoch ms, or null. */
function stampMs(when: unknown) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(String(when ?? '').trim());
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)).getTime() : null;
}
const HEADER = ['When', 'Area', 'Verdict', "Owner's words", 'Build', 'Follow-up'];
const SECTION_RE = /^verdicts\b/i;

/**
 * An area as recorded: lower case, spaces and underscores as dashes ("Core loop" → core-loop). Null when it is not a
 * label (empty, or other than letters, digits and dashes once folded).
 */
export function normalizeArea(s: unknown) {
  const a = String(s ?? '').trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return AREA_RE.test(a) ? a : null;
}

/** The note a new area label gets (seeds only: any label is recorded), or null for a seed. */
export function areaNote(area: string) {
  return SEED_AREAS.includes(area) ? null : `area "${area}" is new to PixelRiver (seeds: ${SEED_AREAS.join(', ')}): recorded as given; use the same label for later verdicts on it`;
}

/** A table cell: pipes escaped, line breaks as <br>. */
const cell = (s: unknown) => String(s ?? '').replace(/\r\n?/g, '\n').trim().replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\n/g, '<br>');
/** A cell's text back: <br> as a line break, escapes undone. */
const uncell = (s: unknown) => String(s ?? '').trim().replace(/<br\s*\/?>/gi, '\n').replace(/\\([\\|])/g, '$1');
/** A label cell (area, verdict) without the markdown emphasis a hand edit may add (`**accepted**`, `` `core-loop` ``). */
const plain = (s: unknown) => uncell(s).replace(/[`*_]+/g, ' ').trim();
/** The cells of a table row, split on pipes that are not escaped. */
function cellsOf(row: string) {
  const t = row.trim().replace(/^\|/, '').replace(/(?<!\\)\|\s*$/, '');
  const out = [];
  let cur = '';
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '\\' && i + 1 < t.length) {
      cur += t[i] + t[i + 1];
      i += 1;
    } else if (t[i] === '|') {
      out.push(cur);
      cur = '';
    } else cur += t[i];
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

export type Verdict = { when: string, area: string, verdict: string, words: string, build: string, followUp: string, line: number };

/**
 * The rows of a verdicts page's `## Verdicts` table, oldest first. A row whose Verdict cell is none of VERDICTS and not
 * `reset` is kept with its verdict as written (lint names it); rows without an area are skipped. Markdown emphasis
 * around the area or the verdict is no part of it.
 * @param text the page's whole text
 */
export function parseVerdicts(text: string): Verdict[] {
  const lines = normalizeText(String(text ?? '')).split('\n');
  const blanked = fenceBlanked(lines.join('\n'));
  const at = blanked.findIndex((l) => {
    const h = HEADING_RE.exec(l);
    return h && h[1].length === 2 && SECTION_RE.test(h[2].replace(/[*_`]/g, '').trim());
  });
  if (at < 0) return [];
  const out = [];
  for (let i = at + 1; i < lines.length && !/^#{1,2}\s/.test(blanked[i]); i++) {
    if (!/^\s*\|/.test(blanked[i])) continue;
    const c = cellsOf(lines[i]);
    if (/^:?-{3,}/.test(c[0] ?? '') || /^when$/i.test(c[0] ?? '')) continue;
    const area = normalizeArea(plain(c[1]));
    if (!area) continue;
    out.push({ when: uncell(c[0]), area, verdict: plain(c[2]).toLowerCase(), words: uncell(c[3]), build: uncell(c[4]), followUp: uncell(c[5]), line: i + 1 });
  }
  return out;
}

/** The wiki root of a project (pixelriver/project.json paths.wiki, else pixelriver/wiki). */
function wikiOf(projectRoot: string) {
  let project = null;
  try {
    project = readProject(projectRoot);
  } catch {
    project = null;
  }
  return wikiRootFor(projectRoot, project);
}

/**
 * A project's verdicts page, from the project root, posix (pixelriver/wiki/verdicts.md unless project.json moves the wiki).
 */
export function verdictsPageRel(projectRoot: string) {
  return path.relative(projectRoot, path.join(wikiOf(projectRoot), VERDICTS_PAGE)).split(path.sep).join('/');
}

/**
 * Every verdict of a project, oldest first ([] when verdicts.md does not exist yet).
 */
export function readVerdicts(projectRoot: string): Verdict[] {
  try {
    return parseVerdicts(readFileSync(path.join(wikiOf(projectRoot), VERDICTS_PAGE), 'utf8'));
  } catch {
    return [];
  }
}

/**
 * Where an area stands: the last verdict on it (`unjudged` with none, or when the last row is a reset: the redesign is
 * not judged yet), and `rejections`, the rejected verdicts since its last accepted verdict or reset row.
 */
export function areaState(verdicts: Verdict[], area: string): { state: 'accepted' | 'rejected' | 'mixed' | 'skipped' | 'unjudged'; rejections: number; last?: Verdict } {
  const want = normalizeArea(area);
  const rows = (verdicts ?? []).filter((v) => v.area === want);
  let rejections = 0;
  for (const v of rows) {
    if (v.verdict === 'accepted' || v.verdict === RESET) rejections = 0;
    else if (v.verdict === 'rejected') rejections += 1;
  }
  const last = rows.at(-1);
  const state = !last || last.verdict === RESET || !VERDICTS.includes(last.verdict) ? 'unjudged' : last.verdict as Exclude<ReturnType<typeof areaState>['state'], 'unjudged'>;
  return { state, rejections, ...(last ? { last } : {}) };
}

/** The areas the verdicts name, in the order first judged. */
export function verdictAreas(verdicts: Verdict[]) {
  return [...new Set((verdicts ?? []).map((v) => v.area))];
}

/**
 * Is nobody there to judge: pixelriver/project.json handsOff, or an unattended run (PIXELRIVER_UNATTENDED=1, CI=true)? The reason,
 * or null.
 */
export function handsOffReason(project: Record<string, any> | null, env: Record<string, string | undefined> = process.env) {
  if (project?.handsOff === true) return 'a hands-off build (pixelriver/project.json handsOff)';
  // the leaf unattended.mts (no imports), so the status line loads no service code
  const u = unattendedReason(env);
  return u ? `an unattended run (${u})` : null;
}

/**
 * The build the owner judged: the short HEAD commit, "uncommitted (on <sha>)" when the game's files have changes not
 * committed, "uncommitted" without a commit (or git), or when HEAD holds none of the project's files (the project sits in
 * a folder some other repository covers, such as a home folder kept in git). The game's files are everything under the
 * project folder (which may be a subfolder of the repository) except PixelRiver's own pixelriver/ and .pixelriver/.
 * Git is read through wiki.mts gitCall (read-only, the repository's content filters off, no optional locks).
 */
export function currentBuild(root: string) {
  const sha = gitCall(root, ['rev-parse', '--short', 'HEAD'])?.trim() ?? '';
  if (!/^[0-9a-f]{4,40}$/.test(sha)) return 'uncommitted';
  // ls-tree lists HEAD's entries in the folder it runs in: none means this repository does not hold the game
  if (!gitCall(root, ['ls-tree', '--name-only', 'HEAD'])?.trim()) return 'uncommitted';
  const dirty = gitCall(root, ['status', '--porcelain', '--', '.', ':(exclude)pixelriver', ':(exclude).pixelriver']);
  return dirty?.trim() ? `uncommitted (on ${sha})` : sha;
}

/** A text file's text with its style remembered (eol.mts: majority line ending, BOM); null when missing. */
function readKeep(file: string) {
  if (!existsSync(file)) return null;
  const raw = readFileSync(file, 'utf8');
  return { style: textStyle(raw), text: normalizeText(raw) };
}
const writeKeep = (file: string, page: { style: ReturnType<typeof textStyle> } | null, text: string) => writeFileSync(file, styled(text, page?.style));

/** "- Work: … · [Verdicts](/verdicts.md)" on game.md's Wiki map, so the page is linked (no orphan); false when it has none. */
function linkFromGame(wikiRoot: string) {
  const file = path.join(wikiRoot, 'game.md');
  const page = readKeep(file);
  if (!page || /\]\(\/?verdicts\.md\)/.test(page.text)) return false;
  const lines = page.text.split('\n');
  const map = lines.findIndex((l) => /^##\s+wiki map\b/i.test(l));
  if (map < 0) return false;
  let end = lines.findIndex((l, i) => i > map && /^#{1,2}\s/.test(l));
  if (end < 0) end = lines.length;
  const work = lines.findIndex((l, i) => i > map && i < end && /^\s*[-*]\s+work\s*:/i.test(l));
  if (work >= 0) lines[work] = `${lines[work].replace(/\s+$/, '')} · [Verdicts](/verdicts.md)`;
  else {
    let at = end;
    while (at > map + 1 && !lines[at - 1].trim()) at -= 1;
    lines.splice(at, 0, '- Owner: [Verdicts](/verdicts.md)');
  }
  writeKeep(file, page, lines.join('\n'));
  return true;
}

/**
 * verdicts.md from its template (templates/wiki/verdicts.md), linked from game.md's Wiki map, unless it exists.
 * @returns created
 */
export function ensureVerdictsPage(wikiRoot: string, { now = new Date(), title = null }: { now?: Date; title?: string | null } = {}): boolean {
  const file = path.join(wikiRoot, VERDICTS_PAGE);
  if (existsSync(file)) return false;
  const tpl = loadTemplates().read(VERDICTS_PAGE);
  if (tpl === null) throw new CliError(`the plugin's wiki template ${VERDICTS_PAGE} is missing (templates/wiki/${VERDICTS_PAGE}): reinstall PixelRiver`, 1);
  mkdirSync(wikiRoot, { recursive: true });
  writeFileSync(file, fillTemplate(tpl, { title: title ?? 'the game', datetime: isoDateTime(now), generated_by: generatedBy() }));
  linkFromGame(wikiRoot);
  return true;
}

/** Append a row at the end of the `## Verdicts` table (the section and its header are made when missing). */
function appendRow(wikiRoot: string, row: string[]) {
  const file = path.join(wikiRoot, VERDICTS_PAGE);
  const page = readKeep(file);
  // readKeep is null only for a missing file: recordVerdict, appendRow's only caller, makes the page first
  // (ensureVerdictsPage, verdicts.mts:343)
  const lines = page!.text.replace(/\s+$/, '').split('\n');
  const blanked = fenceBlanked(lines.join('\n'));
  const at = blanked.findIndex((l) => {
    const h = HEADING_RE.exec(l);
    return h && h[1].length === 2 && SECTION_RE.test(h[2].replace(/[*_`]/g, '').trim());
  });
  const line = `| ${row.map(cell).join(' | ')} |`;
  if (at < 0) {
    lines.push('', '## Verdicts', '', `| ${HEADER.join(' | ')} |`, `|${HEADER.map(() => '---').join('|')}|`, line);
  } else {
    let end = blanked.findIndex((l, i) => i > at && /^#{1,2}\s/.test(l));
    if (end < 0) end = lines.length;
    const rows = [];
    for (let i = at + 1; i < end; i++) if (/^\s*\|/.test(blanked[i])) rows.push(i);
    if (!rows.length) {
      let pos = end;
      while (pos > at + 1 && !lines[pos - 1].trim()) pos -= 1;
      lines.splice(pos, 0, ...(pos === at + 1 ? [''] : []), `| ${HEADER.join(' | ')} |`, `|${HEADER.map(() => '---').join('|')}|`, line);
    } else {
      lines.splice(rows.at(-1)! + 1, 0, line);
    }
  }
  writeKeep(file, page, `${lines.join('\n')}\n`);
}

/** A fence longer than any backtick run in the text (at least 4). */
const fenceFor = (text: unknown) => '`'.repeat(Math.max(4, Math.max(0, ...[...String(text).matchAll(/`+/g)].map((m) => m[0].length)) + 1));

/**
 * The owner's words under `### Verdict <time> (<area>: <verdict>)` in brief.md `## Verdicts` (made at the end when
 * missing). With `from` (a request block's heading) the words are already above: the block names it instead.
 */
function briefVerdict(root: string, { time, area, verdict, words, from = null, by }: { time: string; area: string; verdict: string; words: string; from?: string | null; by: string }, { readBrief }: { readBrief: typeof readBriefFn }) {
  const file = path.join(root, ...BRIEF_FILE.split('/'));
  const raw = readBrief(root);
  const page = raw === null ? null : { style: textStyle(raw) };
  const text = normalizeText(raw ?? '# Brief\n\nThe owner\'s requests during the build, word for word, oldest first (the done audit reads them).\n');
  const lines = text.replace(/\s+$/, '').split('\n');
  const heading = `Verdict ${time} (${area}: ${verdict})`;
  const fence = fenceFor(words);
  const block = [`### ${heading}`, '', `${time}, the owner (recorded by ${by}):`, '', ...(from ? [`The words of "${from}" above.`] : [`${fence}text`, words, fence])];
  const blanked = fenceBlanked(lines.join('\n'));
  const sec = blanked.findIndex((l) => /^##\s+verdicts\b/i.test(l));
  if (sec < 0) lines.push('', '## Verdicts', '', ...block);
  else {
    let end = blanked.findIndex((l, i) => i > sec && /^#{1,2}\s/.test(l));
    if (end < 0) end = lines.length;
    let pos = end;
    while (pos > sec + 1 && !lines[pos - 1].trim()) pos -= 1;
    lines.splice(pos, 0, '', ...block, ...(end < lines.length ? [''] : []));
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeKeep(file, page, `${lines.join('\n')}\n`);
  return heading;
}

/**
 * Record an owner verdict (or, with `reset`, a design reset): a row in verdicts.md (made from its template when
 * missing), the words under "Verdict <time>" in brief.md, and a log.md line. The words are the owner's, word for word,
 * with anything that looks like a key replaced (as a request is). `at` names a request block already in brief.md
 * (one the prompt hook recorded): its words are the verdict's, and the block is marked "n/a: a verdict on <area>"
 * (a verdict is planned through its follow-up, not as a request). The same words with the same verdict as the area's
 * newest row, recorded within SAME_WITHIN_MS of it, are not recorded twice.
 * @param root project root
 */
export async function recordVerdict(root: string, { words = null, at = null, area, verdict = null, build = null, followUp = null, reset = false, now = new Date(), by = 'pixelriver wiki verdict', env = process.env }: {
  words?: string | null; at?: string | null; area?: string; verdict?: string | null; build?: string | null;
  followUp?: string | null; reset?: boolean; now?: Date; by?: string; env?: Record<string, string | undefined>;
} = {}): Promise<{
  written: boolean; verdict: Verdict; created: boolean; brief: string | null; redacted: number; notes: string[];
  state: ReturnType<typeof areaState>;
}> {
  // the request helpers load here, not with the module: pixelriver status and the hooks read verdicts on every call
  const { blockAt, markRequestNa, readBrief, redactRequest, requestBlocks, requestStamp } = await import('./wiki-request.mts');
  const a = normalizeArea(area);
  if (!a) throw new CliError(`--on needs an area label (letters, digits and dashes: core-loop, combat, music…), not "${String(area ?? '').slice(0, 40)}"`, 2);
  const notes = [];
  const note = areaNote(a);
  if (note) notes.push(note);
  const v = reset ? RESET : String(verdict ?? '').trim().toLowerCase();
  if (!reset && !VERDICTS.includes(v)) throw new CliError(`--verdict is one of ${VERDICTS.join(', ')} (got "${String(verdict ?? '').slice(0, 30)}")`, 2);
  if (reset && !String(followUp ?? '').trim()) throw new CliError('--reset needs --follow-up "<what the reset changes: the new feel contract, the rebuilt loop>"', 2);
  let from = null;
  let text = String(words ?? '').replace(/\r\n?/g, '\n').trim();
  if (at) {
    const blocks = requestBlocks(readBrief(root) ?? '');
    const hits = blockAt(blocks, at);
    if (!hits.length) throw new CliError(`no request block at "${at}" in ${BRIEF_FILE} (blocks: ${blocks.map((b) => `"${b.heading}"`).join(', ') || 'none'}); give the owner's words instead`, 1);
    if (hits.length > 1) throw new CliError(`"${at}" matches ${hits.length} request blocks (${hits.map((b) => `"${b.heading}"`).join(', ')}): give the full time`, 1);
    from = hits[0];
    text = from.parts.join('\n\n');
  }
  if (!reset && !text) throw new CliError('a verdict needs the owner\'s words, word for word ("<their words>"), or --at "<time of their message in brief.md>"', 2);
  const safe = reset ? { text: text || '—', count: 0 } : redactRequest(text, { env });
  const wikiRoot = wikiOf(root);
  let title = null;
  try {
    title = readProject(root)?.title ?? null;
  } catch {
    title = null;
  }
  const created = ensureVerdictsPage(wikiRoot, { now, title });
  const cellWords = safe.text.length > MAX_CELL_WORDS ? `${safe.text.slice(0, MAX_CELL_WORDS)}… (in full in brief.md)` : safe.text;
  const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
  const all = readVerdicts(root);
  // the same words twice within minutes (the prompt hook's suggestion and the agent both record them): once. Only the
  // area's newest row counts: the same words after another verdict, or later on, are a new verdict
  const newest = all.filter((x) => x.area === a).at(-1);
  const recent = newest ? stampMs(newest.when) : null;
  const same = newest && newest.verdict === v && flat(newest.words) === flat(cellWords) && recent !== null && Math.abs(now.getTime() - recent) <= SAME_WITHIN_MS ? newest : null;
  if (same && !reset) return { written: false, verdict: same, created, brief: null, redacted: safe.count, notes, state: areaState(all, a) };
  const when = requestStamp(now);
  const judged = String(build ?? '').trim() || currentBuild(root);
  appendRow(wikiRoot, [when, a, v, cellWords, judged, String(followUp ?? '').trim()]);
  // the request block first: the Verdict block below may move the lines after it
  if (from && !from.na) markRequestNa(root, from, `a verdict on ${a} (${v}), recorded in pixelriver/wiki/${VERDICTS_PAGE}`);
  const brief = reset ? null : briefVerdict(root, { time: when, area: a, verdict: v, words: safe.text, from: from?.heading ?? null, by }, { readBrief });
  const after = readVerdicts(root);
  const state = areaState(after, a);
  const quoted = cellWords.replace(/\s+/g, ' ').slice(0, 80);
  appendLog(wikiRoot, reset
    ? `Design reset of ${a}: ${String(followUp).replace(/\s+/g, ' ').trim()}`
    : `owner verdict on ${a}: ${v} ("${quoted}${cellWords.length > 80 ? '…' : ''}") on build ${judged}`, { kind: reset ? 'Decision' : 'Update', date: now });
  if (safe.count) notes.push(`${countOf(safe.count, 'value')} that looked like a key replaced with [redacted…]: keys stay out of the wiki`);
  // appendRow (verdicts.mts:355) just added this row at the end of the section readVerdicts parses, under the
  // normalized area parseVerdicts keeps, so the list is not empty
  return { written: true, verdict: after.at(-1)!, created, brief, redacted: safe.count, notes, state };
}

/**
 * The owner lane (status, session start, the final note): each judged area's state, the core loop first, and whether
 * the lane is met (the core loop accepted, no area whose last verdict is rejected or mixed). Hands-off with no core-loop
 * verdict: "not judged by you", met stays null (nobody was there to judge).
 * @param [opts] handsOffReason's answer
 */
export function ownerLane(verdicts: Verdict[], { handsOff = null }: { handsOff?: string | null } = {}): { met: boolean | null; text: string; areas: Array<{ area: string } & ReturnType<typeof areaState>> } {
  const areas = [CORE_LOOP, ...verdictAreas(verdicts).filter((x) => x !== CORE_LOOP)].map((area) => ({ area, ...areaState(verdicts, area) }));
  const core = areas[0];
  const parts = areas.filter((x) => x.area !== CORE_LOOP || x.state !== 'unjudged' || !handsOff).map((x) => {
    const words = x.state === 'unjudged' ? (x.last?.verdict === RESET ? 'redesigned, not judged yet' : 'not judged yet') : x.state === 'skipped' ? 'not judged by you (skipped)' : x.state;
    return `${x.area} ${words}${x.rejections ? ` (${x.rejections} rejection${x.rejections === 1 ? '' : 's'} since the last accepted or reset)` : ''}`;
  });
  if (handsOff && core.state === 'unjudged') parts.unshift(`core loop not judged by you (${handsOff}: the measured feel stands in)`);
  const open = areas.some((x) => x.state === 'rejected' || x.state === 'mixed');
  const met = open ? false : core.state === 'accepted' ? true : handsOff && (core.state === 'unjudged' || core.state === 'skipped') ? null : false;
  return { met, text: parts.join('; '), areas };
}

// ------------------------------------------------------------------------------------------- the prompt hook's guess

/**
 * Area words a verdict names, most specific first (`core-loop` last: "fun" alone judges the core loop). Seeds: an area
 * these miss is still recorded by `pixelriver wiki verdict --on <label>`.
 */
const AREA_WORDS: readonly (readonly [string, RegExp])[] = Object.freeze([
  ['combat', /\b(?:combat|fights?|fighting|battles?|enemies|enemy|attacks?|kills?(?!\s*(?:count|counter|stat|total|tally))|killing|bosses|boss)\b/i],
  ['controls', /\b(?:controls?|controller|gamepad|joystick|keyboard|input (?:lag|delay|latency)|inputs? feels?)\b/i],
  // "score" alone is the points on screen: music only with music words ("the musical score")
  ['music', /\b(?:music|soundtrack|songs?|tunes?|musical score|orchestral score|score (?:music|track))\b/i],
  ['sound', /\b(?:sounds?|sfx|audio)\b/i],
  ['art', /\b(?:art|visuals?|graphics|sprites?|models?|textures?|animations?|art style|the look)\b/i],
  ['ui', /\b(?:ui|hud|menus?)\b/i],
  ['difficulty', /\b(?:difficulty|too (?:hard|easy))\b/i],
  ['feel', /\b(?:feel|feels|movement|jump(?!\s*(?:button|key|count|counter))|jumping)\b/i],
  [CORE_LOOP, /\b(?:fun|boring|unfun|core loop|gameplay|game play|the loop)\b/i],
]);
/** A word for, negated: "not fun", "isn't fun yet", "still not really good". */
const NOT_RE = /\b(?:not|isn'?t|aren'?t|wasn'?t|no longer|never)\s+(?:very\s+|really\s+|that\s+|much\s+|quite\s+)?(?:fun|good|great|right|working|there|enjoyable|satisfying|better)\b/gi;
/** A judgment against: "still too slow", "boring", "doesn't feel right", "takes forever". */
const AGAINST_RE = /\b(?:boring|unfun|no fun|hate|bad|meh|dull|tedious|annoying|frustrating|clunky|sluggish|floaty|ugly|wrong|awful|terrible|grind(?:y|ing)?|slow attrition)\b|\bdoesn'?t (?:work|feel|fit|land)\b|\bstill (?:not|isn'?t|too|feels?)\b|\btoo (?:slow|fast|hard|easy|long|short|quiet|loud|dark|bright|much|little)\b|\btakes? (?:forever|too long)\b/gi;
/** A judgment for: "love the music", "happy with", "fun now", "nailed it". */
const FOR_RE = /\b(?:love|loving|great|fun|happy with|good|nice|perfect|awesome|fantastic|amazing|enjoy(?:ing|ed)?|nailed|works(?: well| great)?|like (?:it|this|the)|feels? (?:good|great|right))\b/i;
/**
 * A bug report: "the high score is wrong", "doesn't save", "crashes", "should drop coins", "can't jump": a request (the
 * prompt hook records it as one), not a verdict, unless it also judges the taste or the fun (TASTE_RE).
 */
const BUG_RE = /\b(?:is|are|was|were|looks?|seems?|shows?(?: the| a)?)\s+(?:wrong|broken|off|missing|incorrect|stuck)\b|\bdo(?:es)?(?:n'?t| not)\s+(?:work|save|load|show|appear|reset|update|register|count|start|stop|play|respond|spawn|trigger|fire|open|close)\b|\b(?:bugs?|buggy|broken|errors?|crash(?:es|ed|ing)?|glitch(?:es|y)?|freez(?:e|es|ing)|frozen|should(?:n'?t)?|can'?t|cannot|won'?t)\b/i;
/** Words that judge the taste or the fun, which keep a bug report a verdict ("combat is buggy and boring"). */
const TASTE_RE = /\b(?:not (?:very |really |that )?fun|isn'?t (?:very |really |that )?fun|no fun|unfun|boring|dull|tedious|love|loving|hate|feels|doesn'?t feel|enjoy(?:ing|ed)?|satisfying|frustrating)\b/i;
/** A prompt that asks for a change in its first words: a request, not a verdict, unless it also judges against. */
const ASK_FIRST_RE = /^(?:please\s+|pls\s+|can you\s+|could you\s+|would you\s+)?(?:make|add|change|fix|remove|use|give|try|let|turn|set|put|show|hide|move|replace)\b/i;

/**
 * Does a prompt read as the owner's verdict on an area: a judgment (for, against, or both: mixed) and an area word?
 * A question, a host-started turn, a prompt that opens by asking for a change without judging and a bug report
 * ("the high score is wrong after game over") without a taste word are not verdicts.
 * The guess only words a suggestion: the agent records the verdict, with the area and verdict it reads best.
 */
export function verdictLike(prompt: unknown): { area: string; verdict: 'accepted' | 'rejected' | 'mixed' } | null {
  const t = String(prompt ?? '').trim().replace(/[‘’]/g, '\'');
  if (!t || /^[</]/.test(t) || /\?\s*$/.test(t)) return null;
  // a negated word first ("still isn't fun": that fun is not for it), then the words against
  const negated = t.replace(NOT_RE, ' ~ ');
  const against = negated !== t || [...negated.matchAll(AGAINST_RE)].length > 0;
  const rest = negated.replace(AGAINST_RE, ' ');
  const pro = FOR_RE.test(rest);
  if (!against && (!pro || ASK_FIRST_RE.test(t))) return null;
  if (BUG_RE.test(t) && !TASTE_RE.test(t)) return null;
  const area = AREA_WORDS.find(([, re]) => re.test(t))?.[0];
  if (!area) return null;
  return { area, verdict: against && pro ? 'mixed' : against ? 'rejected' : 'accepted' };
}

/**
 * What the agent does after a verdict is recorded (`pixelriver wiki verdict`, `pixelriver play wait`), or null.
 * @param r recordVerdict's answer
 */
export function nextAfterVerdict({ verdict: v, state: s }: { verdict: Verdict; state: ReturnType<typeof areaState> }) {
  if (v.verdict === RESET) return `${v.area}: reset recorded; the next verdict on it judges the redesign (rejections counted again from 0)`;
  if (s.rejections >= RESET_AFTER) return `${v.area} has ${s.rejections} rejections since its last accepted verdict or reset: stop polish and tuning on it; re-run the feel interview with the owner (their reference games), rewrite the contract, rebuild the loop, then pixelriver wiki verdict --reset --on ${v.area} --follow-up "<what changed>" (lint: verdict-reset-needed)`;
  if (s.state === 'rejected' || s.state === 'mixed') return `next: the owner is not happy with ${v.area} yet: change what they named (not particles or more tuning of the same loop), plan it (pixelriver wiki request --task …, or a plan task), and offer them the checkpoint again (pixelriver play --checkpoint ${v.area})`;
  if (s.state === 'accepted' && v.area === CORE_LOOP) return 'next: the core loop is accepted: bulk art and paid generation may go ahead';
  if (s.state === 'skipped') return `next: ${v.area} stays "not judged by you" (status and the final note say so); keep building, and offer the checkpoint again at the next milestone`;
  return null;
}
