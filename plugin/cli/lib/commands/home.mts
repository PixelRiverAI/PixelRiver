// `pixelriver home`: this game's Home page for the owner (../home-page.mts): what waits on them, the game now and what
// happened so far.
//   pixelriver home [--no-browser] [--new-link]   start Home when it does not run, open it in the browser, and print
//                                                 the link line for the owner
//   pixelriver home stop                          stop this game's Home page
// Which link is printed is decided in ../home-link.mts: the plain address while a tab is open, else a tokened link
// from a new server.
import { isoDateTime } from '../dates.mts';
import { HOME_KIND, ensureHome, homeAlive, homePageName, ownerLink } from '../home-link.mts';
import { CliError, usage } from '../output.mts';
import { nearestProjectRoot } from '../project.mts';
import { pixelriverHome } from '../services/home.mts';
import { readTicketResult, ticketFile, updateTicket } from '../services/pages.mts';
import type { CommandContext } from './index.mts';

/** Flags that never take a value (registered in commands/index.mts). */
export const HOME_BOOLEANS = Object.freeze(['browser', 'new-link']);

/** The project the command is about: refused outside one. */
function requireProject(cwd: string) {
  const root = nearestProjectRoot(cwd);
  if (!root) throw new CliError('this is not a PixelRiver project (no pixelriver/project.json)', 1, { error: { code: 'not-a-project', fix: 'run it inside the game project (pixelriver init creates pixelriver/project.json)' } });
  return root;
}

/** The bold link line that ends the agent's message: `**[Open Home](<url>)**`. */
export const homeLinkLine = (url: string, label = 'Open Home') => `**[${label}](${url})**`;

/** `pixelriver home [--no-browser] [--new-link]`. */
async function open(ctx: Parameters<typeof run>[0]) {
  if (ctx.argv.length) usage('pixelriver home takes no arguments (pixelriver home stop stops the page; --no-browser opens no browser; --new-link replaces a running Home)');
  const root = requireProject(ctx.cwd);
  const env = ctx.env ?? process.env;
  const home = pixelriverHome(env);
  const deps = ctx.deps ?? {};
  const browser = ctx.flags.browser !== false;
  const link = ctx.flags['new-link'] === true
    ? await (deps.ensureHome ?? ensureHome)(root, { home, env, browser, fresh: true, deps })
    : await (deps.ownerLink ?? ownerLink)(root, { to: '/', home, env, browser, deps });
  const how = !link.tokened
    ? 'Home is open in a tab: this link shows it there'
    : link.opened
      ? 'Home started and opened in the default browser'
      : browser
        ? 'Home started; the default browser did not open it here: give the owner the link'
        : 'Home started; no browser was opened: give the owner the link';
  const line = homeLinkLine(link.url);
  const text = [
    `home page: ${how}`,
    'It shows what waits on the owner, the game now and what happened so far. It stays up while a tab or a PixelRiver command uses it (8 hours idle at most); after that, run pixelriver home again.',
    'link line (the last line of your message, alone, bold):',
    line,
  ].join('\n');
  return { data: { url: link.url, tokened: link.tokened, opened: link.opened, linkLine: line }, text };
}

/** `pixelriver home stop`. */
async function stop(ctx: Parameters<typeof run>[0]) {
  if (ctx.argv.length) usage('pixelriver home stop takes no arguments');
  const root = requireProject(ctx.cwd);
  const home = pixelriverHome(ctx.env ?? process.env);
  const name = homePageName(root);
  const read = readTicketResult(home, HOME_KIND, name);
  const t = read.ticket;
  let stopped = false;
  if (t && t.state === 'pending') {
    const alive = await ((ctx.deps ?? {}).homeAlive ?? homeAlive)(home, root);
    // the page server sees a ticket that is no longer pending at its next poll, and ends
    // a ticket file PixelRiver wrote: the check above does not prove its id is a string
    stopped = updateTicket(ticketFile(home, HOME_KIND, name), t.id as string, { state: 'done', finishedAt: isoDateTime(), result: { stopped: 'agent' } }, { ifPending: true }) && alive.running;
  }
  return { data: { stopped }, text: stopped ? 'home page: stopping (an open tab says so within a few seconds); pixelriver home starts it again' : 'home page: it was not running' };
}

/** @param ctx */
export async function run(ctx: CommandContext & { env?: Record<string, string | undefined>; deps?: Record<string, any> }) {
  if (ctx.argv[0] === 'stop') return stop({ ...ctx, argv: ctx.argv.slice(1) });
  return open(ctx);
}
