// A game's page-name hash, in a module of its own (node builtins only): the Stop hook reads it on every stop, before it
// knows whether anything heavier is needed. turns.mts re-exports it.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * This game's page-name hash: the eight hex digits play.mts projectPageName ends a page name with (`game-<hash>`,
 * `home-<hash>`). A Connect ticket carries it as `payload.game`, so a key or approval page counts for the game it was
 * opened from. It is no secret: a hash of the game folder's path.
 */
export function gameHash(root: string) {
  const resolved = path.resolve(root);
  const key = process.platform === 'win32' || process.platform === 'darwin' ? resolved.toLowerCase() : resolved;
  return createHash('sha256').update(key).digest('hex').slice(0, 8);
}

/** The page names of a game's two Play windows, which can both be open: the playtest window and Play latest. */
export const playPageNames = (root: string): readonly [string, string] => [`game-${gameHash(root)}`, `latest-${gameHash(root)}`];
/** Is there a ticket of a Play window of this game in the PixelRiver home (one that may be open)? */
export const playTicket = (root: string, home: string): boolean => playPageNames(root).some((name) => existsSync(path.join(home, 'pending', `play-${name}.json`)));
