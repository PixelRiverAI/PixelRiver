// Committed receipts: when a file ships into the game, the receipt behind it is committed with the game as values only
// (no takes), so a teammate's clone and the done audit can read it: `pixelriver/receipts/<run id>/header.json` and
// `events.jsonl`, copied byte for byte from the run in `.pixelriver/recipes/runs/<run id>/`. A folder of its own,
// beside `pixelriver/provenance/` (everything under that folder is read as a provenance record). The store
// (receipts.mts) reads a run from here when this machine has no run of that id, and a committed copy takes no append.
// A fork's committed receipt carries the records of what it reused, and names the runs its reused steps and picks came
// from; the receipts of those that are sealed are committed with it and kept while a committed receipt names them
// (originRuns, namedByCommitted). An open run is never committed.
// Nothing is read, written or removed through a link: not `pixelriver`, `receipts`, the run's folder or its two files.
// Only Node's own modules and the run id's pattern, so provenance.mts and receipts.mts both import it.
import { copyFileSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { linkOnTheWay } from '../paths.mts';
import { RUN_ID_RE } from './run-events.mts';

/** The committed receipts, below the project root. */
export const COMMITTED_DIR = path.join('pixelriver', 'receipts');
/** The files a committed receipt holds, as the run has them. */
export const COMMITTED_FILES: readonly string[] = Object.freeze(['header.json', 'events.jsonl']);

const relOf = (id: string, file?: string) => ['pixelriver', 'receipts', id, ...(file ? [file] : [])].join('/');

/** The first link or junction on the way to a run's committed folder or one of its files, as a project path, or null. */
export function committedLink(projectRoot: string, id: string): string | null {
  const root = path.resolve(projectRoot);
  return linkOnTheWay(root, relOf(id)) ?? COMMITTED_FILES.map((f) => linkOnTheWay(root, relOf(id, f))).find((l) => l !== null) ?? null;
}

/** A run's committed folder when it is there, an ordinary folder reached through no link; else null. */
export function committedRunDir(projectRoot: string, id: string): string | null {
  if (!RUN_ID_RE.test(id)) return null;
  const root = path.resolve(projectRoot);
  const dir = path.join(root, COMMITTED_DIR, id);
  try {
    if (!lstatSync(dir).isDirectory()) return null;
  } catch {
    return null;
  }
  return committedLink(root, id) === null ? dir : null;
}

/** The run ids that have a committed copy, oldest first (none when the folder is not there or is a link). */
export function listCommitted(projectRoot: string): string[] {
  const root = path.resolve(projectRoot);
  if (linkOnTheWay(root, 'pixelriver/receipts') !== null) return [];
  let entries;
  try {
    entries = readdirSync(path.join(root, COMMITTED_DIR), { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.filter((e) => e.isDirectory() && RUN_ID_RE.test(e.name)).map((e) => e.name).sort();
}

/** A file's bytes, or null when it cannot be read. */
function bytesOf(file: string): Buffer | null {
  try {
    return readFileSync(file);
  } catch {
    return null;
  }
}

/** Whether the committed copy of a run holds exactly the files of the run's folder `fromDir`. */
export function committedMatches(projectRoot: string, id: string, fromDir: string): boolean {
  const dir = committedRunDir(projectRoot, id);
  if (!dir) return false;
  return COMMITTED_FILES.every((f) => {
    const a = bytesOf(path.join(fromDir, f));
    const b = bytesOf(path.join(dir, f));
    return a !== null && b !== null && a.equals(b);
  });
}

/**
 * Commit a run's values: its header.json and events.jsonl copied as they are from `fromDir` into
 * `pixelriver/receipts/<id>/`, each only when it differs. Returns whether anything was written; throws a plain
 * `Error` naming the link when one is on the way (nothing is written then).
 */
export function commitRun(projectRoot: string, id: string, fromDir: string): boolean {
  const root = path.resolve(projectRoot);
  if (!RUN_ID_RE.test(id)) throw new Error(`"${id.slice(0, 60)}" is not a run id`);
  const link = committedLink(root, id);
  if (link) throw new Error(`${link} is a symbolic link or junction, so no receipt is committed through it`);
  const dir = path.join(root, COMMITTED_DIR, id);
  let wrote = false;
  for (const f of COMMITTED_FILES) {
    const from = bytesOf(path.join(fromDir, f));
    if (from === null) throw new Error(`the run's ${f} could not be read`);
    const there = bytesOf(path.join(dir, f));
    if (there !== null && there.equals(from)) continue;
    mkdirSync(dir, { recursive: true });
    copyFileSync(path.join(fromDir, f), path.join(dir, f));
    wrote = true;
  }
  return wrote;
}

/** Remove a run's committed copy (never through a link). Returns whether it was there and went. */
export function removeCommitted(projectRoot: string, id: string): boolean {
  const dir = committedRunDir(projectRoot, id);
  if (!dir) return false;
  rmSync(dir, { recursive: true, force: true });
  return true;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The runs a receipt's log names as where its reused steps and picks came from: `step-reused` (the run that ran the
 * step, and the run holding each take it carries) and `pick-reused` (the run whose pick it is). A fork's own lines carry
 * the values of what it reused (the options, the cost, who picked and why); these runs' receipts, once sealed, are
 * committed beside it as the whole story.
 */
export function originRuns(eventsFile: string): string[] {
  const out = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === 'string' && RUN_ID_RE.test(v)) out.add(v);
  };
  for (const line of (bytesOf(eventsFile)?.toString('utf8') ?? '').split('\n')) {
    if (!line.includes('-reused')) continue;
    let ev: unknown;
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObj(ev) || (ev.type !== 'step-reused' && ev.type !== 'pick-reused')) continue;
    if (isObj(ev.from)) add(ev.from.run);
    if (isObj(ev.take)) add(ev.take.run);
    for (const o of Array.isArray(ev.outputs) ? ev.outputs : []) if (isObj(o)) add(o.run);
  }
  return [...out];
}

/** Whether a committed receipt other than `id`'s names it as an origin (originRuns): then its own committed copy stays. */
export function namedByCommitted(projectRoot: string, id: string): boolean {
  const root = path.resolve(projectRoot);
  return listCommitted(root).some((other) => {
    if (other === id) return false;
    const dir = committedRunDir(root, other);
    return dir !== null && originRuns(path.join(dir, 'events.jsonl')).includes(id);
  });
}
