// The recipe rows of Your turn as the last reader kept them (recipe-home.mts recipeRowFacts writes the file), read with
// nothing but stats: the status line, `pixelriver turn` and the hooks are each a new process, and most of the time
// nothing changed since the last one asked. The rows are kept by the state of the whole game they follow (gameStamp): a
// row depends on more than its own run (who may approve follows a set-aside anywhere, a thing's name and "Run N" follow
// the other runs, the records and the moves log), so any change is a miss and the caller reads every run again
// (recipe-home.mts), which writes the file again. Only Node's own modules and the small home and project helpers, so a
// hit loads nothing else.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { PROJECT_FILE } from './project-root.mts';
import { pixelriverHome, projectPaths } from './services/home.mts';

type Env = Readonly<Record<string, string | undefined>>;
/** A row of Your turn for a recipe run (recipe-home.mts makes them). */
/** `unclear`: a paid call of an open run may have gone through; `request`: the agent asked the owner about a run request in chat. */
export type RecipeRow = { long?: string; id: string; kind: 'take' | 'result' | 'unclear' | 'request'; title: string; detail: string; subject: string; facts: string; since: string | null; button: string; to: string; reopen: string; stamp: string };
/** Where the rows of each run are kept between processes, with the stamps they were read at (a cache: it decides nothing). */
export const ROWS_FILE = path.join('.pixelriver', 'recipes', 'home-rows.json');
const RUNS = path.join('.pixelriver', 'recipes', 'runs');
/** The moves log (recipes/moves.mts MOVES_FILE): where shipped files went since. */
const MOVES = path.join('.pixelriver', 'recipes', 'moves.jsonl');
const RUN_RE = /^\d{8}t\d{9}z-[0-9a-f]{6}$/;
/** The bake-offs' folder, an aspect's folder name and a bake-off's folder name (as bakeoff-live.mts reads them). */
const BAKEOFFS = path.join('.pixelriver', 'bakeoffs');
const ASPECT_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const STAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d{1,3})?$/;

/** A cheap stamp of one file or folder: its size and times, `-` when it is not there. */
export function statOf(file: string): string {
  try {
    const st = statSync(file);
    return `${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
  } catch {
    return '-';
  }
}
/** The run ids of this machine, oldest first, read from the runs folder alone (none when it does not read). */
export function runFolders(root: string): string[] {
  try {
    return readdirSync(path.join(root, RUNS)).filter((n) => RUN_RE.test(n)).sort();
  } catch {
    return [];
  }
}
/** The stamp of what decides who is asked: the project file, this machine's record of what it grants, the committed receipts, the environment's say. */
export function rulesStamp(root: string, env: Env): string {
  let record = '';
  try {
    record = path.join(pixelriverHome(env), 'projects.json');
  } catch {
    record = '';
  }
  return [statOf(path.join(root, PROJECT_FILE)), record ? statOf(record) : '-', statOf(path.join(root, 'pixelriver', 'receipts')), String(env.PIXELRIVER_UNATTENDED ?? ''), String(env.CI ?? ''), String(env.PIXELRIVER_HOME ?? '')].join('|');
}
/** The stamp of one run: its log and its choices folder. */
export const runStamp = (root: string, id: string) => `${statOf(path.join(root, RUNS, id, 'events.jsonl'))}:${statOf(path.join(root, RUNS, id, 'choices'))}`;

/** The stats of every file under a folder (at most `max` entries), as one stamp; '-' when it is not there. */
export function treeStamp(dir: string, max = 20_000): string {
  const parts: string[] = [];
  const walk = (d: string, depth: number) => {
    if (depth > 12 || parts.length > max) return;
    let entries;
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.isFile()) parts.push(`${e.name}:${statOf(p)}`);
    }
  };
  walk(dir, 0);
  return parts.length ? parts.join('|') : statOf(dir);
}

/**
 * The stamp of the bake-offs (bakeoff-live.mts reads the same files): each aspect's `current` pointer and the stats of
 * the bakeoff.json it names. A trial run of an aspect whose bake-off is undecided asks no approval, and adding a run
 * as a candidate or deciding the bake-off changes that file alone (nothing in the run).
 */
export function bakeoffStamp(root: string): string {
  const base = path.join(root, BAKEOFFS);
  let names: string[];
  try {
    names = readdirSync(base).filter((n) => ASPECT_RE.test(n)).sort();
  } catch {
    return '-';
  }
  return names.map((a) => {
    let cur = '';
    try {
      cur = readFileSync(path.join(base, a, 'current'), 'utf8').trim();
    } catch {
      cur = '';
    }
    return `${a}:${cur}:${STAMP_RE.test(cur) ? statOf(path.join(base, a, cur, 'bakeoff.json')) : '-'}`;
  }).join('|');
}

/**
 * The stamp of everything a kept row follows: the rules (the committed receipts among them), every run's log and choices
 * (a set-aside or an approval anywhere, and a late word beside a run), the moves log, the records the things are read
 * from and the bake-offs (bakeoffStamp). The run requests are not in it: no kept row reads them (their rows are read
 * from the store each time).
 */
export function gameStamp(root: string, env: Env): string {
  const { provenanceDir, scratchAssetsMetaDir, imagesMetaDir } = projectPaths(root);
  return [rulesStamp(root, env), ...runFolders(root).map((id) => `${id}:${runStamp(root, id)}`), statOf(path.join(root, MOVES)), treeStamp(provenanceDir), treeStamp(scratchAssetsMetaDir), treeStamp(imagesMetaDir), bakeoffStamp(root)].join('\n');
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The kept rows when nothing they were read from changed since (finished as recipe-home.mts finishes them), else null. */
export function cachedRecipeRows(projectRoot: string, env: Env = process.env): RecipeRow[] | null {
  const root = path.resolve(projectRoot);
  let read: unknown;
  try {
    read = JSON.parse(readFileSync(path.join(root, ROWS_FILE), 'utf8'));
  } catch {
    return null;
  }
  if (!isRecord(read) || read.schema !== 2 || read.game !== gameStamp(root, env) || !Array.isArray(read.rows)) return null;
  const rows = read.rows.filter((r): r is RecipeRow => isRecord(r) && typeof r.id === 'string' && (r.kind === 'take' || r.kind === 'result' || r.kind === 'unclear' || r.kind === 'request') && typeof r.title === 'string' && typeof r.to === 'string' && typeof r.stamp === 'string');
  return rows.length === read.rows.length ? rows : null;
}
