// `pixelriver _page-server <kind> <name> --ticket <id> [--timeout <dur>] [kind options]` (hidden): serve one local
// page until it is submitted, times out or is superseded. `startDetachedPage` (services/pages.mts) runs it
// as a detached child; it knows no page kind itself and dispatches through the page-kind registry.
// The page token arrives on stdin (one line): it is never in argv (which other processes can list) or on disk
// (the ticket holds only its hash).
import { CliError, usage } from '../output.mts';
import { pixelriverHome } from '../services/home.mts';
import { DEFAULT_PAGE_TIMEOUT_MS, parseDuration, runPage } from '../services/pages.mts';
import type { CommandContext } from './index.mts';

/**
 * The module that registers each page kind with `registerPageKind` when loaded, under the name it registers: a page
 * server loads only its own kind's module (a key page never loads the playtest window). A new kind adds its module here.
 */
export const PAGE_KIND_LOADERS = Object.freeze({
  key: () => import('./keys.mts'),
  approve: () => import('../services/extend.mts'),
  play: () => import('../play-page.mts'),
  scene: () => import('../scene-page.mts'),
  home: () => import('../home-page.mts'),
});
/** Every kind's loader (tests load them all). */
export const PAGE_KIND_MODULES = Object.freeze(Object.values(PAGE_KIND_LOADERS));

const TOKEN_LINE_RE = /^[0-9a-f]{32}$/;
/** The longest stdin read before the token line must have ended (characters). */
const MAX_TOKEN_CHARS = 256;
const TOKEN_WAIT_MS = 10_000;

/**
 * The page token from `stream`: its first line, at most 256 characters, within 10 s.
 */
export function readPageToken(stream: NodeJS.ReadableStream, { timeoutMs = TOKEN_WAIT_MS } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    let text = '';
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      stream.off?.('data', onData);
      stream.off?.('end', onEnd);
      stream.pause?.();
      fn();
    };
    const bad = () => new CliError('the page server needs its page token on stdin (one line)', 2, { error: { code: 'page-token-missing', fix: 'start the page with the command that opens it (pixelriver keys add, services approve, play, scene page or home), which runs this one' } });
    const onData = (chunk: unknown) => {
      text += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      const nl = text.indexOf('\n');
      if (nl !== -1) {
        const line = text.slice(0, nl).replace(/\r$/, '');
        return finish(() => (TOKEN_LINE_RE.test(line) ? resolve(line) : reject(bad())));
      }
      if (text.length > MAX_TOKEN_CHARS) finish(() => reject(bad()));
    };
    const onEnd = () => finish(() => (TOKEN_LINE_RE.test(text.trim()) ? resolve(text.trim()) : reject(bad())));
    const timer = setTimeout(() => finish(() => reject(bad())), timeoutMs);
    stream.on('data', onData);
    stream.once('end', onEnd);
  });
}

/** @param ctx */
export async function run(ctx: CommandContext & { env?: Record<string, string | undefined>; stdin?: NodeJS.ReadableStream }) {
  const [kind, name, ...extra] = ctx.argv;
  if (!kind || !name || extra.length > 0) usage('pixelriver _page-server <kind> <name> --ticket <id> [--timeout <dur>]');
  if (typeof ctx.flags.ticket !== 'string' || !ctx.flags.ticket) usage('_page-server needs --ticket <id>');
  const token = await readPageToken(ctx.stdin ?? process.stdin);
  // an unknown kind loads nothing, and runPage reports it
  if (Object.hasOwn(PAGE_KIND_LOADERS, kind)) await PAGE_KIND_LOADERS[kind as keyof typeof PAGE_KIND_LOADERS]();
  const env = ctx.env ?? process.env;
  const timeoutMs = ctx.flags.timeout === undefined ? DEFAULT_PAGE_TIMEOUT_MS : parseDuration(String(ctx.flags.timeout));
  const page = await runPage({ home: pixelriverHome(env), kind, name, ticketId: ctx.flags.ticket, token, flags: ctx.flags, cwd: ctx.cwd, env, timeoutMs });
  const outcome = await page.done;
  return { data: { kind, name, state: outcome.state }, exitCode: 0 };
}
