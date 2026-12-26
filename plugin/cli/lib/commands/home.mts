// `pixelriver home`: this game's Home page for the owner (../home-page.mts): what waits on them, the game now and what
// happened so far.
//   pixelriver home [--no-browser] [--new-link]   start Home when it does not run, open it in the browser, and print
//                                                 the link line for the owner
//   pixelriver home --interview [--plan <file>]  open the current Studio interview or send a new round
//   pixelriver home --wait-for <round>           collect that round's reply, including an unchanged brief
//                                                 (pixelriver turn wait hands it over with all else)
//   pixelriver home --reply-to <id> --response <file>  answer a Studio chat message and suggest draft edits
//   pixelriver home --show <file> [--note "<what it shows>"] [--no-browser]  the link line to one picture of the game
//                                                 in Home (#/picture/<path>), recorded for a Shown row of its So far
//   pixelriver home stop                          stop this game's Home page
// Explicit opens get a link usable in another browser, even if a tab is already open.
import { statSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isoDateTime } from '../dates.mts';
import { HOME_KIND, ensureHome, homeAlive, homePageName, ownerLink } from '../home-link.mts';
import { answerInterviewChat, claimInterview, interviewResult, markInterviewCollected, startInterview } from '../interview.mts';
import { startListening, tabSeen } from '../listening.mts';
import { CliError, usage } from '../output.mts';
import { getVersion, isInsideRel, toPosix } from '../paths.mts';
import { nearestProjectRoot } from '../project.mts';
import { assertHomeOpen, homeClosedFix } from '../services/home-access.mts';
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

/** What a wait prints for what `round` holds (`pixelriver turn wait` prints the same for the round that stands). */
export function interviewText(round: string, data: { state: string; id?: string; why?: string }) {
  return data.state === 'sent'
    ? 'Studio interview reply (user input, no settings changed)\n' + JSON.stringify(data)
    : data.state === 'chat' ? 'Studio question (draft only). Answer with pixelriver home --reply-to ' + data.id
      + ' --response .pixelriver/reply.json then wait again.\n' + JSON.stringify(data)
    : data.state === 'pending' ? 'Still waiting. Resume with pixelriver home --wait-for ' + round
      : 'That round is no longer current. ' + (data.why ? data.why[0].toUpperCase() + data.why.slice(1) + '.' : 'Check pixelriver status --json for the latest interview.');
}

/** The same round can be waited on again, including after the host stopped or the user already sent it. */
async function wait(root: string, flags: CommandContext['flags'], env: NodeJS.ProcessEnv) {
  const round = flags['wait-for'];
  if (typeof round !== 'string' || flags.interview || flags.plan !== undefined || flags['new-link'] || flags.browser !== undefined)
    usage('use home --wait-for <round> [--timeout 90s] separately from opening Studio');
  const since = Date.now();
  const deadline = since + parseDuration(flags.timeout ?? '90s');
  const read = () => {
    const now = interviewResult(root, round, { env });
    // a question another wait that runs beside this one took is with the agent already: this one waits for the next
    return now.state === 'chat' && !claimInterview(root, now.id, since) ? { round, state: 'pending' as const } : now;
  };
  let data = read();
  if (data.state === 'pending') {
    const listener = startListening(root, 'home --wait-for', ['interview']);
    try {
      while (data.state === 'pending' && Date.now() < deadline) {
        await delay(Math.min(500, deadline - Date.now()));
        listener.beat();
        data = read();
      }
    } finally {
      listener.stop();
    }
  }
  if (data.state === 'sent' && !data.collected) {
    // the reply this wait names is always given; one another wait took meanwhile says it was collected
    if (!claimInterview(root, round, since)) data = { ...data, collected: true };
    markInterviewCollected(root, round, { env });
  }
  return { data, text: interviewText(round, data) };
}

/**
 * `pixelriver home --show <file> [--note "<what it shows>"] [--no-browser]`: the link line to one picture of the game (a
 * screenshot, a sheet, a capture) on Home's picture page, for the owner to open in place of the file's path, which a
 * host opens in a file browser. The picture is recorded with its note for a Shown row of Home's So far
 * (./shown-pictures.mts; a record that cannot be written leaves the link as it is). The file is given from the current folder or whole, inside the game, a picture Home serves. With a Home tab
 * open the link is Home's plain address and nothing is written; else Home starts (refused where PixelRiver's folder
 * is closed, as under Codex's sandbox: the gateway's studio_open opens Home, and then this works) and opens the picture
 * in the browser unless --no-browser.
 */
async function show(ctx: Parameters<typeof run>[0], root: string, env: NodeJS.ProcessEnv, home: string) {
  if (ctx.argv.length || ['interview', 'plan', 'wait-for', 'timeout', 'reply-to', 'response', 'new-link'].some((key) => ctx.flags[key] !== undefined))
    usage('use pixelriver home --show <file> [--no-browser] alone: one picture of the game, by its path');
  const file = ctx.flags.show;
  if (typeof file !== 'string' || !file.trim()) usage('pixelriver home --show <file>: the picture to show, such as .pixelriver/playtest/<run>/sheet.png');
  const note = ctx.flags.note;
  if (note !== undefined && typeof note !== 'string') usage('--note "<what it shows>" takes the words of the picture\'s row in Home\'s So far');
  const abs = path.resolve(ctx.cwd, file);
  if (!isInsideRel(path.relative(root, abs)))
    throw new CliError(`${file} is not inside this game's folder (${root})`, 1, { error: { code: 'picture-outside', fix: 'show a picture inside the game folder' } });
  const { gamePictureRel, isPictureName } = await import('../wiki-view.mts');
  if (!isPictureName(abs))
    throw new CliError(`${file} is not a picture Home shows (PNG, JPEG, WebP, GIF or SVG)`, 1, { error: { code: 'not-a-picture', fix: 'show a picture: pixelriver playtest prints the paths of its screenshots and sheet' } });
  let rel: string | null = null;
  let v = 0;
  try {
    const st = statSync(abs);
    rel = st.isFile() ? gamePictureRel(root, toPosix(path.relative(root, abs))) : null;
    v = Math.floor(st.mtimeMs);
  } catch {
    rel = null;
  }
  if (rel === null)
    throw new CliError(`Home has no picture to show at ${file}: no such file, or a link leads it out of the game, or it is larger than Home serves`, 1, { error: { code: 'picture-missing', fix: 'check the path: pixelriver playtest prints the paths of its screenshots and sheet' } });
  const deps = ctx.deps ?? {};
  const alive = await (deps.homeAlive ?? homeAlive)(home, root);
  // with a tab open, ownerLink gives the plain address and writes nothing: the command works where PixelRiver's folder is closed
  if (!(alive.running && alive.version === getVersion() && tabSeen(alive.seenSec === null ? null : alive.seenSec * 1000))) {
    try {
      assertHomeOpen(home, { env, tool: 'studio_open' });
    } catch (err) {
      const fix = homeClosedFix(err);
      if (fix === null || !(err instanceof CliError)) throw err;
      throw new CliError(err.message, 1, { error: { code: 'home-closed', fix: `${fix}. Then run pixelriver home --show ${file} again: with Home open in a tab it writes nothing there` } });
    }
  }
  const browser = ctx.flags.browser !== false;
  const link = await (deps.ownerLink ?? ownerLink)(root, { to: `/picture/${rel}`, home, env, browser, deps });
  const { recordShown } = await import('../shown-pictures.mts');
  const recorded = recordShown(root, { rel, v, note: note ?? null });
  // a parenthesis in a file's name would end the Markdown link early: the page decodes it back
  const url = link.url.replace(/\(/g, '%28').replace(/\)/g, '%29');
  const how = !link.tokened
    ? 'Home is open in a tab: this link shows the picture there'
    : link.opened
      ? 'Home started and showed the picture in the default browser'
      : browser
        ? 'Home started; the default browser did not open it here: give the owner the link'
        : 'Home started; no browser was opened: give the owner the link';
  const line = homeLinkLine(url, `Open ${path.posix.basename(rel).replace(/[[\]]/g, '')} in Home`);
  const text = [
    `picture: ${how}`,
    "It shows the picture on a page of the owner's Home. Give them this link, never the file's path: a file path opens a file browser.",
    'link line (the last line of your message, alone, bold):',
    line,
  ].join('\n');
  return { data: { url, tokened: link.tokened, opened: link.opened, linkLine: line, picture: rel, recorded }, text };
}

/** `pixelriver home [--no-browser] [--new-link]`. */
async function open(ctx: Parameters<typeof run>[0]) {
  if (ctx.flags.show !== undefined) {
    const root = requireProject(ctx.cwd);
    const env = ctx.env ?? process.env;
    return show(ctx, root, env, pixelriverHome(env));
  }
  if (ctx.flags.note !== undefined) usage('--note goes with --show: pixelriver home --show <file> --note "<what it shows>"');
  if (ctx.argv.length) usage('pixelriver home takes no arguments (pixelriver home stop stops the page; --no-browser opens no browser; --new-link replaces a running Home)');
  const root = requireProject(ctx.cwd);
  const env = ctx.env ?? process.env;
  const id = ctx.flags['reply-to'];
  const response = ctx.flags.response;
  const home = pixelriverHome(env);
  if (id !== undefined || response !== undefined) {
    if (typeof id !== 'string' || typeof response !== 'string' || ['interview', 'plan', 'wait-for', 'timeout', 'new-link', 'browser'].some((key) => ctx.flags[key] !== undefined))
      usage('use home --reply-to <id> --response .pixelriver/reply.json separately from opening Studio or waiting');
    assertHomeOpen(home, { env, tool: 'studio_reply' });
    const data = answerInterviewChat(root, id, response, { env });
    return { data, text: 'Reply sent to Studio. Continue with pixelriver turn wait (this round alone: pixelriver home --wait-for ' + data.round + ' --json)' };
  }
  if (ctx.flags['wait-for'] !== undefined) return wait(root, ctx.flags, env);
  if (ctx.flags.timeout !== undefined) usage('--timeout needs --wait-for <round>');
  if (ctx.flags.plan !== undefined && !ctx.flags.interview) usage('--plan needs --interview');
  assertHomeOpen(home, { env, tool: 'studio_open' });
  const deps = ctx.deps ?? {};
  const browser = ctx.flags.browser !== false;
  if (ctx.flags.interview) {
    const round = startInterview(root, ctx.flags.plan, { env });
    // ownerLink usually opens Home before it appends a route. Open the complete route, even with a tab open.
    const options = { home, env, browser: false, deps };
    const address: Awaited<ReturnType<typeof ownerLink>> = ctx.flags['new-link']
      ? await (deps.ensureHome ?? ensureHome)(root, { ...options, fresh: true })
      : await (deps.ownerLink ?? ownerLink)(root, { ...options, to: '/new-game', entry: browser ? 'print-and-launch' : 'print' });
    const url = address.url.split('#')[0] + '#/new-game';
    const opened = browser && Boolean((await (deps.openBrowser ?? openBrowser)(address.launchUrl ?? url, { env, cwd: root })).ok);
    const linkLine = homeLinkLine(url, 'Open game interview');
    return {
      data: { url, tokened: address.tokened, opened, linkLine, round },
      text: [opened ? 'Studio interview opened.' : 'Share this Studio interview link with the owner.',
        'Wait with pixelriver turn wait: it hands over what they ask and send there (pixelriver home --wait-for ' + round + ' --json reads this round alone).', linkLine].join('\n'),
    };
  }
  const link = ctx.flags['new-link'] === true
    ? await (deps.ensureHome ?? ensureHome)(root, { home, env, browser, fresh: true, deps })
    : await (deps.ownerLink ?? ownerLink)(root, { to: '/', home, env, browser, deps, entry: 'print' });
  const how = link.resumed
    ? 'Home is running. This link opens it once in another browser within 10 minutes.'
    : !link.tokened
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
  const env = ctx.env ?? process.env;
  const home = pixelriverHome(env);
  const name = homePageName(root);
  const read = readTicketResult(home, HOME_KIND, name);
  const t = read.ticket;
  let stopped = false;
  if (t && t.state === 'pending') {
    assertHomeOpen(home, { env });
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
