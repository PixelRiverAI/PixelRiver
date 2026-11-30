// `pixelriver detect [--json]`: run inside a PixelRiver project's subfolder, it reports that project (the nearest folder
// above holding pixelriver/project.json), never the subfolder as a new or existing game of its own.
import path from 'node:path';
import { detect } from '../detect.mts';
import type { DetectResult } from '../detect.mts';
import { fail } from '../output.mts';
import { findProjectRoot } from '../project.mts';
import type { CommandContext } from './index.mts';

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
  const text = formatDetect(result);
  return {
    data: { dir: root, ...(above ? { from: ctx.cwd } : {}), ...result },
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
