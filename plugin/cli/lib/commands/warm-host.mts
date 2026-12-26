// `pixelriver _warm-host` (hidden): be a game's warm browser (../warm-host.mts) until nothing needs it. `pixelriver look` and
// `pixelriver playtest step` start it detached with no stdio of theirs; what it says goes to .pixelriver/warm/host.log.
import { runWarmHost, warmLog } from '../warm-host.mts';
import type { CommandContext, CommandResult } from './index.mts';

export async function run(ctx: CommandContext & { env?: Record<string, string | undefined> }): Promise<CommandResult> {
  const log = warmLog(ctx.cwd);
  const words = (err: unknown) => String(err instanceof Error ? err.stack : err);
  // the browser's pipe closes with this process, so a host that breaks leaves none behind
  process.on('uncaughtException', (err) => {
    log(`stopped by an error: ${words(err)}`);
    process.exit(1);
  });
  // a page call that ends with its page (a session closed under it): logged, and the other sessions play on
  process.on('unhandledRejection', (err) => log(`a page call failed with nobody waiting for it: ${words(err)}`));
  const outcome = await runWarmHost(ctx.cwd, { env: ctx.env ?? process.env, log });
  // whatever still holds the process open (a socket of a page that hangs) does not keep it for good
  setTimeout(() => process.exit(0), 5000).unref();
  return { data: { outcome }, silent: true };
}
