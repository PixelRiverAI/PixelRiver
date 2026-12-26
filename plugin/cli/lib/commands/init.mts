// `pixelriver init [--mode new|existing] [--title T] [--engine E] [--force] [--nested] [--files]`
// Inside a PixelRiver project's subfolder it refuses (a second project there would split the wiki and the hooks), unless
// --nested says a separate project in that folder is what the user wants. Like detect, it names the PixelRiver copy that
// ran it (`cli`).
import path from 'node:path';
import { init, nextSteps } from '../init.mts';
import { playtestLines } from '../detect.mts';
import { CliError, count, usage } from '../output.mts';
import { findProjectRoot } from '../project.mts';
import { cliCopy, cliCopyLine } from './detect.mts';
import type { CommandContext } from './index.mts';

/** @param ctx */
export async function run({ flags, cwd, env = process.env }: CommandContext & { env?: Record<string, string | undefined> }) {
  const str = (name: string) => {
    const v = flags[name];
    if (v === undefined || v === false) return undefined;
    if (v === true) usage(`--${name} needs a value`);
    return String(v);
  };
  const mode = str('mode');
  if (mode !== undefined && mode !== 'new' && mode !== 'existing') usage(`--mode must be "new" or "existing" (got "${mode}")`);
  const root = findProjectRoot(cwd);
  if (path.resolve(root) !== path.resolve(cwd) && flags.nested !== true) {
    throw new CliError(`this folder is inside the PixelRiver project at ${root}: run pixelriver there (for example pixelriver status --cwd "${root}"). To start a separate project in this folder anyway, pass --nested.`, 2, {
      error: { code: 'inside-project', root, fix: `use the project at ${root}` },
    });
  }
  const result = init(cwd, { mode, title: str('title'), engine: str('engine'), force: flags.force === true, env });
  const cli = cliCopy();
  return { data: { ...result, cli }, text: formatInit(result, cli, flags.files === true) };
}

function formatInit(r: ReturnType<typeof init>, cli: ReturnType<typeof cliCopy>, files: boolean) {
  const p = r.projectJson;
  const updated = r.updated ?? [];
  const license = r.license ? ['', ...r.license.map((l, i) => i === 0 ? `license: ${l}` : `  ${l}`)] : [];
  const lines = [
    `PixelRiver project ${p.title == null ? '-' : `"${p.title}"`} (mode: ${p.mode ?? '-'}, engine: ${p.engine ?? '-'}, platform: ${p.platform ?? '-'})`,
    `folder: ${r.root}${r.playtest ? '' : ` · ${r.detection.kind} (${r.detection.reason})`}`,
    ...(r.playtest ? ['', ...playtestLines(r.playtest), ''] : []),
    ...r.notes.map((n) => `note: ${n}`),
    ...(r.playtest ? [] : [...license, ...nextSteps(r), '']),
    ...(p.mode === 'existing' ? [`Before setup · scanned ${r.scanned.truncated ? 'at least ' : ''}${count(r.scanned.files, 'file')} in your game folder`] : []),
    `PixelRiver setup · created ${count(r.created.length, 'file')}${r.skipped.length ? ` · kept ${count(r.skipped.length, 'setup file')} unchanged` : ''}${files ? '' : ' · use --files for paths'}`,
    ...(files ? [...r.created.map((f) => `  + ${f}`), ...r.skipped.map((f) => `  = ${f}`)] : []),
    ...(updated.length ? [`updated ${count(updated.length, 'existing file')}:`, ...updated.map((f) => `  ~ ${f}`)] : []),
    `agents block: ${r.agentDocs.length ? r.agentDocs.join(', ') : 'none (see the notes)'}`,
    cliCopyLine(cli),
    ...(r.playtest ? [
      ...license, '',
      `Project notes · ${r.wikiDir}/game.md · optional check with pixelriver wiki lint`,
      ...(r.license ? ['Agent reminder · share the three license lines above in your next reply.'] : []),
    ] : []),
  ];
  return lines.map((line) => line.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')).join('\n');
}
