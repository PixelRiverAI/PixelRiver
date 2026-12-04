// `pixelriver detect [--json]`: run inside a PixelRiver project's subfolder, it reports that project (the nearest folder
// above holding pixelriver/project.json), never the subfolder as a new or existing game of its own. It also names the
// PixelRiver copy that ran it (`cli`), so a session can see when a bare `pixelriver` runs another copy than its plugin.
import path from 'node:path';
import { detect } from '../detect.mts';
import type { DetectResult } from '../detect.mts';
import { fail } from '../output.mts';
import { PLUGIN_ROOT, getVersion } from '../paths.mts';
import { findProjectRoot } from '../project.mts';
import type { CommandContext } from './index.mts';

/** The PixelRiver copy running this command: its version and plugin folder. */
export function cliCopy() {
  return { version: getVersion(), pluginRoot: PLUGIN_ROOT };
}

/** "cli: pixelriver 0.11.0 from <plugin folder> (the copy that ran this command)". */
export function cliCopyLine(cli: ReturnType<typeof cliCopy>) {
  return `cli: pixelriver ${cli.version} from ${cli.pluginRoot} (the copy that ran this command)`;
}

/** @param ctx */
export async function run(ctx: CommandContext) {
  const root = findProjectRoot(ctx.cwd);
  const above = path.resolve(root) !== path.resolve(ctx.cwd);
  let result;
  try {
    result = detect(root);
  } catch (err) {
    fail((err as Error).message, 1); // as Error: not checked; detect throws Error (a missing root or one that is not a folder) and Node's own fs errors
  }
  const cli = cliCopy();
  const text = `${formatDetect(result)}\n${cliCopyLine(cli)}`;
  return {
    data: { dir: root, ...(above ? { from: ctx.cwd } : {}), ...result, cli },
    text: above ? `project: ${root} (the PixelRiver project this folder is inside; run pixelriver there)\n${text}` : text,
  };
}

function formatDetect({ kind, reason, signals: s }: DetectResult) {
  const list = (a: string[]) => (a.length ? a.join(', ') : '-');
  const ctxFiles = s.contextFiles.length > 8 ? `${s.contextFiles.slice(0, 8).join(', ')}, …` : list(s.contextFiles);
  return [
    `kind: ${kind}`,
    `reason: ${reason}`,
    `engines: ${list(s.engines)}`,
    `languages: ${list(s.languages)}`,
    `code files: ${s.codeFileCount}`,
    `manifests: ${list(s.manifestFiles)}`,
    `context files (${s.contextFiles.length}${s.truncated ? '+' : ''}): ${ctxFiles}`,
    `git: ${s.hasGit ? 'yes' : 'no'}`,
    `agent docs: ${list(s.agentDocs)}`,
  ].join('\n');
}
