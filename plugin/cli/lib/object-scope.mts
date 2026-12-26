// An object request binds to the catalog the owner reviewed. Game-authored names, estimates
// and instructions stay data. Never turn a dependency into a command or a spending decision.
import { gameCatalog, objectImpact } from './game-objects.mts';
import type { GameCatalog, ObjectScope } from './game-object-data.d.mts';
import { isRecord } from './guards.mts';
import { quoted } from './play.mts';
import { readArtReferences } from './art-references.mts';
import type { ArtReference } from './art-references.mts';

export type { ObjectScope } from './game-object-data.d.mts';

const id = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;
const digest = /^[a-f0-9]{64}$/;

/** Validate a saved selection independently of later changes to the game. */
export function readObjectScope(value: unknown): ObjectScope | null {
  if (!isRecord(value)) return null;
  const { object, scope, target, revision } = value;
  if (typeof object !== 'string' || !id.test(object) || typeof revision !== 'string' || !digest.test(revision)) return null;
  const extra: Pick<ObjectScope, 'reviewed'> = {};
  if ('reviewed' in value) {
    const picture = value.reviewed;
    if (!isRecord(picture) || Object.keys(picture).length !== 2 ||
      typeof picture.view !== 'string' || !id.test(picture.view) ||
      typeof picture.digest !== 'string' || !digest.test(picture.digest)) return null;
    extra.reviewed = { view: picture.view, digest: picture.digest };
  }
  const fields = Object.keys(value).length - (extra.reviewed ? 1 : 0);
  if (scope === 'all') return fields === 3 ? { object, scope, revision, ...extra } : null;
  if (fields !== 4 || typeof target !== 'string') return null;
  if (scope === 'consumer' && id.test(target)) return { object, scope, target, revision, ...extra };
  if (scope === 'instance' && target && target === target.trim() && target.length <= 120 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(target)) {
    return { object, scope, target, revision, ...extra };
  }
  return null;
}

function scopeCatalog(root: string, { object, reviewed }: ObjectScope): GameCatalog {
  return gameCatalog(root, { media: reviewed ? { object, view: reviewed.view } : false });
}

function problem(catalog: GameCatalog, selection: ObjectScope): string | null {
  if (catalog.revision !== selection.revision) return 'The object catalog changed. Reopen the object and review its connections before sending.';
  const source = catalog.objects.find((o) => o.id === selection.object);
  if (!source) return 'The selected object is unavailable.';
  const { scope, target, reviewed } = selection;
  if (scope === 'instance' && (!target || ((source.entity ?? source.id) !== target && !source.instances?.includes(target)))) {
    return 'Choose a placement of this object.';
  }
  if (scope === 'consumer' && !catalog.objects.some((o) => o.id === target && o.uses?.some((use) => use.object === source.id))) {
    return 'Choose an object that directly uses this one.';
  }
  if (reviewed && !source.views.some((v) => v.id === reviewed.view && v.digest === reviewed.digest)) {
    return 'The reviewed picture changed or is unavailable. Review this view before sending.';
  }
  return null;
}

export function checkObjectScope(root: string, selection: ObjectScope): string | null {
  return problem(scopeCatalog(root, selection), selection);
}

/** Recheck both the choice and its bytes, including when an old request reaches the agent. */
export function currentArt(root: string, refs: ArtReference[]): boolean {
  const pins = readArtReferences(root);
  if (!pins || !refs.every((r) => pins.some((p) => p.object === r.object && p.view === r.view && p.digest === r.digest))) return false;
  const catalog = gameCatalog(root);
  return refs.every((r) => catalog.objects.find((o) => o.id === r.object)?.views.some((v) => v.id === r.view && v.digest === r.digest));
}

export function describeArt(root: string, refs: ArtReference[]): string {
  if (!currentArt(root, refs)) return 'The art references changed since this request. Recheck with the owner before using replacements.';
  const names = refs.map((r) => quoted(r.object + '/' + r.view));
  return 'Match these pinned object/view references in pixelriver/objects.json: ' + names.join(', ') +
    '. Read the game’s art direction. Check the result at game scale against the references and report any differences.';
}

/** Give the agent the same dependency walk as Workshop, even for a level reached by several routes. */
export function describeObjectScope(root: string, selection: ObjectScope): string {
  const catalog = scopeCatalog(root, selection);
  const { object, scope, target } = selection;
  const where = scope === 'all' ? 'for all uses' : (scope === 'consumer' ? 'only in ' : 'only at placement ') + quoted(target, 120);
  const start = 'Change ' + quoted(object) + ' ' + where + '.';
  if (problem(catalog, selection)) {
    if (selection.reviewed) return 'The catalog, selection or picture changed for ' + quoted(object + '/' + selection.reviewed.view) +
      '. Confirm the current picture and affected uses with the owner before editing.';
    return start + ' The catalog or selection changed. Recheck the affected objects and confirm scope before editing.';
  }
  const affected = objectImpact(catalog.objects, object, selection);
  const byId = new Map(catalog.objects.map((o) => [o.id, o]));
  const lines = [start];
  if (scope !== 'all') lines.push('Isolate this change and preserve other uses of the shared source.');
  if (catalog.issues.length) lines.push('Some catalog entries need repair. Check for missing uses.');
  lines.push('Review ' + affected.length + ' dependent object' + (affected.length === 1 ? '' : 's') + ' in pixelriver/objects.json. Reuse unaffected outputs. Verify estimates before any paid work.');
  for (const row of affected) {
    const item = byId.get(row.id);
    if (!item) continue;
    const first = row.steps.slice(0, 6).map((n) => {
      const stage = item.stages[n - 1];
      const cost = stage.estimate;
      return n + ' ' + quoted(stage.name, 64) + (cost ? ' (est. ' + cost.amount + ' ' + quoted(cost.unit) + ')' : '');
    });
    const parts = [quoted(item.id), 'via ' + row.via.slice(0, 5).map((v) => quoted(v)).join(', ')];
    if (row.via.length > 5) parts.push('and ' + (row.via.length - 5) + ' more inputs');
    if (first.length) parts.push('review steps ' + first.join(', '));
    if (row.steps.length > first.length) parts.push('and ' + (row.steps.length - first.length) + ' more steps');
    if (row.unmapped) parts.push('check unmapped dependencies');
    if (lines.join(' ').length + parts.join(' ').length > 2200) {
      lines.push('See the catalog for remaining dependencies.');
      break;
    }
    lines.push(parts.join(' ') + '.');
  }
  return lines.join(' ');
}
