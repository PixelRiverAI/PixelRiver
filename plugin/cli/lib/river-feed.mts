// A local creator feed is an explicit list of static files. No project scan,
// endpoint from metadata, archive extraction, game execution or ambient auth.
import { createHash } from 'node:crypto';
import { closeSync, linkSync, lstatSync, mkdirSync, openSync, unlinkSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { HANDHELD_PREVIEW as screenColors } from './ui-kit.mts';
import { ART_GROUPS, MUSIC_FROM_MS } from './art-groups.mts';
import { feedSearch, searchText } from './river-feed.page.mjs';
import { findKeyShapes } from './key-shapes.mts';
import { writeFileAtomic } from './services/fsutil.mts';
import { escapeHtml, htmlPage, visibleHtml } from './services/page-html.mts';
import { checkRiverPublication, readRiver, readRiverInput, readRiverResource } from './river-archive.mts';
import { riverAssetCompatible } from './river-core.mts';
import { packSource, verifySource } from './river-source.mts';
import type { SourceOptions, SourceReport } from './river-source.mts';
import type { RiverArchive } from './river-archive.mts';
import {
  checkRiverArt, checkRiverAsset, parseRiverJson, RIVER_ANCESTORS, RIVER_ARCHIVE_BYTES, RIVER_ASSET_BYTES,
  riverAssetEntry, riverBool, riverDigest, riverFeedUrl, riverHash, riverId, riverLineage,
  riverLink, riverList, riverNumber, riverPath, riverRecord, riverText,
} from './river-format.mts';
import type { RiverAncestor, RiverAssetEntry, RiverCredit } from './river-format.mts';

const FEED_BYTES = 524_288, ART_BYTES = 4_000_000;
const SCHEMA = 'pixelriver.feed/1';
type Item = {
  id: string; version: number; title: string; cover: string; lineage?: RiverAncestor[];
  description?: string; tags?: string[]; license?: string; source?: string;
};
type Game = Item & {
  kind: 'game' | 'kit'; remix: boolean; file: string; sha256: string; bytes: number;
};
export type Pack = Item & { kind: 'assets'; assets: RiverAssetEntry[]; remix?: boolean };
export type RiverFeed = {
  schema: typeof SCHEMA; id: string; title: string; items: (Game | Pack)[];
  tags?: string[]; language?: string; about?: string; handle?: string;
  theme?: { accent?: string; background?: string }; icon?: string; banner?: string; portrait?: string;
  links?: { label: string; url: string }[]; featured?: string[];
  collections?: { title: string; items: string[] }[]; recommended?: string[];
};

export const artGroups = ART_GROUPS.map(({ id }) => id);

/** The group a pack names, or else the one that most of its assets belong to. */
export function packGroup({ id, title, tags = [], assets }: Pack) {
  const group = artGroups.find(name => name === tags[0]?.trim().toLowerCase());
  if (group) return { id, group };
  const named = (text: string) => {
    const words = text.toLowerCase().split(/[^a-z]+/).map(word => word.replace(/s$/, ''));
    return ART_GROUPS.find(({ id, words: known }) => words.some(word => word === id.replace(/s$/, '') || known.includes(word)))?.id;
  };
  const votes = assets.map(asset => asset.kind === 'tileset' ? 'ground'
    : asset.kind === 'audio' ? ((asset.durationMs ?? 0) >= MUSIC_FROM_MS ? 'music' : 'sounds')
    : named([...tags, title].join(' ')) ?? named(asset.title) ?? 'things');
  const most = (name: string) => votes.filter(vote => vote === name).length;
  return { id, group: null, suggestion: artGroups.toSorted((a, b) => most(b) - most(a))[0] };
}
/** Asset packs of a feed with their groups, for whoever checks it. */
export function packGroups(feed: RiverFeed) {
  return feed.items.flatMap(entry => entry.kind === 'assets' ? [packGroup(entry)] : []);
}

function strings(raw: unknown, limit: number, size = 128) {
  return riverList(raw, limit).map(value => riverText(value, size));
}
function artwork(raw: unknown) {
  const path = riverPath(raw);
  if (!/\.(?:png|webp|jpe?g)$/i.test(path)) throw Error('Use a WebP, PNG or JPEG for cover art');
  return path;
}
function item(raw: unknown): Game | Pack {
  const row = riverRecord(raw, ['id', 'kind', 'title', 'version', 'cover', 'lineage', 'tags', 'description',
    'source', 'license', 'remix', 'file', 'sha256', 'bytes', 'assets']);
  const fields: Item = {
    id: riverId(row.id), title: riverText(row.title), version: riverNumber(row.version), cover: artwork(row.cover),
  };
  if ('tags' in row) fields.tags = strings(row.tags, 64);
  if ('description' in row) fields.description = riverText(row.description, 4096, true);
  if ('source' in row) fields.source = riverLink(row.source);
  if ('lineage' in row) fields.lineage = riverLineage(row.lineage);
  if ('license' in row) fields.license = riverText(row.license, 1024);
  if (row.kind === 'assets') {
    if ('sha256' in row || 'bytes' in row || 'file' in row || fields.lineage?.length) throw Error('Each asset needs a separate delivery record');
    const assets = riverList(row.assets, 256).map(riverAssetEntry);
    if (!assets.length || assets.length !== new Set(assets.map(a => a.id)).size) throw Error('Include assets with distinct IDs in each pack');
    return { ...fields, kind: row.kind, assets,
      ...('remix' in row && { remix: riverBool(row.remix) }) };
  }
  if ((row.kind !== 'kit' && row.kind !== 'game') || 'assets' in row) throw Error('Expected a game, kit or assets item');
  const file = riverPath(row.file), sha256 = riverDigest(row.sha256);
  if (!/\.river$/i.test(file) || fields.lineage?.some(a => a.sha256 === sha256)) throw Error('Invalid .river path or circular ancestry');
  return { ...fields, file, sha256, kind: row.kind, bytes: riverNumber(row.bytes, RIVER_ARCHIVE_BYTES), remix: riverBool(row.remix) };
}

function validate(raw: unknown, mode: 'public' | 'draft' | 'cache' = 'public'): RiverFeed {
  // Android may cache a URL alongside a feed. The caller always supplies the origin.
  const row = riverRecord(raw, [...(mode === 'cache' ? ['url'] : []), 'schema', 'id', 'title', 'items', 'handle', 'language', 'about', 'tags', 'theme',
    'icon', 'banner', 'portrait', 'links', 'recommended', 'featured', 'collections']);
  if (row.schema !== SCHEMA) throw Error('Expected a pixelriver.feed/1 document');
  const feed: RiverFeed = { schema: SCHEMA, id: riverId(row.id), title: riverText(row.title), items: riverList(row.items, 200).map(item) };
  const ids = new Set(feed.items.map(entry => entry.id));
  if (ids.size !== feed.items.length) throw Error('Repeated feed item ID');
  if (mode !== 'draft' && !ids.size) throw Error('Add a game, kit or asset collection before verifying a feed');
  const files = feed.items.reduce((n, e) => n + 1 + (e.kind === 'assets' ? e.assets.length : 1), 0);
  if (files + ['icon', 'banner', 'portrait'].filter(k => k in row).length > 512) throw Error('Feed exceeds 512 file references');
  if ('handle' in row) feed.handle = riverText(row.handle, 80);
  if ('language' in row) feed.language = riverText(row.language, 40);
  if ('about' in row) feed.about = riverText(row.about, 4096, true);
  if ('tags' in row) feed.tags = strings(row.tags, 16, 40);
  for (const k of ['icon', 'banner', 'portrait'] as const) if (k in row) feed[k] = artwork(row[k]);
  if ('theme' in row) {
    const theme = riverRecord(row.theme, ['accent', 'background']);
    feed.theme = {};
    for (const k of ['accent', 'background'] as const) if (k in theme) {
      const color = riverText(theme[k], 7);
      if (!/^#[a-f0-9]{6}$/i.test(color)) throw Error('Expected a six-digit hex color');
      feed.theme[k] = color;
    }
  }
  if ('links' in row) feed.links = riverList(row.links, 16).map(raw => {
    const link = riverRecord(raw, ['label', 'url']);
    return { label: riverText(link.label, 80), url: riverLink(link.url) };
  });
  if ('recommended' in row) feed.recommended = strings(row.recommended, 32, 512).map(url => {
    if (url !== riverFeedUrl(url)) throw Error('Use a canonical recommended feed URL');
    return url;
  });
  const references = (value: unknown, field: string) => strings(value, 200).map((id, index) => {
    if (!ids.has(id)) {
      // A pasted URL or credential in place of an ID must not reach the terminal.
      const knownShape = id.length <= 63 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) && !findKeyShapes(id).length;
      throw Error(field + '[' + index + '] refers to an unknown item' + (knownShape ? ' “' + id + '”' : '') +
        '. Use an ID from items or remove this reference.');
    }
    return id;
  });
  if ('featured' in row) feed.featured = references(row.featured, 'featured');
  if ('collections' in row) feed.collections = riverList(row.collections, 32).map((raw, index) => {
    const group = riverRecord(raw, ['title', 'items']);
    return { title: riverText(group.title), items: references(group.items, 'collections[' + index + '].items') };
  });
  if (mode !== 'cache' && findKeyShapes(JSON.stringify(feed)).length) throw Error('Remove possible credentials from public feed metadata');
  return feed;
}

function feedBytes(file: string) {
  if (extname(file).toLowerCase() !== '.json') throw Error('Choose a .json feed or asset manifest');
  return readRiverResource(dirname(file), basename(file), FEED_BYTES);
}
function matching(item: Game, archive: RiverArchive) {
  const { release } = archive;
  if (archive.bytes !== item.bytes || archive.sha256 !== item.sha256) throw Error('Wrong byte count or SHA-256 for ' + item.file);
  if (release.id !== item.id || release.kind !== item.kind || release.version !== item.version || release.title !== item.title ||
    release.remix !== item.remix || !isDeepStrictEqual(release.lineage, item.lineage ?? [])) {
    throw Error('Release identity, remix permission or ancestry differs from feed item ' + item.id);
  }
}
function artBytes(root: string, file: string) {
  let bytes: Buffer;
  try { bytes = readRiverResource(root, file, ART_BYTES); }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      throw Error('Missing artwork ' + file + '. Copy it beside the feed at that relative path or correct the reference.');
    throw error;
  }
  checkRiverArt(bytes, file);
  return bytes;
}
function readAsset(root: string, file: string, limit: number) {
  if (findKeyShapes(file).length) throw Error('Remove possible credentials from the asset filename');
  try { return readRiverResource(root, file, limit); }
  catch (error) {
    if (!(error instanceof Error)) throw error;
    // Do not include absolute paths from filesystem exceptions in a pack diagnostic.
    const reason = 'code' in error ? (error.code === 'ENOENT' ? 'File missing' : 'Could not read asset') : error.message;
    throw Error(file + ' · ' + reason);
  }
}
function assetBytes(root: string, asset: RiverAssetEntry) {
  const bytes = readAsset(root, asset.file, asset.bytes);
  checkRiverAsset(bytes, asset);
  return bytes;
}
type CollectCredits = (id: string, credits: RiverCredit[]) => void;
function verify(root: string, feed: RiverFeed, sources: SourceReport[] = [], collect?: CollectCredits) {
  const art = new Set([feed.banner, feed.icon, feed.portrait, ...feed.items.map(entry => entry.cover)]);
  for (const file of art) if (file) artBytes(root, file);
  for (const entry of feed.items) {
    if (entry.kind === 'assets') {
      for (const asset of entry.assets) assetBytes(root, asset);
    } else {
      const bytes = readRiverResource(root, entry.file, entry.bytes);
      if (bytes.length !== entry.bytes || riverHash(bytes) !== entry.sha256) throw Error('Wrong byte count or SHA-256 for ' + entry.file);
      const archive = readRiver(bytes);
      matching(entry, archive);
      checkRiverPublication(archive);
      if (entry.source) sources.push(verifySource(root, entry.source, archive));
      if (archive.release.credits.length) collect?.(entry.id, archive.release.credits);
    }
  }
  return feed;
}
export function verifyFeed(file: string, sources?: SourceReport[], collect?: CollectCredits) {
  return verify(dirname(file), validate(parseRiverJson(feedBytes(file))), sources, collect);
}

/** Offline editing requires only the saved feed record and selected release.
 * Never let a feed choose its own canonical address or redirect the file read. */
export function loadFeedParent(file: string, url: string, archive: RiverArchive): RiverAncestor {
  const feed = validate(parseRiverJson(feedBytes(file)), 'cache');
  const entry = feed.items.find(i => i.id === archive.release.id);
  if (!entry || entry.kind === 'assets') throw Error('Release is missing from this creator feed');
  matching(entry, archive);
  if (!entry.remix || !archive.release.remix) throw Error('This creator disabled remixing');
  if (archive.release.lineage.length >= RIVER_ANCESTORS) throw Error('Maximum lineage length reached');
  return { feed: riverFeedUrl(url), creator: feed.title, id: entry.id, title: entry.title, version: entry.version, sha256: archive.sha256 };
}

export function loadFeedAssets(file: string, url: string) {
  const address = riverFeedUrl(url);
  const feed = validate(parseRiverJson(feedBytes(file)), 'cache');
  const offers: { asset: RiverAssetEntry; credit: RiverCredit; bytes: Buffer }[] = [];
  let remaining = 100_000_000;
  for (const pack of feed.items) if (pack.kind === 'assets') for (const asset of pack.assets) {
    if (!riverAssetCompatible({ kind: asset.kind }, asset)) continue;
    if ((remaining -= asset.bytes) < 0) throw Error('Choose a smaller asset collection for this editor session');
    const { id, kind, title, sha256, license } = asset;
    const target = 'assets/river/' + sha256 + extname(asset.file).toLowerCase();
    const credit = { feed: address, creator: feed.title, id, kind, title, sha256, license, file: target };
    offers.push({ asset, credit, bytes: assetBytes(dirname(file), asset) });
  }
  return offers;
}

function encoded(feed: RiverFeed) {
  const text = JSON.stringify(feed, null, 2) + '\n';
  if (Buffer.byteLength(text) > FEED_BYTES) throw Error('The public feed exceeds 512 KiB');
  return text;
}

// Stage beside the target. The link operation cannot replace a file, even
// if another process created it after the initial check.
function writeNew(file: string, contents: string | Buffer) {
  writeFileAtomic(file, contents, { rename: (temp, target) => { linkSync(temp, target); unlinkSync(temp); } });
}
export function createFeed(file: string, id: string, title: string) {
  const feed = validate({ schema: SCHEMA, id, title, items: [] }, 'draft');
  if (extname(riverPath(basename(file))).toLowerCase() !== '.json') throw Error('Choose a new .json file for your feed');
  mkdirSync(dirname(file), { recursive: true });
  if (!lstatSync(dirname(file)).isDirectory()) throw Error('Choose a regular feed folder');
  writeNew(file, encoded(feed));
  return feed;
}

// Publish only explicit resources, at names we generate. Existing versions
// remain playable. Reusing identical bytes also lets an interrupted add resume.
type Resource = { name: string; read: () => Buffer };
function update(file: string, next: Game | Pack, resources: Resource[], sources?: SourceReport[]) {
  file = resolve(file);
  const root = dirname(file);
  const initial = feedBytes(file);
  const feed = validate(parseRiverJson(initial), 'draft');
  const old = feed.items.find(entry => entry.id === next.id);
  if (old) {
    const conflicts: string[] = [];
    if (next.version <= old.version) {
      const files = next.kind === 'assets' ? 'the asset pack manifest' : 'river.json and manifest.json';
      conflicts.push('Use a higher version in ' + files + '.');
    }
    if (old.kind !== next.kind) conflicts.push('Keep kind ' + old.kind + ' for this ID. Supplied kind ' + next.kind + '.');
    const before = old.lineage ?? [], after = next.lineage ?? [];
    for (let i = 0; i < Math.max(before.length, after.length); i++) {
      const a = before[i], b = after[i];
      if (isDeepStrictEqual(a, b)) continue;
      // Name the differing field without echoing creator text or URLs.
      const key = a && b && Object.keys(a).find(k => Reflect.get(a, k) !== Reflect.get(b, k));
      conflicts.push('Keep the original lineage. First difference at lineage[' + i + ']' + (key ? '.' + key : '') + '.');
      break;
    }
    if (conflicts.length) throw Error('Cannot update ' + old.id + ' · feed v' + old.version + ', supplied v' + next.version +
      '. ' + conflicts.join(' ') + ' Use a new ID for a separate edition. Feed unchanged.');
    next.tags ??= old.tags;
    if (next.kind === 'assets') next.description ??= old.description;
    feed.items[feed.items.indexOf(old)] = next;
  } else feed.items.push(next);
  const checked = validate(parseRiverJson(Buffer.from(encoded(feed))));
  const lock = file + '.lock';
  const fd = openSync(lock, 'wx');
  try {
    // Keep source out of a broken publish folder until its other entries and artwork pass.
    if (next.kind !== 'assets' && next.source) {
      verify(root, { ...checked, items: checked.items.filter(entry => entry.id !== next.id) });
    }
    for (const { name, read } of resources) {
      const target = join(root, riverPath(name)), folder = dirname(target);
      if (!lstatSync(folder, { throwIfNoEntry: false })) mkdirSync(folder);
      if (!lstatSync(folder).isDirectory()) throw Error('Use regular folders for public resources');
      const bytes = read();
      if (!lstatSync(target, { throwIfNoEntry: false })) writeNew(target, bytes);
      else if (!readRiverResource(root, name, bytes.length).equals(bytes)) throw Error('Refusing to overwrite ' + name);
    }
    verify(root, checked, sources);
    if (!feedBytes(file).equals(initial)) throw Error('Feed changed during update');
    writeFileAtomic(file, encoded(checked));
    return checked;
  } finally { closeSync(fd); unlinkSync(lock); }
}

export function addRelease(file: string, releaseFile: string, source?: SourceOptions, sources?: SourceReport[]) {
  const bytes = readRiverInput(releaseFile, RIVER_ARCHIVE_BYTES);
  const archive = readRiver(bytes);
  checkRiverPublication(archive);
  const { id, title, version, kind, remix, lineage, license } = archive.release;
  const image = archive.files.get('cover.webp');
  if (!image || image.length > ART_BYTES) throw Error('Feed covers must be at most 4 MB');
  const name = id + '-' + version;
  const entry: Game = {
    id, title, version, kind, remix, lineage, license, cover: 'images/' + name + '.webp',
    file: 'releases/' + name + '.river', sha256: archive.sha256, bytes: archive.bytes,
  };
  if ('tags' in archive.manifest) entry.tags = strings(archive.manifest.tags, 64);
  if ('description' in archive.manifest) entry.description = riverText(archive.manifest.description, 4096, true);
  const resources: Resource[] = [{ name: entry.file, read: () => bytes }, { name: entry.cover, read: () => image }];
  if (source) {
    const url = riverFeedUrl(source.url);
    if (new URL(url).pathname.split('/').at(-1) !== basename(file))
      throw Error('The HTTPS feed address must end with the local feed filename.');
    const zip = packSource(archive, source);
    const path = 'source/' + name + '.zip';
    entry.source = new URL(path, url).href;
    resources.push({ name: path, read: () => zip });
  }
  return update(file, entry, resources, sources);
}

function prepareAssetPack(manifest: string) {
  const root = dirname(manifest);
  const raw = riverRecord(parseRiverJson(feedBytes(manifest)));
  if (raw.kind !== 'assets') throw Error('Expected one assets item in the pack manifest');
  const image = artBytes(root, artwork(raw.cover));
  const resources: Resource[] = [];
  const assets = riverList(raw.assets, 256).map((row, index) => {
    try {
      const data = riverRecord(row);
      const file = riverPath(data.file);
      const bytes = readAsset(root, file, RIVER_ASSET_BYTES);
      const sha256 = riverHash(bytes);
      const asset = riverAssetEntry({ bytes: bytes.length, sha256, ...data });
      checkRiverAsset(bytes, asset);
      const target = 'assets/' + sha256 + extname(file).toLowerCase();
      // Recheck the selected file on copy. Keep only one large asset in memory.
      resources.push({ name: target, read: () => assetBytes(root, asset) });
      return { ...asset, file: target };
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      throw Error('assets[' + index + '] · ' + error.message);
    }
  });
  const entry = item({ ...raw, assets });
  if (entry.kind !== 'assets') throw Error('Expected an assets item');
  entry.cover = 'images/' + entry.id + '-' + entry.version + extname(entry.cover).toLowerCase();
  resources.push({ name: entry.cover, read: () => image });
  return { entry, resources };
}

export function addAssetPack(file: string, manifest: string, added?: Pack[]) {
  let prepared: ReturnType<typeof prepareAssetPack>;
  try { prepared = prepareAssetPack(manifest); }
  catch (error) {
    if (!(error instanceof Error)) throw error;
    // Only preflight is guaranteed to have left the entire destination untouched.
    throw Error(error.message.replace(/\.?$/, '.') + ' Feed unchanged.');
  }
  const feed = update(file, prepared.entry, prepared.resources);
  added?.push(prepared.entry);
  return feed;
}

const capital = (word: string) => word[0].toUpperCase() + word.slice(1);

// Match the handheld contrast guard. Darken very light backgrounds
// toward the river palette before placing white text on the deck.
function previewBackground(color:string = screenColors.sea): string {
  const rgb = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  const linear = (n: number) => n <= 10 ? n / 3294.6 : ((n / 255 + .055) / 1.055) ** 2.4;
  const ink = [7, 23, 41];
  while (rgb.reduce((sum, v, i) => sum + [0.2126, 0.7152, 0.0722][i] * linear(v), 0) > .06)
    rgb.forEach((v, i) => { rgb[i] = Math.round(v * .85 + ink[i] * .15); });
  return 'rgb(' + rgb.join(',') + ')';
}

/** A self-contained proof sheet. No game iframe, external media, service
 * worker, network fetch or clickable link to a local resource. The one
 * script is the search of a feed with asset packs, pinned by its hash. */
export function previewFeed(file: string, output: string) {
  if (!/\.html$/i.test(output) || /[:\\/]/.test(basename(output))) throw Error('Choose a new .html file for your preview');
  const sources: SourceReport[] = [];
  // Use the archive we just checked. Never load the credited feed or add
  // these publisher-supplied fields to the public feed format.
  const credits = new Map<string, string>();
  let creditBudget = 64_000_000;
  const feed = verifyFeed(file, sources, (id, assets) => {
    const rows = assets.map(asset => {
      const row = '<div><strong>' + visibleHtml(asset.title) + '</strong> · ' + visibleHtml(asset.kind) +
        '<br>By ' + visibleHtml(asset.creator) + '<br>License · ' + visibleHtml(asset.license) +
        '<br>Source feed · ' + visibleHtml(asset.feed) + '</div>';
      // Escaping invisible characters can expand a short credit considerably.
      if ((creditBudget -= Buffer.byteLength(row)) < 0) throw Error('Asset credits exceed 64 MB. Split the feed for a standalone preview.');
      return row;
    });
    credits.set(id, '<details class="asset-credits"' + (rows.length === 1 ? ' open' : '') +
      '><summary>Asset credits · ' + rows.length + '</summary>' + rows.join('') +
      '<p>Publishers supplied the credits and licenses.</p></details>');
  });
  // One data URL per file. A cover can occur in many collections and the
  // release list. Keep the size limit independent of the number of placements.
  let available = 64_000_000;
  const images = new Map<string, string>();
  const rules: string[] = [];
  function art(name: string | undefined, cls: string, label: string) {
    if (!name) return '';
    let key = images.get(name);
    if (!key) {
      const bytes = artBytes(dirname(file), name);
      if ((available -= bytes.length) < 0) throw Error('Reduce artwork below 64 MB for a standalone preview');
      const ext = extname(name).slice(1).toLowerCase();
      key = 'art-' + images.size;
      images.set(name, key);
      rules.push('.' + key + '{background-image:url("data:image/' + (ext === 'jpg' ? 'jpeg' : ext) +
        ';base64,' + bytes.toString('base64') + '")}');
    }
    return '<span class="art ' + cls + ' ' + key + '" role="img" aria-label="' + escapeHtml(label) + '"></span>';
  }
  const tags = (items?: string[]) => items?.map(t => '<span class="stamp">' + visibleHtml(t) + '</span>').join(' ') ?? '';
  const link = (url: string, label: string) =>
    '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' + visibleHtml(label) + ' ↗</a>';
  const entries = new Map(feed.items.map(entry => [entry.id, entry]));
  const featured = new Set(feed.featured);
  const title = visibleHtml(feed.title);
  const avatar = art(feed.icon, 'avatar', 'Creator icon');
  const byline = '<div class="byline">' + avatar + '<div><b>' + title + '</b>' +
    (feed.handle ? '<span>' + visibleHtml(feed.handle) + '</span>' : '') + '</div></div>';
  const collected = new Set<string>();
  const row = (name: string, ids: string[]) => {
    if (!ids.length) return '';
    const tiles = [...new Set(ids)].map(id => {
      collected.add(id);
      const entry = entries.get(id);
      if (!entry) throw Error('Missing feed item');
      const badge = featured.has(id) ? 'Featured' : entry.kind === 'kit' ? 'Kit' : entry.kind === 'assets' ? 'Assets' : '';
      return '<a href="#item-' + id + '">' + art(entry.cover, 'tile', 'Cover') +
        '<b>' + visibleHtml(entry.title) + '</b><span>' +
        (badge ? '<strong>' + badge + '</strong> ' : '') + title + '</span></a>';
    });
    return '<div class="collection"><b>' + visibleHtml(name) + '</b><div class="tiles">' + tiles.join('') + '</div></div>';
  };
  // Match the creator page. Custom collections come first and only
  // uncollected items appear in the subsequent groups by kind.
  const groups = (feed.collections ?? []).map(g => row(g.title, g.items));
  for (const [kind, name] of [['game', 'Games'], ['kit', 'Kits']] as const)
    groups.push(row(name, feed.items.filter(item => item.kind === kind && !collected.has(item.id)).map(item => item.id)));
  // Packs stand in the order of the app: characters first, music last, then those that name no group.
  const packs = packGroups(feed), sorted: string[] = [];
  for (const group of [...artGroups, null]) {
    const ids = packs.filter(pack => pack.group === group).map(pack => pack.id);
    sorted.push(...ids);
    groups.push(row(group ? capital(group) : 'No group yet', ids.filter(id => !collected.has(id))));
  }
  const count = feed.items.length + (feed.items.length === 1 ? ' release' : ' releases');
  const theme = feed.theme;
  const artwork = (label: string, file: string | undefined, fallback: string) =>
    '<div class="asset">' + art(file, 'sample', label) + '<div><b>' + label + '</b><small>' +
    visibleHtml(file ?? fallback) + '</small></div></div>';
  const profile = [
    '<div class="intro"><h1>' + title + '</h1><a href="#releases">' + count + ' ↓</a></div>',
    '<section aria-label="AYN Thor preview" class="dual">',
    '<div><div class="eyebrow">Upper screen · 16∶9</div><div class="stage">',
    art(feed.banner ?? feed.icon, 'sky', feed.banner ? 'Creator banner' : 'Creator icon') ||
      '<div class="no-art">Add a banner for the upper screen</div>',
    byline, '</div></div>',
    '<div><div class="eyebrow">Touch deck · AYN Thor</div><div class="deck" tabindex="0" role="region" aria-label="Creator page">',
    '<div class="sample-nav" aria-hidden="true" title="Static layout preview"><span>←</span><span>Play</span><span>Create</span><span>Library</span><b>Feeds</b><i>+</i></div>',
    byline, feed.about ? '<div class="about">' + visibleHtml(feed.about) + '</div>' : '',
    '<div class="tags">' + (feed.language ? '<span>Language · ' + visibleHtml(feed.language) + '</span>' : '') +
      [...new Set(feed.tags)].map(t => '<span>#' + visibleHtml(t) + '</span>').join('') + '</div>',
    '<div class="edition">' + count + ' · Local preview</div>',
    '<div class="controls"><span aria-hidden="true">Refresh</span><span aria-hidden="true">Following</span>' +
      (feed.links ?? []).map(l => link(l.url, l.label)).join('') + '</div>',
    ...groups, '</div></div></section>',
    '<p class="hint">Scroll the touch deck and select a cover to check its release. Creator links open in a new tab.</p>',
    '<section aria-label="Creator artwork" class="assets">',
    artwork('Banner', feed.banner, feed.icon ? 'Uses the icon' : 'No image'),
    artwork('Icon', feed.icon, 'No image'),
    artwork('Portrait · single screen', feed.portrait, feed.banner ? 'Uses the banner' : 'No image'),
    '<div class="asset theme"><div><b>Theme</b>' +
      [theme?.background, theme?.accent].map((hex, i) => '<small><i style="background:' +
        (hex ?? (i ? screenColors.mint : screenColors.sea)) + '"></i>' + (i ? 'Accent ' : 'Background ') +
        (hex ?? 'default') + '</small>').join('') + '</div></div>',
    '</section>',
  ].join('');
  const cards = [...new Set([...featured, ...[...entries.keys()].filter(id => !sorted.includes(id)), ...sorted])].map(id => {
    const entry = entries.get(id);
    if (!entry) throw Error('Missing feed item');
    const source = sources.find(row => row.id === id);
    const pack = packs.find(row => row.id === id);
    const rights = entry.kind === 'assets'
      ? '<details class="pack"><summary>' + entry.assets.length + (entry.assets.length === 1 ? ' asset' : ' assets') + '</summary>' + entry.assets.map(a =>
          '<p>' + visibleHtml(a.title) + ' · ' + a.kind + ' · ' + visibleHtml(a.license) +
          (a.redistribute ? ' · Can redistribute' : ' · No redistribution') + '</p>').join('') + '</details>'
      : entry.remix ? 'Android · Remix via this feed or play the standalone file' : 'Play only · Remixing off';
    return [
      '<article id="item-' + id + '"' + (pack?.group ? ' data-find="' + ART_GROUPS.find(({ id }) => id === pack.group)?.words.join(' ') + '"' : '') + '>', art(entry.cover, 'cover', 'Release cover'), '<div>',
      '<small>' + (featured.has(id) ? '★ Featured · ' : '') + entry.kind + (pack ? ' · ' + (pack.group ?? 'no group') : '') +
        ' · v' + entry.version + '</small>',
      '<h3>' + visibleHtml(entry.title) + '</h3>', tags(entry.tags),
      '<p>' + visibleHtml(entry.description) + '</p>', rights,
      entry.license ? '<p>Listed license · ' + visibleHtml(entry.license) + '</p>' : '',
      entry.lineage?.length ? '<p>Based on ' + entry.lineage.map(a => visibleHtml(a.title + ' by ' + a.creator)).join(' → ') + '</p>' : '',
      credits.get(id) ?? '',
      entry.source ? '<p>' + link(entry.source, 'Source') + ' · ' + (source?.status === 'local-zip'
        ? 'ZIP checked locally · ' + source.files.length + ' files · ' + source.bytes + ' bytes · SHA-256 ' +
          source.sha256.slice(0, 12) + ' · Hosting unchecked'
        : 'External link · Contents unchecked') + '</p>' : '', '</div></article>',
    ].join('');
  }).join('');
  const deckColor = previewBackground(theme?.background);
  const recommendations = feed.recommended?.length ? '<h2>Recommended feeds</h2><nav>' +
    feed.recommended.map(url => link(url, url)).join(' ') + '</nav>' : '';
  const script = packs.length ? '(' + feedSearch.toString() + ')(' + searchText.toString() + ')' : '';
  const allowed = script && " script-src 'sha256-" + createHash('sha256').update(script).digest('base64') + "';";
  const search = script && '<p class="find"><label for="find">Search releases and assets</label>' +
    '<input id="find" type="search" autocomplete="off" spellcheck="false"><output id="found" for="find"></output></p>';
  const head = `<meta http-equiv="Content-Security-Policy" content="default-src 'none';${allowed} img-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <meta http-equiv="x-dns-prefetch-control" content="off"><style>
    main{overflow-wrap:anywhere;min-width:0}
    [hidden]{display:none!important}
    .find{display:flex;align-items:center;flex-wrap:wrap;gap:var(--sp-3);margin:0 0 var(--sp-5)}
    .find input{flex:1 1 240px;max-width:460px;min-height:44px;padding:0 var(--sp-3);font:inherit;color:inherit;background:var(--surface-1);border:1px solid var(--line);border-radius:var(--r-md)}
    .find input:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
    .find output{color:var(--muted);min-width:5em}
    ${rules.join('\n')}
    .art{display:block;background-repeat:no-repeat;background-position:center;background-size:cover}
    .intro,.byline,.asset,.sample-nav,.controls,.tags,nav{display:flex;align-items:center}
    .intro{justify-content:space-between;gap:10px;flex-wrap:wrap;margin:0 0 var(--sp-4)}
    .intro h1{font-size:var(--fs-display);margin:0;min-width:0}
    @media(max-width:360px){.doc .pr-where{white-space:normal;line-height:1.2}.doc .pr-bar-in{gap:6px}}
    .intro a{white-space:nowrap}
    .dual{display:grid;grid-template-columns:1920fr 1240fr;gap:16px}
    .dual>div{min-width:0;container-type:inline-size}
    .dual .eyebrow{margin:0 0 8px}
    .stage,.deck{border-radius:var(--r-lg);box-shadow:0 0 0 1px var(--line);color:${screenColors.ink};font:500 clamp(.8rem,3.05cqw,1.08rem)/1.35 system-ui,sans-serif}
    .stage{position:relative;aspect-ratio:16/9;overflow:hidden;background:linear-gradient(135deg,${screenColors.sky},${screenColors.sea})}
    .stage .sky,.stage .no-art{position:absolute;inset:0;display:grid;place-items:center}
    .stage .byline{position:absolute;inset:auto 0 0;padding:6cqw 3.5cqw 2.4cqw;background:linear-gradient(transparent,${screenColors.fade});font-size:clamp(.75rem,1.8cqw,.95rem)}
    .byline{gap:1em}
    .byline div{min-width:0}
    .byline b,.byline div span{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .byline b{font-size:1.4em}
    .byline div span,.sample-nav b,.controls span:first-child,.tags span{color:${screenColors.mint}}
    .stage .byline b{font-size:1.6em}
    .avatar{width:3.5em;aspect-ratio:1;border-radius:50%;flex:none}
    .deck{aspect-ratio:31/27;overflow:auto;background:linear-gradient(${deckColor},${screenColors.base});padding:0 2.9cqw 3cqw;scrollbar-width:thin;scrollbar-color:${screenColors.scroll} transparent}
    .deck>*+*{margin-top:.8em}
    .deck:focus-visible{outline:2px solid ${screenColors.mint};outline-offset:2px}
    .sample-nav{justify-content:space-around;gap:.35em;padding-top:.4em;font-weight:600;flex-wrap:wrap}
    .sample-nav b{border-bottom:2px solid}
    .sample-nav i{background:${screenColors.blue};color:${screenColors.base};font:600 1.45em/1.5 system-ui;text-align:center;width:1.5em;border-radius:50%}
    .tags,.controls{gap:.42em;font-size:.9em}
    .tags{overflow-x:auto;scrollbar-width:thin;scrollbar-color:${screenColors.scroll} transparent}
    .tags:empty{display:none}
    .tags span{white-space:nowrap;padding:.6em .65em;background:${screenColors.panel};border-radius:.7em}
    .controls{flex-wrap:wrap}
    .controls>*{padding:.8em;background:${screenColors.raised};color:${screenColors.ink};font-weight:600;border-radius:.7em}
    .deck .controls a{color:${screenColors.link};text-decoration:none}
    .tiles a{color:${screenColors.ink};text-decoration:none}
    .edition,.tiles a span{font-size:.88em;color:${screenColors.soft}}
    .collection{margin-top:1.05em}
    .collection>b{font-size:1.2em}
    .tiles{display:flex;gap:2.5cqw;overflow-x:auto;scrollbar-width:thin;scrollbar-color:${screenColors.scroll} transparent;padding:4px;margin:3px -4px 0}
    .tiles a{display:block;flex:0 0 41cqw;min-width:0;border-radius:.85em}
    .tiles a b,.tiles a>span{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .tiles strong{text-transform:uppercase;font-size:.82em;letter-spacing:.08em;color:${screenColors.gold}}
    .tile{aspect-ratio:16/9;border-radius:.85em;margin-bottom:.45em}
    .deck a:hover,.deck a:focus-visible{color:${screenColors.mint};text-decoration:underline}
    .deck a:focus-visible{outline:2px solid ${screenColors.mint};outline-offset:-2px}
    .tiles a:focus-visible{outline-offset:2px}
    .hint{font-size:var(--fs-read);color:var(--muted);margin:12px 0 20px}
    .assets{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr));gap:16px;padding-block:16px;border-block:1px solid var(--line)}
    .asset{gap:12px;min-width:0}
    .asset>div{min-width:0}
    .asset b,.asset small{display:block}
    .asset small{color:var(--muted);font-size:var(--fs-small)}
    .theme i{display:inline-block;width:.9em;height:.9em;margin-right:6px;vertical-align:middle;border:1px solid var(--line);border-radius:25%}
    .sample{width:68px;height:58px;flex:none;background-size:contain}
    nav{flex-wrap:wrap;gap:var(--sp-4)}
    main article .stamp{white-space:normal;height:auto;min-height:20px;max-width:100%}
    @media(max-width:850px){
      .dual{grid-template-columns:minmax(0,1fr)}
      .deck{aspect-ratio:auto;max-height:none;padding:0 14px 18px}
      .sample-nav{max-width:475px;margin:auto}
      .tiles a{flex-basis:min(calc((100% - 2.5cqw)/2),225px)}
      .tags{flex-wrap:wrap;overflow:visible}
      .tags span{white-space:normal}
      .stage .byline{font-size:clamp(.67rem,2.7cqw,.85rem);background:linear-gradient(transparent,${screenColors.base} 100%)}
      .sample{width:84px}
    }
    .shelf{display:grid;grid-template-columns:repeat(${script ? 'auto-fill' : 'auto-fit'},minmax(min(100%,300px),1fr));gap:var(--sp-5)}
    article{min-width:0;border:1px solid var(--line);border-radius:var(--r-lg);overflow:hidden;background:var(--surface-1)}
    article:target{outline:3px solid var(--focus)}
    .cover{display:block;width:100%;aspect-ratio:16/9;background-size:contain;background-color:var(--stage)}
    article>div{padding:var(--sp-4)}
    article h3{font-size:var(--fs-head);margin-top:var(--sp-2)}
    article small{color:var(--accent-text);font-weight:700;text-transform:uppercase;letter-spacing:.06em}
    article p{color:var(--muted)}
    summary{cursor:pointer;color:var(--link);padding-block:var(--sp-2);font-weight:600}
    summary:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
    .asset-credits{margin-top:var(--sp-3);border-top:1px solid var(--line)}
    .asset-credits div{padding:var(--sp-3);border-radius:var(--r-md);background:var(--surface-2);margin-bottom:var(--sp-2)}
    .asset-credits p{font-size:var(--fs-ui)}
    </style>`;
  const body = profile + '<h2 id="releases">Releases</h2>' + search + '<div class="shelf">' + cards + '</div>' + recommendations +
    (script && '<script>' + script + '</script>');
  writeNew(output, htmlPage({ title: feed.title, where: 'Offline feed preview', width: 1120, head, body }));
}

const REGISTRY = 'https://pixel-river-feeds-staging.pixelriver-mobile.workers.dev/v1/feeds';

/** Only this explicit operation contacts the staging registry, never the feed host. */
export async function registerFeed(address: string, submit = false, request: typeof fetch = fetch) {
  const url = riverFeedUrl(address);
  try { riverFeedUrl(new URL('pixelriver-verification-' + 'a'.repeat(36) + '.txt', url).href); }
  catch { throw Error('Use a shorter feed directory to leave room for the ownership proof file.'); }
  const { hostname } = new URL(url);
  if (findKeyShapes(url).length) throw Error('Remove possible credentials from the feed URL.');
  if (/^pixel-river-(?:feeds|palette)-staging\.pixelriver-mobile\.workers\.dev$/.test(hostname)) {
    throw Error('This host is reserved for built-in feeds. Register a feed at an HTTPS address you control.');
  }
  if (submit !== true) return { status: 'dry-run' as const, url, endpoint: REGISTRY };
  const response = await request(REGISTRY, { method: 'POST', body: JSON.stringify({ url }), headers: { 'Content-Type': 'application/json' },
    redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(40_000) });
  if (![200, 202].includes(response.status) || !response.body) {
    await response.body?.cancel();
    throw Error('Registry submission failed with HTTP ' + response.status);
  }
  const data: Buffer[] = [];
  let length = 0;
  for await (const part of response.body) {
    if ((length += part.length) > 16384) throw Error('Oversized registry response');
    data.push(Buffer.from(part));
  }
  const raw = riverRecord(parseRiverJson(Buffer.concat(data)));
  if (response.status === 200) {
    if (raw.status !== 'listed') throw Error('Unexpected registry response');
    return { status: 'listed' as const, url, endpoint: REGISTRY };
  }
  const id = riverText(raw.id, 64);
  const info = riverRecord(raw.verification);
  const token = riverText(info.token, 100), expiresAt = riverText(info.expiresAt, 64);
  if (raw.status !== 'pending' || !/^[a-f0-9-]{36}$/.test(id) || !/^[0-9a-zA-Z_-]+$/.test(token) ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(expiresAt) || !(Date.parse(expiresAt) > Date.now()) ||
      info.url !== new URL('pixelriver-verification-' + id + '.txt', url).href) {
    throw Error('Invalid registry verification challenge');
  }
  return { status: 'pending' as const, id, verification: { url: info.url, token, expiresAt } };
}
