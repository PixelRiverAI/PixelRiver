// Per-process memos of files that grow with a game's age and are read on hot paths: the agent ledger
// (.pixelriver/agents.jsonl), the helpers' edits (.pixelriver/tracks/touched.jsonl) and the wiki log (log.md). A status
// line, a hook or a Home poll asks several readers for the same file; each file is read and parsed at most once while it
// is unchanged. An entry is keyed by the file's size, mtime and ctime, so a write by anyone makes the next read parse
// the file again.
// A file's times have a granularity (a few milliseconds on Linux), so a write that keeps the size, in the same tick as
// the read, would look unchanged: an entry read within RACY_MS of the file's last change is not trusted, and the next
// read parses again (the way git treats an index entry as racy). A file system that keeps whole seconds (ext4 with small
// inodes, HFS+, FAT) shows it by an mtime with no fraction; there the window is COARSE_RACY_MS.
// The memo lives as long as its process: Home's page server keeps it across polls, but a status line is a new process
// on every refresh, so there it only spares the repeat reads within one run and each refresh still reads log.md once.
// A writer of this process that appends to a memoized file folds its own lines into the entry (memoAppend) instead of
// dropping it, but only when the file grew by exactly those bytes: an append by another process meanwhile, or a last
// line with no newline (a torn write that the new bytes would join), makes the next read parse the whole file again.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** An entry read this soon (ms) after the file last changed may miss a same-size write in the same tick. */
export const RACY_MS = 100;
/** The window on a file system whose times are whole seconds (FAT keeps two). */
export const COARSE_RACY_MS = 2100;

/**
 * How long after a file's last change (its mtime, ms) a parse of it is not trusted: RACY_MS, or COARSE_RACY_MS when the
 * mtime has no fraction of a second (a fine-grained file system almost never gives one, and then it only costs a parse).
 */
export const racyWindow = (mtimeMs: number) => (mtimeMs % 1000 === 0 ? COARSE_RACY_MS : RACY_MS);

/** What a memo entry holds: the parsed value and the stat it was parsed at. */
export type MemoEntry<T> = { size: number; mtimeMs: number; ctimeMs: number; endsWithNewline: boolean; trusted: boolean; value: T };

/** One memo: absolute path -> entry. A module keeps one per kind of file it parses. */
export type FileMemo<T> = Map<string, MemoEntry<T>>;

/** The file's stat, or null when it does not exist or cannot be read. */
function statOf(file: string) {
  try {
    const st = statSync(file);
    return st.isFile() ? st : null;
  } catch {
    return null;
  }
}

/**
 * The parsed file: the memo's value while the file is as it was parsed, else `parse` of its text, kept for next time.
 * Null when the file does not exist or cannot be read (the memo forgets it).
 */
export function memoRead<T>(memo: FileMemo<T>, file: string, parse: (text: string) => T): T | null {
  const key = path.resolve(file);
  const at = Date.now();
  const st = statOf(key);
  const hit = memo.get(key);
  if (!st) {
    memo.delete(key);
    return null;
  }
  if (hit && hit.trusted && hit.size === st.size && hit.mtimeMs === st.mtimeMs && hit.ctimeMs === st.ctimeMs) return hit.value;
  let buf: Buffer;
  try {
    buf = readFileSync(key);
  } catch {
    memo.delete(key);
    return null;
  }
  const text = buf.toString('utf8');
  const value = parse(text);
  // the stat came before the read: a write in between leaves the stored stat older than the file, so the next read
  // parses again (never the other way round), and the size is the bytes this parse saw
  const trusted = at - Math.max(st.mtimeMs, st.ctimeMs) >= racyWindow(st.mtimeMs);
  memo.set(key, { size: buf.length, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, endsWithNewline: text === '' || text.endsWith('\n'), trusted, value });
  return value;
}

/**
 * After this process appended `appended` to `file`: fold it into the memo's value (`fold`) when the file is now exactly
 * the parsed bytes plus these, else forget the entry so the next read parses the whole file. A file with no entry stays
 * without one. The entry stays as trusted as it was: the file is what it held plus exactly these bytes.
 */
export function memoAppend<T>(memo: FileMemo<T>, file: string, appended: string, fold: (value: T, appended: string) => void) {
  const key = path.resolve(file);
  const hit = memo.get(key);
  if (!hit) return;
  const st = statOf(key);
  if (!st || !hit.endsWithNewline || st.size !== hit.size + Buffer.byteLength(appended)) {
    memo.delete(key);
    return;
  }
  fold(hit.value, appended);
  hit.size = st.size;
  hit.mtimeMs = st.mtimeMs;
  hit.ctimeMs = st.ctimeMs;
  hit.endsWithNewline = appended === '' || appended.endsWith('\n');
}

const texts: FileMemo<string> = new Map();

/** A file's text, read at most once while it is unchanged (wiki/log.md for the status line and Home), or '' when it cannot be read. */
export function memoText(file: string): string {
  return memoRead(texts, file, (text) => text) ?? '';
}
