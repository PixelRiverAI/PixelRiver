// The moves log of the receipts store: one line per file that `pixelriver provenance move`, `provenance retire` (and
// `model mark` in place, which retires the original) moved, in the game's git-ignored `.pixelriver/recipes/moves.jsonl`:
// `{ at, from, to, hash, retired? }`, project-relative paths with forward slashes, `to` under `.pixelriver/retired/…`
// (and `retired: true`) for a retire, `hash` the file's content hash where it landed (null when it could not be read).
// A receipt names the path its command wrote; the Library (library.mts) follows this log, so a moved or retired asset
// keeps the receipts made at its earlier paths, whether or not it has a provenance record.
//
// Written with the store's guards: nothing through a link below `.pixelriver` (with `noLinks`, `.pixelriver` itself
// neither), and never a reason for the move to fail: a line that cannot be written comes back as a warning for the
// caller's result. A last line cut by a kill is left as it is and a whole line is written after it; the reader skips
// a line it cannot read and says how many it skipped.
import { appendFileSync, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync } from 'node:fs';
import path from 'node:path';
import { errorCode, isRecord } from '../guards.mts';
import { ensureScratch } from '../services/ledger.mts';

/** The moves log, below the project root. */
export const MOVES_FILE = path.join('.pixelriver', 'recipes', 'moves.jsonl');
export type MoveEntry = { at: string; from: string; to: string; hash: string | null; retired?: true };

const codeText = (err: unknown) => String(errorCode(err) ?? (err instanceof Error ? err.message : err));
const isRetiredPath = (rel: string) => /^\.pixelriver\/retired\//i.test(rel);

/** The first link among `.pixelriver/recipes` and the log (`.pixelriver` itself with `noLinks`), as a project path, or null. */
function linkOnTheWay(root: string, noLinks: boolean): string | null {
  const parts = [...(noLinks ? [['.pixelriver']] : []), ['.pixelriver', 'recipes'], ['.pixelriver', 'recipes', 'moves.jsonl']];
  for (const rel of parts) {
    try {
      if (lstatSync(path.join(root, ...rel)).isSymbolicLink()) return rel.join('/');
    } catch (err) {
      if (errorCode(err) === 'ENOENT' || errorCode(err) === 'ENOTDIR') return null;
      throw err;
    }
  }
  return null;
}

/** Whether the log ends without its last line feed (a cut write). */
function endsCut(file: string): boolean {
  let fd: number | null = null;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    if (!size) return false;
    const last = Buffer.alloc(1);
    readSync(fd, last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } catch {
    return false;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/**
 * Append one line per move. Returns null, or a warning for the caller's result when the lines could not be written (the
 * move itself stands).
 * @param moves project-relative paths; `hash` the moved file's content hash where it landed
 */
export function appendMoves(projectRoot: string, moves: Array<{ from: string; to: string; hash: string | null }>, { now = new Date(), noLinks = false }: { now?: Date; noLinks?: boolean } = {}): string | null {
  if (!moves.length) return null;
  const root = path.resolve(projectRoot);
  const file = path.join(root, MOVES_FILE);
  const what = moves.map((m) => `${m.from} → ${m.to}`).join(', ');
  try {
    ensureScratch(root, { noLinks });
    const link = linkOnTheWay(root, noLinks);
    if (link) return `${what} was not written to the moves log: ${link} is a symbolic link or junction, so pixelriver library lists the receipts of the old path apart from the new one`;
    mkdirSync(path.dirname(file), { recursive: true });
    const at = now.toISOString();
    const lines = moves.map((m) => JSON.stringify({ at, from: m.from, to: m.to, hash: m.hash, ...(isRetiredPath(m.to) ? { retired: true } : {}) })).join('\n');
    appendFileSync(file, `${endsCut(file) ? '\n' : ''}${lines}\n`);
    return null;
  } catch (err) {
    return `${what} was not written to the moves log (${codeText(err)}), so pixelriver library lists the receipts of the old path apart from the new one`;
  }
}

/**
 * The moves, oldest first, and what kept the log from being read whole: `unreadable` (the reason, when the log is there
 * and could not be read) and `skipped` (lines that are not a move).
 */
export function readMoves(projectRoot: string): { moves: MoveEntry[]; unreadable: string | null; skipped: number } {
  const file = path.join(path.resolve(projectRoot), MOVES_FILE);
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    return { moves: [], unreadable: errorCode(err) === 'ENOENT' ? null : codeText(err), skipped: 0 };
  }
  const moves: MoveEntry[] = [];
  let skipped = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let v: unknown;
    try {
      v = JSON.parse(line);
    } catch {
      v = null;
    }
    if (!isRecord(v) || typeof v.at !== 'string' || !Number.isFinite(Date.parse(v.at)) || typeof v.from !== 'string' || !v.from || typeof v.to !== 'string' || !v.to || (v.hash !== null && typeof v.hash !== 'string')) {
      skipped++;
      continue;
    }
    moves.push({ at: v.at, from: v.from, to: v.to, hash: typeof v.hash === 'string' ? v.hash : null, ...(v.retired === true ? { retired: true } : {}) });
  }
  // stable: lines written in one call share their time and keep their order
  return { moves: moves.map((m, i) => ({ m, i })).sort((a, b) => (a.m.at === b.m.at ? a.i - b.i : a.m.at < b.m.at ? -1 : 1)).map(({ m }) => m), unreadable: null, skipped };
}

/**
 * Where a file written to `rel` at `since` (ISO) is now, by the moves log: each move after that time from where it was
 * then, whose hash is the file's (`hash`) or unknown. Null when it never moved; `retired` when it ended under
 * `.pixelriver/retired/`.
 */
export function movedTo(projectRoot: string, rel: string, hash: string, since: string): { path: string; retired: boolean } | null {
  let at = rel;
  let retired = false;
  for (const m of readMoves(projectRoot).moves) {
    if (m.at < since || m.from !== at || (m.hash !== null && m.hash !== hash)) continue;
    at = m.to;
    retired = m.retired === true;
  }
  return at === rel ? null : { path: at, retired };
}
