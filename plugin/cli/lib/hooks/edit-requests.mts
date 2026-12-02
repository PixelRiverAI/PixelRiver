// The owner's wiki edit requests as the hooks name them: the ones no hand-over covered yet (../wiki-edits.mts
// undeliveredEdits), sent from the wiki in the owner's Home page while no wait ran, with a take-back the agent is not
// told of counted apart (it asks nothing). PostToolUse says them once per signature, SessionStart in its head,
// UserPromptSubmit when the owner types in chat. The store module loads only when its folder holds a request, so a game
// with none pays one directory read. waitingEdits never throws.
// Also the requests the store reads as nothing (damagedEdits, damagedEdit), with the store's own reason
// (editRequestProblem), which `pixelriver wiki edits`, its wait and reply, `pixelriver turn`, SessionStart and PostToolUse
// name, so a damaged record never just disappears; those throw what the store throws.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { toPosix } from '../paths.mts';

/** The store's folder (wiki-edits.mts WIKI_EDITS_DIR, kept in step: a test compares them). */
export const EDITS_DIR = path.join('.pixelriver', 'wiki-edits');
/** A request's folder name in the store (wiki-edits.mts editNumbers). */
const REQUEST_NAME = /^[1-9]\d{0,3}$/;

/**
 * A request no hand-over covered: its number, how many answers it holds, whether the agent never had it, and `back`:
 * the owner took it back after a hand-over gave it to the agent, who is not told yet (wiki-edits.mts takeBackUntold).
 */
export type WaitingEdit = { n: number; answers: number; fresh: boolean; back: boolean };

/** The owner's requests no hand-over covered, oldest first; [] when there are none or the store cannot be read. */
export async function waitingEdits(root: string): Promise<WaitingEdit[]> {
  try {
    if (!readdirSync(path.join(root, EDITS_DIR)).some((name) => REQUEST_NAME.test(name))) return [];
    const { undeliveredEdits } = await import('../wiki-edits.mts');
    return undeliveredEdits(root).map((r) => ({ n: r.n, answers: r.answers.length, fresh: !r.delivered, back: Boolean(r.withdrawnAt) }));
  } catch {
    return [];
  }
}

/** What waits, counted apart: `asked` (new requests and answers on older ones) and `back` (take-backs the agent is not told of). */
export const editsCounts = (edits: readonly Pick<WaitingEdit, 'back'>[]) => {
  const back = edits.filter((e) => e.back).length;
  return { asked: edits.length - back, back };
};

/** A request whose request.json the store reads as nothing: its number, its folder (from the game's folder, '/'-separated, ending in '/') and what is wrong. */
export type DamagedEdit = { n: number; folder: string; problem: string };

type Store = typeof import('../wiki-edits.mts');

/** The code (ENOENT, EACCES, …) of a thrown value, or null. */
const errCode = (err: unknown) => (err instanceof Error && 'code' in err && typeof err.code === 'string' ? err.code : null);

/**
 * Whether the store's folder may hold a request, in one directory read: false when it lists no request's folder, or is
 * not there. A folder that cannot be listed is the store's to judge (editNumbers).
 */
function mayHoldRequests(root: string): boolean {
  try {
    return readdirSync(path.join(root, EDITS_DIR)).some((name) => REQUEST_NAME.test(name));
  } catch (err) {
    return errCode(err) !== 'ENOENT';
  }
}

/** Request `n`, damaged, when the store reads it as nothing, with the store's reason; null when it reads (a request written meanwhile reads too), or there is none. */
function damagedOf(root: string, n: number, store: Store): DamagedEdit | null {
  const problem = store.editRequestProblem(root, n);
  return problem === null ? null : { n, folder: `${toPosix(path.join(EDITS_DIR, String(n)))}/`, problem };
}

/**
 * Request `n` when its request.json is there but the store reads it as nothing (wiki-edits.mts readEditRequest gives
 * null): damaged, or written by another version. Null when it reads, or there is none.
 */
export async function damagedEdit(root: string, n: number): Promise<DamagedEdit | null> {
  return damagedOf(root, n, await import('../wiki-edits.mts'));
}

/**
 * Every request the store reads as nothing, oldest first: each folder holding a request.json that does not read.
 * `read`: requests the caller already read (listEditRequests), not read again.
 */
export async function damagedEdits(root: string, read: readonly { n: number }[] = []): Promise<DamagedEdit[]> {
  if (!mayHoldRequests(root)) return [];
  const store = await import('../wiki-edits.mts');
  const known = new Set(read.map((r) => r.n));
  return store.editNumbers(root).filter((n) => !known.has(n)).map((n) => damagedOf(root, n, store)).filter((d): d is DamagedEdit => d !== null);
}

/** "request 5" / "requests 5, 7 and 9": the numbers of damaged requests, the first ten. */
export const damagedNumbers = (d: readonly DamagedEdit[]) => {
  const shown = d.slice(0, 10).map((x) => String(x.n));
  const more = d.length - shown.length;
  return `${d.length === 1 ? 'request' : 'requests'} ${more ? `${shown.join(', ')} and ${more} more` : shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown[0]}`;
};

/**
 * What one damaged request is, in a sentence of the hand-over or a refusal: `request 5 (.pixelriver/wiki-edits/5/):
 * request.json is not JSON, cut short or garbled`.
 */
export const damagedText = (d: DamagedEdit) => `request ${d.n} (${d.folder}): ${d.problem}`;

/**
 * "wiki edit requests: 1 no longer reads (request 5): …": the requests whose request.json is damaged, which no wait hands
 * over, as `pixelriver turn`, SessionStart and PostToolUse (after its "- ") say them.
 */
export const editsDamagedLine = (d: readonly DamagedEdit[]) => `wiki edit requests: ${d.length} no longer ${d.length === 1 ? 'reads' : 'read'} (${damagedNumbers(d)}): pixelriver wiki edits says what is wrong, to tell the owner`;

/**
 * Which requests no longer read and what is wrong with each, as one string, so PostToolUse names them again when that
 * changes. '' when none.
 */
export const damagedSignature = (d: readonly DamagedEdit[]) => d.map((x) => `${x.n}:${x.problem}`).join('\n');

/**
 * What waits, as one string: each request's number and answer count, and `back` for a take-back the agent is not told
 * of, so a new request, an answer on an older one, or a take-back of one said before (its number and answers the
 * same) makes a new signature. '' when nothing waits.
 */
export const editsSignature = (edits: readonly WaitingEdit[]) => edits.map((e) => `${e.n}:${e.answers}${e.back ? ':back' : ''}`).join(',');

/**
 * "1 from the owner waits" / "3 from the owner wait" / "1 taken back by the owner" / "2 from the owner wait, 1 taken
 * back": `asked` requests that wait (new ones and answers), and `back` take-backs the agent is not told of, counted
 * apart: a take-back asks nothing, so it is never said as a request that waits.
 */
export const waitingWords = (asked: number, back = 0) => [
  asked ? `${asked} from the owner ${asked === 1 ? 'waits' : 'wait'}` : '',
  back ? `${back} taken back${asked ? '' : ' by the owner'}` : '',
].filter(Boolean).join(', ');

/** The PostToolUse line, modelled on its wiki inbox line. */
export const editsPostToolLine = (asked: number, back = 0) => `- wiki edit requests: ${waitingWords(asked, back)}: pixelriver turn wait`;

/** The SessionStart line: what waits, take-backs apart, and the command that hands it over (or tells the take-backs). */
export const editsSessionLine = (asked: number, back = 0) => {
  const them = asked + back === 1 ? 'it' : 'them';
  const how = asked
    ? `pixelriver turn wait hands ${them} over; reply on each ${back ? 'one still asked ' : ''}with pixelriver wiki edits reply <n>`
    : `pixelriver turn wait tells you which (leave ${them}: nothing is asked any more)`;
  return `wiki edit requests: ${waitingWords(asked, back)} (sent from the wiki in their Home page): ${how}`;
};

/** The UserPromptSubmit line, beside whatever the owner just typed in chat: what waits, take-backs apart. */
export const editsPromptLine = (asked: number, back = 0) => {
  const requests = (n: number) => (n === 1 ? '1 wiki edit request' : `${n} wiki edit requests`);
  const what = asked
    ? `${requests(asked)} from the owner ${asked === 1 ? 'waits' : 'wait'}${back ? ` and ${back} taken back` : ''}`
    : `the owner took back ${requests(back)} you had`;
  return `PixelRiver: besides this message, ${what} (sent from the wiki in their Home page): pixelriver turn wait ${asked ? `hands ${asked + back === 1 ? 'it' : 'them'} over` : 'tells you which'}.`;
};
