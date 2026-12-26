// The user's own choice of what makes pictures in every game on this computer, kept in their PixelRiver home. Studio's
// Settings page writes it. A game's services.imageProvider wins over it (image.mts chosenImageProvider).
import { lstatSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from './guards.mts';
import { recordWritable } from './machine-record.mts';
import { CliError } from './output.mts';
import { withFileLock, writeJsonAtomic } from './services/fsutil.mts';
import { pixelriverHome } from './services/home.mts';

/** Whose home: the one named, else the one `env` names (none in a test run that names neither: recordWritable). */
export type Account = { env?: Record<string, string | undefined>; home?: string };
/** Their ChatGPT plan (through Codex), or their OpenAI API key. */
export type AccountProvider = 'codex' | 'openai';

const choicePath = (home: string) => path.join(home, 'pictures.json');

/**
 * What the user chose for every game, or undefined (ask in each game). A file that is there and cannot be
 * read throws: read as "no choice", it would send a hands-off build's pictures to the paid key.
 */
export function accountImageProvider({ env = process.env, home }: Account = {}): AccountProvider | undefined {
  if (!recordWritable({ env, ...(home ? { home } : {}) })) return undefined;
  const file = choicePath(home ?? pixelriverHome(env));
  try {
    const st = lstatSync(file, { throwIfNoEntry: false });
    if (!st) return undefined;
    if (st.isFile() && st.size <= 1024) {
      const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
      if (isRecord(raw) && (raw.imageProvider === 'codex' || raw.imageProvider === 'openai')) return raw.imageProvider;
      if (isRecord(raw) && raw.imageProvider === null) return undefined;
    }
  } catch {
    // refused below, as a file with another value is
  }
  const message = 'your choice of what makes pictures in every game (pictures.json in your PixelRiver home) cannot be read';
  throw new CliError(message, 1, {
    error: { code: 'image-choice-unreadable', message, fix: 'ask the user to choose again under OpenAI in Studio > Settings (pixelriver home)' },
  });
}

/** accountImageProvider for what only shows or prices a picture: a file that cannot be read names nothing there. */
export function accountImageShown(account: Account = {}): AccountProvider | undefined {
  try {
    return accountImageProvider(account);
  } catch {
    return undefined;
  }
}

/** Keep the choice (null: ask in each game). It replaces a damaged file, never a linked one. False when not saved. */
export function saveAccountImageProvider(home: string, provider: AccountProvider | null): boolean {
  const file = choicePath(home);
  try {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    return withFileLock(file + '.lock', () => {
      const st = lstatSync(file, { throwIfNoEntry: false });
      if (st && (!st.isFile() || st.nlink !== 1)) return false;
      writeJsonAtomic(file, { imageProvider: provider }, { mode: 0o600 });
      return true;
    }, { waitMs: 500, unlocked: () => { throw new Error('Busy'); } });
  } catch {
    return false;
  }
}
