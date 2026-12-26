// `pixelriver guide [<name>] [--section "<heading>"] [--all] [--json]`: print one of the plugin's references (any
// skills/*/references/**/*.md of this installed PixelRiver) by name, whole or one section of it, so a subagent or workflow
// prompt, another host and a later session get the full text of the installed version without a path. A section is asked
// by its heading, its number ("5", "Finishing 3") or words near it (findSection), and a long guide (GUIDE_WHOLE_MAX)
// prints its contents and first section unless --all asks for all of it. With no name it
// lists them: name, skill, first line and size. `recipes/<id>` for an atlas style that has no recipe says so (exit 0)
// and names `pixelriver styles show <id>`, the style's whole method. A skill's own name is refused with how to load the
// skill and its references.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import { nearestCommand } from '../help.mts';
import { CliError } from '../output.mts';
import { PLUGIN_ROOT } from '../paths.mts';
import type { CommandContext } from './index.mts';

/** One reference: its name (its path under its skill's references/ without .md, or `<skill>/<that>` where two skills share it). */
export type Reference = { name: string; skill: string; rel: string; path: string; file: string; title: string; bytes: number };

/** The text of a reference file as the CLI prints it: without a byte order mark, with LF line ends. */
const readText = (file: string) => readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n');

/** A reference's first line: its first heading's text, else its first non-empty line. */
function firstLine(text: string) {
  const line = text.split('\n').find((l) => l.trim()) ?? '';
  return line.replace(/^#+\s*/, '').trim();
}

/** The .md files under `dir`, as paths relative to it with / separators, sorted. */
function markdownUnder(dir: string, prefix: string = ''): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.isDirectory()) out.push(...markdownUnder(path.join(dir, e.name), `${prefix}${e.name}/`));
    else if (e.isFile() && e.name.endsWith('.md')) out.push(`${prefix}${e.name}`);
  }
  return out;
}

/**
 * Every reference of the plugin at `pluginRoot`, skill by skill: a name no other skill has is the path under
 * references/ without .md (`pixel-studio`, `recipes/moody-pixel`); one that two skills share is `<skill>/<that>`.
 */
export function referenceIndex(pluginRoot: string = PLUGIN_ROOT): Reference[] {
  const skillsDir = path.join(pluginRoot, 'skills');
  let skills: string[];
  try {
    skills = readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  } catch {
    return [];
  }
  const found = skills.flatMap((skill) => markdownUnder(path.join(skillsDir, skill, 'references')).map((file) => ({ skill, rel: file.replace(/\.md$/, '') })));
  const shared = (rel: string) => found.filter((f) => f.rel === rel).length > 1;
  return found.map(({ skill, rel }) => {
    const file = path.join(skillsDir, skill, 'references', ...`${rel}.md`.split('/'));
    const text = readText(file);
    return { name: shared(rel) ? `${skill}/${rel}` : rel, skill, rel, path: `skills/${skill}/references/${rel}.md`, file, title: firstLine(text), bytes: Buffer.byteLength(text) };
  });
}

/** A name as typed, compared: lower case, / separators, without a trailing .md. */
const key = (s: string) => s.trim().replace(/\\/g, '/').replace(/\.md$/i, '').toLowerCase();
/** A path's last part without a leading number (`lenses/02-camera` is `camera`). */
const lastPart = (rel: string) => rel.split('/').pop()?.replace(/^\d+-/, '') ?? rel;

/**
 * The references `name` names: the one whose name (or `<skill>/<path>`) it is; else those whose path ends in it at a
 * `/` or whose last part, without a leading number, is it (`moody-pixel`, `camera`). Several mean the name is ambiguous.
 */
export function findReferences(refs: readonly Reference[], name: string): Reference[] {
  const k = key(name);
  const exact = refs.filter((r) => key(r.name) === k || key(`${r.skill}/${r.rel}`) === k);
  if (exact.length) return exact;
  return refs.filter((r) => key(r.rel).endsWith(`/${k}`) || key(lastPart(r.rel)) === k);
}

/** The markdown headings of `text` outside code fences: their level, their text and their line. */
export function headings(text: string): { level: number; text: string; line: number }[] {
  const out: { level: number; text: string; line: number }[] = [];
  let fence: string | null = null;
  text.split('\n').forEach((l, line) => {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(l);
    if (f) {
      if (fence === null) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      return;
    }
    if (fence !== null) return;
    const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (m) out.push({ level: m[1].length, text: m[2], line });
  });
  return out;
}

/** One heading of a guide, as `headings` reads it. */
type Heading = ReturnType<typeof headings>[number];
/** A heading compared: lower case, without its leading # marks, markdown emphasis and code marks, one space between words. */
const headingKey = (s: string) => s.trim().replace(/^#{1,6}(?:\s+|$)/, '').replace(/[`*_]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
/** A heading's own number ("5", "5b", "2.1"), or null. */
const numberOf = (h: Heading) => /^(\d+(?:\.\d+)*[a-z]?)\.?(?=\s|$)/i.exec(headingKey(h.text))?.[1] ?? null;
/** Words that say nothing about which heading is meant. */
const PLAIN_WORDS = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'how', 'in', 'is', 'it', 'its', 'of', 'on', 'or', 'part', 'section', 'step', 'the', 'to', 'with', 'you', 'your']);
/** The words of a heading or of what was asked, in order: without numbers and plain words. */
const wordsOf = (s: string) => (headingKey(s).match(/[a-z][a-z0-9-]*/g) ?? []).filter((w) => !PLAIN_WORDS.has(w));
/** Two words that are one in another form: the same, or one begins the other ("script" and "scripts"). */
const sameWord = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && Math.abs(a.length - b.length) <= 3 && (a.startsWith(b) || b.startsWith(a)));

/**
 * The headings nearest to `wanted` when none is it, best first: most of its words (a number it names counts as one),
 * then the one that opens with such a word. The page's title is nobody's section, so it is left out.
 */
function nearest(all: readonly Heading[], wanted: string): Heading[] {
  const words = wordsOf(wanted);
  const number = /\d+(?:\.\d+)*[a-z]?/i.exec(headingKey(wanted))?.[0] ?? null;
  return all
    .filter((h) => h.level > 1)
    .map((h) => {
      const own = wordsOf(h.text);
      const at = own.findIndex((o) => words.some((w) => sameWord(o, w)));
      const hits = words.filter((w) => own.some((o) => sameWord(o, w))).length;
      return { h, at, score: at < 0 ? 0 : hits + (number !== null && numberOf(h) === number ? 1 : 0) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.at - b.at || a.h.line - b.h.line)
    .map((x) => x.h);
}

/** Item `n` of a page's numbered list outside code fences ("Finishing 3" is step 3 of its checklist), or null when no list or more than one has it. */
function listItem(text: string, all: readonly Heading[], n: string): { text: string; heading: string; step: string } | null {
  const lines = text.split('\n');
  const starts: number[] = [];
  let fence: string | null = null;
  lines.forEach((l, i) => {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(l);
    if (f) fence = fence === null ? f[1][0] : f[1][0] === fence ? null : fence;
    else if (fence === null && new RegExp(`^${n}\\.\\s+\\S`).test(l)) starts.push(i);
  });
  if (starts.length !== 1) return null;
  const [start] = starts;
  let end = start + 1;
  while (end < lines.length && !/^\d+\.\s+\S/.test(lines[end]) && !/^#{1,6}\s/.test(lines[end])) end++;
  const under = all.filter((h) => h.line < start).at(-1);
  return { text: `${lines.slice(start, end).join('\n').replace(/\n+$/, '')}\n`, heading: under?.text ?? '', step: n };
}

/**
 * The section of `text` that `wanted` asks for, up to the next heading of its level or above. In this order: the
 * heading whose text it is (leading # marks, case, emphasis and the heading's own number aside); the heading with the
 * number it is ("5", "5.", "step 5", or the guide's name and a number), else that item of the page's numbered list; the
 * one heading that contains it; the closest heading by its words (`near`: the other close ones). `step` (a list item)
 * and `closest` say the printed text does not open with the heading asked for, so the command names what it used.
 * @param name the guide's own name, which may stand before a number ("Finishing 3")
 * @returns the section, or the headings that match (none, or several that hold the same words) when nothing decides
 */
export function sectionOf(text: string, wanted: string, name: string = ''): { text: string; heading: string; step?: string; closest?: boolean; near?: string[] } | { matches: string[]; all: string[] } {
  const all = headings(text);
  const k = headingKey(wanted);
  const cut = (h: Heading) => {
    const lines = text.split('\n');
    const end = all.find((x) => x.line > h.line && x.level <= h.level)?.line ?? lines.length;
    return { text: `${lines.slice(h.line, end).join('\n').replace(/\n+$/, '')}\n`, heading: h.text };
  };
  const none = (hits: readonly Heading[]) => ({ matches: hits.map((h) => h.text), all: all.map((h) => `${'#'.repeat(h.level)} ${h.text}`) });
  if (!k) return none([]);
  // "the palette" is "## 2. The palette": a numbered heading also matches without its number
  const exact = all.filter((h) => headingKey(h.text) === k || headingKey(h.text).replace(/^\d+(?:\.\d+)*[a-z]?\.? /, '') === k);
  if (exact.length === 1) return cut(exact[0]);
  const m = /^(?:(.+?)\s+|§\s*)?(\d+(?:\.\d+)*[a-z]?)\.?$/.exec(k);
  if (m && (m[1] === undefined || ['section', 'step', 'part', headingKey(lastPart(name))].includes(m[1]))) {
    const numbered = all.filter((h) => numberOf(h) === m[2]);
    if (numbered.length === 1) return cut(numbered[0]);
    const item = numbered.length ? null : listItem(text, all, m[2]);
    if (item) return item;
  }
  const hits = exact.length ? exact : all.filter((h) => headingKey(h.text).includes(k));
  if (hits.length === 1) return cut(hits[0]);
  if (hits.length) return none(hits);
  const [best, ...rest] = nearest(all, wanted);
  return best ? { ...cut(best), closest: true, near: rest.slice(0, 3).map((h) => h.text) } : none([]);
}

/**
 * The longest guide printed whole, in characters: just under what Claude Code's Bash tool shows of one output
 * (output.mts HOST_OUTPUT), past which an agent sees a file path and the first 2,000 characters.
 */
export const GUIDE_WHOLE_MAX = 28_000;

/** A guide's parts for its contents list: each heading of level 2 with its line and the size of its section, a list of contents of its own left out. */
function contentsOf(text: string): { heading: string; line: number; bytes: number }[] {
  const lines = text.split('\n');
  return headings(text).filter((h) => h.level === 2)
    .map((h, i, all) => ({ heading: h.text, line: h.line, bytes: Buffer.byteLength(lines.slice(h.line, all[i + 1]?.line ?? lines.length).join('\n')) }))
    .filter((p) => headingKey(p.heading) !== 'contents');
}

/** The contents list as lines: each part's size and heading. */
const contentsLines = (parts: ReturnType<typeof contentsOf>) => parts.map((p) => `  ${size(p.bytes).padStart(7)}  ${p.heading}`);

/** A long guide without --section: how to read the rest, its contents with sizes, then its opening and first section. */
function longGuideText(ref: Reference, text: string, parts: ReturnType<typeof contentsOf>): string {
  const lines = text.split('\n');
  const intro = headings(text).find((h) => h.level === 2)?.line;
  const opening = [...lines.slice(0, intro), ...lines.slice(parts[0].line, parts[1]?.line)].join('\n').replace(/\n+$/, '');
  return [
    `${ref.name} is ${size(ref.bytes)}, more than one view: below are its contents and its first section, "${parts[0].heading}".`,
    `next: pixelriver guide ${ref.name} --section "<number, heading or words near it>" prints a part; --all prints the whole guide`,
    '',
    'Contents:',
    ...contentsLines(parts),
    '',
    opening,
    '',
  ].join('\n');
}

/** A size for the list: bytes below 1 KB, else KB with one decimal. */
const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`);

/** The list of every reference, skill by skill. */
function listText(refs: readonly Reference[]) {
  const width = Math.max(0, ...refs.map((r) => r.name.length));
  const lines = [`${refs.length} references; pixelriver guide <name> prints one, --section "<heading>" one section of it:`];
  for (const skill of [...new Set(refs.map((r) => r.skill))]) {
    lines.push('', `${skill}:`);
    for (const r of refs.filter((x) => x.skill === skill)) lines.push(`  ${r.name.padEnd(width)}  ${size(r.bytes).padStart(7)}  ${r.title}`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * The atlas style `name` asks the recipe of (`recipes/<id>`, or `<skill>/recipes/<id>`) when there is no such
 * recipe; null for any other name, an id that is no style, or an atlas that does not read (the plain refusal then).
 */
async function recipeLessStyle(name: string): Promise<{ id: string; name: string } | null> {
  const m = /^(?:[a-z0-9-]+\/)?recipes\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(key(name));
  if (!m) return null;
  try {
    const { styleById } = await import('../styles.mts');
    const e = styleById(m[1]);
    return e ? { id: e.id, name: e.name } : null;
  } catch {
    return null;
  }
}

/**
 * The skill of the plugin at `pluginRoot` that `name` names (`pixelriver-wiki`, `pixelriver:pixelriver-wiki`, typed
 * with a leading `/` or `$`): a folder under skills/ that holds a SKILL.md. Null for any other name.
 */
function skillNamed(name: string, pluginRoot: string = PLUGIN_ROOT): string | null {
  const k = key(name).replace(/^[/$]/, '').replace(/^pixelriver:/, '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(k)) return null;
  return existsSync(path.join(pluginRoot, 'skills', k, 'SKILL.md')) ? k : null;
}

/** @param ctx */
export async function run(ctx: CommandContext) {
  const [name, ...extra] = ctx.argv;
  const section = ctx.flags.section;
  if (extra.length) throw new CliError('pixelriver guide takes one name (pixelriver guide lists them)', 2);
  if (section !== undefined && (typeof section !== 'string' || !section.trim())) throw new CliError('--section needs a heading: --section "<heading>"', 2);
  const refs = referenceIndex();
  if (!refs.length) throw new CliError(`this PixelRiver has no references (no skills/*/references/*.md under ${PLUGIN_ROOT})`, 1);
  if (name === undefined) {
    if (section !== undefined) throw new CliError('--section needs a reference name: pixelriver guide <name> --section "<heading>"', 2);
    return { data: { references: refs.map(({ name: n, skill, path: p, title, bytes }) => ({ name: n, skill, path: p, title, bytes })) }, text: listText(refs) };
  }
  const hits = findReferences(refs, name);
  if (!hits.length) {
    // recipes/<id> of an atlas style with no recipe: not a missing reference, the style's atlas entry is its whole method
    const style = await recipeLessStyle(name);
    if (style) {
      if (section !== undefined) throw new CliError(`${style.id} has no recipe, so no section of one: pixelriver styles show ${style.id} is its whole method`, 2, { error: { code: 'guide-no-recipe', fix: `pixelriver styles show ${style.id}` } });
      const text = `${style.id} (${style.name}) has no recipe: pixelriver styles show ${style.id} is its whole method (how PixelRiver builds it, its defaults, tells and value key). The general method for any style: pixelriver guide style-recipes; art drawn in code: pixelriver guide code-art.\n`;
      return { data: { name: `recipes/${style.id}`, style: style.id, recipe: null, next: `pixelriver styles show ${style.id}`, text }, text };
    }
    // a skill's own name: guide prints references, and a skill loads through the host (a helper told to run
    // `pixelriver guide pixelriver-wiki` searched the whole disk after a bare "no reference is named")
    const skill = skillNamed(name);
    if (skill) {
      const own = refs.filter((r) => r.skill === skill).map((r) => r.name);
      const list = own.length ? `its references (pixelriver guide <name> prints one): ${own.slice(0, 10).join(', ')}${own.length > 10 ? `, ${own.length - 10} more in pixelriver guide` : ''}` : 'it has no references';
      throw new CliError(`${skill} is a skill, not a reference; ${list}`, 2, { error: { code: 'guide-is-skill', fix: `load pixelriver:${skill} with your host's skill tool (Codex: open its SKILL.md) and follow it`, skill, references: own } });
    }
    const near = nearestCommand(key(name), refs.map((r) => key(r.name)));
    const containing = key(name) ? refs.filter((r) => key(r.name).includes(key(name))).map((r) => r.name).slice(0, 6) : [];
    const hint = near ? `did you mean "${near}"? ` : containing.length ? `names with "${key(name).slice(0, 40)}" in them: ${containing.join(', ')}; ` : '';
    throw new CliError(`no reference is named "${name.slice(0, 80)}"`, 2, { error: { code: 'guide-not-found', fix: `${hint}pixelriver guide lists every reference by name` } });
  }
  if (hits.length > 1) {
    throw new CliError(`"${name.slice(0, 80)}" names ${hits.length} references: ${hits.map((r) => r.name).join(', ')}`, 2, { error: { code: 'guide-ambiguous', fix: `run pixelriver guide with one of: ${hits.map((r) => r.name).join(', ')}`, matches: hits.map((r) => r.name) } });
  }
  const [ref] = hits;
  const text = readText(ref.file);
  const base = { name: ref.name, skill: ref.skill, path: ref.path, title: ref.title, bytes: ref.bytes };
  const parts = contentsOf(text);
  const sizes = parts.map(({ heading, bytes }) => ({ heading, bytes }));
  const got = section === undefined ? null : sectionOf(text, section, ref.name);
  // no --section, or one that names the page's title: the guide itself
  if (section === undefined || got === null || ('heading' in got && !got.closest && got.heading === headings(text).find((h) => h.level === 1)?.text)) {
    const long = text.length > GUIDE_WHOLE_MAX && ctx.flags.all !== true && parts.length > 0;
    return { data: { ...base, contents: sizes, text }, text: long ? longGuideText(ref, text, parts) : text.endsWith('\n') ? text : `${text}\n` };
  }
  // "Contents" of a guide that has no such heading: the list a long guide opens with
  if (headingKey(section) === 'contents' && parts.length && !headings(text).some((h) => headingKey(h.text) === 'contents')) {
    const list = [`${ref.name} (${size(ref.bytes)}); pixelriver guide ${ref.name} --section "<number or heading>" prints a part:`, ...contentsLines(parts), ''].join('\n');
    return { data: { ...base, section: 'Contents', contents: sizes, text: list }, text: list };
  }
  const asked = section.trim().slice(0, 80);
  if ('matches' in got) {
    const what = got.matches.length ? `"${asked}" matches ${got.matches.length} headings of ${ref.name}: ${got.matches.join(' | ')}` : `${ref.name} has no heading "${asked}" and none near it`;
    throw new CliError(what, 2, { error: { code: got.matches.length ? 'guide-section-ambiguous' : 'guide-section-not-found', fix: `name one of its headings: ${got.all.join(' | ')}` } });
  }
  const also = got.near?.length ? ` (also near: ${got.near.map((h) => `"${h}"`).join(', ')})` : '';
  const note = got.closest ? `note: ${ref.name} has no heading "${asked}"; this is the closest, "${got.heading}"${also}\n\n`
    : got.step !== undefined ? `note: this is step ${got.step} of "${got.heading}" in ${ref.name}\n\n` : '';
  return { data: { ...base, section: got.heading, ...(got.step !== undefined ? { step: got.step } : {}), ...(got.closest ? { asked, closest: true, near: got.near } : {}), text: got.text }, text: `${note}${got.text}` };
}
