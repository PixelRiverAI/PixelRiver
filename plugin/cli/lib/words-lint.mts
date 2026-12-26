// The words lint of `pixelriver ship-check` (rule family words-*): the lists and the matchers. shipcheck.mts collects the
// player-facing strings (string literals and template text of the game's source, index.html's text, JSON content data)
// and hands them here.
//   - words-residue (error): a leftover in a string a player can reach: a task mark, filler, a starter token, template
//     braces, a bracket placeholder, markdown, or an assistant's reply. A reply is an error only when it names what was
//     written ("Sure, here is the revised tagline"); a line that only reads like a reply and that a character could say
//     ("Sure, here is your change.", "Here are your orders:", "As an AI", "I hope this helps") is a warning, so dialogue
//     never fails the check. Rows of a level map ('X..XXX..X', '# P  E #') and banners in asterisks ('*** GAME OVER
//     ***') are data and decoration, not leftovers;
//   - words-zero (error): a string constant that is a zero-value floater ("+0", "-0%", "+0 gold");
//   - words-stock (warning): a stock tagline phrase, unless the word sheet lists it;
//   - words-drift (warning): another member of a synonym set whose one name the word sheet gives, or a name the sheet's
//     optional "Never called" column rejects;
//   - words-default-name (warning): the game's title built on a stock stem or ending.
// The word sheet is the table under `### Word sheet` on design/concept.md (column "Its one name").
// Waivers: pixelriver/project.json ship.words.<residue|zero|stock|drift|default-name> = "<file:line or phrase>: <why>"
// (one, or a list). A waived error becomes a warning; a waived warning is answered and no longer listed.
// Idea adapted from tasteskill (MIT) by Leonxlnx.

import { isRecord } from './guards.mts';

/** The ship.words.<key> of each rule. */
export const WORD_WAIVER_KEYS: Readonly<Record<string, string>> = Object.freeze({ residue: 'words-residue', zero: 'words-zero', stock: 'words-stock', drift: 'words-drift', 'default-name': 'words-default-name' });

/** What stands for a template literal's `${…}` expression in the text that is searched. */
export const EXPR = '${…}';

/** Verbs that open a prompt in brackets ("[Tap here]", "[Enter name]"): an instruction to the player, not a placeholder. */
const PROMPT_VERB_RE = /^\[(?:click|tap|press|touch|hold|swipe|drag|enter|type|choose|pick|select|start|play|continue|go|look|move|aim|drop|stay|wait|come|stand|jump|shoot|fire|place|build|dig|walk|run|turn|swap|change|edit|save|load|rename|set|skip|show|hide|open|close|read|search|find)\b/i;

/** A comment opener earlier on the line: what follows is a comment in source the string holds (a shader, a style sheet). */
const IN_COMMENT_RE = /(?:\/\/|\/\*|<!--)[^\n]*$/;

/** A glyph of a level map row: XXX beside one is a run of walls, not a task mark. */
const MAP_GLYPH = String.raw`[\w.#@$*+|=~^-]`;
const MAP_ROW_GLYPH_RE = /[.#@$*+|=~^]/;
/** What an assistant says it wrote. Alone these name a leftover; "code", "copy" or "list" do only after REVISED. */
const ARTEFACT = String.raw`(?:text|tagline|description|dialogue|rewrite|draft|summary)s?`;
const REVISED = String.raw`(?:updated|revised|rewritten|reworded|improved|corrected|requested|refined|polished) (?:\w+ )?(?:text|tagline|description|dialogue|copy|code|version|rewrite|draft|list|summary|update|line|name|title)s?`;
const WRITTEN = String.raw`[^\n.!?:]*\b(?:${ARTEFACT}|${REVISED})\b`;

/**
 * The words-residue patterns. `level: 'warning'` marks the ones a character's line can match; the error pattern of
 * the same family stands before it, so one string is reported once. `skip` lets a match pass: it gets the match, the
 * text before it (its last 300 characters) and the whole text.
 */
export const RESIDUE_PATTERNS: Array<{ id: string; re: RegExp; level?: 'warning'; skip?: (hit: string, before: string, text: string) => boolean }> = [
  { id: 'task mark', re: /\b(TODO|TBD|FIXME)\b/, skip: (hit, before) => IN_COMMENT_RE.test(before) },
  // a level map holds XXX beside other glyphs ('X..XXX..X'), more than one run of X ('XXX   XXX'), or glyphs and no
  // lower-case word ('#  XXX   #')
  { id: 'task mark', re: new RegExp(`(?<!${MAP_GLYPH})XXX(?!${MAP_GLYPH})`), skip: (hit, before, text) => IN_COMMENT_RE.test(before) || text.match(/X+/g)!.length > 1 || (MAP_ROW_GLYPH_RE.test(text.replaceAll(EXPR, '')) && !/[a-z]{2}/.test(text)) }, // match(...)!: skip gets the text this pattern's XXX matched in
  { id: 'filler', re: /lorem ipsum/i },
  // the tokens the starters carry; any other __NAME__ is the game's own (a shader chunk's __SIZE__, a sentinel)
  { id: 'starter token', re: /__(?:TITLE|SLUG|PORT)__/ },
  { id: 'starter text', re: /restyle me/i },
  { id: 'starter text', re: /^Untitled\b/ },
  { id: 'template braces', re: /\{\{\s*[\w.]+\s*\}\}/ },
  // "[Insert coin]" is an arcade prompt and "[Your turn]" a turn banner: the placeholder forms name what goes there
  { id: 'bracket placeholder', re: /\[(?:insert\b(?! coins?\])|placeholder\b|todo\b|tbd\b)[^\]]*\]/i },
  { id: 'bracket placeholder', re: /\[your\b[^\]]*\b(?:name|title|text|here|tagline|description|logo|game|studio|company|email|url|link)\]/i },
  { id: 'bracket placeholder', re: /\[[A-Z][a-z]+(?: [A-Za-z]+){0,3} (?:name|title|text|here)\]/i, skip: (hit) => PROMPT_VERB_RE.test(hit) },
  // bold as markdown writes it: no space inside the markers and no longer run of stars ('** PAUSED **' is a banner)
  { id: 'markdown', re: /(?<!\*)\*\*(?=[^\s*])[^*\n]*[^\s*]\*\*(?!\*)/ },
  // a heading reads "# Game over"; a line that ends in '#' or holds no lower-case word is a map row or a table header
  { id: 'markdown', re: /^#{1,6} (?!of\b)\S[^\n]*/m, skip: (hit) => /#\s*$/.test(hit) || !/[a-z]{2}/.test(hit) },
  { id: 'markdown', re: /^```/m },
  { id: 'markdown', re: /^- \[[ x]\] /m },
  { id: 'assistant reply', re: new RegExp(String.raw`^(?:Certainly|Sure|Of course|Absolutely)[,!] (?:here(?:'s| is| are)|I(?:'ll| will| can|'d| would|'ve| have)|let me)\b${WRITTEN}`, 'i') },
  { id: 'assistant reply', re: new RegExp(String.raw`^Here(?:'s| is| are) (?:the|a|an|your|some)\b${WRITTEN}`) },
  { id: 'assistant reply', re: /\bI hope this helps[.!]?\s+(?:Let me know|Feel free)\b/i },
  { id: 'assistant reply', re: /\bAs an AI (?:language model|model|assistant)\b/i },
  { id: 'assistant reply', re: /\blet me know if you(?:'d| would) like (?:me to|any|further|more)\b|\blet me know if you (?:need|want) (?:any )?(?:changes|adjustments|tweaks|revisions|modifications|me to)\b|\blet me know if you have any (?:questions|feedback)\b/i },
  { id: 'reads like an assistant reply', level: 'warning', re: /^(?:Certainly|Sure|Of course|Absolutely)[,!]/ },
  { id: 'reads like an assistant reply', level: 'warning', re: /^Here(?:'s| is| are) (?:the|a|an|your|some)\b/ },
  { id: 'reads like an assistant reply', level: 'warning', re: /\bI hope this helps\b/i },
  { id: 'reads like an assistant reply', level: 'warning', re: /\bAs an AI\b/i },
  { id: 'reads like an assistant reply', level: 'warning', re: /\blet me know if you\b/i },
];

/** The whole string is a zero-value floater: "+0", "-0", "−0%", "+0 gold". */
export const ZERO_FLOATER_RE = /^[+\-−]0(?:\.0+)?%?(?: [A-Za-z]+)?$/;

/** Stock phrases of game taglines and store text (PixelRiver's own list). */
export const STOCK_PHRASES = Object.freeze([
  'epic adventure', 'epic journey', 'embark on', 'like never before', 'immersive experience', 'unleash your', 'the ultimate',
  'test your skills', 'test your reflexes', 'are you ready', 'prepare yourself', 'get ready to', 'in a world where',
  'addictive gameplay', 'hours of fun', 'fun for all ages', 'your destiny awaits', 'the fate of the', 'coming soon',
  'more levels coming',
]);

/**
 * The built-in synonym sets: each member is its name and the forms searched for. `sheetOnly` forms count as the
 * sheet naming the member, but are too common as other words to report ("life", "point", "credit").
 */
export const SYNONYM_SETS = Object.freeze([
  [
    { name: 'coins', forms: ['coins', 'coin'] },
    { name: 'gold', forms: ['gold'] },
    { name: 'gems', forms: ['gems', 'gem'] },
    { name: 'money', forms: ['money'] },
    { name: 'credits', forms: ['credits'], sheetOnly: ['credit'] },
    { name: 'cash', forms: ['cash'] },
  ],
  [
    { name: 'lives', forms: ['lives'], sheetOnly: ['life'] },
    { name: 'hearts', forms: ['hearts', 'heart'] },
    { name: 'HP', forms: ['hp'] },
    { name: 'health', forms: ['health'] },
  ],
  [
    { name: 'enemies', forms: ['enemies', 'enemy'] },
    { name: 'foes', forms: ['foes', 'foe'] },
    { name: 'monsters', forms: ['monsters', 'monster'] },
    { name: 'baddies', forms: ['baddies', 'baddie'] },
  ],
  [
    { name: 'level', forms: ['level', 'levels'] },
    { name: 'stage', forms: ['stage', 'stages'] },
    { name: 'world', forms: ['world', 'worlds'] },
    { name: 'zone', forms: ['zone', 'zones'] },
    { name: 'floor', forms: ['floor', 'floors'] },
  ],
  [
    { name: 'points', forms: ['points'], sheetOnly: ['point'] },
    { name: 'score', forms: ['score', 'scores'] },
  ],
]);

/** Stock title stems (whole words) and endings: the list of pixelriver-new-game references/interview-guide.md §7. */
export const DEFAULT_NAME_STEMS = Object.freeze(['Neon', 'Void', 'Echo', 'Nova', 'Ember', 'Shard', 'Rift', 'Drift', 'Aether', 'Chrono', 'Astral', 'Shadow', 'Eternal', 'Legends', 'Chronicles', 'Saga', 'Odyssey', 'Quest', 'Rise of', 'Tales of']);
export const DEFAULT_NAME_ENDINGS = Object.freeze(['fall', 'bound', 'born', 'forge']);

const WORD = String.raw`[\p{L}\p{N}]`;
const escapeRe = (s: string) => s.replace(/[$^.*+?()[\]{}|\\]/g, '\\$&');
/** A phrase as whole words, any case, any whitespace between its words. */
const wholeWords = (phrase: string, flags = 'iu') => new RegExp(`(?<!${WORD})${phrase.trim().split(/\s+/).map(escapeRe).join(String.raw`\s+`)}(?!${WORD})`, flags);

// ------------------------------------------------------------------------------------------------- what is searched

const URL_OR_PATH_RE = /^(?:https?:|\.{0,2}\/|data:)/;
const ASSET_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg|avif|ico|bmp|ogg|mp3|m4a|wav|aiff?|flac|opus|mp4|webm|json|glb|gltf|bin|ktx2|basis|hdr|exr|obj|fbx|woff2?|ttf|otf|css|[cm]?[jt]sx?|html?|txt|xml|atlas|fnt|csv|wasm|map)$/i;
/** Shader and style source held in a string (a one-line GLSL declaration among it): code, not text a player reads. */
const CODE_TEXT_RE = /\bvoid\s+main\s*\(|\b(?:const\s+)?(?:float|int|bool|[ib]?vec[234]|mat[234])\s+\w+\s*(?:=[^;\n]*)?;|\bgl_(?:Position|FragColor|FragCoord|PointSize)\b|\b(?:uniform|varying|attribute)\s+\w+\s+\w+\s*;|\bprecision\s+(?:high|medium|low)p\b|@(?:fragment|vertex|compute)\b|\bvec[234]\s*\(|^\s*#(?:define|version|ifdef|ifndef|include)\b|\bsampler2D\b|[\w-]\s*\{\s*[a-z-]+\s*:[^;{}]+;/m;
/** One lower-case or camelCase token ("score", "highScore", "level-2"): an id, an event or a key, not screen text. */
const IDENTIFIER_RE = /^[a-z_$][\w$.:-]*$/;

/** Is the text one this lint reads: it holds a letter and is no URL, file path or shader source? */
export function isSearchable(text: string) {
  const t = text.trim();
  return /\p{L}/u.test(t) && !URL_OR_PATH_RE.test(t) && !ASSET_EXT_RE.test(t) && !CODE_TEXT_RE.test(t);
}

/** Attributes whose value a player reads or hears. */
const SHOWN_ATTR_RE = /(?<=\s)(?:aria-label|title|alt|placeholder)\s*=\s*(["'])([^"']*)\1/gi;
/** A tag or a declaration (<!doctype html>). */
const TAG_RE = /<(?:\/?[A-Za-z]|!)[^<>]*>/g;

/**
 * The parts of a string that reach the screen: the string itself, or, when it holds HTML tags, its text nodes and the
 * values of aria-label, title, alt and placeholder attributes (never tag names, classes, <style> or <script> text).
 */
export function shownParts(text: string): Array<{ text: string; offset: number }> {
  if (!new RegExp(TAG_RE.source).test(text)) return trimmedPart(text, 0);
  const out = [];
  const blank = text.replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, (m) => ' '.repeat(m.length)).replace(/<!--[\s\S]*?(?:-->|$)/g, (m) => ' '.repeat(m.length));
  let last = 0;
  for (const tag of blank.matchAll(TAG_RE)) {
    out.push(...trimmedPart(blank.slice(last, tag.index), last));
    for (const a of tag[0].matchAll(SHOWN_ATTR_RE)) out.push(...trimmedPart(a[2], tag.index + a.index + a[0].length - a[2].length - 1));
    last = tag.index + tag[0].length;
  }
  out.push(...trimmedPart(blank.slice(last), last));
  return out;
}

function trimmedPart(text: string, offset: number) {
  const lead = text.length - text.trimStart().length;
  const t = text.trim();
  return t ? [{ text: t, offset: offset + lead }] : [];
}

/**
 * The text of an index.html a player or a store reads: its text nodes outside <script> and <style> (the <title> among
 * them) and the content of <meta name="description">.
 */
export function htmlTexts(html: string): Array<{ text: string; index: number }> {
  const out = shownParts(html).map((p) => ({ text: p.text, index: p.offset }));
  const blank = html.replace(/<!--[\s\S]*?(?:-->|$)/g, (m) => ' '.repeat(m.length));
  for (const m of blank.matchAll(/<meta\b(?=[^>]*\bname\s*=\s*["']?description\b)[^>]*\bcontent\s*=\s*(["'])([\s\S]*?)\1/gi)) {
    const t = m[2].trim();
    if (t) out.push({ text: t, index: m.index + m[0].length - m[2].length - 1 });
  }
  return out.sort((a, b) => a.index - b.index);
}

/**
 * The string values of a JSON text (never its keys), each with the index of its opening quote. Text that is not JSON
 * gives what its quoted strings hold up to the first one that does not parse.
 */
export function jsonStringValues(raw: string): Array<{ text: string; index: number }> {
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== '"') continue;
    let j = i + 1;
    while (j < raw.length && raw[j] !== '"' && raw[j] !== '\n') j += raw[j] === '\\' ? 2 : 1;
    if (raw[j] !== '"') break;
    let value;
    try {
      value = JSON.parse(raw.slice(i, j + 1));
    } catch {
      break;
    }
    if (!/^\s*:/.test(raw.slice(j + 1, j + 8))) out.push({ text: value, index: i });
    i = j;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------- the word sheet

/** What parseWordSheet reads from the word sheet. */
export type WordSheet = { found: boolean; names: string[]; words: Set<string>; never: Array<{ word: string; name: string }> };

/**
 * The word sheet of design/concept.md: the table under a "Word sheet" heading. `names` are the cells of "Its one name"
 * (lower case), `words` every word in them, `never` the rejected names of the optional "Never called" column with the
 * one name of their row.
 */
export function parseWordSheet(markdown: unknown): WordSheet {
  const none: WordSheet = { found: false, names: [], words: new Set(), never: [] };
  if (typeof markdown !== 'string') return none;
  const lines = markdown.split(/\r?\n/);
  const at = lines.findIndex((l) => /^#{2,6}\s+Word sheet\b/i.test(l.trim()));
  if (at < 0) return none;
  const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  let nameCol = -1;
  let neverCol = -1;
  const names = [];
  const never = [];
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i].trim();
    if (/^#{1,6}\s/.test(l)) break;
    if (!l.startsWith('|')) {
      if (nameCol >= 0 && names.length) break; // the table ended
      continue;
    }
    const row = cells(l);
    if (nameCol < 0) {
      nameCol = row.findIndex((c) => /^its one name$/i.test(c));
      neverCol = row.findIndex((c) => /^never called$/i.test(c));
      if (nameCol < 0) return none;
      continue;
    }
    if (row.every((c) => /^:?-{2,}:?$/.test(c) || !c)) continue;
    const name = (row[nameCol] ?? '').replace(/[`*_]/g, '').toLowerCase();
    if (!name || /\btodo\b/.test(name)) continue;
    names.push(name);
    if (neverCol >= 0) {
      for (const w of (row[neverCol] ?? '').replace(/[`*_"“”]/g, '').split(/[,;]/)) {
        const word = w.trim().toLowerCase();
        if (word && !/^(?:-|—|none|n\/a)$/.test(word)) never.push({ word, name: row[nameCol].replace(/[`*_]/g, '').trim() });
      }
    }
  }
  if (!names.length) return none;
  const words = new Set(names.join(' ').match(/[\p{L}\p{N}]+/gu) ?? []);
  return { found: true, names, words, never };
}

// ------------------------------------------------------------------------------------------------- the matchers

/** The residue patterns a text matches: [{ pattern, level, index, hit }], one per pattern family. */
export function residueHits(text: string, { runtimeBraces = false }: { runtimeBraces?: boolean } = {}) {
  const out: Array<{ pattern: string; level: 'error' | 'warning'; index: number; hit: string }> = [];
  const seen = new Set();
  for (const p of RESIDUE_PATTERNS) {
    const family = p.id.replace(/^reads like an /, '');
    if (seen.has(family) || (runtimeBraces && p.id === 'template braces')) continue;
    let m = p.re.exec(text);
    if (m && p.skip) {
      // the first match that does not pass
      const all = new RegExp(p.re.source, `${p.re.flags}g`);
      m = null;
      for (const hit of text.matchAll(all)) {
        if (p.skip(hit[0], text.slice(Math.max(0, hit.index - 300), hit.index), text)) continue;
        m = hit;
        break;
      }
    }
    if (!m) continue;
    seen.add(family);
    out.push({ pattern: p.id, level: p.level ?? 'error', index: m.index, hit: m[0] });
  }
  return out;
}

/** The matchers, compiled once: a game may hold many thousands of strings. */
const NEVER_RES = new WeakMap<object, RegExp>();
const STOCK_RES = STOCK_PHRASES.map((phrase): [string, RegExp] => [phrase, wholeWords(phrase)]);
const MEMBER_RES = new Map(SYNONYM_SETS.flat().map((member): [typeof member, RegExp] => [member, new RegExp(`(?<!${WORD})(?:${member.forms.join('|')})(?!${WORD})`, 'iu')]));

/** The stock phrases in a text that the word sheet does not list: [{ phrase, index }]. */
export function stockHits(text: string, sheet: WordSheet | null = null) {
  const out: Array<{ phrase: string; index: number }> = [];
  const listed = sheet?.found ? sheet.names.join(' | ') : '';
  for (const [phrase, re] of STOCK_RES) {
    const m = re.exec(text);
    if (m && !(listed && re.test(listed))) out.push({ phrase, index: m.index });
  }
  return out;
}

/** "credits" as a currency stands by a number ("+5 credits", "Credits: ${…}"); alone it is the credits screen. */
const CREDITS_COUNT_RE = /(?:\d|\$\{…\})\s*credits\b|\bcredits\s*[:×x]?\s*(?:\d|\$\{…\})/i;
/** "gold" as a rank or a colour, not a currency. */
const GOLD_RANK_RE = /\bgold(?:en)?[ -](?:medal|trophy|star|rank|tier|cup|badge|key|league|edition)/i;

/**
 * The names in a text that the word sheet gives another name for: [{ word, instead, index }]. A member of a built-in
 * synonym set when the sheet names another member of that set and not this one; a "Never called" entry of the sheet.
 * A text that is one identifier ("score", "highScore") is not screen text and gives none.
 */
export function driftHits(text: string, sheet: WordSheet | null | undefined) {
  const out: Array<{ word: string; instead: string; index: number }> = [];
  if (!sheet?.found || IDENTIFIER_RE.test(text.trim())) return out;
  for (const set of SYNONYM_SETS) {
    const onSheet = set.filter((m) => [...m.forms, ...(m.sheetOnly ?? [])].some((f) => sheet.words.has(f)));
    if (!onSheet.length) continue;
    for (const member of set) {
      if (onSheet.includes(member)) continue;
      const m = MEMBER_RES.get(member)!.exec(text); // !: MEMBER_RES holds every member of SYNONYM_SETS
      if (!m) continue;
      if (member.name === 'credits' && !CREDITS_COUNT_RE.test(text)) continue;
      if (member.name === 'gold' && GOLD_RANK_RE.test(text)) continue;
      out.push({ word: m[0], instead: onSheet.map((s) => s.name).join(' / '), index: m.index });
    }
  }
  for (const n of sheet.never) {
    if (!NEVER_RES.has(n)) NEVER_RES.set(n, wholeWords(n.word));
    const m = NEVER_RES.get(n)!.exec(text);
    if (m) out.push({ word: m[0], instead: n.name, index: m.index });
  }
  return out;
}

/** The stock stem or ending a title is built on (not one the word sheet lists as the game's own word), or null. */
export function defaultNameHit(title: unknown, sheet: WordSheet | null = null) {
  if (typeof title !== 'string') return null;
  const own = (w: string) => Boolean(sheet?.found) && w.toLowerCase().split(/\s+/).every((p) => sheet!.words.has(p)); // sheet!: Boolean(sheet?.found) first on this line
  for (const stem of DEFAULT_NAME_STEMS) {
    if (wholeWords(stem).test(title) && !own(stem)) return { stem, kind: 'stem' };
  }
  const m = new RegExp(`(?<!${WORD})(\\p{L}{2,}(${DEFAULT_NAME_ENDINGS.join('|')}))(?!${WORD})`, 'iu').exec(title);
  if (m && !own(m[1])) return { stem: `-${m[2].toLowerCase()}`, kind: 'ending' };
  return null;
}

const short = (s: string, n = 60) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

const WAIVE = (key: string, target: string) => `pixelriver project set ship.words.${key}="${target}: <why>"`;

/** One finding of lintStrings. */
export type LintFinding = { rule: string; level: 'error' | 'warning'; file: string; line: number; text: string; full: string; pattern: string; message: string; hint?: string };

/**
 * Lint player-facing strings.
 * @param strings `line` is
 *   where the string starts; `lineAt` gives the line of an offset in it (a template or a page over several lines)
 * @param [opts] `runtimeBraces`: the game
 *   fills {{name}} itself at runtime, so braces in a string are no leftover
 *   `hint` (errors): how to record a finding the game means as it is
 */
export function lintStrings(strings: Array<{ file: string; text: string } & ({ line: number; lineAt?: undefined } | { lineAt: (offset: number) => number })>, { sheet = null, runtimeBraces = false }: { sheet?: WordSheet | null; runtimeBraces?: boolean } = {}): LintFinding[] {
  const out: LintFinding[] = [];
  for (const s of strings) {
    for (const part of shownParts(s.text)) {
      const at = (index: number) => ({ file: s.file, line: s.lineAt ? s.lineAt(part.offset + index) : s.line });
      const shown = short(part.text);
      if (ZERO_FLOATER_RE.test(part.text)) {
        out.push({ rule: 'words-zero', level: 'error', ...at(0), text: shown, full: part.text, pattern: 'zero-value floater', message: `a zero-value floater ("${shown}") in text a player can reach: show nothing when the value is zero, or the real number`, hint: `a string the game never shows: ${WAIVE('zero', '<file:line>')}` });
        continue;
      }
      if (!isSearchable(part.text)) continue;
      for (const h of residueHits(part.text, { runtimeBraces })) {
        const where = at(h.index);
        const message =
          h.level === 'error'
            ? `text a player can reach holds a leftover (${h.pattern}: ${short(h.hit, 40)}) in "${shown}": write the real text`
            : `"${shown}" ${h.pattern}: replace it with the game's own line, or leave it when a character says it`;
        out.push({ rule: 'words-residue', level: h.level, ...where, text: shown, full: part.text, pattern: h.pattern, message, ...(h.level === 'error' ? { hint: `a line the game means as it is: ${WAIVE('residue', '<file:line>')}` } : {}) });
      }
      for (const h of stockHits(part.text, sheet)) {
        out.push({ rule: 'words-stock', level: 'warning', ...at(h.index), text: shown, full: part.text, pattern: h.phrase, message: `stock phrase "${h.phrase}" in "${shown}": say what this game does in its own words (pixelriver-polish references/words.md); when the phrase is literal here, list it on the word sheet or record why: ${WAIVE('stock', h.phrase)}` });
      }
      for (const h of driftHits(part.text, sheet)) {
        out.push({ rule: 'words-drift', level: 'warning', ...at(h.index), text: shown, full: part.text, pattern: h.word.toLowerCase(), message: `"${h.word}" in "${shown}", and the word sheet's one name is "${h.instead}" (design/concept.md ### Word sheet): use the sheet's name, or give "${h.word}" its own row when it is another thing` });
      }
    }
  }
  return out;
}

/** One waiver of parseWordWaivers (`used` counts the findings it answered, `errors` the errors among them: shipcheck sets it). */
export type WordWaiver = { key: string; rule: string; target: string; why: string; file: string | null; line: number | null; used: number; errors?: number };

/**
 * The ship.words waivers of pixelriver/project.json: one "<file:line or phrase>: <why>" or a list of them per rule key.
 * `bad` holds the entries that name no finding or give no reason, each with why.
 */
export function parseWordWaivers(words: unknown): { waivers: WordWaiver[]; bad: Array<{ key: string; why: string }> } {
  const waivers: WordWaiver[] = [];
  const bad: Array<{ key: string; why: string }> = [];
  if (!isRecord(words)) return { waivers, bad };
  for (const [key, value] of Object.entries(words)) {
    const rule = WORD_WAIVER_KEYS[key];
    if (!rule) {
      bad.push({ key: `ship.words.${key}`, why: `no such rule (the keys are ${Object.keys(WORD_WAIVER_KEYS).join(', ')})` });
      continue;
    }
    for (const entry of Array.isArray(value) ? value : [value]) {
      const text = typeof entry === 'string' ? entry.trim() : '';
      const m = /^(\S+?):(\d+)\s*:\s*(\S[\s\S]*)$/.exec(text) ?? /^([^:]+?)\s*:\s+(\S[\s\S]*)$/.exec(text);
      if (!m) {
        bad.push({ key: `ship.words.${key}`, why: 'it needs "<file:line or phrase>: <why>"' });
        continue;
      }
      const byLine = m.length === 4;
      waivers.push({ key: `ship.words.${key}`, rule, target: byLine ? `${m[1]}:${m[2]}` : m[1], why: byLine ? m[3] : m[2], file: byLine ? m[1].replace(/\\/g, '/') : null, line: byLine ? Number(m[2]) : null, used: 0 });
    }
  }
  return { waivers, bad };
}

/** The waiver that answers a finding (by its file:line, by a phrase its text holds, or by the pattern it names: "-fall"), or null. */
export function waiverFor(finding: { rule: string; file?: string; line?: number; full?: string; text: string; pattern?: string }, waivers: WordWaiver[]) {
  for (const w of waivers) {
    if (w.rule !== finding.rule) continue;
    const target = w.target.toLowerCase();
    const hit = w.file !== null ? w.file === finding.file && w.line === finding.line : (finding.full ?? finding.text).toLowerCase().includes(target) || finding.pattern?.toLowerCase() === target;
    if (hit) return w;
  }
  return null;
}
