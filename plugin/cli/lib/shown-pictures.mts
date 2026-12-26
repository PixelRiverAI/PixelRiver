// The pictures the agent showed the owner in Home (`pixelriver home --show`), for the "Shown" rows of Home's So far:
// `.pixelriver/shown.json`, `{ "pictures": [{ "at", "rel", "v", "note"? }] }`, newest first, at most SHOWN_KEPT.
// `rel` is the picture's path in the game's folder ('/'-separated), `v` when its file was last written (ms), `note` what
// the agent said it shows. The same picture shown again, unchanged, moves to the top; a picture written since is a
// picture of its own. Written under a lock, whole, never through a link; a record that does not read is read as none
// and replaced by the next one written.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from './guards.mts';
import { linkOnTheWay } from './paths.mts';
import { ensureScratch } from './services/ledger.mts';
import { withFileLock, writeJsonAtomic } from './services/fsutil.mts';

/** The record, from the game's folder. */
export const SHOWN_FILE = '.pixelriver/shown.json';
/** The most pictures the record keeps: the oldest go first. */
export const SHOWN_KEPT = 100;
/** The longest note kept, in characters: a few sentences, such as what a judge said of the picture. */
export const SHOWN_NOTE_MAX = 600;

/** One picture shown: when, which (its path in the game's folder), the file's time then, and what it shows. */
export type ShownPicture = { at: string; rel: string; v: number; note?: string };

const isShown = (x: unknown): x is ShownPicture =>
  isRecord(x) && typeof x.at === 'string' && Number.isFinite(Date.parse(x.at)) && typeof x.rel === 'string' && x.rel.length > 0
  && typeof x.v === 'number' && Number.isFinite(x.v) && (x.note === undefined || typeof x.note === 'string');

/** A note as the record keeps it: one line, no control characters, one past SHOWN_NOTE_MAX cut between words with an ellipsis; empty is none. */
export function shownNote(note: unknown): string | null {
  if (typeof note !== 'string') return null;
  const line = note.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (line.length <= SHOWN_NOTE_MAX) return line || null;
  const cut = line.slice(0, SHOWN_NOTE_MAX - 1).replace(/[\ud800-\udbff]$/, '');
  const word = cut.lastIndexOf(' ');
  return `${cut.slice(0, word > SHOWN_NOTE_MAX / 2 ? word : undefined).trimEnd()}…`;
}

/** The pictures shown, newest first; none when the record is missing or does not read. Entries that do not read are left out. */
export function readShown(root: string): ShownPicture[] {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path.join(root, SHOWN_FILE), 'utf8'));
  } catch {
    return [];
  }
  return isRecord(data) && Array.isArray(data.pictures) ? data.pictures.filter(isShown).slice(0, SHOWN_KEPT) : [];
}

/**
 * Record a picture shown to the owner, at the top: the same picture unchanged (`rel` and `v`) leaves its older entry,
 * and the oldest past SHOWN_KEPT go. False when it could not be written (a link on the way, the lock held past half a
 * second, the folder closed): showing the picture never fails for its record.
 */
export function recordShown(root: string, { rel, v, note, now = new Date() }: { rel: string; v: number; note?: string | null; now?: Date }): boolean {
  try {
    ensureScratch(root, { noLinks: true });
    const scratch = path.join(root, '.pixelriver');
    return withFileLock(path.join(scratch, 'shown.lock'), () => {
      if (linkOnTheWay(root, SHOWN_FILE)) return false;
      const said = shownNote(note);
      const entry: ShownPicture = { at: now.toISOString(), rel, v, ...(said ? { note: said } : {}) };
      const pictures = [entry, ...readShown(root).filter((p) => p.rel !== rel || p.v !== v)].slice(0, SHOWN_KEPT);
      writeJsonAtomic(path.join(root, SHOWN_FILE), { pictures }, { tmpDir: scratch });
      return true;
    }, { waitMs: 500, unlocked: () => { throw new Error('the record of shown pictures is locked'); } });
  } catch {
    return false;
  }
}
