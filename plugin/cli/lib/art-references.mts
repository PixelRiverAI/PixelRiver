// The game keeps the identity and digest of each view the owner chose. An updated asset needs a fresh
// choice before it can guide the agent. Only the catalog resolves media, never a path sent by a page.
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { GameCatalog } from './game-object-data.d.mts';
import { gameCatalog } from './game-objects.mts';
import { readGameStyle } from './game-style.mts';
import { isRecord } from './guards.mts';
import { linkOnTheWay, toPosix } from './paths.mts';
import { PROJECT_FILE, readProject } from './project-root.mts';
import { withFileLock, writeJsonAtomic } from './services/fsutil.mts';
import { ensureScratch } from './services/ledger.mts';

export const ART_REFERENCES_FILE = 'pixelriver/art-references.json';
export type ArtReference = { object: string; view: string; digest: string };
type Look = NonNullable<GameCatalog['look']>;
export type ArtReferenceAnswer = { ok: true; look: Look } | { ok: false; error: string };
const MAX_PINS = 24;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const INVALID = 'Check pixelriver/art-references.json. Use a regular file with valid references.';

export function isArtReference(value: unknown): value is ArtReference {
  if (!isRecord(value) || Object.keys(value).length !== 3) return false;
  const { object, view, digest } = value;
  return typeof object === 'string' && ID.test(object) && typeof view === 'string' && ID.test(view)
    && typeof digest === 'string' && /^[0-9a-f]{64}$/.test(digest);
}

/** No file means no pins. Null means the record must be repaired before the next edit. No media reads. */
export function readArtReferences(root: string): ArtReference[] | null {
  try {
    if (linkOnTheWay(root, ART_REFERENCES_FILE)) return null;
    const file = path.join(root, ART_REFERENCES_FILE);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return [];
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 16 * 1024) return null;
    const doc: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!isRecord(doc) || Object.keys(doc).length !== 1) return null;
    const refs = doc.references;
    if (!Array.isArray(refs) || refs.length > MAX_PINS || !refs.every(isArtReference)) return null;
    return new Set(refs.map((r) => r.object + '/' + r.view)).size === refs.length ? refs : null;
  } catch {
    return null;
  }
}

function styleName(root: string) {
  try {
    if (linkOnTheWay(root, toPosix(PROJECT_FILE))) return;
    const stat = lstatSync(path.join(root, PROJECT_FILE));
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 1024 * 1024) return;
    const style = readGameStyle(readProject(root));
    if (style.state === 'ok') return style.style.name.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, 80);
  } catch {
    // A game can have pinned art before it has a style.
  }
}

const currentDigest = (catalog: GameCatalog, ref: ArtReference) =>
  catalog.objects.find((o) => o.id === ref.object)?.views.find((v) => v.id === ref.view)?.digest;

export function artReferences(root: string, catalog: GameCatalog): Look {
  const name = styleName(root);
  const pins = readArtReferences(root);
  return {
    ...(name ? { name } : {}),
    ...(pins === null ? { error: INVALID } : {}),
    references: (pins ?? []).map((pin) => {
      const now = currentDigest(catalog, pin);
      return { ...pin, state: !now ? 'missing' : pin.digest === now ? 'current' : 'changed' };
    }),
  };
}

/** A pin checks the displayed bytes against the current catalog. A removal checks the saved pin instead,
 * so a missing view can still be removed and a stale tab cannot delete a newer choice. */
export function editArtReference(root: string, form: URLSearchParams): ArtReferenceAnswer {
  const one = (key: string) => form.getAll(key).length === 1 ? form.get(key) : null;
  const mode = one('mode');
  const ref = { object: one('object'), view: one('view'), digest: one('digest') };
  if ((mode !== 'pin' && mode !== 'remove') || !isArtReference(ref)) return { ok: false, error: 'Choose a catalog view and try again.' };
  try {
    ensureScratch(root, { noLinks: true });
    const scratch = path.join(root, '.pixelriver');
    return withFileLock<ArtReferenceAnswer>(path.join(scratch, 'art-references.lock'), () => {
      const references = readArtReferences(root);
      if (!references) return { ok: false, error: INVALID };
      const at = references.findIndex((r) => r.object === ref.object && r.view === ref.view);
      const catalog = gameCatalog(root);
      if (mode === 'remove') {
        if (references[at]?.digest !== ref.digest) return { ok: false, error: 'This reference changed. Refresh before removing it.' };
        references.splice(at, 1);
      } else {
        if (currentDigest(catalog, ref) !== ref.digest) return { ok: false, error: 'This view changed or is missing. Reopen it before pinning.' };
        if (at < 0 && references.length >= MAX_PINS) return { ok: false, error: 'Remove a reference before adding another. You can pin up to 24 views.' };
        if (at < 0) references.push(ref);
        else references[at] = ref;
      }
      if (linkOnTheWay(root, ART_REFERENCES_FILE)) return { ok: false, error: INVALID };
      writeJsonAtomic(path.join(root, ART_REFERENCES_FILE), { references }, { tmpDir: scratch });
      return { ok: true, look: artReferences(root, catalog) };
    }, { waitMs: 500, unlocked: () => { throw new Error('Art references are locked.'); } });
  } catch {
    return { ok: false, error: 'Could not save the art references. Try again or check the game folder.' };
  }
}
