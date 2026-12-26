// Files of agent work handed in by the folder: `recipe run --file <output>=<folder | "glob">` starts a run for work
// already made (one sheet cut into parts, a set of sounds), and `recipe submit <run> <group step> --file …` hands in every
// part of a run that waits. Each file is the item of its name (`crate.png` is `crate`), so a step that runs for each item
// of a list of words takes the list from the folder; where the list is given, only the files of its items count, so a
// folder may hold others. A path that is one file is that file alone (null here). Refused: a folder with no file, a name
// that is no word of a list, two files of one name, and more files than a list holds.
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { CliError, escapeLine } from '../output.mts';
import { globRe } from '../tracks.mts';
import { maxItems, MAX_WORD } from './recipe-file.mts';
import { listItemFits } from './run-header.mts';

const refuse = (message: string, code: string, fix: string) => new CliError(message, 1, { error: { code, fix } });
const GLOB_RE = /[*?]/;

/** The folder a path names, itself or the one its glob (`<folder>/*.mp3`) looks in; null for one file (or nothing). */
export function partsFolder(cwd: string, given: string): string | null {
  const dir = path.resolve(cwd, GLOB_RE.test(path.basename(given)) ? path.dirname(given) : given);
  try {
    return statSync(dir).isDirectory() ? dir : null;
  } catch {
    return null;
  }
}

/** The files a folder or a glob in a folder holds, by item and in order of name (`only`: those items' alone); null for a path that is one file (or nothing). */
export function partFiles(cwd: string, given: string, only: readonly string[] | null = null): Map<string, string> | null {
  const dir = partsFolder(cwd, given);
  if (dir === null) return null;
  let names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => e.name).sort();
  if (GLOB_RE.test(path.basename(given))) names = names.filter((n) => globRe(path.basename(given)).test(n));
  const shown = escapeLine(given);
  if (!names.length) throw refuse(`${shown} holds no file to hand in`, 'recipe-file', 'name the folder the parts are in, one file for each part');
  const out = new Map<string, string>();
  for (const name of names) {
    const item = name.slice(0, name.length - path.extname(name).length);
    if (only && !only.includes(item)) continue;
    if (!listItemFits('word', item)) throw refuse(`${escapeLine(name)} in ${shown} names no part: a part's name is lower-case letters and digits joined by single hyphens, at most ${MAX_WORD} characters`, 'recipe-file', 'rename the file (squeeze-fold.png), or name the files of one kind with a glob ("<folder>/*.png")');
    if (out.has(item)) throw refuse(`${shown} holds two files of the part ${item} (${escapeLine(path.basename(out.get(item) ?? ''))}, ${escapeLine(name)})`, 'recipe-file', `name the files of one kind with a glob: "<folder>/*${path.extname(name)}"`);
    out.set(item, path.join(dir, name));
  }
  if (out.size > maxItems('word')) throw refuse(`${shown} holds ${out.size} files, and one run takes at most ${maxItems('word')} parts`, 'recipe-file', 'one run for each family: put each in a folder of its own');
  return out;
}
