// `pixelriver guide [<name>] [--section "<heading>"] [--json]`: print one of the plugin's references (any
// skills/*/references/**/*.md of this installed PixelRiver) by name, whole or one section of it, so a subagent or workflow
// prompt, another host and a later session get the full text of the installed version without a path. With no name it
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

/** A heading compared: lower case, without markdown emphasis and code marks, with one space between words. */
const headingKey = (s: string) => s.replace(/[`*_]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The section of `text` under the heading `wanted`: that heading's line up to the next heading of its level or above.
 * The heading is the one whose text is `wanted` (case, emphasis and a leading number aside), else the one heading that
 * contains it.
 * @returns the section, or the headings that match (none, or several) when there is not exactly one
 */
export function sectionOf(text: string, wanted: string): { text: string; heading: string } | { matches: string[]; all: string[] } {
  const all = headings(text);
  const k = headingKey(wanted);
  // "the palette" is "## 2. The palette": a numbered heading also matches without its number
  let hits = all.filter((h) => headingKey(h.text) === k || headingKey(h.text).replace(/^\d+(?:\.\d+)*\.? /, '') === k);
  if (!hits.length) hits = all.filter((h) => headingKey(h.text).includes(k));
  if (hits.length !== 1) return { matches: hits.map((h) => h.text), all: all.map((h) => `${'#'.repeat(h.level)} ${h.text}`) };
  const [h] = hits;
  const lines = text.split('\n');
  const end = all.find((x) => x.line > h.line && x.level <= h.level)?.line ?? lines.length;
  return { text: `${lines.slice(h.line, end).join('\n').replace(/\n+$/, '')}\n`, heading: h.text };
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
  if (section === undefined) return { data: { ...base, text }, text: text.endsWith('\n') ? text : `${text}\n` };
  const got = sectionOf(text, section);
  if ('matches' in got) {
    const what = got.matches.length ? `"${section.slice(0, 80)}" matches ${got.matches.length} headings of ${ref.name}: ${got.matches.join(' | ')}` : `${ref.name} has no heading "${section.slice(0, 80)}"`;
    throw new CliError(what, 2, { error: { code: got.matches.length ? 'guide-section-ambiguous' : 'guide-section-not-found', fix: `name one of its headings: ${got.all.join(' | ')}` } });
  }
  return { data: { ...base, section: got.heading, text: got.text }, text: got.text };
}
