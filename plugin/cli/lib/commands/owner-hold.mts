// `pixelriver hold "<the owner's words>"`: pause the build because the owner asked for it (../owner-hold.mts), so no turn's
// end is held any more; `pixelriver hold --end` takes it up again, `pixelriver hold` alone says whether a pause stands.
// `hold check`, a hand on a held object, is another form of the command with a module of its own (./hold.mts).
import { existsSync } from 'node:fs';
import path from 'node:path';
import { budgetReport } from '../budget.mts';
import { errorMessage } from '../guards.mts';
import { CliError, usage } from '../output.mts';
import { endHold, holdSince, holdText, readHold, requestLine, setHold, unreadLine } from '../owner-hold.mts';
import { findProjectRoot, leaveOutHold, PROJECT_FILE, readProject } from '../project.mts';
import { standingRequest } from '../turns.mts';

/** Whether a time budget's clock runs in the game (false for a project.json that does not read). */
function clockRuns(root: string): boolean {
  try {
    const c = budgetReport(readProject(root)).clock;
    return c?.known === true && !c.done;
  } catch {
    return false;
  }
}

/** End the pause: its time leaves the budget clock first, then the record goes. The lines to print, with the pause that stood. */
function endPause(root: string, now: Date) {
  const since = holdSince(root);
  const lines: string[] = [];
  try {
    const minutes = leaveOutHold(root, { now });
    const c = minutes > 0 ? budgetReport(readProject(root), { now }).clock : undefined;
    if (c?.known) lines.push(`the budget clock stood still meanwhile: ${Math.round(minutes)} min left out, ${c.elapsed} of ${c.total} min used`);
  } catch (err) {
    // the pause ends all the same: the owner asked for the build
    const min = since === null ? 0 : Math.floor((now.getTime() - since) / 60_000);
    if (min > 0) lines.push(`the pause could not be left out of the time budget (${String(errorMessage(err) ?? err)}): if the game has one, pixelriver budget pause ${min} --reason "owner's pause"`);
  }
  return { was: endHold(root, now), lines };
}

/** What a wait handed over this lately may still sit unread in its output. */
const JUST_NOW_MS = 15 * 60_000;

export async function run({ argv, flags, cwd, now = new Date() }: { argv: string[]; flags: Record<string, string | boolean>; cwd: string; now?: Date }) {
  const words = argv.join(' ').trim();
  if (flags.end === true && words) usage('pixelriver hold --end takes no words: it ends the pause that stands');
  // `hold ""` is a pause with nothing the owner said: the words are what later sessions go by
  if (argv.length && !words) usage('pixelriver hold needs the owner\'s own words: pixelriver hold "<what they said>"');
  const root = findProjectRoot(cwd);
  if (!existsSync(path.join(root, PROJECT_FILE))) throw new CliError('this is not a PixelRiver project (no pixelriver/project.json)', 1, { error: { code: 'not-a-project' } });
  // what they asked in the Play window or Home, said here too: it asks the opposite and still stands, or a wait handed it
  // over just now and the agent has not said a word on it; or this carries it out and nobody read its words
  const request = flags.end === true || words ? standingRequest(root, now) : null;
  const asked = (does: 'pause' | 'resume') => {
    if (!request) return [];
    const justNow = request.had !== null && now.getTime() - request.had < JUST_NOW_MS;
    if (request.mode !== does) return standingRequest(root, now) || (justNow && !request.replied) ? [requestLine(request, now)] : [];
    return request.taken === null ? [unreadLine(request)] : [];
  };
  if (flags.end === true) {
    const { was, lines } = endPause(root, now);
    return { data: { hold: null, ended: was }, text: [...(was ? [`the build goes on: the pause is over (it was ${holdText(was, now)})`, ...lines] : ['the build was not on hold']), ...asked('resume')].join('\n') };
  }
  if (words) {
    const hold = setHold(root, words, now);
    return { data: { hold }, text: [holdText(hold, now), `Every stop goes through now${clockRuns(root) ? ', and the budget clock stands still' : ''}. When they ask for the build again: pixelriver hold --end`, ...asked('pause')].join('\n') };
  }
  const hold = readHold(root);
  return { data: { hold }, text: hold ? `${holdText(hold, now)}\nWhen they ask for the build again: pixelriver hold --end` : 'not on hold (pixelriver hold "<the owner\'s words>" pauses the build)' };
}
