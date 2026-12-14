// The owner's run requests as the hooks and `pixelriver turn` name them: the ones no hand-over covered yet
// (../recipes/requests.mts undeliveredRunRequests), sent from the Workshop in the owner's Home page while no wait ran,
// with a take-back the agent is not told of counted apart (it asks nothing). PostToolUse says them once per signature,
// SessionStart in its head, UserPromptSubmit when the owner types in chat, as the wiki's edit requests are said
// (./edit-requests.mts). Also the requests a hand-over gave and the agent never answered (unansweredRunRequests): still
// the agent's to do, named by SessionStart and `pixelriver turn`. The store loads only when its folder holds a request,
// so a game with none pays one directory read. Neither reader throws.
import { readdirSync } from 'node:fs';
import path from 'node:path';

/** "1 from the owner waits" / "2 from the owner wait, 1 taken back" / "1 taken back by the owner": a take-back asks nothing, so it is never said as a request that waits. */
const waitingWords = (asked: number, back = 0) => [
  asked ? `${asked} from the owner ${asked === 1 ? 'waits' : 'wait'}` : '',
  back ? `${back} taken back${asked ? '' : ' by the owner'}` : '',
].filter(Boolean).join(', ');

/** The store's folder (recipes/requests.mts REQUESTS_DIR, kept in step: a test compares them). */
export const RUN_REQUESTS_DIR = path.join('.pixelriver', 'recipes', 'requests');
const REQUEST_NAME = /^[1-9]\d{0,3}$/;

/**
 * A request no hand-over covered: its number, `back` when the owner took it back after the agent had it, the agent not
 * told yet, and its revision (an edited note's, 2 on; 1 for every other).
 */
export type WaitingRunRequest = { n: number; back: boolean; rev: number };

/** The owner's run requests no hand-over covered, oldest first; [] when there are none or the store cannot be read. */
export async function waitingRunRequests(root: string): Promise<WaitingRunRequest[]> {
  try {
    if (!readdirSync(path.join(root, RUN_REQUESTS_DIR)).some((name) => REQUEST_NAME.test(name))) return [];
    const { undeliveredRunRequests } = await import('../recipes/requests.mts');
    return undeliveredRunRequests(root).map((r) => ({ n: r.n, back: Boolean(r.withdrawnAt), rev: r.rev ?? 1 }));
  } catch {
    return [];
  }
}

/** How many requests a hand-over gave the agent that it never answered; 0 when none or the store cannot be read. */
export async function unansweredRunRequests(root: string): Promise<number> {
  try {
    if (!readdirSync(path.join(root, RUN_REQUESTS_DIR)).some((name) => REQUEST_NAME.test(name))) return 0;
    const store = await import('../recipes/requests.mts');
    return store.unansweredRunRequests(root).length;
  } catch {
    return 0;
  }
}

/** "run requests: 1 handed over and never answered: …": the line `pixelriver turn` and SessionStart say for them. */
export const unansweredLine = (n: number) => `run requests: ${n} handed over and never answered. Read the full details with pixelriver recipe requests --json and reply with pixelriver recipe requests reply <n>`;

/** What waits, counted apart: `asked` (new requests) and `back` (take-backs the agent is not told of). */
export const runRequestsCounts = (reqs: readonly Pick<WaitingRunRequest, 'back'>[]) => {
  const back = reqs.filter((r) => r.back).length;
  return { asked: reqs.length - back, back };
};

/** What waits, as one string: a new request, an edit of a note or a take-back makes a new signature. '' when nothing waits. */
export const runRequestsSignature = (reqs: readonly WaitingRunRequest[]) => reqs.map((r) => `${r.n}${r.rev > 1 ? `.${r.rev}` : ''}${r.back ? ':back' : ''}`).join(',');

/** "run requests: 2 from the owner wait (sent from the Workshop in their Home page)": the line `pixelriver turn` prints. */
export const runRequestsLine = (asked: number, back = 0) => `run requests: ${waitingWords(asked, back)} (sent from the Workshop in their Home page)`;

/** The PostToolUse line. */
export const runRequestsPostToolLine = (asked: number, back = 0) => `- run requests: ${waitingWords(asked, back)}: pixelriver turn wait`;

/** The SessionStart line: what waits, take-backs apart, and the command that hands it over. */
export const runRequestsSessionLine = (asked: number, back = 0) => {
  const them = asked + back === 1 ? 'it' : 'them';
  const how = asked
    ? `pixelriver turn wait hands ${them} over with next steps. Reply with pixelriver recipe requests reply <n>`
    : `pixelriver turn wait tells you which (leave ${them}: nothing is asked any more)`;
  return `${runRequestsLine(asked, back)}: ${how}`;
};

/** The UserPromptSubmit line, beside whatever the owner just typed in chat. */
export const runRequestsPromptLine = (asked: number, back = 0) => {
  const requests = (n: number) => (n === 1 ? '1 run request' : `${n} run requests`);
  const what = asked
    ? `${requests(asked)} from the owner ${asked === 1 ? 'waits' : 'wait'}${back ? ` and ${back} taken back` : ''}`
    : `the owner took back ${requests(back)} you had`;
  return `PixelRiver: besides this message, ${what} (sent from the Workshop in their Home page): pixelriver turn wait ${asked ? `hands ${asked + back === 1 ? 'it' : 'them'} over` : 'tells you which'}.`;
};
