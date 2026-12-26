// The help, in three levels so each fits an agent's tool view: `pixelriver --help` is one line per command (what it does
// and its main forms, written once in commands/index.mts COMMAND_ABOUT, so a new form costs it nothing);
// `pixelriver --help --all` is one line per command form, its usage and then the first sentence of its summary; and
// `pixelriver <command> --help` prints every form of one command, its usage whole and the opening sentences of its summary
// (HELP_SUMMARY). One form in full, with its details, is `pixelriver <command> <subcommand> --help`; every form of a
// command in full is `pixelriver <command> --help --all`.

/**
 * An index line's length cap in characters (in both indexes), and the longest usage the form index (`--help --all`)
 * shows whole (a longer one is cut after an option and ends in […]). A form line is `  <usage> — <sentence>`, without
 * the CLI name (the header above the list says `pixelriver <form>`); the options are in `pixelriver <command> --help`, so
 * the index spends its room on what each form does. The command index (`--help`) has one line per command, so only a
 * new command makes it longer (help-index.test.mts holds it under 10 KB); the form index grows with every form.
 */
export const INDEX_LINE = 136;
export const INDEX_USAGE = 60;

/** A sentence never ends at these abbreviations' full stop, or at a list's number (": 1. feel rows…, 2. …"). */
const ABBREVIATION = /(?:(?:^|[\s(])(?:e\.g|i\.e|etc|vs|cf)|[:,] \d)\.$/i;
/** A sentence that opens with a condition ("Only after the user says yes: merge …"): its first clause says when, not what. */
const CONDITION = /^(?:only|for|when|if|after|before|once|unless|while|until)\b/i;

/**
 * The first index of `s` outside brackets and double quotes that `stop` accepts, or -1.
 * @param pairs opening and closing brackets, in pairs
 */
function topLevel(s: string, stop: (i: number) => boolean, pairs: string = '()[]{}') {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const at = pairs.indexOf(ch);
    if (ch === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (at >= 0 && at % 2 === 0) depth++;
    else if (at >= 0) depth = Math.max(0, depth - 1);
    else if (depth === 0 && stop(i)) return i;
  }
  return -1;
}

/** The text up to the first full stop outside brackets and quotes, without that full stop. */
export function firstSentence(text: string) {
  const s = String(text).replace(/\s+/g, ' ').trim();
  const end = topLevel(s, (i) => s[i] === '.' && (i + 1 === s.length || s[i + 1] === ' ') && !ABBREVIATION.test(s.slice(0, i + 1)));
  return (end < 0 ? s : s.slice(0, end)).replace(/\.$/, '');
}

/** `s` without its top-level " (…)" asides; unchanged when its brackets do not balance. */
function dropAsides(s: string) {
  let out = '';
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '(' && (depth > 0 || s[i - 1] === ' ')) {
      if (depth === 0) out = out.replace(/ $/, '');
      depth++;
    } else if (ch === ')' && depth > 0) depth--;
    else if (depth === 0) out += ch;
  }
  return depth > 0 ? s : out;
}

/**
 * A summary's first sentence in at most `budget` characters: whole when it fits; else without its asides; else up to its
 * first ": " or "; " clause that fits (never the end of a leading condition, which keeps when to run it and drops what
 * it does); else cut after a word, ending in "…".
 */
export function indexSentence(summary: string, budget: number) {
  let s = firstSentence(summary);
  if (s.length <= budget) return s;
  s = dropAsides(s);
  if (s.length <= budget) return s;
  const min = Math.min(25, budget >> 1);
  let lead = CONDITION.test(s);
  const clause = topLevel(s, (i) => {
    if (!((s[i] === ':' || s[i] === ';') && s[i + 1] === ' ')) return false;
    if (lead) {
      lead = false; // the leading condition ends here
      return false;
    }
    return i >= min;
  });
  if (clause > 0 && clause <= budget) return s.slice(0, clause);
  let cut = s.slice(0, budget - 1);
  if (s[budget - 1] !== ' ') cut = cut.replace(/\s+\S*$/, '') || cut;
  return `${cut.replace(/[\s,;:(\[—-]+$/, '')}…`;
}

/** How much of each form's summary a command's help shows, in characters: a few sentences, so `pixelriver wiki --help` fits one view. */
export const HELP_SUMMARY = 480;
/** Details longer than this are left to the full text, in characters. */
const HELP_DETAILS = 700;

/** A summary's opening sentences, as many as fit `max` characters; a first sentence that does not fit is cut as an index line is. */
export function openingSentences(summary: string, max: number = HELP_SUMMARY): string {
  const s = String(summary).replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  let end = 0;
  for (;;) {
    const rest = s.slice(end);
    const lead = rest.length - rest.trimStart().length;
    const next = end + lead + firstSentence(rest).length + 1;
    if (next > max || next <= end) break;
    end = next;
  }
  return end ? s.slice(0, end) : indexSentence(s, max);
}

/** A usage of at most `max` characters: whole when it fits, else cut after its last whole option that fits, ending in " […]". */
export function indexUsage(usage: string, max: number = INDEX_USAGE) {
  if (usage.length <= max) return usage;
  const parts: string[] = [];
  let start = 0;
  topLevel(usage, (i) => {
    if (usage[i] === ' ') {
      parts.push(usage.slice(start, i));
      start = i + 1;
    }
    return false;
  }, '()[]{}<>');
  parts.push(usage.slice(start));
  let out = parts[0];
  for (const part of parts.slice(1)) {
    if (part === '|' || `${out} ${part} […]`.length > max) break;
    out += ` ${part}`;
  }
  return `${out} […]`;
}

/** One row of an index: what the reader types (a form's usage, or a command's name) and what it does. */
export type IndexRow = { label: string; text: string };
/** An area of an index: its heading and its rows. */
export type IndexArea = { title: string; rows: readonly IndexRow[] };

/** A form's row in the form index (`--help --all`): its usage cut by indexUsage, its first sentence fitted to INDEX_LINE. */
export function formRow(spec: { usage: string; summary: string }): IndexRow {
  const label = indexUsage(spec.usage);
  return { label, text: indexSentence(spec.summary, INDEX_LINE - `  ${label} — `.length) };
}

/**
 * The command index's areas (`--help`): each visible command once, under the area that lists it, with its line from
 * `about`. The forms are never read, so adding one leaves this index as it was. A visible command no area lists goes
 * under "Other".
 * @param commands the registry (only `name` and `hidden` are read)
 * @param about each visible command's line: what it does and its main forms
 * @throws when a visible command has no line in `about`
 */
export function commandAreas(commands: readonly { name: string; hidden?: boolean }[], areas: readonly { title: string; names: readonly string[] }[], about: Readonly<Record<string, string>>): IndexArea[] {
  const names = [...new Set(commands.filter((c) => !c.hidden).map((c) => c.name))];
  const row = (name: string): IndexRow => {
    const text = Object.hasOwn(about, name) ? about[name] : undefined;
    if (typeof text !== 'string' || !text.trim()) throw new Error(`commands/index.mts COMMAND_ABOUT has no line for the command "${name}"`);
    return { label: name, text };
  };
  const out: IndexArea[] = areas.map(({ title, names: listed }) => ({ title, rows: listed.filter((n) => names.includes(n)).map(row) }));
  const unlisted = names.filter((n) => !areas.some((a) => a.names.includes(n)));
  if (unlisted.length) out.push({ title: 'Other', rows: unlisted.map(row) });
  return out;
}

/** The piped lines of an index: per area a blank line and its heading, then `  <label> — <text>` per row. */
export function plainIndex(areas: readonly IndexArea[]): string[] {
  return areas.flatMap(({ title, rows }) => ['', `${title}:`, ...rows.map((r) => `  ${r.label} — ${r.text}`)]);
}

/** The widest terminal the help is laid out for: a longer line is hard to follow. */
export const HELP_MAX_WIDTH = 100;
/** The widest usage column of the aligned index; a longer usage keeps its own line and its description goes below. */
const USAGE_COLUMN_MAX = 44;

/**
 * How many columns the index is laid out in on a terminal `width` columns wide: its width, at least 60 and at most
 * HELP_MAX_WIDTH (also when the width is unknown).
 */
export const indexColumns = (width: number) => Math.max(60, Math.min(HELP_MAX_WIDTH, Number.isInteger(width) ? width : HELP_MAX_WIDTH));

/**
 * An index for a person at a terminal: the same rows as the piped index (plainIndex), area by area, with the texts
 * aligned to one column and wrapped to the terminal's width.
 * @param [opts] `heading` styles an area's heading
 * @returns lines
 */
export function alignedIndex(areas: readonly IndexArea[], { width = HELP_MAX_WIDTH, heading = (t) => t }: { width?: number; heading?: (title: string) => string } = {}): string[] {
  const cols = indexColumns(width);
  const labels = areas.flatMap((a) => a.rows.map((r) => r.label));
  const col = Math.min(USAGE_COLUMN_MAX, Math.max(0, ...labels.map((u) => u.length)));
  const lead = 2 + col + 2;
  const out: string[] = [];
  for (const { title, rows: entries } of areas) {
    out.push('', heading(`${title}:`));
    for (const { label: usage, text } of entries) {
      const words = text.split(' ');
      const rows: string[] = [];
      let cur = '';
      for (const w of words) {
        if (cur && [...`${cur} ${w}`].length > cols - lead) {
          rows.push(cur);
          cur = w;
        } else cur = cur ? `${cur} ${w}` : w;
      }
      rows.push(cur);
      const pad = ' '.repeat(lead);
      if (usage.length > col) out.push(`  ${usage}`, ...rows.map((r) => pad + r));
      else out.push(`  ${usage.padEnd(col)}  ${rows[0]}`, ...rows.slice(1).map((r) => pad + r));
    }
  }
  return out;
}

/** The edit distance between two short words (insert, delete, replace: one each). */
function editDistance(a: string, b: string) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}

/**
 * The name in `names` nearest to `name`, when it is within two edits; of several equally near, the first in `names`.
 * Null when none is that near.
 * @param name what was typed
 * @param names the known names, in registration order
 */
export function nearestCommand(name: string, names: readonly string[]): string | null {
  const typed = String(name ?? '').toLowerCase();
  if (!typed || typed.length > 40) return null;
  let best: string | null = null;
  let bestD = 3;
  for (const n of names) {
    const d = editDistance(typed, n);
    if (d < bestD) {
      best = n;
      bestD = d;
    }
  }
  return best;
}

/**
 * `line` (its leading spaces kept as its indent) broken between words into lines of at most `width` characters, each
 * continuation indented `hang` spaces more than the first; a word longer than the room stays whole on a line of its own.
 */
export function wrapLine(line: string, width: number, hang: number = 0) {
  const indent = /^ */.exec(line)?.[0] ?? '';
  const words = line.slice(indent.length).split(' ');
  const next = `${indent}${' '.repeat(hang)}`;
  const out: string[] = [];
  let cur = indent;
  for (const word of words) {
    if (cur.trim() && [...`${cur} ${word}`].length > width) {
      out.push(cur);
      cur = next + word;
    } else cur = cur.trim() ? `${cur} ${word}` : cur + word;
  }
  out.push(cur);
  return out.join('\n');
}

/**
 * The help of one command: every form's usage and the opening sentences of its summary (openingSentences), then its
 * details when they are short, and where the rest is; `full` gives every summary and detail whole. With `width` (a
 * terminal's columns) every line is wrapped to it, at most HELP_MAX_WIDTH columns, with a blank line between forms;
 * without it each summary and detail stays one line, as agents and pipes read it.
 */
export function commandHelp(commands: readonly { name: string; usage: string; summary: string; details?: readonly string[] }[], name: string, { width, full = false }: { width?: number; full?: boolean } = {}) {
  const whole = commands.filter((c) => c.name === name);
  const specs = full ? whole : whole.map((c) => ({ ...c, summary: openingSentences(c.summary) }));
  const all = [...new Set(whole.flatMap((c) => c.details ?? []))];
  const details = full || all.join('\n').length <= HELP_DETAILS ? [...all] : [];
  if (!full && (details.length < all.length || specs.some((c, i) => c.summary !== whole[i].summary))) {
    const sub = whole.some((c) => /^[a-z][a-z-]*$/.test(c.usage.split(' ')[1] ?? ''));
    details.push(`${details.length ? '\n' : ''}In full: ${sub ? `pixelriver ${name} <subcommand> --help, or every form with ` : ''}pixelriver ${name} --help --all`);
  }
  // A short route to one form of the long references. Scoped help still starts with its exact syntax.
  const tips: Record<string, string[]> = {
    turn: ['pixelriver turn lists unanswered requests. Run pixelriver turn wait in the background to collect a reply.',
      'Use --only to choose a kind. A timeout leaves the request pending. See pixelriver turn wait --help.'],
    wiki: ['Find a page with pixelriver wiki search <query>. Check issues with pixelriver wiki lint, whose --help lists every rule.',
      'Use pixelriver wiki <subcommand> --help for one operation, such as pixelriver wiki verdict --help.'],
    pixel: ['Use pixel stats to inspect a picture, pixel sample for colors and pixel subject to locate the subject.',
      'See pixelriver pixel sample --help for coordinates and output formats.'],
    playtest: ['The step shapes of scripts and scenarios are in pixelriver playtest script --help.'],
    keys: ['Use an account alias such as openai-work. Enter the key only in a protected form. Never put keys in chat or arguments.',
      'See pixelriver keys add --help for the page and separate script input options.'],
  };
  const intro = specs.length > 1 && new Set(specs.map((s) => s.usage.split(' ')[1])).size > 1 ? tips[name] ?? [] : [];
  const header = (cols?: number) => ['Usage:', ...intro.map((line) => cols ? wrapLine(line, cols) : line), ...(intro.length ? [''] : [])].join('\n') + '\n';
  if (width === undefined || !(Number.isInteger(width) && width >= 40)) {
    const lines = specs.map((c) => `  pixelriver ${c.usage}\n      ${c.summary}`);
    return `${header()}${lines.join('\n')}\n${details.length ? `\n${details.join('\n')}\n` : ''}`;
  }
  const cols = Math.min(width, HELP_MAX_WIDTH);
  const forms = specs.map((c) => {
    const lead = c.summary.length > cols * 5 ? firstSentence(c.summary) : '';
    const split = lead && c.summary.startsWith(lead + '. ') ? lead.length + 1 : 0;
    const paragraphs = split ? [c.summary.slice(0, split), c.summary.slice(split + 1)] : [c.summary];
    return [wrapLine(`  pixelriver ${c.usage}`, cols, 4), ...paragraphs.map((words) => wrapLine('      ' + words, cols))].join('\n');
  });
  const more = details.map((d) => wrapLine(d, cols, 2));
  return `${header(cols)}${forms.join('\n\n')}\n${more.length ? `\n${more.join('\n')}\n` : ''}`;
}
