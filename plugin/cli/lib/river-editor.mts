// A public release is data. The editor owns the registry, permissions, history and output path.
// The game may reject a change or propose one, but cannot choose a file or publish anything.
import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { exportRiver, readRiverFile, saveRiverCopy, validateRiverDesign } from './river-archive.mts';
import { loadFeedAssets, loadFeedParent } from './river-feed.mts';
import { riverAssetCompatible, riverProposal, riverQuery } from './river-core.mts';
import type { RiverObject, RiverChanges } from './river-core.mts';
import type { RiverArchive } from './river-archive.mts';
import type { RiverAncestor } from './river-format.mts';

export type EditorOptions = {
  cwd: string;
  own?: boolean;
  feed?: string;
  url?: string;
  assets?: string;
  assetsUrl?: string;
  out?: string;
};
type Offer = ReturnType<typeof loadFeedAssets>[number];
type Transaction = ReturnType<typeof riverProposal>;
type Operation = 'apply' | 'undo' | 'redo';

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export class RiverSession {
  readonly base: RiverArchive;
  readonly options: EditorOptions;
  readonly parent?: RiverAncestor;
  readonly editable: boolean;
  readonly assets = new Map<string, Offer>();
  readonly approved = new Set<string>();
  readonly registry: Map<string, RiverObject>;
  readonly edits = new Map<string, RiverChanges>();
  readonly history: Transaction[] = [];
  cursor = 0;
  revision = 0;
  private pending?: { operation: Operation; transaction: Transaction; token: string };

  constructor(file: string, options: EditorOptions) {
    this.base = readRiverFile(file);
    Object.setPrototypeOf(this.base.release.design, null);
    this.options = options;
    const { own, feed, url, assets, assetsUrl } = options;
    if (!!feed !== !!url || own && feed) throw Error('Choose --own for your own release or supply both --feed and --url for a remix.');
    if (!!assets !== !!assetsUrl) throw Error('Use --assets with --assets-url to record asset credits.');
    if (feed && url) this.parent = loadFeedParent(feed, url, this.base);
    this.editable = this.base.release.remix && !!(own || this.parent);
    if (assets && assetsUrl) {
      if (!this.editable) throw Error('Open an editable release to use an asset collection.');
      const inherited = new Map(this.base.release.credits.map(credit => [credit.file, credit]));
      for (const offer of loadFeedAssets(assets, assetsUrl)) {
        const { file } = offer.credit;
        // A later edition can reuse a previous import, but cannot change its attribution.
        if (this.base.files.has(file) && !isDeepStrictEqual(inherited.get(file), offer.credit)) continue;
        if (!this.assets.has(file)) this.assets.set(file, offer);
      }
    }
    this.registry = new Map(this.base.objects.map(o => [o.id, o]));
  }

  snapshot() {
    const edits = Object.fromEntries(this.edits);
    const design = { ...this.base.release.design };
    for (const [id, changes] of this.edits) design[id] = { ...design[id], ...changes };
    return { revision: this.revision, undo: this.cursor > 0, redo: this.cursor < this.history.length, edits, design };
  }

  describe() {
    const { release, objects, manifest, sha256 } = this.base;
    const credits = [...this.assets.values()].map(o => o.credit);
    return { ...this.snapshot(), release, objects, sha256, hint: manifest.playHint, description: manifest.description,
      editable: this.editable, parent: this.parent, credits, out: this.options.out };
  }

  // Resolve just the inspected object's constraints. A release can declare 25,000 fields.
  private choices(id: unknown) {
    const object = typeof id === 'string' && this.registry.get(id);
    if (!object) throw Error('Unknown design object.');
    const choices = new Map<string, number[]>();
    const offers = [...this.assets.values()];
    for (const [key, field] of Object.entries(object.fields)) {
      if (field.asset) choices.set(key, offers.flatMap((o, i) => riverAssetCompatible(field.asset, o.asset) ? [i] : []));
    }
    return Object.fromEntries(choices);
  }

  private current(id: string): RiverObject {
    const object = this.registry.get(id);
    if (!object) throw Error('Choose an object from this release.');
    const fields = Object.fromEntries(Object.entries(object.fields).map(([key, field]) => [key, {
      ...field, value: this.value(id, key, field.value),
    }]));
    return { ...object, fields };
  }

  private value(id: string, key: string, fallback: RiverChanges[string]) {
    const edits = this.edits.get(id), design = this.base.release.design[id];
    if (edits && Object.hasOwn(edits, key)) return edits[key];
    return design && Object.hasOwn(design, key) ? design[key] : fallback;
  }

  private propose(operation: Operation, request: Record<string, unknown>) {
    const item = operation === 'undo' ? this.history[this.cursor - 1] : operation === 'redo' ? this.history[this.cursor] : null;
    const id = operation === 'apply' ? request.id : item?.id;
    if (typeof id !== 'string') throw Error('No change to apply.');
    const object = this.current(id);
    const input = item ? (operation === 'undo' ? item.before : item.changes) : request.changes;
    const transaction = riverProposal(object, input);
    validateRiverDesign([object], { [id]: transaction.changes });
    if (operation === 'apply' && object.kind === 'levelLayer' && object.fields.locked?.value === true &&
        (Object.keys(transaction.changes).length !== 1 || transaction.changes.locked !== false))
      throw Error('Unlock this layer before editing it.');
    if (request.before !== undefined && !isDeepStrictEqual(transaction.before, request.before)) throw Error('That proposal has expired.');
    for (const [key, value] of Object.entries(transaction.changes)) {
      const field = object.fields[key];
      if (!field.asset || !value) continue;
      if (typeof value !== 'string') throw Error('Choose a supported asset.');
      if (this.base.files.has(value)) {
        const original = this.registry.get(id)?.fields[key].value;
        if (value === original || this.base.release.design[id]?.[key] === value) continue;
      }
      const offer = this.assets.get(value);
      if (!offer || !offer.asset.redistribute || !riverAssetCompatible(field.asset, offer.asset))
        throw Error('Choose a compatible asset with redistribution rights.');
      if (operation === 'apply' && request.asset !== value) throw Error('Choose the asset in the inspector first.');
    }
    const token = randomUUID();
    if (typeof request.asset === 'string' && Object.values(transaction.changes).includes(request.asset)
        && Object.keys(transaction.changes).some(key => object.fields[key].asset && transaction.changes[key] === request.asset))
      this.approved.add(request.asset);
    this.pending = { operation, transaction, token };
    return { token, transaction };
  }

  private commit(request: Record<string, unknown>) {
    const pending = this.pending;
    this.pending = undefined;
    if (!pending || pending.token !== request.token) throw Error('Refresh the editor before changing this copy.');
    const { operation, transaction } = pending;
    const { id, changes, before } = transaction;
    if (!isDeepStrictEqual(request.before, before) || !isDeepStrictEqual(request.changes, changes))
      throw Error('The game reported different values. The change was discarded.');
    const next = { ...this.edits.get(id), ...changes };
    const object = this.registry.get(id);
    if (!object) throw Error('Unknown design object.');
    for (const [key, value] of Object.entries(next)) {
      const design = this.base.release.design[id];
      if ((design && Object.hasOwn(design, key) ? design[key] : object.fields[key].value) === value) delete next[key];
    }
    if (Object.keys(next).length) this.edits.set(id, next);
    else this.edits.delete(id);
    if (operation === 'apply') {
      if (!isDeepStrictEqual(before, changes)) {
        this.history.splice(this.cursor, Infinity, transaction);
        if (this.history.length > 100) this.history.shift();
        this.cursor = this.history.length;
      }
    } else this.cursor += operation === 'undo' ? -1 : 1;
    this.revision++;
    return this.snapshot();
  }

  private save(request: Record<string, unknown>) {
    const { id, title, remix, version, description, playHint } = request;
    const { release } = this.base;
    if (typeof id !== 'string' || typeof title !== 'string' || typeof remix !== 'boolean' || typeof version !== 'number')
      throw Error('Choose a release ID, title, version and permission.');
    if ((description !== undefined && typeof description !== 'string') || (playHint !== undefined && typeof playHint !== 'string'))
      throw Error('Use plain text for your description and play hint.');
    if (this.parent ? id === release.id : id !== release.id || version <= release.version)
      throw Error(this.parent ? 'Give your remix a new ID.' : 'Use the original ID and a higher version for your update.');
    const selected = new Set<string>();
    for (const [key, fields] of this.edits) for (const [name, value] of Object.entries(fields)) {
      if (this.registry.get(key)?.fields[name].asset && typeof value === 'string') selected.add(value);
    }
    const working = request.working === true;
    const { cover } = request;
    if (cover !== undefined && (typeof cover !== 'string' || !cover.length || cover.length > 800_000))
      throw Error('Choose a smaller cover.');
    const bytes = exportRiver(this.base, {
      id, title, version, description, playHint, remix: working || remix, kind: this.parent ? 'game' : release.kind, license: release.license,
      cover: cover ? Buffer.from(cover, 'base64') : undefined,
      edits: Object.fromEntries(this.edits), parent: this.parent,
      assets: [...this.assets.values()].filter(o => selected.has(o.credit.file)),
    });
    const path = working ? join(this.options.cwd, id + '-' + version + '.working.river')
      : this.options.out ?? join(this.options.cwd, id + '-' + version + '.river');
    try { saveRiverCopy(path, bytes); }
    catch (error) {
      if (record(error) && error.code === 'EEXIST') {
        const step = !working && this.options.out ? 'Reopen with a different --out filename.' : 'Choose a higher version.';
        throw Error(basename(path) + ' already exists. ' + step);
      }
      throw error;
    }
    return { path, bytes: bytes.length };
  }

  command(input: unknown) {
    if (!record(input)) throw Error('Missing editor request.');
    if (input.action === 'describe') return this.describe();
    if (input.action === 'search') {
      const { text, kind, offset } = input;
      if (typeof text !== 'string' || typeof kind !== 'string' || typeof offset !== 'number') throw Error('Invalid search.');
      return riverQuery(this.base.objects, { scope: 'all', text, kind, offset, limit: 50 }, { width: 1, height: 1 });
    }
    if (!this.editable) throw Error('This release is open for play only.');
    if (input.action === 'choices') return this.choices(input.id);
    if (input.revision !== this.revision) throw Error('The design has changed. Refresh and try again.');
    switch (input.action) {
      case 'apply': case 'undo': case 'redo': return this.propose(input.action, input);
      case 'commit': return this.commit(input);
      case 'export': return this.save(input);
      default: throw Error('Unknown editor request.');
    }
  }
}
