// An explicit player v1 target. Starting a portable project never inspects an
// existing game's source tree, installs packages or runs a build or dev server.
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BRAND_ROOT, NOTICE_FILE, README_GAME_CODE_LINE, SOURCE_NOTICE_LINE, STARTER_BADGES, noticeText } from './credit.mts';
import { sourceAround } from './init.mts';
import { CliError } from './output.mts';
import { CLI_ROOT, TEMPLATES_ROOT, getVersion, linkOnTheWay, toPosix } from './paths.mts';
import { riverBool, riverHash, riverId, riverText } from './river-format.mts';
import { DEFAULT_GITATTRIBUTES, DEFAULT_GITIGNORE, fillPlaceholders } from './scaffold.mts';

const SDK = ['types', 'index', 'input', 'quality', 'canvas', 'level', 'guide', 'sound', 'clips', 'ways', 'pad', 'placement', 'webgl'];
export const sharedHandheld = ['studio-core', 'river-core', ...SDK.map(name => 'player-sdk/' + name)];
const template = (file: string) => readFileSync(path.join(TEMPLATES_ROOT, 'handheld', file));
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const source = (text: string) => SOURCE_NOTICE_LINE + '\n' + text;

// Local checkouts and a host's cached install can share a version. Compare
// the player sources and tools themselves, independent of path and CRLF.
export function handheldStatus() {
  const tools = ['commands/feed', 'river-sdk', 'river-archive', 'river-format', 'river-feed', 'river-report', 'art-groups',
    'river-source', 'river-editor', 'river-browser', ...sharedHandheld].map(name => 'lib/' + name + '.mts');
  const inputs = ['pixelriver.mjs', ...tools, 'lib/river-editor.page.mjs', 'lib/river-feed.page.mjs',
    ...['main', 'game', 'objects', 'vite.config'].map(name => '../templates/handheld/' + name + '.mts'),
    '../templates/handheld/sky.css', '../templates/handheld/index.html'];
  const parts = inputs.map(name => [name, riverHash(Buffer.from(
    readFileSync(path.join(CLI_ROOT, name), 'utf8').replaceAll('\r\n', '\n')))]);
  return { cli: path.join(CLI_ROOT, 'pixelriver.mjs'), version: getVersion(), sdkVersion: 1,
    fingerprint: riverHash(Buffer.from(JSON.stringify(parts))) };
}

export type HandheldOptions = { id: string; title: string; kit?: boolean; remix?: boolean };

export function startHandheld(folder: string, options: HandheldOptions) {
  const id = riverId(options.id);
  const title = riverText(options.title);
  const kind = options.kit === undefined || !riverBool(options.kit) ? 'game' : 'kit';
  const remix = options.remix === undefined ? false : riverBool(options.remix);
  const root = path.resolve(folder);
  const parent = path.dirname(root);
  const drive = path.parse(root).root;
  if (linkOnTheWay(drive, toPosix(path.relative(drive, root)))) {
    throw new CliError('Choose a new project folder without linked directories.', 2);
  }
  if (!lstatSync(parent, { throwIfNoEntry: false })?.isDirectory()) throw new CliError('Choose an existing parent directory.', 2);
  if (sourceAround(parent)) throw new CliError("Choose a folder outside PixelRiver's own source code.", 2);

  // Read a fixed list from the installed plugin before creating anything. The
  // two Core modules are the same sources the desktop uses for v1 interchange.
  const identity = { id, title, version: 1 };
  const badge = readFileSync(path.join(BRAND_ROOT, STARTER_BADGES.dark)).toString('base64');
  // Keep the unaltered badge and editable style in the bundle. The builder
  // can carry a single script and credited slots, but no loose dependencies.
  const presentation = source("export const badgeURL = 'data:image/png;base64," + badge +
    "';\nexport const styleText = `\n" + template('sky.css').toString() + "`;\n");
  const files = new Map<string, string | Buffer>([
    ['.gitignore', DEFAULT_GITIGNORE + '*.river\n'],
    ['.gitattributes', DEFAULT_GITATTRIBUTES + '*.river binary\n'],
    ['index.html', fillPlaceholders('index.html', template('index.html').toString(), { TITLE: title })],
    ['package.json', fillPlaceholders('package.json', template('package.json').toString(), { SLUG: id })],
    ['tsconfig.json', template('tsconfig.json')],
    ['vite.config.mts', source(template('vite.config.mts').toString())],
    ['public/river.json', json({ schema: 'pixelriver.release/1', ...identity, kind, remix, design: {}, lineage: [], credits: [] })],
    ['public/manifest.json', json({
      schemaVersion: 1, sdkVersion: 1, stateVersion: 1, ...identity,
      entry: 'index.html', objects: 'objects.json', cover: 'cover.webp',
      playHint: 'Tap a star to fetch it. On a controller, walk with the stick and press A to leap. Press B for credits.',
    })],
    ['public/cover.webp', template('cover.webp')],
    ['src/presentation.mts', presentation],
    ['README.md', template('README.md').toString() + '\n' + README_GAME_CODE_LINE + '\n'],
    ['src/' + NOTICE_FILE, noticeText('starter').replace('.ts file', '.mts file').replace('public/pixelriver/' + STARTER_BADGES.dark, 'src/presentation.mts (badgeURL)')],
  ]);
  for (const file of ['main.mts', 'game.mts', 'objects.mts']) files.set('src/' + file, source(template(file).toString()));
  for (const stem of sharedHandheld) {
    const file = stem + '.mts';
    files.set('src/' + file, source(readFileSync(path.join(CLI_ROOT, 'lib', file), 'utf8')));
  }
  try {
    mkdirSync(root);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      throw new CliError('Choose a new project folder. The destination already exists.', 2);
    }
    throw error;
  }
  for (const dir of ['src', 'src/player-sdk', 'public', 'public/assets']) mkdirSync(path.join(root, dir));
  for (const [file, bytes] of files) writeFileSync(path.join(root, file), bytes, { flag: 'wx' });
  return { root, id, title, files: [...files.keys()] };
}
