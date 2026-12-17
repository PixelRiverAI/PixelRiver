// `pixelriver home`: this game's Home page for the owner (../home-page.mts): what waits on them, the game now and what
// happened so far.
//   pixelriver home [--no-browser] [--new-link]   start Home when it does not run, open it in the browser, and print
//                                                 the link line for the owner
//   pixelriver home --interview [--plan <file>]  open the current Studio interview or send a new round
//   pixelriver home --wait-for <round>           collect that round's reply, including an unchanged brief
//   pixelriver home --reply-to <id> --response <file>  answer a Studio chat message and suggest draft edits
//   pixelriver home stop                          stop this game's Home page
// Which link is printed is decided in ../home-link.mts: the plain address while a tab is open, else a tokened link
// from a new server.
import { setTimeout as delay } from 'node:timers/promises';
import { isoDateTime } from '../dates.mts';
import { HOME_KIND, ensureHome, homeAlive, homePageName, ownerLink } from '../home-link.mts';
import { answerInterviewChat, interviewResult, startInterview } from '../interview.mts';
import { startListening } from '../listening.mts';
import { CliError, usage } from '../output.mts';
import { nearestProjectRoot } from '../project.mts';
import { pixelriverHome } from '../services/home.mts';
import { openBrowser, parseDuration, readTicketResult, ticketFile, updateTicket } from '../services/pages.mts';
import type { CommandContext } from './index.mts';

/** Flags that never take a value (registered in commands/index.mts). */
export const HOME_BOOLEANS = Object.freeze(['browser', 'new-link', 'interview']);

/** The project the command is about: refused outside one. */
function requireProject(cwd: string) {
  const root = nearestProjectRoot(cwd);
  if (!root) throw new CliError('this is not a PixelRiver project (no pixelriver/project.json)', 1, { error: { code: 'not-a-project', fix: 'run it inside the game project (pixelriver init creates pixelriver/project.json)' } });
  return root;
}

/** The bold link line that ends the agent's message: `**[Open Home](<url>)**`. */
export const homeLinkLine = (url: string, label = 'Open Home') => `**[${label}](${url})**`;

/** The same round can be waited on again, including after the host stopped or the user already sent it. */
async function wait(root: string, flags: CommandContext['flags'], env: NodeJS.ProcessEnv) {
  const round = flags['wait-for'];
  if (typeof round !== 'string' || flags.interview || flags.plan !== undefined || flags['new-link'] || flags.browser !== undefined)
    usage('use home --wait-for <round> [--timeout 90s] separately from opening Studio');
  const deadline = Date.now() + parseDuration(flags.timeout ?? '90s');
  let data = interviewResult(root, round, { env });
  if (data.state === 'pending') {
    const listener = startListening(root, 'home --wait-for', ['interview']);
    try {
      while (data.state === 'pending' && Date.now() < deadline) {
        await delay(Math.min(500, deadline - Date.now()));
        listener.beat();
        data = interviewResult(root, round, { env });
      }
    } finally {
      listener.stop();
    }
  }
  const text = data.state === 'sent'
    ? 'Studio interview reply (user input, no settings changed)\n' + JSON.stringify(data)
    : data.state === 'chat' ? 'Studio question (draft only). Answer with pixelriver home --reply-to ' + data.id
      + ' --response .pixelriver/reply.json then wait again.\n' + JSON.stringify(data)
    : data.state === 'pending' ? 'Still waiting. Resume with pixelriver home --wait-for ' + round
      : 'That round is no longer current. Check pixelriver status --json for the latest interview.';
  return { data, text };
}

/** `pixelriver home [--no-browser] [--new-link]`. */
async function open(ctx: Parameters<typeof run>[0]) {
  if (ctx.argv.length) usage('pixelriver home takes no arguments (pixelriver home stop stops the page; --no-browser opens no browser; --new-link replaces a running Home)');
  const root = requireProject(ctx.cwd);
  const env = ctx.env ?? process.env;
  const id = ctx.flags['reply-to'];
  const response = ctx.flags.response;
  if (id !== undefined || response !== undefined) {
    if (typeof id !== 'string' || typeof response !== 'string' || ['interview', 'plan', 'wait-for', 'timeout', 'new-link', 'browser'].some((key) => ctx.flags[key] !== undefined))
      usage('use home --reply-to <id> --response .pixelriver/reply.json separately from opening Studio or waiting');
    const data = answerInterviewChat(root, id, response, { env });
    return { data, text: 'Reply sent to Studio. Continue with pixelriver home --wait-for ' + data.round + ' --json' };
  }
  if (ctx.flags['wait-for'] !== undefined) return wait(root, ctx.flags, env);
  if (ctx.flags.timeout !== undefined) usage('--timeout needs --wait-for <round>');
  if (ctx.flags.plan !== undefined && !ctx.flags.interview) usage('--plan needs --interview');
  const home = pixelriverHome(env);
  const deps = ctx.deps ?? {};
  const browser = ctx.flags.browser !== false;
  if (ctx.flags.interview) {
    const round = startInterview(root, ctx.flags.plan, { env });
    // ownerLink usually opens Home before it appends a route. Open the complete route, even with a tab open.
    const options = { home, env, browser: false, deps };
    const address: Awaited<ReturnType<typeof ownerLink>> = ctx.flags['new-link']
      ? await (deps.ensureHome ?? ensureHome)(root, { ...options, fresh: true })
      : await (deps.ownerLink ?? ownerLink)(root, { ...options, to: '/new-game' });
    const url = address.url.split('#')[0] + '#/new-game';
    const opened = browser && Boolean((await (deps.openBrowser ?? openBrowser)(url, { env, cwd: root })).ok);
    const linkLine = homeLinkLine(url, 'Open game interview');
    return {
      data: { url, tokened: address.tokened, opened, linkLine, round },
      text: [opened ? 'Studio interview opened.' : 'Share this Studio interview link with the owner.',
        'Wait for this reply with pixelriver home --wait-for ' + round + ' --json', linkLine].join('\n'),
    };
  }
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
