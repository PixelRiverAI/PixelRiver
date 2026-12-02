// A game's page-name hash, in a module of its own (node builtins only): the Stop hook reads it on every stop, before it
// knows whether anything heavier is needed. turns.mts re-exports it.
import { createHash } from 'node:crypto';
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
