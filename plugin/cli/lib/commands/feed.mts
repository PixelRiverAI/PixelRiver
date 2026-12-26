import { basename, resolve } from 'node:path';
import { checkRiverPublication, packRiver, readRiver, readRiverFile, saveRiverCopy } from '../river-archive.mts';
import { argWord, CliError, count, escapeLine, usage } from '../output.mts';
import { editorReport, reportLines } from '../river-report.mts';
import type { Pack } from '../river-feed.mts';
import type { CommandContext } from './index.mts';
import type { EditorReport } from '../river-report.mts';
import type { SourceOptions, SourceReport } from '../river-source.mts';

export async function run(ctx: CommandContext) {
  try { return await feed(ctx); }
  catch (error) {
    if (!(error instanceof Error) || error instanceof CliError) throw error;
    throw new CliError(error.message, 1, { error: { code: 'feed-failed' } });
  }
}

async function feed({ argv, flags, cwd }: CommandContext) {
  const [action, first, second, ...rest] = argv;
  let source: SourceOptions | undefined;
  if (flags.source !== undefined || flags.url !== undefined || flags.modules !== undefined) {
    if (action !== 'add' || !second || !/\.river$/i.test(second) ||
        typeof flags.source !== 'string' || !flags.source || typeof flags.url !== 'string' ||
        (flags.modules !== undefined && typeof flags.modules !== 'string'))
      usage('Use feed add <feed.json> <game.river> --source <project> --url <https-feed-url> [--modules scenery,music].');
    source = { project: resolve(cwd, flags.source), url: flags.url, modules: flags.modules };
  }
  if (action === 'status') {
    if (argv.length !== 1) usage('Use pixelriver feed status with no folder or file.');
    const { handheldStatus } = await import('../river-sdk.mts');
    const data = handheldStatus();
    return { data, text: [
      'PixelRiver ' + data.version + ' · Handheld player v' + data.sdkVersion + ' · ' + data.fingerprint.slice(0, 16),
      'Active CLI  ' + data.cli,
      'Start a game with pixelriver feed start, or see pixelriver guide handheld.',
      'Unexpected copy? Update the plugin in your host, start a new session and compare this path and fingerprint.',
    ].join('\n') };
  }
  if (!first || rest.length || !!second !== ['pack','add','preview'].includes(action))
    usage('See pixelriver feed --help for the arguments to each form.');
  if (action === 'register') {
    const { registerFeed } = await import('../river-feed.mts');
    const data = await registerFeed(first, flags.submit === true);
    return { data, text: data.status === 'pending'
      ? ['Pending review · ' + data.id, 'With permission, publish one plain text file beside the feed before ' + data.verification.expiresAt,
        'File URL  ' + data.verification.url, 'Contents  ' + data.verification.token,
        'Check the exact URL returns the token without a redirect. Listing requires curator approval.'].join('\n')
      : data.status === 'listed' ? 'Already listed · ' + data.url + '\nFind the creator by name or tag in Feeds and choose Follow.'
      : 'Dry run · No network requests. With --submit, the CLI sends ' + data.url + ' to ' + data.endpoint + ' for review.' };
  }
  const file = resolve(cwd, first);
  const other = second && resolve(cwd, second);
  if (action === 'pack' || action === 'verify' && /\.river$/i.test(file)) {
    const bytes = action === 'pack' ? packRiver(file) : null;
    const archive = bytes ? readRiver(bytes) : readRiverFile(file);
    if (!bytes) checkRiverPublication(archive);
    if (bytes) saveRiverCopy(other, bytes);
    const { id, title, version, kind, remix, lineage } = archive.release;
    const path = bytes ? other : file;
    // The release is whole by now. No fault of the report may say otherwise.
    let editor: EditorReport | null = null, report = ['In the editor · No list this time. The release itself is fine.'];
    try {
      editor = editorReport(archive);
      report = reportLines(editor);
    } catch { /* The line above stays. */ }
    const data = { path, id, title, version, kind, remix, lineage, objects: archive.objects.length,
      sha256: archive.sha256, bytes: archive.bytes, editor };
    const receipt = (bytes ? 'Packed ' : 'Verified ') + path + ' (' + data.bytes + ' bytes)\nSHA-256 ' + data.sha256;
    if (bytes) return { data, text: [receipt, '', ...report, '',
      'Check the saved file with pixelriver feed verify <file.river>.'].join('\n') };
    return { data, text: [receipt, '', ...report, '',
      'Private play · Copy ' + basename(path) + ' to Downloads on Android. In Pixel River choose Library → Open file → ' + basename(path) + ' → Play.',
      'On Android a standalone file is play-only. No hosting or account required.',
      remix ? 'Remix · Both this release and its feed must allow editing. Follow the authorized HTTPS feed via Feeds → Add feed → Follow.'
        : 'Remixing is off for this release, including through a feed.',
      remix ? 'Desktop · To update your own edition, run pixelriver editor open ' + argWord(first) + ' --own.\n' +
        'For a remix, open with --feed <matching-feed.json> --url <https-feed-url>.'
        : 'Desktop · Even --own cannot edit this file. Keep your project or a separate editable copy.',
    ].join('\n') };
  }
  if (action === 'start' || action === 'init') {
    const { id, title } = flags;
    if (typeof id !== 'string' || typeof title !== 'string') usage('Supply --id <slug> and --title <name>.');
    if (action === 'start') {
      const { startHandheld } = await import('../river-sdk.mts');
      const data = startHandheld(file, { id, title, kit: flags.kit === true, remix: flags.remix === true });
      return { data, text: 'Created ' + file + '\nIn the new folder run npm install, then npm run build and pixelriver feed pack dist ' + data.id + '.river' };
    }
    const { createFeed } = await import('../river-feed.mts');
    const data = createFeed(file, id, title);
    return { data, text: 'Created ' + file + '\nRun pixelriver feed add with this file and a release. See pixelriver guide handheld for the creator profile JSON and release updates.' };
  }
  const { verifyFeed, addAssetPack, addRelease, previewFeed, artGroups, packGroup, packGroups } = await import('../river-feed.mts');
  if (action === 'preview') {
    previewFeed(file, other);
    return { data: { path: other }, text: 'Open ' + other + ' for an offline preview.' };
  }
  if (action !== 'add' && action !== 'verify') usage('Unknown feed command. See pixelriver feed --help.');
  const sourceChecks: SourceReport[] = [], added: Pack[] = [];
  const data = action === 'verify' ? verifyFeed(file, sourceChecks)
    : /\.river$/i.test(other) ? addRelease(file, other, source, sourceChecks) : addAssetPack(file, other, added);
  const text = (action === 'verify' ? 'Verified ' : 'Updated ') + file + ' (' + count(data.items.length, 'item') + ')';
  const lines = [text];
  const packs = action === 'verify' ? packGroups(data) : added.map(packGroup);
  const loose = packs.filter(pack => !pack.group);
  for (const pack of added) {
    const { id, title, version, assets } = pack;
    const names = assets.slice(0, 5).map(asset => asset.id).join(', ');
    const allowed = assets.filter(asset => asset.redistribute).length;
    lines.push('Added ' + escapeLine(title) + ' v' + version + ' · ' + count(assets.length, 'asset') + ' · ' + allowed + ' redistributable',
      'Asset IDs  ' + names + (assets.length > 5 ? ' and ' + (assets.length - 5) + ' more' : ''),
      'Preview offline with pixelriver feed preview ' + argWord(first) + ' ' + id + '-' + version + '.html');
  }
  const named = artGroups.flatMap(group => {
    const ids = packs.filter(pack => pack.group === group).map(pack => pack.id);
    return ids.length ? [group + ' (' + ids.join(', ') + ')'] : [];
  });
  if (named.length) lines.push('Asset packs  ' + named.join(', '));
  for (const pack of loose) lines.push(pack.id + ' · No group. Put "' + pack.suggestion + '" first in its tags and add it again as a higher version.');
  if (loose.length) lines.push('The first tag of a pack is its place in the app: ' + artGroups.join(', ') + '.');
  for (const row of sourceChecks) {
    if (row.status === 'unchecked-link') lines.push(row.id + ' · External source link · Contents unchecked offline.');
    else lines.push(row.id + ' · Checked local source ' + row.file + ' (' + row.bytes + ' bytes). Hosting unchecked.',
      'SHA-256 ' + row.sha256, 'Files  ' + row.files.join(', '));
  }
  if (source) lines.push('Review each source file and its license before hosting. Anyone with the URL could download it.');
  if (action === 'verify') lines.push('After hosting, enter the HTTPS feed URL in Feeds → Add feed → Follow. Registry listing is optional.');
  return { data: { ...data, ...(sourceChecks.length && { sourceChecks }), ...(packs.length && { packs }) }, text: lines.join('\n') };
}
