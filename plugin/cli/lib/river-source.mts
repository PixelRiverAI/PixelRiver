// An opt-in source snapshot for the handheld builder. No dependency discovery,
// module execution, project traversal, network requests or file extraction.
import { posix } from 'node:path';
import { findKeyShapes } from './key-shapes.mts';
import { NOTICE_FILE } from './credit.mts';
import { readRiverResource, unzipRiver, zipRiver } from './river-archive.mts';
import type { RiverArchive } from './river-archive.mts';
import { parseRiverJson, riverHash, riverPath, riverRecord } from './river-format.mts';
import { sharedHandheld } from './river-sdk.mts';

export type SourceOptions = { project: string; url: string; modules?: string };
export type SourceReport = { id: string; url: string } & (
  { status: 'unchecked-link' } |
  { status: 'local-zip'; file: string; bytes: number; sha256: string; files: string[] }
);

const decoder = new TextDecoder('utf-8', { fatal: true });
const reserved = /(?:^|[\/._-])(?:env|private|secret|secrets|password|credentials|proof|token|metadata|user|account|config)(?:[._-]|$)/i;
const local = /(?:file:\/\/|[a-z]:[\\/](?:users|projects|repos|pixelriver)\b|\/(?:Users|home|tmp)\/)/i;
const privateText = /-----BEGIN [^-\n]*PRIVATE KEY-----|\bBearer\s+\S{12,}|\b(?:sk-|gh[pousr]_|sb_secret_)[\w-]{16,}|\b(?:api[_-]?key|password|access[_-]?token|client[_-]?secret)["']?\s*[:=]\s*["'\x60][^"'\x60\n]{6,}/i;

function sourceName(path: string, directory = false) {
  riverPath(path);
  if (directory ? path === 'src' || path === 'player-sdk' :
    ['README.md', 'index.html', 'game.json'].includes(path) ||
      /^(?:(?:src|player-sdk)\/)?[A-Za-z0-9_-][A-Za-z0-9_.-]*\.ts$/.test(path) && !reserved.test(path)) return;
  throw Error('Use plain .ts modules at the root or directly in src/ and player-sdk/. Exclude settings and private files.');
}

function sourceText(name: string, bytes: Buffer) {
  let text: string;
  try { text = decoder.decode(bytes); } catch { throw Error('Save ' + name + ' as UTF-8 text.'); }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text) || local.test(text) || privateText.test(text) ||
      /\b(?:process|import\.meta)\.env\b|(?:\/\/|\/\*)[#@]\s*sourceMappingURL\s*=/.test(text) || findKeyShapes(text).length) {
    throw Error('Remove possible credentials, local paths, environment access or embedded private data from ' + name + '.');
  }
  return text;
}

function budget(game: RiverArchive) {
  const credits = new Set(game.release.credits.map(c => c.file));
  let remaining = 16_000_000;
  for (const [name, bytes] of game.files) {
    if (name.startsWith('assets/') && name !== game.script && !credits.has(name)) {
      throw Error('Bundle ' + name + ' into the game script or use a credited slot before linking source. ' +
        'Older starters can move CSS and credit art into src/presentation.mts. See pixelriver guide handheld.');
    }
    remaining -= bytes.length;
  }
  if (remaining < 1) throw Error('Keep game and source under 16 MB expanded for the builder.');
  return remaining;
}

function inspectSource(bytes: Buffer, game: RiverArchive) {
  if (bytes.length + game.bytes > 4_000_000) throw Error('Keep game and source together under 4 MB for the builder.');
  const files = unzipRiver(bytes, { name: sourceName, remaining: budget(game) });
  let code = false;
  for (const [name, data] of files) {
    const text = sourceText(name, data);
    if (name.endsWith('.ts') && !name.startsWith('player-sdk/') && text.trim()) code = true;
    if (name === 'game.json') {
      const meta = riverRecord(parseRiverJson(data));
      if (Object.keys(meta).some(k => /^(?:env|metadata|user|projectId|account|credentials|proof|token|prompt|chat|history)$/i.test(k)))
        throw Error('Remove private metadata from game.json.');
      const { id, title, version } = game.release;
      if (meta.id !== id || meta.title !== title || (meta.version !== undefined && meta.version !== version))
        throw Error('Match game.json to this release’s ID, title and version.');
    }
  }
  if (!code) throw Error('Include the game’s TypeScript modules, including main.ts for direct editing.');
  return [...files.keys()].sort();
}

/** Only the reserved source/ directory maps to local files. No local
 * directory or other URL is inferred from an arbitrary external link. */
export function verifySource(root: string, url: string, game: RiverArchive): SourceReport {
  const id = game.release.id;
  const path = new URL(url);
  const file = /\/(source\/[A-Za-z0-9_-][\w.-]*\.zip)$/i.exec(path.pathname)?.[1];
  if (!file || path.search || path.hash) return { id, url, status: 'unchecked-link' };
  let bytes: Buffer;
  try { bytes = readRiverResource(root, file, 4_000_000); }
  catch { throw Error(id + ' needs ' + file + ' beside the feed. Restore the missing or unreadable source ZIP ' +
    '(regular file up to 4 MB), or remove the source link to offer only the playable game.'); }
  try {
    const files = inspectSource(bytes, game);
    return { id, url, status: 'local-zip', file, bytes: bytes.length, sha256: riverHash(bytes), files };
  } catch (error) {
    throw Error('Check ' + file + ' for ' + id + '. ' + (error instanceof Error ? error.message : 'Invalid source ZIP.'));
  }
}

export function packSource(game: RiverArchive, options: SourceOptions) {
  const { id, title, version, remix, license } = game.release;
  if (!remix) throw Error('Source for a private build requires a release with remix permission.');
  const modules = options.modules === undefined ? [] : options.modules.split(',');
  if (modules.length > 100 || new Set(modules).size !== modules.length ||
      modules.some(m => !/^[A-Za-z0-9_-][\w.-]{0,76}$/.test(m) || m.includes('..') ||
        reserved.test(m) || /^(?:main|start|game|objects|presentation)$/i.test(m) || /\.(?:ts|mts)$/i.test(m))) {
    throw Error('Use --modules with distinct extra module names, for example scenery,music. Omit folders and extensions.');
  }
  let left = budget(game);
  const files = new Map<string, Buffer>();
  const read = (file: string) => {
    let bytes: Buffer;
    try { bytes = readRiverResource(options.project, file, Math.min(700_000, left)); }
    catch { throw Error('Check ' + file + ' in the selected starter. Use a regular file under 700 KB within the 16 MB expanded limit.'); }
    left -= bytes.length;
    return sourceText(file, bytes);
  };
  const meta = riverRecord(parseRiverJson(Buffer.from(read('public/river.json'))));
  if (id !== meta.id || version !== meta.version || title !== meta.title || meta.remix !== true)
    throw Error('Choose the matching project. Check public/river.json, rebuild and pack the same authorized release.');
  const put = (name: string, text: string) => {
    sourceName(name);
    files.set(name, Buffer.from(text));
  };
  const module = (name: string) => read('src/' + name + '.mts').replace(
    /(\bfrom\s*|\bimport\s*\(?\s*)(['"])(\.{1,2}\/[\w./-]+)\.mts\2/g,
    (_, prefix: string, quote: string, spec: string) => {
      const target = spec === './game' ? './main' : spec.replace(/^\.\.\/(river-core|studio-core)$/, './$1');
      return prefix + quote + target + quote;
    });
  const main = module('game');
  put('main.ts', main);
  put('objects.ts', module('objects'));
  if (/['"]\.\/presentation['"]/.test(main)) put('presentation.ts', module('presentation'));
  for (const name of modules) put(name + '.ts', module(name));
  for (const stem of sharedHandheld) put('player-sdk/' + posix.basename(stem) + '.ts', module(stem));
  put('start.ts', module('main'));
  for (const [name, data] of files) {
    for (const match of data.toString().matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g)) {
      const spec = match[1];
      if (!/^\.\/(?:player-sdk\/)?[\w.-]+$/.test(spec) || !files.has(posix.join(posix.dirname(name), spec + '.ts')))
        throw Error('Check imports in ' + name + '. Use local .mts modules and list any extras with --modules scenery,music.');
    }
  }
  put('game.json', JSON.stringify({ id, title, version }) + '\n');
  put('index.html', '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + title.replaceAll('&', '&amp;') + '</title><div id="root"></div><script type="module" src="./start.ts"></script>\n');
  put('README.md', '# ' + title + ' · v' + version + '\n\n' + (license ? license + '\n\n' : '') +
    'main.ts defines gameplay. start.ts mounts the game with Vite. See game.json for the release identity.\n\n' + read('src/' + NOTICE_FILE));
  const bytes = zipRiver(files);
  inspectSource(bytes, game);
  return bytes;
}
