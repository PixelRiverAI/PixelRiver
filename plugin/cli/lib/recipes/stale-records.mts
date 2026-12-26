// The files of the game whose record no longer fits them: they were written again since, so what the record says was
// made is not what is there. Grouped by the receipt they were recorded with, for one line and one command (the gate's
// commit, `audit receipts`, `audit ready`), never a line a file.
//
// What is known of such a file is only that its bytes are not the recorded ones. That the script its record names wrote
// them is not known here, even when that script changed too: only who ran it can say so (`pixelriver made <path>
// --again`), so nothing is recorded by itself.
import { lstatSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from '../guards.mts';
import { argWord, count } from '../output.mts';
import { handInWords } from './hand-in-words.mts';
import { hashFile } from './hash.mts';
import { libraryData } from './library.mts';
import type { LibraryAsset } from './library.mts';
import { CUSTOM_RECIPE } from './recipe-file.mts';
import { readRun } from './receipts.mts';
import { HAND_STEP } from './step-types.mts';

/** What a hand receipt (`pixelriver made`) says of the work: the tool, the words, the script, who, and the files it was made from (project paths, null outside the game). */
export type HandWork = { run: string; tool: string | null; what: string; script: string | null; by: 'agent' | 'person'; from: Array<{ path: string | null; hash: string }>; brought: boolean; auto: boolean };
/**
 * Files recorded together that were written again since. `work`: a hand receipt's; null for a run's or a command's.
 * `again`: that receipt says enough to be made anew for them, which is what `pixelriver made --again` takes: work with
 * its tool, whose own files (its script, what it was made from) are still in the game. Not a brought file's, nor what
 * `pixelriver run` noted by itself.
 */
export type StaleGroup = { run: string; recipe: string | null; subject: string | null; type: string | null; files: string[]; work: HandWork | null; again: boolean; scriptChanged: boolean };

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** A hand receipt as `pixelriver made` wrote it, or null for any other run. */
export function handWork(root: string, run: string): HandWork | null {
  const events = readRun(root, run)?.events ?? [];
  const started = events.find((e) => e.type === 'step-started');
  const details = events.find((e) => e.type === 'step-finished')?.details;
  if (started?.stepType !== HAND_STEP || !isRecord(details)) return null;
  const inputs = Array.isArray(started.inputs) ? started.inputs : [];
  return {
    run, tool: str(details.tool), what: str(details.what) ?? '', script: str(details.script), by: started.who === 'person' ? 'person' : 'agent',
    from: inputs.flatMap((i) => (isRecord(i) && typeof i.hash === 'string' ? [{ path: str(i.path), hash: i.hash }] : [])), brought: details.brought === true, auto: details.auto === true,
  };
}

/** The stale files among `assets` (the Library's), by the receipt each was recorded with, in the order found. */
export function staleGroups(root: string, assets: readonly LibraryAsset[]): StaleGroup[] {
  const groups = new Map<string, StaleGroup>();
  for (const a of assets) {
    const newest = a.receipts[0];
    if (a.state !== 'in the game' || a.matches !== 'changed' || !newest) continue;
    const had = groups.get(newest.id);
    if (had) {
      had.files.push(a.path);
      continue;
    }
    const work = newest.recipe ? null : handWork(root, newest.id);
    const script = work?.script ? work.from.find((f) => f.path === work.script) : undefined;
    const again = work !== null && work.tool !== null && !work.brought && !work.auto && work.from.every((f) => f.path !== null && isFileAt(root, f.path));
    groups.set(newest.id, { run: newest.id, recipe: newest.recipe ?? null, subject: newest.subject ?? null, type: newest.type, files: [a.path], work, again, scriptChanged: script?.path ? hashNow(root, script.path) !== script.hash : false });
  }
  return [...groups.values()];
}

/** The stale files of the game at these project paths. */
export const staleAt = (root: string, paths: readonly string[]): StaleGroup[] => (paths.length ? staleGroups(root, libraryData(root, { only: { paths: [...paths] } }).assets) : []);

function hashNow(root: string, rel: string): string | null {
  try {
    return hashFile(path.join(root, ...rel.split('/'))).hash;
  } catch {
    return null;
  }
}

/** Whether a project path is a regular file. */
function isFileAt(root: string, rel: string): boolean {
  try {
    return lstatSync(path.join(root, ...rel.split('/'))).isFile();
  } catch {
    return false;
  }
}

/** The folders and files that name `files` and none of `others`: a folder where every changed file below it is one of them, else what is in it. */
function pathsOf(files: readonly string[], others: readonly string[]): string[] {
  if (files.length === 1) return [...files];
  let depth = 0;
  const parts = files.map((f) => f.split('/'));
  while (parts.every((p) => p.length > depth + 1 && p[depth] === parts[0][depth])) depth += 1;
  const dir = parts[0].slice(0, depth).join('/');
  if (dir && !others.some((o) => o.startsWith(`${dir}/`))) return [dir];
  const below = new Map<string, string[]>();
  parts.forEach((p, i) => below.set(p[depth], [...(below.get(p[depth]) ?? []), files[i]]));
  return [...below.values()].flatMap((f) => pathsOf(f, others));
}

/** The longest printed command, in characters: cmd.exe, which runs the launcher on Windows, takes 8,191 with the launcher's own. */
const MAX_COMMAND = 7000;
const some = (files: readonly string[]) => `${files.slice(0, 2).join(', ')}${files.length > 2 ? ` and ${files.length - 2} more` : ''}`;
/** "<command> records them": `pixelriver made` over every path of `files`, in as many commands as the longest one allows. */
function recording(files: readonly string[], paths: readonly string[], rest: string): string {
  const commands: string[] = [];
  let words: string[] = [];
  const command = () => ['pixelriver made', ...words, rest].join(' ');
  for (const word of paths.map(argWord)) {
    if (words.length && command().length + word.length >= MAX_COMMAND) {
      commands.push(command());
      words = [];
    }
    words.push(word);
  }
  commands.push(command());
  return `${commands.join(' and ')} ${commands.length === 1 ? 'records' : 'record'} ${files.length === 1 ? 'it' : 'them'}`;
}

/**
 * What to say of the stale files, at most a line for each way on: work `pixelriver made` recorded (one command that takes
 * exactly them), work whose record cannot be made anew without words, what a recipe run shipped (hand it in to the run's
 * recipe again), and what a command made. `all`: every changed file of the game, where `groups` are only some, so that no
 * folder in a command holds one it is not about.
 */
export function staleLines(groups: readonly StaleGroup[], all: () => readonly StaleGroup[] = () => groups): string[] {
  const lines: string[] = [];
  const said = (files: readonly string[], more = '') => `${count(files.length, 'file')} changed since ${files.length === 1 ? 'its' : 'their'} record was made (${some(files)}${more})`;
  const again = groups.filter((g) => g.again);
  if (again.length) {
    const files = again.flatMap((g) => g.files);
    const scripts = [...new Set(again.flatMap((g) => (g.scriptChanged && g.work?.script ? [g.work.script] : [])))];
    const others = all().flatMap((g) => (g.again ? g.files.filter((f) => !files.includes(f)) : []));
    lines.push(`${said(files, scripts.length ? `; ${scripts.join(', ')} changed too` : '')}: made again the same way, ${recording(files, pathsOf(files, others), '--again')}; another way: pixelriver made <file>… --tool <name> --what "<words>"`);
  }
  const words = groups.filter((g) => g.work !== null && !g.work.brought && !g.again).flatMap((g) => g.files);
  if (words.length) lines.push(`${said(words)}: ${recording(words, words, '--tool <name> --what "<words>"')}`);
  for (const g of groups.filter((x) => x.recipe !== null)) {
    lines.push(`${count(g.files.length, 'file')} changed since run ${g.run}${g.subject ? ` (${g.subject})` : ''} shipped ${g.files.length === 1 ? 'it' : 'them'} (${some(g.files)}): ${g.recipe === CUSTOM_RECIPE ? handInWords(g.files, { name: g.subject }) : `make it in a fork: pixelriver recipe fork ${g.run} --at <step>`}`);
  }
  const rest = groups.filter((g) => g.recipe === null && (g.work === null || g.work.brought)).flatMap((g) => g.files);
  if (rest.length) lines.push(`${said(rest)}: pixelriver receipt show <file> names the command: make it again there, or write the new one to a path of its own and record it with --from the old one`);
  return lines;
}
