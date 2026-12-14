// A record file only one process holds: made by an exclusive create, taken over only while it is still the record a
// caller judged dead. The gate run's record (gate-run.mts) and a recipe run's stepper lock (recipes/run-lock.mts) are
// both made and taken over here.
import { randomBytes } from 'node:crypto';
import { linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { errorCode } from './guards.mts';

/**
 * Create `file` holding `text` only when there is none: a hard link of a finished temporary file (a reader never sees
 * half of it), or where the file system has no hard links (exFAT, FAT32, some network shares) an exclusive write.
 * @returns false when the file is there already
 */
export function createExclusive(file: string, text: string): boolean {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, text);
  try {
    linkSync(tmp, file);
    return true;
  } catch (err) {
    if (errorCode(err) === 'EEXIST') return false;
    try {
      writeFileSync(file, text, { flag: 'wx' });
      return true;
    } catch (again) {
      if (errorCode(again) === 'EEXIST') return false;
      throw again;
    }
  } finally {
    rmSync(tmp, { force: true });
  }
}

const removeQuietly = (file: string) => {
  try {
    rmSync(file, { force: true });
  } catch {
    // the exclusive create after a takeover then finds it there and the next pass judges it again
  }
};

/** A file's text, or null when it cannot be read. */
function textOf(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Take a record judged dead out of the way: it is moved aside (atomic, so of two processes taking it over one moves it),
 * and when what was moved is not the record judged (`isJudged` of its text, null when it could not be read, is false:
 * another process took it over and made its own meanwhile) it is put back, never over a record that is there again: by a
 * hard link, or where the file system has none by writing its content exclusively. A plain remove after the check could
 * remove the other process's new record, and both would then hold it.
 */
export function takeOverFile(file: string, isJudged: (text: string | null) => boolean): void {
  const aside = `${file}.stale-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    renameSync(file, aside);
  } catch {
    return; // gone meanwhile (released, or moved by another process): the exclusive create decides
  }
  if (!isJudged(textOf(aside))) {
    try {
      linkSync(aside, file);
    } catch (err) {
      if (errorCode(err) !== 'EEXIST') {
        try {
          writeFileSync(file, readFileSync(aside), { flag: 'wx' });
        } catch {
          // there again, or not writable: the exclusive create then fails and the next pass judges what is there
        }
      }
    }
  }
  removeQuietly(aside);
}
