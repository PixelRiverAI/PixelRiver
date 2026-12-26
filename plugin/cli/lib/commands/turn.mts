// `pixelriver turn`: what waits on the owner in this game, and the one wait for all of it.
//   pixelriver turn                                    the rows, in Home's order, and what the agent says about each
//                                                      (and how many of the owner's wiki edit requests wait for a hand-over,
//                                                      take-backs of ones the agent had apart, and the ones that no
//                                                      longer read, and how many of the owner's run requests wait)
//   pixelriver turn wait [--only <kind>] [--timeout d] block until the owner answers anything, then print what that
//                                                      kind's own wait prints (home --wait-for for the interview in
//                                                      Studio, targets, bakeoff, styles, play, keys, services,
//                                                      wiki edits for the owner's wiki edit requests, and
//                                                      recipe requests for the run requests the owner sends
//                                                      from the Workshop in Home);
//                                                      for a recipe run's pick or approval given in Home it
//                                                      prints the answer and `pixelriver recipe advance <run>`,
//                                                      which takes it on (the wait runs nothing itself);
//                                                      a page that closed is no wait: it is told at once
// The rows come from turns.mts (a reader: nothing is stored). The link line is for the first row that has a place in
// the game's Home page (home-link.mts decides which link: the plain address while a tab is open, else a tokened link
// from a new Home). A row with no place in Home carries a `tell the owner:` sentence the agent relays. While the
// agent's own gate runs in the background, `agent:` says so: the agent waits on it, not on the owner.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { askedAgo, rowName, turnsWatch, TURN_KINDS, unansweredNotesLine, unansweredPlayNotes } from '../turns.mts';
import { homeAlive, ownerLink, touchHome } from '../home-link.mts';
import { damagedEdits, editsDamagedLine, waitingWords } from '../hooks/edit-requests.mts';
import { runRequestsCounts, runRequestsLine, unansweredLine, unansweredRunRequests, waitingRunRequests } from '../hooks/run-requests.mts';
import { homeTabOpen, homeUsedRecently, startListening } from '../listening.mts';
import { CliError, count, usage } from '../output.mts';
import { nearestProjectRoot } from '../project.mts';
import { homeClosedFix } from '../services/home-access.mts';
import { pixelriverHome } from '../services/home.mts';
import type { Row } from '../turns.mts';
import type { DamagedEdit } from '../hooks/edit-requests.mts';
import type { EditRecord } from '../wiki-edits.mts';
import type { CommandContext, CommandResult } from './index.mts';

/** How long `turn wait` waits unless --timeout says otherwise: as long as the longest wait of a kind. */
const WAIT_TIMEOUT_MS = 60 * 60 * 1000;
/** How often the rows are read while waiting. */
const POLL_MS = 1000;
/** How often a wait asks a running Home whether a tab has opened it yet. */
const UNOPENED_EVERY_MS = 5000;
/** The timeout a kind's own wait gets once its row moved: what it hands over is already there. */
const HAND_OVER = '1s';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Env = Record<string, string | undefined>;
/**
 * The command's context; `deps` are test doubles: the clock, the Home link, whether Home runs (`homeAlive`), and
 * `undeliveredEdits`, the owner's wiki edit requests no hand-over covered (wiki-edits.mts).
 */
type TurnCtx = CommandContext & { env?: Env; deps?: { now?: Date; ownerLink?: typeof ownerLink; homeAlive?: typeof homeAlive; undeliveredEdits?: (root: string) => EditRecord[] } & Record<string, unknown> };
/** The open Play window as turnsWatch tells it. */
type Play = { session: string; stamp: string; waiting: number } | null;
/** A row a wait handed over: a whole row, or one made for an answer that came before the wait (a round, a note). */
type Handed = Pick<Row, 'id' | 'kind' | 'subject'>;
type Watch = Awaited<ReturnType<typeof turnsWatch>>;

/** The project the command is about: refused outside one. */
function requireProject(cwd: string) {
  const root = nearestProjectRoot(cwd);
  if (!root) throw new CliError('this is not a PixelRiver project (no pixelriver/project.json)', 1, { error: { code: 'not-a-project', fix: 'run it inside the game project (pixelriver init creates pixelriver/project.json)' } });
  return root;
}

/**
 * One row as terminal text: `  pick     orchard trees · 4 candidates, blind · asked 14 min ago`. What to tell the owner
 * goes on a line of its own under the facts.
 */
export function rowLine(row: Pick<Row, 'kind' | 'subject' | 'facts' | 'since' | 'tell'> & { old?: boolean }, now = new Date()) {
  const parts = [row.subject, row.facts, askedAgo(row.since, now), row.old ? 'old: ask the owner whether it still stands' : ''].filter(Boolean);
  const line = `  ${row.kind.padEnd(9)} ${parts.join(' · ')}`;
  return row.tell ? `${line}\n${' '.repeat(12)}tell the owner: ${row.tell}` : line;
}

/** "Your turn: play the core loop": the label of a row's link, its title with a small first letter. */
export const linkLabel = (row: Pick<Row, 'title' | 'kind' | 'subject'>) => `Your turn: ${row.title ? row.title[0].toLowerCase() + row.title.slice(1) : rowName(row)}`;

/**
 * The bold link line that ends the agent's message: `**[Your turn: play the core loop](<url>)**`. A label that holds a
 * bracket, a backslash or a line break (a name the owner typed) stays one link: those are escaped or made a space.
 */
export const linkLineFor = (row: Pick<Row, 'title' | 'kind' | 'subject'>, url: string) => `**[${linkLabel(row).replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/[\\[\]]/g, '\\$&')}](${url})**`;

/** Can a wait return for this row? Not for a page that closed (nothing answers it until it is opened again), nor for a reply in chat. */
const waitable = (row: Pick<Row, 'state' | 'kind'>) => row.state !== 'closed' && row.kind !== 'answer';

/** `closed: key lumenforge · key page closed at 21:40 · open it again: pixelriver keys add lumenforge`. */
const closedLine = (row: Row) => `closed: ${rowName(row)}${row.facts ? ` · ${row.facts}` : ''}`;

/**
 * "wiki edit requests: 2 from the owner wait (sent from the wiki in their Home page)": what waits on the agent there, a
 * take-back it is not told of counted apart ("1 taken back").
 */
const editsLine = (n: number, back: number) => `wiki edit requests: ${waitingWords(n, back)} (sent from the wiki in their Home page)`;

/**
 * "recipe answers given in Home: 1 waits for a hand-over": picks, approvals and set-asides (one of a result that shipped
 * too) the owner gave in Home that no wait handed over yet. No row: they wait on the agent.
 */
const answersLine = (n: number) => `recipe answers given in Home: ${n} ${n === 1 ? 'waits' : 'wait'} for a hand-over (pixelriver turn wait hands ${n === 1 ? 'it' : 'them'} over, with the command that takes ${n === 1 ? 'it' : 'them'} on)`;

/** "look marks: round 2 from the owner waits": a round they sent on the look that no wait handed over. No row: it waits on the agent. */
const marksLine = (round: number) => `look marks: round ${round} from the owner waits for a hand-over`;

/** What the interview in Studio holds for the agent: a question of the owner's that waits for its reply, what they sent, or a design that goes back to them. No row: it waits on the agent. */
const interviewLine = ({ move, why }: { move: string | null; why?: string }) => (move === 'again' ? `interview: ${why}` : move === 'chat' ? 'interview: the owner asked you something in Studio and waits for your reply' : 'interview: what the owner sent in Studio waits for a hand-over');

/** The newest round of the look the owner sent and no wait handed over, or null (a record that does not read: `turn wait` and status say so). */
async function sentMarks(root: string, session: string): Promise<number | null> {
  const { readSends } = await import('../play-review.mts');
  try {
    return readSends(root, session).findLast((s) => !s.delivered)?.round ?? null;
  } catch {
    return null;
  }
}

/**
 * The text of `pixelriver turn`. `answers`: the recipe answers given in Home no wait handed over (answersLine), `marks`: the
 * look round (marksLine), `interview`: what the interview holds for the agent (interviewLine). A row with a place in Home gives the link line (the first such row's). `next:` is the wait while a
 * wait can return for some row or `edits` (the owner's wiki edit requests no hand-over covered: no row, they wait on the
 * agent) or `takenBack` (the owner's take-backs of requests the agent had, which it is not told of) wait; with only
 * closed pages it points back to the queue, and with only a reply in chat to wait for there is
 * none. `studio`: what to do when this command may not open Studio (home-access.mts), said in place of the link line. `gate`: the agent's own gate that runs, said as `agent: <gate>`. `damaged`: the owner's wiki edit requests that
 * no longer read, named on a line of their own (nothing a wait returns for).
 */
export function turnText(rows: readonly Row[], { now = new Date(), linkLine = null, studio = null, gate = null, edits = 0, takenBack = 0, damaged = [], requests = 0, requestsBack = 0, unanswered = 0, unansweredNotes = 0, notesLatest = null, answers = 0, marks = null, interview = null }: { now?: Date; link?: string | null; linkLine?: string | null; studio?: string | null; gate?: string | null; edits?: number; takenBack?: number; damaged?: readonly DamagedEdit[]; requests?: number; requestsBack?: number; unanswered?: number; unansweredNotes?: number; notesLatest?: string | null; answers?: number; marks?: number | null; interview?: Watch['interview'] | null } = {}) {
  const agent = gate ? [`agent: ${gate}`] : [];
  const wiki = [...(interview ? [interviewLine(interview)] : []), ...(marks !== null ? [marksLine(marks)] : []), ...(edits > 0 || takenBack > 0 ? [editsLine(edits, takenBack)] : []), ...(damaged.length ? [editsDamagedLine(damaged)] : []), ...(requests > 0 || requestsBack > 0 ? [runRequestsLine(requests, requestsBack)] : []), ...(unanswered > 0 ? [unansweredLine(unanswered)] : []), ...(unansweredNotes > 0 ? [unansweredNotesLine(unansweredNotes, notesLatest)] : []), ...(answers > 0 ? [answersLine(answers)] : [])];
  const open = rows.filter((r) => r.state !== 'closed');
  const closed = rows.filter((r) => r.state === 'closed');
  const lines = rows.length ? [`owner's turn: ${open.length} waiting${closed.length ? `, ${closed.length} closed` : ''}`, ...[...open, ...closed].map((r) => rowLine(r, now)), ...agent, ...wiki] : ["owner's turn: nothing waiting", ...agent, ...wiki];
  if (rows.some(waitable) || (interview && interview.move !== 'again') || marks !== null || edits > 0 || takenBack > 0 || requests > 0 || requestsBack > 0 || answers > 0) lines.push('next: pixelriver turn wait (in the background)');
  else if (closed.length) lines.push('check the queue: pixelriver turn');
  if (studio) lines.push(`studio: this command cannot open it: ${studio}`);
  if (linkLine) lines.push('link line (the last line of your message, alone, bold):', linkLine);
  return lines.join('\n');
}

/** `pixelriver turn`. */
async function list(ctx: TurnCtx): Promise<CommandResult> {
  if (ctx.argv.length) usage('pixelriver turn takes no arguments (pixelriver turn wait blocks until the owner answers)');
  const root = requireProject(ctx.cwd);
  const env = ctx.env ?? process.env;
  const now = ctx.deps?.now ?? new Date();
  const home = pixelriverHome(env);
  const { rows, gate, review, interview: studioTurn } = await turnsWatch(root, { home, env, now });
  // a question or a reply of the owner's in the interview: no row, it waits on the agent, and turn wait hands it over
  const interview = studioTurn && studioTurn.move !== 'owner' && studioTurn.move !== null ? studioTurn : null;
  // the owner's marks on the look that no wait handed over: no row either (sending them took it away)
  const marks = review ? await sentMarks(root, review) : null;
  touchHome(root, { home, env });
  // the link is for the first row that has a place in Home; a row that waits on a page that closed has none to follow
  const place = rows.find((r) => r.to && r.state !== 'closed');
  let link: string | null = null;
  let studio: string | null = null;
  if (place?.to) {
    try {
      link = (await (ctx.deps?.ownerLink ?? ownerLink)(root, { to: place.to, home, env, deps: ctx.deps ?? {} })).url;
    } catch (err) {
      if (!(err instanceof CliError)) throw err;
      link = null; // Home could not start: the rows are told all the same, and the row's own command still opens its window
      studio = homeClosedFix(err);
    }
  }
  const linkLine = link && place ? linkLineFor(place, link) : null;
  // the owner's wiki edit requests no hand-over covered: no row (they wait on the agent), and turn wait hands them over;
  // a take-back of one the agent had, which it is not told of, is counted apart (it asks nothing; turn wait tells it);
  // the ones that no longer read are named too, never counted as waiting
  const handOverNext = await editsHandOver(root, ctx.deps);
  const takenBack = handOverNext.filter((r) => r.withdrawnAt).length;
  const edits = handOverNext.length - takenBack;
  const damaged = await damagedEdits(root);
  // the owner's run requests from the Workshop no hand-over covered, counted the same way (no row: they wait on the agent)
  // (the store loads only when its folder holds a request)
  const { asked: requests, back: requestsBack } = runRequestsCounts(await waitingRunRequests(root));
  // and those a hand-over gave that were never answered: still the agent's to do
  const unanswered = await unansweredRunRequests(root);
  // and the open Play window's notes a wait handed over that were never answered
  const owedNotes = await unansweredPlayNotes(root, { home, env, now });
  const unansweredNotes = owedNotes?.notes.length ?? 0;
  const notesLatest = owedNotes?.latest ?? null;
  // a recipe answer the owner gave in Home and no wait handed over (a set-aside of a result that shipped has no row
  // either): turn wait hands it over (the recipe store loads only for a game with runs)
  const answers = existsSync(path.join(root, '.pixelriver', 'recipes', 'runs')) ? (await import('../recipe-home.mts')).homeAnswers(root, env).length : 0;
  return {
    data: { rows, link, linkLine, ...(studio ? { studio } : {}), ...(gate ? { gate } : {}), ...(edits ? { edits } : {}), ...(takenBack ? { takenBack } : {}), ...(damaged.length ? { damaged } : {}), ...(requests ? { requests } : {}), ...(requestsBack ? { requestsBack } : {}), ...(unanswered ? { unanswered } : {}), ...(unansweredNotes ? { unansweredNotes } : {}), ...(answers ? { answers } : {}), ...(marks !== null ? { marks } : {}), ...(interview ? { interview: interview.move } : {}) },
    text: turnText(link ? rows : rows.map((r) => ({ ...r, to: null })), { now, linkLine, studio, gate, edits, takenBack, damaged, requests, requestsBack, unanswered, unansweredNotes, notesLatest, answers, marks, interview }),
  };
}

/** A command module as a wait loads it (a command's own takes the context as any command does). */
type CommandModule = { run: (ctx: TurnCtx) => Promise<CommandResult> };
type WaitPlan = { load: () => Promise<CommandModule>; argv: string[]; flags?: Record<string, string> };

/** The kind's own wait for a row that moved: the command module, and the arguments its wait takes. */
const WAITS: Readonly<Record<string, (row: Handed, play: Play) => WaitPlan>> = Object.freeze({
  pick: (row) => ({ load: () => import('./bakeoff.mts'), argv: ['wait', row.id.slice('pick:'.length)] }),
  styles: () => ({ load: () => import('./styles.mts'), argv: ['wait'] }),
  play: (row, play): WaitPlan => ({ load: () => import('./play.mts'), argv: ['wait'], flags: play?.session ? { session: play.session } : {} }),
  key: (row) => ({ load: () => import('./keys.mts'), argv: ['wait', row.id.slice('key:'.length)] }),
  approve: (row) => ({ load: () => import('./services.mts'), argv: ['wait', row.id.slice('approve:'.length)] }),
  // the owner's wiki edit requests: no row (they wait on the agent, not on the owner), handed over like a note
  wiki: () => ({ load: () => import('./wiki.mts'), argv: ['edits', 'wait'] }),
  // the owner's run requests from the Workshop: no row either, handed over with the command that carries each out
  requests: () => ({ load: () => import('./recipe.mts'), argv: ['requests', 'wait'] }),
  // a recipe run's pick or approval: no wait of its own; the answer is told with the command that folds it
  take: (row) => recipeWait(row),
  result: (row) => recipeWait(row),
});

/**
 * The hand-over of a recipe row (recipe-home.mts homeHandOver): the answer the owner gave in Home, marked handed, and
 * `pixelriver recipe advance <run>`, which folds it. It runs nothing: the agent runs that command.
 */
function recipeWait(row: Handed): WaitPlan {
  const load = async (): Promise<CommandModule> => {
    const { homeHandOver } = await import('../recipe-home.mts');
    return { run: async (c) => homeHandOver(requireProject(c.cwd), row.id, c.env ?? process.env) };
  };
  return { load, argv: [] };
}

/**
 * Every recipe pick or approval of the kinds asked for that the owner gave in Home and no wait handed over yet (given
 * before this wait began, or between two polls): claimed once across every wait, and told together under the first's row.
 */
async function recipeHandOver(root: string, env: Env, kinds: readonly string[]): Promise<{ row: Handed; told: CommandResult } | null> {
  if (!kinds.length) return null;
  const { claimHomeAnswers, handOverText } = await import('../recipe-home.mts');
  const got = claimHomeAnswers(root, env, (a) => kinds.includes(a.kind));
  const first = got.answers[0];
  if (!first) return null;
  const n = got.answers.length;
  const told = handOverText(got.answers, got.note);
  const done = new Set(got.answers.filter((a) => a.kind === 'take' && a.finished?.sealed === 'approved').map((a) => a.run));
  if (done.size) told.text = [...done].map((run) => `Earlier pick · run ${run} is already approved. No action remains for that pick.`).join('\n') + '\n' + told.text;
  return { row: { id: first.id, kind: first.kind, subject: n > 1 ? `${n} answers given in Home` : first.subject }, told };
}

/** The one action a CliError names for the agent (`details.error.fix`), or null. */
function fixOf(err: CliError): string | null {
  const details: unknown = Reflect.get(err, 'details');
  const error: unknown = typeof details === 'object' && details !== null ? Reflect.get(details, 'error') : null;
  const fix: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'fix') : null;
  return typeof fix === 'string' && fix.trim() ? fix : null;
}

/**
 * Run the wait of `row`'s kind in this process with a one-second timeout and give back what it printed. A wait that
 * refuses (its page is gone) is told in one line, with the fix it names: the row is no longer waiting either way. A
 * style review whose file is gone or cannot be read was not answered: it is told as closed (exit 1). The wiki edit
 * requests are no row and stay in their store when their wait refuses (a project.json that does not read): that error
 * is the command's, since every later wait would count the same requests again.
 */
async function handOver(ctx: TurnCtx, row: Handed, play: Play): Promise<CommandResult> {
  const w = Object.hasOwn(WAITS, row.kind) ? WAITS[row.kind](row, play) : null;
  if (!w) return { data: null, text: `${rowName(row)} is no longer waiting (pixelriver status says where it stands).`, exitCode: 0 };
  try {
    const mod = await w.load();
    return await mod.run({ ...ctx, argv: w.argv, flags: { ...(w.flags ?? {}), timeout: HAND_OVER }, json: false });
  } catch (err) {
    if (!(err instanceof CliError) || row.kind === 'wiki' || row.kind === 'requests') throw err;
    const fix = fixOf(err);
    return { data: { error: err.message, fix }, text: `${rowName(row)} is no longer waiting: ${err.message}${fix ? `\nfix: ${fix}` : ''}`, exitCode: row.kind === 'styles' ? 1 : 0 };
  }
}

/** A pending header avoids idle writer locks. Only an actual claim answers the wait. */
async function sentRound(root: string, session: string): Promise<CommandResult | null> {
  const { readSends, reviewHandOver, handOverText } = await import('../play-review.mts');
  if (!readSends(root, session).some(s => !s.delivered)) return null;
  // The competing reader may already have taken it. Never fall through to an End flush.
  const data = reviewHandOver(root, session);
  return data ? { data, text: handOverText(data) } : null;
}

/**
 * What the interview in Studio holds for the agent, as `pixelriver home --wait-for <round>` gives it: a question or a
 * request the owner sent there, before this wait began (`since`) or during it, and a brief or a review they sent. Once
 * across the waits that run beside each other (interview.mts claimInterview).
 */
async function interviewHandOver(root: string, round: string, since: number, env: Env): Promise<CommandResult | null> {
  const [{ takeInterview }, { interviewText }] = await Promise.all([import('../interview.mts'), import('./home.mts')]);
  const data = takeInterview(root, since, { env });
  return data && { data, text: interviewText(round, data) };
}

/** What `home --wait-for` says of a round that no longer stands (exit 1: it closed with nothing of the owner's to hand over), or null while it stands. */
async function interviewClosed(root: string, round: string, env: Env): Promise<CommandResult | null> {
  const [{ interviewResult }, { interviewText }] = await Promise.all([import('../interview.mts'), import('./home.mts')]);
  const data = interviewResult(root, round, { env });
  return data.state === 'superseded' ? { data, text: interviewText(round, data), exitCode: 1 } : null;
}

/** The style review's id when it holds picks or a setup request no wait has handed over yet: given before this wait began. */
async function stylesHandOver(root: string) {
  try {
    const { stylesToHandOver } = await import('../styles-review.mts');
    return stylesToHandOver(root);
  } catch {
    return null;
  }
}

/**
 * The owner's wiki edit requests (or answers on them) no wait has handed over: sent before this wait began, or since.
 * The store reads its own damaged files as nothing: no wait returns for them (pixelriver turn and wiki edits name them,
 * and so does the hand-over). Anything it throws is a fault the command reports.
 */
async function editsHandOver(root: string, deps: TurnCtx['deps']): Promise<EditRecord[]> {
  const undeliveredEdits = deps?.undeliveredEdits ?? (await import('../wiki-edits.mts')).undeliveredEdits;
  return undeliveredEdits(root);
}

/** "2 run requests and 1 taken back": what a run-request hand-over carries. */
const requestsSubject = (fresh: number, takenBack: number) => [fresh ? count(fresh, 'run request') : '', takenBack ? `${count(takenBack, 'run request')} taken back` : ''].filter(Boolean).join(' and ');

/**
 * "2 edit requests and 1 answer to your questions": what a wiki hand-over carries (new requests, requests with answers,
 * and requests the owner took back after a hand-over gave them to the agent: "1 request taken back").
 */
const editsSubject = (fresh: number, answered: number, takenBack: number) => [fresh ? count(fresh, 'edit request') : '', answered ? `${count(answered, 'answer')} to your questions` : '', takenBack ? `${count(takenBack, 'request')} taken back` : ''].filter(Boolean).join(' and ');

/** What a list of the store's requests carries, as editsSubject counts it. */
const editsCarried = (edits: readonly EditRecord[]) => {
  const takenBack = edits.filter((r) => r.withdrawnAt).length;
  const fresh = edits.filter((r) => !r.withdrawnAt && !r.delivered).length;
  return editsSubject(fresh, edits.length - fresh - takenBack, takenBack);
};

/** A number field of a command's data, or null. */
const numberIn = (data: unknown, key: string) => {
  const v: unknown = typeof data === 'object' && data !== null ? Reflect.get(data, key) : null;
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
};

/**
 * `pixelriver turn wait [--only <kind>] [--timeout <duration>]`. `--only wiki` waits for the owner's wiki edit requests
 * alone: they are no row, so it waits even when no row does.
 */
async function wait(ctx: TurnCtx): Promise<CommandResult> {
  if (ctx.argv.length) usage('pixelriver turn wait takes no arguments (--only <kind> waits on one kind of row, --timeout <duration> sets how long)');
  const only = ctx.flags.only;
  // a reply in chat is no kind a wait returns for: the agent reads it itself
  const rowKinds = TURN_KINDS.filter((k) => k !== 'answer');
  if (only !== undefined && (typeof only !== 'string' || ![...rowKinds, 'wiki', 'requests'].includes(only))) usage(`--only takes one kind of row (${rowKinds.join(', ')}), wiki (the owner's wiki edit requests) or requests (their run requests from the Workshop)`);
  const { parseDuration } = await import('../services/pages.mts');
  const timeoutMs = ctx.flags.timeout === undefined ? WAIT_TIMEOUT_MS : parseDuration(String(ctx.flags.timeout));
  const root = requireProject(ctx.cwd);
  const env = ctx.env ?? process.env;
  const home = pixelriverHome(env);
  const wants = (kind: string) => only === undefined || only === kind;
  type Read = { rows: Row[]; closed: Row[]; play: Play; review: string | null; interview: Watch['interview'] | null };
  const read = async (): Promise<Read> => {
    const w = await turnsWatch(root, { home, env });
    touchHome(root, { home, env });
    const rows = w.rows.filter((r) => wants(r.kind));
    return { rows: rows.filter(waitable), closed: rows.filter((r) => r.state === 'closed'), play: wants('play') ? w.play : null,
      review: wants('mark') && w.review ? w.review : null, interview: wants('interview') && w.interview ? w.interview : null };
  };
  const closedData = (rows: Row[]) => rows.map((r) => ({ id: r.id, kind: r.kind, subject: r.subject, reopen: r.reopen }));
  const answered = async (row: Handed, read: Read): Promise<CommandResult> => told(row, await handOver(ctx, row, read.play), read);
  /** What `row`'s own wait handed over (`r`), with the rows still waiting and the pages that closed. */
  const told = (row: Handed, r: CommandResult, { rows, closed, interview }: Read): CommandResult => {
    // A sent round and the player's subsequent edits can share one Home address.
    const still = row.kind === 'mark' && (r.exitCode ?? 0) === 0 ? rows : rows.filter((x) => x.id !== row.id);
    const shut = closed.filter((x) => x.id !== row.id);
    // a wait that failed (a page that timed out, a round nobody sent) says so itself: the row closed, unanswered
    const lines = [`${(r.exitCode ?? 0) === 0 ? 'answered' : 'closed'}: ${rowName(row)}`, String(r.text ?? '').trimEnd(), ...shut.map(closedLine)];
    if (still.length) lines.push(`still waiting: ${still.map(rowName).join(' · ')}`);
    if (interview?.move === 'again' && row.kind !== 'interview') lines.push(interviewLine(interview));
    lines.push('next: pixelriver turn wait');
    return { data: { answered: { id: row.id, kind: row.kind, subject: row.subject }, result: r.data ?? null, waiting: still, closed: closedData(shut) }, text: lines.filter(Boolean).join('\n'), exitCode: r.exitCode ?? 0 };
  };
  /**
   * A return that hands nothing over, with the owner's wiki edit requests that no longer read named under it (when this
   * wait is for them): no wait returns for those, so they are told wherever it ends.
   */
  const withDamaged = async (r: { data: Record<string, unknown>; text: string; exitCode?: number }): Promise<CommandResult> => {
    const damaged = wants('wiki') ? await damagedEdits(root) : [];
    return damaged.length ? { ...r, data: { ...r.data, damaged }, text: `${r.text}\n${editsDamagedLine(damaged)}` } : r;
  };
  // the Play window and Home say the agent listens while this runs (listening.mts), and the Stop hook lets a turn end
  const listen = startListening(root, only === undefined ? 'turn wait' : `turn wait --only ${only}`, only === undefined ? 'all' : [only]);
  try {
    return await waitForTurn();
  } finally {
    listen.stop();
  }
  async function waitForTurn(): Promise<CommandResult> {
    const since = Date.now();
    const start = await read();
    const deadline = Date.now() + timeoutMs;
    let known = new Map<string, Row>(start.rows.map((r) => [r.id, r]));
    // run requests wait and their lock could not be had at the last look: said at the deadline, never "none yet"
    let requestsBlocked: CommandResult | null = null;
    // a Home that runs and that no tab has opened yet (its server has seen no request from one): the owner was just given
    // its link, so the wait waits for the first tab. Asked of the address now and then; once a tab has opened it, the
    // open-tab rule alone decides, so a wait never outlives a tab the owner closed
    let unopened = { at: 0, is: false };
    const homeUnopened = async () => {
      if (Date.now() - unopened.at >= UNOPENED_EVERY_MS) {
        const alive = await (ctx.deps?.homeAlive ?? homeAlive)(home, root);
        unopened = { at: Date.now(), is: alive.running && alive.seenSec === null };
      }
      return unopened.is;
    };
    for (;;) {
      listen.beat();
      const now = await read();
      // what they asked or sent in the interview: the page waits on it
      if (now.interview?.move === 'chat' || now.interview?.move === 'sent') {
        const got = await interviewHandOver(root, now.interview.round, since, env);
        if (got) return told({ id: 'interview', kind: 'interview', subject: now.interview.review ? 'design review' : 'in Studio' }, got, now);
      }
      // their Approve and build no longer counts, and nobody but the agent can go on: told at once the first time, and by
      // every wait that has nothing else to wait for
      if (now.interview?.move === 'again') {
        const { round, why } = now.interview;
        const first = (await import('../interview.mts')).claimInterview(root, 'again-' + round);
        if (first || (!known.size && !now.rows.length && !now.play)) return told({ id: 'interview', kind: 'interview', subject: 'design review' }, { data: { round, state: 'superseded', why }, text: why, exitCode: 1 }, now);
      }
      // a round or a note sent before this wait began (or between two polls) is handed over first
      let reviewError: CliError | undefined;
      if (now.review) {
        const receipt = await sentRound(root, now.review).catch((e: unknown) => {
          if (only || !(e instanceof CliError)) throw e;
          reviewError = e;
          return null; // another independent answer can still be collected
        });
        if (receipt) return told({ id: 'mark:target-images', kind: 'mark', subject: 'the round' }, receipt, await read());
      }
      if (now.play?.waiting) return answered({ id: 'play:notes', kind: 'play', subject: count(now.play.waiting, 'note') }, now);
      // the picks, or a setup request, the owner gave in the Style Browser before this wait began (or between two polls)
      const styles = wants('styles') ? await stylesHandOver(root) : null;
      if (styles) return answered({ id: `styles:${styles}`, kind: 'styles', subject: 'the look' }, now);
      // a pick among a recipe run's takes, or an approval of its result, the owner gave in Home before this wait began
      const recipe = await recipeHandOver(root, env, ['take', 'result'].filter(wants));
      if (recipe) return told(recipe.row, recipe.told, now);
      // the owner's wiki edit requests from Home's wiki (their answers to your questions on them, and their take-backs of
      // ones you had)
      const edits = wants('wiki') ? await editsHandOver(root, ctx.deps) : [];
      if (edits.length) {
        const row: Handed = { id: 'wiki:edits', kind: 'wiki', subject: editsCarried(edits) };
        const r = await handOver(ctx, row, now.play);
        // its wait handed over nothing (exit 1): another wait took them, or the owner withdrew them, since the count; no
        // answer and no closed row, so this wait goes on. Else the row says what it carried (one hand-over stops at the
        // output budget and leaves the rest for the next wait)
        if ((r.exitCode ?? 0) === 0) {
          const handedFresh = numberIn(r.data, 'fresh');
          const handedAnswered = numberIn(r.data, 'answered');
          const handedBack = numberIn(r.data, 'takenBack');
          return told(handedFresh !== null && handedAnswered !== null && handedBack !== null ? { ...row, subject: editsSubject(handedFresh, handedAnswered, handedBack) } : row, r, now);
        }
      }
      // the owner's run requests from the Workshop (and their take-backs of ones you had): handed over the same way
      const asks = wants('requests') ? runRequestsCounts(await waitingRunRequests(root)) : { asked: 0, back: 0 };
      requestsBlocked = null;
      if (asks.asked + asks.back > 0) {
        const row: Handed = { id: 'requests:runs', kind: 'requests', subject: requestsSubject(asks.asked, asks.back) };
        const r = await handOver(ctx, row, now.play);
        if ((r.exitCode ?? 0) === 0) {
          const fresh = numberIn(r.data, 'fresh');
          const takenBack = numberIn(r.data, 'takenBack');
          return told(fresh !== null && takenBack !== null ? { ...row, subject: requestsSubject(fresh, takenBack) } : row, r, now);
        }
        if (typeof r.data === 'object' && r.data !== null && Reflect.get(r.data, 'state') === 'blocked') requestsBlocked = r;
      }
      // a row that is gone (answered, or its page closed), or one with something new to hand over
      for (const [id, was] of known) {
        const is = now.rows.find((r) => r.id === id);
        // Undo, a new round and a replaced review can all move this row without an answer.
        if (was.kind === 'mark') {
          if (is) known.set(id, is);
          else known.delete(id);
          continue;
        }
        // The interview's row goes while the agent owes a reply, and moves with a new round. What the owner sent was handed
        // over above, here or by another wait: only a round that is gone, with none in its place, is told.
        if (was.kind === 'interview') {
          if (is) known.set(id, is);
          else known.delete(id);
          const closed = is || now.interview ? null : await interviewClosed(root, was.stamp, env);
          if (closed) return told(was, closed, now);
          continue;
        }
        // a styles row whose stamp moved has nothing left to hand over (the check above took what there was, or another
        // wait did): it goes on waiting
        if (is && is.kind === 'styles' && is.stamp !== was.stamp) known.set(id, is);
        else if (!is && (was.kind === 'take' || was.kind === 'result')) {
          // a recipe row that went: its answer was handed over above (here or by another wait), or the run moved on
          // without one (the agent re-rolled, picked or cancelled): nothing is owed, and the wait goes on
          const r = await handOver(ctx, was, now.play);
          if ((r.exitCode ?? 0) === 0) return told(was, r, now);
          known.delete(id);
        } else if (!is && (was.kind === 'unclear' || was.kind === 'request')) {
          // an unclear paid call or a request the agent asked about went: the agent's own doing (it settled the call, or
          // replied after the owner answered in chat), never an answer given here
          known.delete(id);
        } else if (!is || is.stamp !== was.stamp) return answered(was, now);
      }
      if (reviewError) throw reviewError;
      // rows that arrived while waiting are waited on too
      known = new Map<string, Row>([...known, ...now.rows.filter((r) => !known.has(r.id)).map((r): [string, Row] => [r.id, r])]);
      const waiting = [...known.values()];
      // a Home tab that is open and that the owner used lately is waited on (the Stop hook's rule): the owner may start
      // Play there, or answer what comes; a tab that opened by itself and was never touched holds nothing
      const homeOpen = !waiting.length && !now.closed.length && !now.play && only === undefined && homeTabOpen(root) && homeUsedRecently(root);
      const homeFresh = !waiting.length && !now.closed.length && !now.play && only === undefined && !homeOpen && (await homeUnopened());
      const homeOnly = homeOpen || homeFresh;
      if (!waiting.length && !now.play && !homeOnly && only !== 'wiki' && only !== 'requests' && requestsBlocked === null) {
        // nothing a wait can return for: a page that closed is told at once, with the command that opens it again
        if (!now.closed.length) return withDamaged({ data: { answered: null, waiting: [], closed: [] }, text: "owner's turn: nothing waiting" });
        return withDamaged({ data: { answered: null, waiting: [], closed: closedData(now.closed) }, text: [...now.closed.map(closedLine), 'check the queue: pixelriver turn'].join('\n'), exitCode: 1 });
      }
      if (Date.now() >= deadline && requestsBlocked) return withDamaged({ data: { answered: null, waiting, closed: closedData(now.closed), requests: requestsBlocked.data }, text: String(requestsBlocked.text ?? ''), exitCode: 1 });
      if (Date.now() >= deadline) return withDamaged({ data: { answered: null, waiting, closed: closedData(now.closed), ...(homeOnly ? { home: homeFresh ? 'unopened' : 'open' } : {}) }, text: homeFresh ? "owner's turn: nothing yet, and no tab has opened Home since it started: give the owner its link (pixelriver home prints it), then run pixelriver turn wait again (in the background)" : homeOnly ? "owner's turn: nothing yet, and Home is open: run pixelriver turn wait again (in the background) so what the owner does there reaches you" : only === 'wiki' ? 'wiki edit requests: none from the owner yet' : only === 'requests' ? 'run requests: none from the owner yet' : `owner's turn: still waiting (${waiting.length || 1})\ncheck the queue: pixelriver turn`, exitCode: 1 });
      await sleep(Math.min(POLL_MS, Math.max(1, deadline - Date.now())));
    }
  }
}

/** @param ctx */
export async function run(ctx: TurnCtx) {
  if (ctx.argv[0] === 'wait') return wait({ ...ctx, argv: ctx.argv.slice(1) });
  return list(ctx);
}
