// `pixelriver init [--mode new|existing] [--title T] [--engine E] [--force] [--nested]`
// Inside a PixelRiver project's subfolder it refuses (a second project there would split the wiki and the hooks), unless
// --nested says a separate project in that folder is what the user wants. Like detect, it names the PixelRiver copy that
// ran it (`cli`).
import path from 'node:path';
import { init, nextSteps } from '../init.mts';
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
  return { data: { ...result, cli }, text: formatInit(result, cli) };
}

function formatInit(r: ReturnType<typeof init>, cli: ReturnType<typeof cliCopy>) {
  const p = r.projectJson;
  const updated = r.updated ?? [];
  const lines = [
    `PixelRiver project ${p.title == null ? '-' : `"${p.title}"`} (mode: ${p.mode ?? '-'}, engine: ${p.engine ?? '-'}, platform: ${p.platform ?? '-'})`,
    cliCopyLine(cli),
    `created ${count(r.created.length, 'file')}${r.created.length ? ':' : ''}`,
    ...r.created.map((f) => `  + ${f}`),
    ...(updated.length ? [`updated ${count(updated.length, 'existing file')}:`, ...updated.map((f) => `  ~ ${f}`)] : []),
    `kept ${count(r.skipped.length, 'existing file')} unchanged`,
    `agents block: ${r.agentDocs.length ? r.agentDocs.join(', ') : 'none (see the notes)'}`,
  ];
  // the licence note, once per project (pixelriver/project.json `license` records it)
  if (r.license) lines.push(...r.license.map((l, i) => (i === 0 ? `license: ${l}` : `  ${l}`)));
  for (const n of r.notes) lines.push(`note: ${n}`);
  // what the agent that ran init does next, as a numbered list
  lines.push(...nextSteps(r));
  return lines.join('\n');
}
