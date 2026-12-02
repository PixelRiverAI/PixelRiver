// `pixelriver turn`: what waits on the owner in this game, and the one wait for all of it.
//   pixelriver turn                                    the rows, in Home's order, and what the agent says about each
//                                                      (and how many of the owner's wiki edit requests wait for a hand-over,
//                                                      take-backs of ones the agent had apart, and the ones that no
//                                                      longer read)
//   pixelriver turn wait [--only <kind>] [--timeout d] block until the owner answers anything, then print what that
//                                                      kind's own wait prints (targets, bakeoff, styles, play, keys, services,
//                                                      and wiki edits for the owner's wiki edit requests);
//                                                      a page that closed is no wait: it is told at once
// The rows come from turns.mts (a reader: nothing is stored). The link line is for the first row that has a place in
// the game's Home page (home-link.mts decides which link: the plain address while a tab is open, else a tokened link
// from a new Home). A row with no place in Home carries a `tell the owner:` sentence the agent relays. While the
// agent's own gate runs in the background, `agent:` says so: the agent waits on it, not on the owner.
import { askedAgo, rowName, turnsWatch, TURN_KINDS } from '../turns.mts';
import { ownerLink, touchHome } from '../home-link.mts';
import { damagedEdits, editsDamagedLine, waitingWords } from '../hooks/edit-requests.mts';
import { homeTabOpen, startListening } from '../listening.mts';
import { CliError, count, usage } from '../output.mts';
import { nearestProjectRoot } from '../project.mts';
import { pixelriverHome } from '../services/home.mts';
import type { Row } from '../turns.mts';
import type { DamagedEdit } from '../hooks/edit-requests.mts';
import type { EditRecord } from '../wiki-edits.mts';
import type { CommandContext, CommandResult } from './index.mts';

/** How long `turn wait` waits unless --timeout says otherwise: as long as the longest wait of a kind. */
const WAIT_TIMEOUT_MS = 60 * 60 * 1000;
/** How often the rows are read while waiting. */
const POLL_MS = 1000;
/** The timeout a kind's own wait gets once its row moved: what it hands over is already there. */
const HAND_OVER = '1s';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Env = Record<string, string | undefined>;
/**
 * The command's context; `deps` are test doubles: the clock, the Home link, and `undeliveredEdits`, the owner's wiki edit
 * requests no hand-over covered (wiki-edits.mts).
 */
type TurnCtx = CommandContext & { env?: Env; deps?: { now?: Date; ownerLink?: typeof ownerLink; undeliveredEdits?: (root: string) => EditRecord[] } & Record<string, unknown> };
/** The open Play window as turnsWatch tells it. */
type Play = { session: string; stamp: string; waiting: number } | null;
/** A row a wait handed over: a whole row, or one made for an answer that came before the wait (a round, a note). */
type Handed = Pick<Row, 'id' | 'kind' | 'subject'>;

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
export function rowLine(row: Pick<Row, 'kind' | 'subject' | 'facts' | 'since' | 'tell'>, now = new Date()) {
  const parts = [row.subject, row.facts, askedAgo(row.since, now)].filter(Boolean);
  const line = `  ${row.kind.padEnd(8)} ${parts.join(' · ')}`;
  return row.tell ? `${line}\n${' '.repeat(11)}tell the owner: ${row.tell}` : line;
}

/** "Your turn: play the core loop": the label of a row's link, its title with a small first letter. */
export const linkLabel = (row: Pick<Row, 'title' | 'kind' | 'subject'>) => `Your turn: ${row.title ? row.title[0].toLowerCase() + row.title.slice(1) : rowName(row)}`;

/** The bold link line that ends the agent's message: `**[Your turn: play the core loop](<url>)**`. */
export const linkLineFor = (row: Pick<Row, 'title' | 'kind' | 'subject'>, url: string) => `**[${linkLabel(row)}](${url})**`;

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
 * The text of `pixelriver turn`. A row with a place in Home gives the link line (the first such row's). `next:` is the wait while a
 * wait can return for some row or `edits` (the owner's wiki edit requests no hand-over covered: no row, they wait on the
 * agent) or `takenBack` (the owner's take-backs of requests the agent had, which it is not told of) wait; with only
 * closed pages it is the command that opens the first one again, and with only a reply in chat to wait for there is
 * none. `gate`: the agent's own gate that runs, said as `agent: <gate>`. `damaged`: the owner's wiki edit requests that
 * no longer read, named on a line of their own (nothing a wait returns for).
 */
export function turnText(rows: readonly Row[], { now = new Date(), linkLine = null, gate = null, edits = 0, takenBack = 0, damaged = [] }: { now?: Date; link?: string | null; linkLine?: string | null; gate?: string | null; edits?: number; takenBack?: number; damaged?: readonly DamagedEdit[] } = {}) {
  const agent = gate ? [`agent: ${gate}`] : [];
  const wiki = [...(edits > 0 || takenBack > 0 ? [editsLine(edits, takenBack)] : []), ...(damaged.length ? [editsDamagedLine(damaged)] : [])];
  const lines = rows.length ? [`owner's turn: ${rows.length} waiting`, ...rows.map((r) => rowLine(r, now)), ...agent, ...wiki] : ["owner's turn: nothing waiting", ...agent, ...wiki];
  if (linkLine) lines.push('link line (the last line of your message, alone, bold):', linkLine);
  const closed = rows.find((r) => r.state === 'closed' && r.reopen);
  if (rows.some(waitable) || edits > 0 || takenBack > 0) lines.push('next: pixelriver turn wait (in the background)');
  else if (closed) lines.push(`next: ${closed.reopen}`);
  return lines.join('\n');
}

/** `pixelriver turn`. */
async function list(ctx: TurnCtx): Promise<CommandResult> {
  if (ctx.argv.length) usage('pixelriver turn takes no arguments (pixelriver turn wait blocks until the owner answers)');
  const root = requireProject(ctx.cwd);
  const env = ctx.env ?? process.env;
  const now = ctx.deps?.now ?? new Date();
  const home = pixelriverHome(env);
  const { rows, gate } = await turnsWatch(root, { home, env, now });
  touchHome(root, { home, env });
  // the link is for the first row that has a place in Home; a row that waits on a page that closed has none to follow
  const place = rows.find((r) => r.to && r.state !== 'closed');
  let link: string | null = null;
  if (place?.to) {
    try {
      link = (await (ctx.deps?.ownerLink ?? ownerLink)(root, { to: place.to, home, env, deps: ctx.deps ?? {} })).url;
    } catch (err) {
      if (!(err instanceof CliError)) throw err;
      link = null; // Home could not start: the rows are told all the same, and the row's own command still opens its window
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
  return {
    data: { rows, link, linkLine, ...(gate ? { gate } : {}), ...(edits ? { edits } : {}), ...(takenBack ? { takenBack } : {}), ...(damaged.length ? { damaged } : {}) },
    text: turnText(link ? rows : rows.map((r) => ({ ...r, to: null })), { now, linkLine, gate, edits, takenBack, damaged }),
  };
}

/** A command module as a wait loads it. */
type CommandModule = { run: (ctx: CommandContext) => Promise<CommandResult> };
type WaitPlan = { load: () => Promise<CommandModule>; argv: string[]; flags?: Record<string, string> };

/** The kind's own wait for a row that moved: the command module, and the arguments its wait takes. */
const WAITS: Readonly<Record<string, (row: Handed, play: Play) => WaitPlan>> = Object.freeze({
  mark: () => ({ load: () => import('./targets.mts'), argv: ['wait'] }),
  pick: (row) => ({ load: () => import('./bakeoff.mts'), argv: ['wait', row.id.slice('pick:'.length)] }),
  styles: () => ({ load: () => import('./styles.mts'), argv: ['wait'] }),
  play: (row, play): WaitPlan => ({ load: () => import('./play.mts'), argv: ['wait'], flags: play?.session ? { session: play.session } : {} }),
  key: (row) => ({ load: () => import('./keys.mts'), argv: ['wait', row.id.slice('key:'.length)] }),
  approve: (row) => ({ load: () => import('./services.mts'), argv: ['wait', row.id.slice('approve:'.length)] }),
  // the owner's wiki edit requests: no row (they wait on the agent, not on the owner), handed over like a note
  wiki: () => ({ load: () => import('./wiki.mts'), argv: ['edits', 'wait'] }),
});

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
    if (!(err instanceof CliError) || row.kind === 'wiki') throw err;
    const fix = fixOf(err);
    return { data: { error: err.message, fix }, text: `${rowName(row)} is no longer waiting: ${err.message}${fix ? `\nfix: ${fix}` : ''}`, exitCode: row.kind === 'styles' ? 1 : 0 };
  }
}

/** A look review's sends no wait has handed over yet: its round was sent before this wait began. */
async function unsentHandOver(root: string) {
  try {
    const { newestReview, readSends } = await import('../play-review.mts');
    const session = newestReview(root, { open: true });
    const sends: unknown = session ? readSends(root, session.id) : [];
    return Array.isArray(sends) && sends.some((s: unknown) => typeof s === 'object' && s !== null && !Reflect.get(s, 'delivered')) ? session : null;
  } catch {
    return null;
  }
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
  if (only !== undefined && (typeof only !== 'string' || ![...rowKinds, 'wiki'].includes(only))) usage(`--only takes one kind of row (${rowKinds.join(', ')}) or wiki (the owner's wiki edit requests)`);
  const { parseDuration } = await import('../services/pages.mts');
  const timeoutMs = ctx.flags.timeout === undefined ? WAIT_TIMEOUT_MS : parseDuration(String(ctx.flags.timeout));
  const root = requireProject(ctx.cwd);
  const env = ctx.env ?? process.env;
  const home = pixelriverHome(env);
  const wants = (kind: string) => only === undefined || only === kind;
  type Read = { rows: Row[]; closed: Row[]; play: Play };
  const read = async (): Promise<Read> => {
    const w = await turnsWatch(root, { home, env });
    touchHome(root, { home, env });
    const rows = w.rows.filter((r) => wants(r.kind));
    return { rows: rows.filter(waitable), closed: rows.filter((r) => r.state === 'closed'), play: wants('play') ? w.play : null };
  };
  const closedData = (rows: Row[]) => rows.map((r) => ({ id: r.id, kind: r.kind, subject: r.subject, reopen: r.reopen }));
  const answered = async (row: Handed, read: Read): Promise<CommandResult> => told(row, await handOver(ctx, row, read.play), read);
  /** What `row`'s own wait handed over (`r`), with the rows still waiting and the pages that closed. */
  const told = (row: Handed, r: CommandResult, { rows, closed }: Read): CommandResult => {
    const still = rows.filter((x) => x.id !== row.id);
    const shut = closed.filter((x) => x.id !== row.id);
    // a wait that failed (a page that timed out, a round nobody sent) says so itself: the row closed, unanswered
    const lines = [`${(r.exitCode ?? 0) === 0 ? 'answered' : 'closed'}: ${rowName(row)}`, String(r.text ?? '').trimEnd(), ...shut.map(closedLine)];
    if (still.length) lines.push(`still waiting: ${still.map(rowName).join(' · ')}`);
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
    const start = await read();
    const deadline = Date.now() + timeoutMs;
    let known = new Map<string, Row>(start.rows.map((r) => [r.id, r]));
    for (;;) {
      listen.beat();
      const now = await read();
      // a round or a note sent before this wait began (or between two polls) is handed over first
      if (wants('mark') && (await unsentHandOver(root))) return answered({ id: 'mark:target-images', kind: 'mark', subject: 'the round' }, { ...now, play: null });
      if (now.play?.waiting) return answered({ id: 'play:notes', kind: 'play', subject: count(now.play.waiting, 'note') }, now);
      // the picks, or a setup request, the owner gave in the Style Browser before this wait began (or between two polls)
      const styles = wants('styles') ? await stylesHandOver(root) : null;
      if (styles) return answered({ id: `styles:${styles}`, kind: 'styles', subject: 'the look' }, now);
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
      // a row that is gone (answered, or its page closed), or one with something new to hand over
      for (const [id, was] of known) {
        const is = now.rows.find((r) => r.id === id);
        // a styles row whose stamp moved has nothing left to hand over (the check above took what there was, or another
        // wait did): it goes on waiting
        if (is && is.kind === 'styles' && is.stamp !== was.stamp) known.set(id, is);
        else if (!is || is.stamp !== was.stamp) return answered(was, now);
      }
      // rows that arrived while waiting are waited on too
      known = new Map<string, Row>([...known, ...now.rows.filter((r) => !known.has(r.id)).map((r): [string, Row] => [r.id, r])]);
      const waiting = [...known.values()];
      // a Home tab that is open is waited on: the owner may start Play there, or answer what comes
      const homeOnly = !waiting.length && !now.play && only === undefined && homeTabOpen(root);
      if (!waiting.length && !now.play && !homeOnly && only !== 'wiki') {
        // nothing a wait can return for: a page that closed is told at once, with the command that opens it again
        if (!now.closed.length) return withDamaged({ data: { answered: null, waiting: [], closed: [] }, text: "owner's turn: nothing waiting" });
        const again = now.closed.find((r) => r.reopen);
        return withDamaged({ data: { answered: null, waiting: [], closed: closedData(now.closed) }, text: [...now.closed.map(closedLine), ...(again ? [`next: ${again.reopen}`] : [])].join('\n'), exitCode: 1 });
      }
      if (Date.now() >= deadline) return withDamaged({ data: { answered: null, waiting, closed: closedData(now.closed), ...(homeOnly ? { home: 'open' } : {}) }, text: homeOnly ? "owner's turn: nothing yet, and Home is open: run pixelriver turn wait again (in the background) so what the owner does there reaches you" : only === 'wiki' ? 'wiki edit requests: none from the owner yet' : `owner's turn: still waiting (${waiting.length || 1})`, exitCode: 1 });
      await sleep(Math.min(POLL_MS, Math.max(1, deadline - Date.now())));
    }
  }
}

/** @param ctx */
export async function run(ctx: TurnCtx) {
  if (ctx.argv[0] === 'wait') return wait({ ...ctx, argv: ctx.argv.slice(1) });
  return list(ctx);
}
