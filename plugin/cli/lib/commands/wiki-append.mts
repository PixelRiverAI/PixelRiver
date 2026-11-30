// `pixelriver wiki append <page> --section "<heading>" (--text "<markdown>" | --stdin) [--level <n>] [--after-subsections | --replace]` (../wiki-append.mts):
// loaded by ./wiki.mts.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { CliError, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { findProjectRoot } from '../project.mts';
import { normalizePagePath, projectIfAny, wikiRootFor } from '../wiki.mts';
import { MAX_APPEND_CHARS, appendSectionFile, appendText } from '../wiki-append.mts';
import type { CommandContext } from './index.mts';

const STDIN_MS = 10_000;

/**
 * All of stdin as UTF-8 (at most MAX_APPEND_CHARS characters' worth of bytes, within STDIN_MS). On a timeout or a text
 * too long the stream is let go (paused, its listeners removed, unref'd), so an open stdin does not keep the process alive.
 */
export function readAll(stream: NodeJS.ReadableStream & { unref?(): void }, { timeoutMs = STDIN_MS, maxBytes = MAX_APPEND_CHARS * 4 } = {}) {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const onData = (c: Buffer | string) => {
      size += c.length;
      if (size > maxBytes) fail(new CliError(`--stdin: the text is longer than ${MAX_APPEND_CHARS} characters`, 2));
      else chunks.push(Buffer.from(c));
    };
    const onEnd = () => finish(() => resolve(Buffer.concat(chunks).toString('utf8')));
    const onError = (err: unknown) => finish(() => reject(err));
    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stream.off('data', onData);
      stream.off('end', onEnd);
      stream.off('error', onError);
      settle();
    };
    const fail = (err: unknown) => finish(() => {
      // a late error on the stream must not become an uncaught exception
      stream.on('error', () => {});
      stream.pause?.();
      stream.unref?.();
      reject(err);
    });
    const timer = setTimeout(() => fail(new CliError(`--stdin: nothing ended the input within ${timeoutMs / 1000} s (pipe the text in: cat notes.md | pixelriver wiki append …; PowerShell: Get-Content notes.md | pixelriver wiki append …)`, 2)), timeoutMs);
    stream.on('data', onData);
    stream.on('end', onEnd);
    stream.on('error', onError);
  });
}

/** @param ctx */
export async function runAppend(ctx: CommandContext & { stdin?: NodeJS.ReadableStream }) {
  const f = ctx.flags;
  for (const k of Object.keys(f)) if (!['section', 'text', 'stdin', 'level', 'after-subsections', 'replace', 'json', 'cwd', 'help'].includes(k)) usage(`pixelriver wiki append does not take --${k} (it takes --section, --text, --stdin, --level, --after-subsections, --replace and --json)`);
  const [page, ...extra] = ctx.argv;
  if (!page || extra.length || typeof f.section !== 'string') usage('usage: pixelriver wiki append <page> --section "<heading>" (--text "<markdown>" | --stdin) [--level <1-6>] [--after-subsections | --replace]');
  if (f['after-subsections'] !== undefined && f['after-subsections'] !== true) usage('--after-subsections takes no value');
  if (f.replace !== undefined && f.replace !== true) usage('--replace takes no value');
  if ((typeof f.text === 'string') === (f.stdin === true)) usage('give the text one way: --text "<markdown>" or --stdin (piped in)');
  const level = f.level === undefined ? null : Number(f.level);
  if (level !== null && (!Number.isInteger(level) || level < 1 || level > 6)) usage('--level must be a whole number from 1 to 6');
  const root = findProjectRoot(ctx.cwd);
  const wikiRoot = wikiRootFor(root, projectIfAny(root));
  let rel;
  try {
    // a page path is read from the wiki root, as wiki tick and wiki new read it; when no page is there, a path from the
    // cwd that lands in the wiki works too (docs/wiki/design/feel.md from the project root)
    const abs = path.resolve(ctx.cwd, page);
    const inWiki = toPosix(path.relative(wikiRoot, abs));
    const fromCwd = inWiki && !inWiki.startsWith('../') && !path.isAbsolute(inWiki) ? normalizePagePath(inWiki) : null;
    let fromRoot = null;
    try {
      fromRoot = normalizePagePath(page);
    } catch (err) {
      if (!fromCwd) throw err; // an absolute path into the wiki is only a cwd path
    }
    const exists = (r: string) => existsSync(path.join(wikiRoot, ...r.split('/')));
    rel = fromCwd && (!fromRoot || (!exists(fromRoot) && exists(fromCwd))) ? fromCwd : fromRoot;
  } catch (err) {
    usage(`${(err as Error).message}${/reserved/.test((err as Error).message) ? ' (log.md: pixelriver wiki log)' : ''}`); // as Error: not checked; normalizePagePath throws only Error, the rest is path and existsSync
  }
  const text = f.stdin === true ? await readAll(ctx.stdin ?? process.stdin) : (f.text as string); // the xor check above: without --stdin, --text is a string
  const file = path.join(wikiRoot, ...rel!.split('/')); // rel is null only when fromCwd was falsy and normalizePagePath threw, which the catch rethrew
  const r = appendSectionFile(file, { section: f.section, text, level, afterSubsections: f['after-subsections'] === true, replace: f.replace === true });
  const shown = toPosix(path.relative(root, file));
  return { data: { page: shown, created: r.created, heading: r.heading, where: r.where, before: r.before, replaced: r.replaced, line: r.line, lines: r.lines, eol: r.style.eol === '\r\n' ? 'crlf' : 'lf', bom: r.style.bom, mixed: r.style.mixed }, text: appendText(shown, r) };
}
