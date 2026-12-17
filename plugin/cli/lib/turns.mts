// The owner's turn: what in this game waits on the owner right now, as rows. A reader: it computes the rows on demand
// from what exists (page tickets in the PixelRiver home, the play and review sessions, the bake-offs' own state, the
// style review, the scenes, the agent's activity record) and stores nothing. `pixelriver turn`, `pixelriver status`, the status line and the hooks all
// print these rows, so they never disagree.
//
//   Row = { id, kind: 'mark'|'pick'|'styles'|'take'|'result'|'unclear'|'request'|'play'|'key'|'approve'|'decide'|'answer', title, detail, since, blocking,
//           state: 'waiting'|'closed'|'building'|'failed', button, to, tell, stamp, subject, facts, window, reopen, old }
//
// `old`: a row that does not block the agent and has waited longer than OLD_ROW_HOURS; the game may have moved past it,
// so it sorts after the fresh rows and the agent is told to ask the owner whether it still stands.
//
// `title`, `detail` and `button` are the owner's words; `subject` and `facts` are the same row in the words an agent
// reads in a terminal. `to` is the row's place in the Home page (`/`: the row itself, where the play row has its
// button; `/review/<id>`: the review that opens there, a round, a pick, the Style Browser, a recipe run's pick among its
// takes or its result to approve; null: it has none, as a key page, which
// opens in a tab of its own), `tell` the sentence the agent relays for a row with no link of its own, `window` whether a page
// of its own is open for it now, `reopen` the command that opens that page again or prints the row's link again (for
// a key or approval page, only once it closed). `stamp` changes when a row has
// something new to hand over. A `closed` row is a page that ended without an answer: nothing can answer it until the
// agent opens it again. The heavy modules (the page server, the play and bake-off stores) load only when a file says
// a row of their kind may exist: the status line calls this on every refresh.
//
// The `answer` rows come from the activity record: the agent stopped at a prompt only its terminal shows (a command to
// approve, a question card: `answer:approve`, `answer:question`, in this session or another one), or its turn ended
// waiting for a reply in chat (`answer`, with the question it ended on). A turn that ended while the agent's own gate
// (its session's: activity.mts ownGate) runs in the background is no answer row: `gate` says what runs instead.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { chatWait, durationText, questionText, readActivity, waitWhat } from './activity.mts';
import { gameHash } from './game-hash.mts';
import { field, isRecord } from './guards.mts';
import { count } from './output.mts';
import { pixelriverHome } from './services/home.mts';
import type { ActivityView, Wait } from './activity.mts';

/** The page kinds whose tickets can be a row (play-page.mts PAGE_KIND; the Connect kinds). */
const PLAY_KIND = 'play';
const CONNECT_KINDS = Object.freeze(['key', 'approve']);
/** How long past its deadline a page ticket still counts as open, and how long a page may take to write its URL. */
const PAGE_GRACE_MS = 10_000;
const PAGE_START_GRACE_MS = 60_000;
/** A Connect page that closed without an answer stays a row this long, so the owner learns it has to be opened again. */
const CLOSED_SHOWN_MS = 30 * 60_000;
/** The kinds of row, in the order `--only` lists them. */
export const TURN_KINDS = Object.freeze(['mark', 'pick', 'styles', 'take', 'result', 'unclear', 'request', 'play', 'key', 'approve', 'decide', 'answer']);

export { gameHash };

const words = (slug: unknown) => String(slug ?? '').replace(/[-_]+/g, ' ').trim();
/** Text from a card, a ticket or a session as part of one line: control, format and line-separator characters become a space. */
const oneLine = (text: unknown) => String(text ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/ {2,}/g, ' ').trim();
const timeOf = (v: unknown) => (typeof v === 'string' ? Date.parse(v) : NaN);
const textOf = (v: unknown) => (typeof v === 'string' ? v : null);
function safe<T>(f: () => T): T | null;
function safe<T>(f: () => T, fallback: T): T;
function safe<T>(f: () => T, fallback: T | null = null): T | null {
  try {
    return f();
  } catch {
    return fallback;
  }
}

/** "21:40": a time of day on this computer's clock, as a page's deadline is told. */
export function clockTime(iso: unknown) {
  const d = new Date(typeof iso === 'string' || typeof iso === 'number' ? iso : NaN);
  if (Number.isNaN(d.getTime())) return null;
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** "asked 14 min ago" for a row's `since` (empty when it is unknown); "asked 5 days ago" from two days on. */
export function askedAgo(since: string | null | undefined, now = new Date()) {
  const t = Date.parse(since ?? '');
  if (!Number.isFinite(t)) return '';
  const sec = Math.max(0, (now.getTime() - t) / 1000);
  return sec >= 48 * 3600 ? `asked ${Math.floor(sec / 86400)} days ago` : `asked ${durationText(sec)} ago`;
}

/** A row that does not block the agent and has waited this long is old: the game may have moved past it. */
export const OLD_ROW_HOURS = 24;

/** Is a page ticket still open: pending and inside its deadline? A ticket that could not be read counts as open. */
function ticketOpen(read: unknown, now: Date) {
  if (!isRecord(read)) return false;
  if (read.error) return true;
  const t = read.ticket;
  if (!isRecord(t) || t.state !== 'pending') return false;
  if (typeof t.expiresAt === 'string') return Date.parse(t.expiresAt) + PAGE_GRACE_MS >= now.getTime();
  return typeof t.createdAt === 'string' && Date.parse(t.createdAt) + PAGE_START_GRACE_MS >= now.getTime();
}

/** When a Connect page closed without an answer, if that is recent enough to show: an ISO time, else null. */
function closedAt(ticket: unknown, now: Date) {
  if (!isRecord(ticket)) return null;
  const expired = ticket.state === 'pending' && typeof ticket.expiresAt === 'string' && Date.parse(ticket.expiresAt) + PAGE_GRACE_MS < now.getTime();
  if (ticket.state !== 'timeout' && !expired) return null;
  const at = timeOf(ticket.finishedAt ?? ticket.expiresAt);
  return Number.isFinite(at) && now.getTime() - at <= CLOSED_SHOWN_MS ? new Date(at).toISOString() : null;
}

/** The ticket file names in the PixelRiver home's pending folder ([] when there is none). */
function pendingNames(home: string) {
  return safe(() => readdirSync(path.join(home, 'pending')).filter((n) => n.endsWith('.json')), []);
}

/** A row's own fields; the rest take their defaults. */
type RowInput = Omit<Row, 'state' | 'blocking' | 'button' | 'to' | 'tell' | 'reopen' | 'window' | 'old'> & Partial<Pick<Row, 'state' | 'blocking' | 'button' | 'to' | 'tell' | 'reopen' | 'window'>>;
const base = (row: RowInput): Row => ({ state: 'waiting', blocking: false, button: null, to: null, tell: null, reopen: null, window: false, old: false, ...row });

/** Does the game hold a look review nobody ended? Read from the session files alone, so no store module loads for a game with none. */
function openReviewExists(root: string) {
  const dir = path.join(root, '.pixelriver', 'play');
  for (const id of safe(() => readdirSync(dir), [])) {
    const session: unknown = safe(() => JSON.parse(readFileSync(path.join(dir, id, 'session.json'), 'utf8')));
    if (isRecord(session) && isRecord(session.review) && !session.ended) return true;
  }
  return false;
}

/** The mark row: the newest round of the game's open look review is not sent, with nothing locked since. */
async function markRow(root: string) {
  const [{ newestReview, readLooks, reviewImages, roundUnsent }, { readTargets }] = await Promise.all([import('./play-review.mts'), import('./game-targets.mts')]);
  const session = safe(() => newestReview(root, { open: true }));
  if (!session || !safe(() => roundUnsent(root, session), false)) return null;
  const latest = session.review.rounds?.at(-1) ?? null;
  const items: Array<{ round?: unknown; kind?: unknown; n?: unknown }> = safe(() => reviewImages(root, session.id), []);
  const mine = latest ? items.filter((im) => im.round === latest.r) : items;
  const looks = safe(() => readLooks(root, session.id), {});
  const marked = mine.filter((im) => field(looks[String(im.n)], 'mark')).length;
  const n = mine.length;
  const what = n && mine.every((im) => (im.kind ?? 'image') === 'image') ? count(n, 'target image') : n ? count(n, 'item') : 'the target images';
  const round = latest?.r ?? 1;
  const targets = safe(() => readTargets(root));
  return base({
    id: 'mark:target-images',
    kind: 'mark',
    title: `Mark ${what}`,
    detail: `Round ${round} · ${marked} of ${n} marked`,
    subject: what,
    facts: `round ${round} · ${marked} of ${n} marked`,
    since: latest?.at ?? session.startedAt ?? null,
    // until a look is locked the build has nothing to match, so the agent waits on this row
    blocking: !(targets?.ok && targets.data?.locks?.length),
    button: n === 1 ? 'Mark it' : 'Mark them',
    // its place is the review in the Home page; the command prints its link line again
    to: '/review/target-images',
    reopen: 'pixelriver targets review',
    stamp: `${round}:${n}`,
  });
}

/** The newest bake-off of an aspect (`current` names its folder), or null. */
function bakeoffData(root: string, aspect: string): Record<string, unknown> | null {
  const dir = path.join(root, '.pixelriver', 'bakeoffs', aspect);
  const cur = safe(() => readFileSync(path.join(dir, 'current'), 'utf8').trim());
  if (!cur || /[\\/]|^\.+$/.test(cur)) return null;
  const data: unknown = safe(() => JSON.parse(readFileSync(path.join(dir, cur, 'bakeoff.json'), 'utf8')));
  return isRecord(data) ? data : null;
}

/** The strings of a list (a list a file holds), [] for anything else. */
const stringsOf = (list: unknown): string[] => (Array.isArray(list) ? list.filter((l): l is string => typeof l === 'string') : []);

/**
 * The two blind letters the agent judge could not separate in a review, sorted: the ones a run ranked first, else the
 * first two of its ranking; [] when it names fewer than two. Home's row and the pick's notice both say these (the
 * bake-off service exports it too; it lives here so that reading the rows loads no service).
 */
export function splitPair(review: unknown) {
  const blind = isRecord(review) && isRecord(review.blind) ? review.blind : null;
  const letters = blind && isRecord(blind.labels) ? Object.keys(blind.labels) : [];
  const agent = isRecord(review) && isRecord(review.agent) ? review.agent : null;
  const known = (list: unknown) => stringsOf(list).filter((l) => letters.includes(l));
  const firsts = known(agent?.firsts);
  const top = firsts.length >= 2 ? firsts.slice(0, 2) : known(agent?.ranking).slice(0, 2);
  return top.length === 2 ? [...top].sort() : [];
}

/**
 * The pick rows, from the bake-offs' own state: an aspect whose newest review waits for the owner's pick (`pending`),
 * a tie the judges left to the owner among them. A row names no maker: the candidates by their count, a tie by the
 * blind letters the judges split between.
 */
function pickRows(root: string) {
  const aspects = safe(() => readdirSync(path.join(root, '.pixelriver', 'bakeoffs'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name), []);
  const rows: Row[] = [];
  for (const aspect of aspects.slice(0, 200)) {
    const data = bakeoffData(root, aspect);
    if (!data || data.status === 'decided' || data.decision || !Array.isArray(data.reviews)) continue;
    const review: unknown = data.reviews.filter((r: unknown) => isRecord(r) && r.status !== 'replaced').at(-1);
    if (!isRecord(review) || review.status !== 'pending') continue;
    const n = Array.isArray(data.candidates) ? data.candidates.length : 0;
    const tie = Boolean(isRecord(review.agent) && review.agent.tie);
    const split = tie ? splitPair(review) : [];
    const candidates = n ? count(n, 'candidate') : 'the candidates';
    rows.push(base({
      id: `pick:${aspect}`,
      kind: 'pick',
      title: `Pick the ${words(aspect)}`,
      detail: tie ? `The judges split${split.length === 2 ? ` between ${split[0]} and ${split[1]}` : ''}. Close-ups are added` : `${candidates}, makers hidden`,
      subject: words(aspect),
      facts: tie ? `${candidates}, blind · the judges tied${split.length === 2 ? ` between ${split[0]} and ${split[1]}` : ''}` : `${candidates}, blind`,
      since: textOf(review.at),
      button: 'Pick one',
      // its place is the review in the Home page; the command prints its link line again
      to: `/review/${aspect}`,
      reopen: `pixelriver bakeoff review ${aspect}`,
      stamp: String(review.id ?? ''),
    }));
  }
  return rows;
}

/**
 * The recipe rows (recipe-home.mts): a recipe run that waits on the person's pick among a step's takes (`take`) or on
 * their approval of its result (`result`), by the game's rules for who picks and who approves; a wait that is the
 * agent's is no row, and one the person answered (a choice written, not folded yet) waits for the agent, not for them.
 * An open run whose paid call may have gone through is a row (`unclear`: the owner checks their account), and so is a
 * run request the agent asked the owner about in chat (`request`): the Workshop's "Waiting for you" and these rows are
 * one count. Nothing loads for a game with neither a runs folder nor a requests folder.
 */
async function recipeRows(root: string, env: Record<string, string | undefined>) {
  const runs = existsSync(path.join(root, '.pixelriver', 'recipes', 'runs'));
  const requests = existsSync(path.join(root, '.pixelriver', 'recipes', 'requests'));
  if (!runs && !requests) return [];
  // the rows the last reader kept, read with stats alone when no run changed since; else the runs are read (and kept)
  const kept = runs ? (await import('./recipe-rows.mts')).cachedRecipeRows(root, env) : [];
  const home = !runs || !kept || requests ? await import('./recipe-home.mts') : null;
  const rows = kept ?? (home ? home.recipeRowFacts(root, env) : []);
  // the requests' rows are read from their store each time: its changes are not in the runs' stamps the kept rows follow
  const asked = requests && home ? home.requestRowFacts(root, env) : [];
  return [...rows, ...asked].map((r) => base({ ...r }));
}

/**
 * The styles row: the game's style review (`pixelriver styles browse`) is open and the owner has not sent their picks.
 * The file is looked at first, so no module loads for a game with no review or one that was sent; the review itself
 * is read the way the Style Browser reads it (styles-review.mts), so the row and the page never disagree. `stamp`
 * changes when the owner asks for a service to be set up: that is handed to the agent while the row stays.
 */
async function stylesRow(root: string) {
  const raw: unknown = safe(() => JSON.parse(readFileSync(path.join(root, '.pixelriver', 'styles', 'review.json'), 'utf8')));
  if (typeof raw !== 'object' || raw === null || !('status' in raw) || raw.status !== 'pending') return null;
  const { readStylesReview } = await import('./styles-review.mts');
  const review = readStylesReview(root);
  if (!review || review.status !== 'pending') return null;
  const upTo = review.max === 1 ? 'one style' : `up to ${review.max} styles`;
  const picked = review.draft.length ? ` · ${review.draft.length} picked so far` : '';
  return base({
    id: `styles:${review.id}`,
    kind: 'styles',
    title: 'Pick your look',
    detail: `${upTo[0].toUpperCase()}${upTo.slice(1)}${picked}`,
    subject: 'the look',
    facts: `${upTo}${picked}`,
    since: review.at,
    button: 'Pick styles',
    // its place is the Style Browser in the Home page; the command prints its link line again
    to: '/review/styles',
    reopen: 'pixelriver styles browse',
    stamp: `${review.id}:${review.status}:${review.setup.length}`,
  });
}

/** The play row: the Play window is open on a checkpoint the owner has not answered. */
async function playRow(root: string, home: string, now: Date) {
  const { readTicketResult } = await import('./services/pages.mts');
  const read = readTicketResult(home, PLAY_KIND, `game-${gameHash(root)}`);
  const ticket = 'ticket' in read ? read.ticket : null;
  if (!ticketOpen(read, now) || !ticket) return null;
  const { readSession, undeliveredDevices, undeliveredNotes, undeliveredVerdicts, windowVerdicts } = await import('./play.mts');
  const id: unknown = isRecord(ticket.payload) ? ticket.payload.session : undefined;
  if (typeof id !== 'string') return null;
  const session = safe(() => readSession(root, id));
  if (!session || session.ended) return null;
  const waiting = safe(() => undeliveredNotes(root, id).length + undeliveredVerdicts(root, id).length + undeliveredDevices(root, id).length, 0);
  const watch = { session: id, stamp: String(waiting), waiting };
  if (!isRecord(session.checkpoint) || safe(() => windowVerdicts(root, id), []).length) return { watch, row: null };
  const area = words(session.checkpoint.area) || 'game';
  const state = session.buildError ? 'failed' : session.building ? 'building' : 'waiting';
  // "Building build 15 · 14 s (about 20 s last time)": which build, for how long, and how long the last one took
  const since = timeOf(field(session.building, 'since'));
  const lastMs = Number(field(session.build, 'ms'));
  // session.building!: a safe-integer n proves it is there
  const building = Number.isSafeInteger(field(session.building, 'n')) && Number.isFinite(since)
    ? `Building build ${session.building!.n} · ${durationText(Math.max(0, (now.getTime() - since) / 1000))}${lastMs > 0 ? ` (about ${durationText(lastMs / 1000)} last time)` : ''}`
    : 'Building the game';
  return {
    watch,
    row: base({
      id: `play:${session.checkpoint.area ?? 'game'}`,
      kind: 'play',
      state,
      title: `Play the ${area}`,
      detail: state === 'failed' ? 'The build failed. Your agent is on it. This row comes back when it builds.' : state === 'building' ? building : 'About a minute of play, then one question',
      subject: area,
      facts: state === 'failed' ? 'the build failed' : state === 'building' ? 'building' : `the window asks "${oneLine(session.checkpoint.question).slice(0, 80)}"`,
      since: textOf(ticket.createdAt) ?? textOf(session.startedAt),
      button: state === 'waiting' ? 'Play it' : null,
      // its place is the row itself: the Home page starts Play from it
      to: '/',
      reopen: 'pixelriver play',
      window: true,
      stamp: String(waiting),
    }),
  };
}

/**
 * The display name of a service, from its card ("Lumen Forge"), else its id, as part of one line: a game's own card
 * is text nobody checked, and its name is printed inside a `tell the owner:` sentence.
 */
async function serviceName(home: string, root: string, id: string) {
  let name: unknown = null;
  try {
    const { loadCards } = await import('./services/cards.mts');
    name = loadCards({ home, projectRoot: root }).providers.get(id)?.name;
  } catch {
    name = null; // no card that reads: the id names the service
  }
  return (typeof name === 'string' ? oneLine(name).slice(0, 60).trim() : '') || oneLine(id).slice(0, 60).trim() || 'the service';
}

/** The key and approve rows: a Connect page opened from this game that is open, or closed without an answer. */
async function connectRows(root: string, home: string, names: string[], now: Date, agentWaits: boolean) {
  const game = gameHash(root);
  const rows: Row[] = [];
  for (const file of names) {
    const kind = CONNECT_KINDS.find((k) => file.startsWith(`${k}-`));
    if (!kind) continue;
    const ticket: unknown = safe(() => JSON.parse(readFileSync(path.join(home, 'pending', file), 'utf8')));
    if (!isRecord(ticket) || !isRecord(ticket.payload)) continue;
    const from = ticket.payload.game;
    if (typeof from !== 'string' || (from !== game && !from.endsWith(`-${game}`))) continue;
    const name = file.slice(kind.length + 1, -'.json'.length);
    const open = ticketOpen({ ticket }, now);
    const closed = open ? null : closedAt(ticket, now);
    if (!open && !closed) continue;
    const service = typeof ticket.payload.provider === 'string' ? ticket.payload.provider : name;
    const label = await serviceName(home, root, service);
    const page = kind === 'key' ? 'key page' : 'approval page';
    const until = typeof ticket.expiresAt === 'string' ? clockTime(ticket.expiresAt) : null;
    const again = kind === 'key' ? `pixelriver keys add ${name}` : `pixelriver services approve ${name}`;
    rows.push(base({
      id: `${kind}:${name}`,
      kind,
      state: open ? 'waiting' : 'closed',
      title: kind === 'key' ? `Paste your ${label} key` : `Approve ${label}`,
      detail: open
        ? `The ${page} is open in its own tab${until ? ` until ${until}` : ''}.`
        : `The ${page} closed at ${clockTime(closed)}. Tell your agent: open the ${page} again.`,
      subject: name,
      facts: open ? `${page} open${until ? ` until ${until}` : ''}` : `${page} closed at ${clockTime(closed)} · open it again: ${again}`,
      since: textOf(ticket.createdAt),
      // the agent can go on with other work while a Connect page is open, unless it already stopped to wait
      blocking: open && agentWaits,
      tell: open ? `the ${label} ${page} is open in your browser` : null,
      reopen: open ? null : again,
      window: open,
      // nothing of the page itself (not its ticket id, its address or its card pin), and for an open page nothing that
      // changes when the page is opened again: a new link is no answer
      stamp: open ? 'open' : `closed:${closed}`,
    }));
  }
  return rows;
}

/** A scene round as scenes.json holds it once scored: its number and mean score, checked (the file is read, not trusted). */
const isScoredRound = <T,>(r: T): r is T & { n: number; mean: number; at?: unknown } => isRecord(r) && typeof r.n === 'number' && typeof r.mean === 'number';

/** The decide rows: a scene that stopped getting closer to its target, with no decision recorded. */
async function decideRows(root: string) {
  if (!existsSync(path.join(root, 'pixelriver', 'targets', 'scenes.json'))) return [];
  const [{ readScenes }, { plateauOf }, { stopDecision }] = await Promise.all([import('./scene-store.mts'), import('./scene-plateau.mts'), import('./scene-stopped.mts')]);
  const read = readScenes(root);
  if (!read.ok || !read.data) return [];
  const rows: Row[] = [];
  for (const [id, scene] of Object.entries(read.data.scenes ?? {})) {
    if (!isRecord(scene) || scene.closed || !Array.isArray(scene.rounds)) continue;
    const plateau = safe(() => plateauOf(root, id, scene, { git: false }));
    if (!plateau || safe(() => stopDecision(root, id, scene, { git: false }))) continue;
    const scored = scene.rounds.filter(isScoredRound).sort((a, b) => a.n - b.n);
    const last = scored.at(-1);
    if (!last) continue;
    const score = `${last.mean.toFixed(1)} of 10`;
    const name = words(id);
    rows.push(base({
      id: `decide:${id}`,
      kind: 'decide',
      title: `See how close the ${name} is`,
      detail: `It stopped getting closer at ${score}. Close enough?`,
      subject: name,
      facts: `stopped getting closer at ${score} · round ${last.n}`,
      since: textOf(last.at),
      button: 'See how close',
      tell: `the ${name} stopped getting closer to the look you picked, at ${score}: is that close enough, or should I keep going?`,
      stamp: String(last.n),
    }));
  }
  return rows;
}

export type Row = { id: string, kind: string, title: string, detail: string, since: string|null, blocking: boolean,
  state: 'waiting'|'closed'|'building'|'failed', button: string|null, to: string|null, tell: string|null,
  stamp: string, subject: string, facts: string, window: boolean, reopen: string|null, old: boolean };

/**
 * The row for a prompt only a terminal shows, or null: this session's (activity `wait`), else another session's
 * (`sideWait`). It blocks: the agent can do nothing until the owner answers there, and no page or chat answers it.
 */
function promptRow(a: ActivityView): Row | null {
  const own = a.state === 'waiting-on-owner' && a.wait ? { wait: a.wait, command: a.command, tool: a.tool, since: a.startedAt ?? a.at, session: null } : null;
  // the questions an asynchronous question tool asked are answered in chat: no terminal prompt holds the agent
  if (own && chatWait(own)) return answerRow(a);
  if (a.sideWait && chatWait(a.sideWait)) return base({ id: 'answer:question', kind: 'answer', title: `Answer session ${a.sideWait.session}'s questions in its chat`, detail: `Session ${a.sideWait.session} asked you questions and waits for your answer there`, subject: 'in chat', facts: `${waitWhat(a.sideWait)} in the chat of session ${a.sideWait.session}`, since: a.sideWait.since, blocking: true, stamp: `question:${a.sideWait.since}` });
  const w: { wait: Wait; command?: string; tool?: string; since: string; session: string | null } | null = own ?? a.sideWait ?? null;
  if (!w) return null;
  const command = w.command ? oneLine(w.command) : '';
  const tool = w.tool ? oneLine(w.tool) : '';
  const where = w.session ? `session ${w.session}'s terminal` : 'your terminal';
  const title = w.wait === 'question' ? `Answer the question in ${where}` : command ? `Approve the command in ${where}: ${command}` : `Approve ${tool || 'a tool call'} in ${where}`;
  return base({
    id: `answer:${w.wait}`,
    kind: 'answer',
    title,
    detail: w.session ? `Session ${w.session} is stopped at a prompt only its terminal shows` : 'Your agent is stopped at a prompt only its terminal shows',
    subject: 'in the terminal',
    facts: `${waitWhat({ wait: w.wait, command: command || undefined, tool: tool || undefined })} in the terminal${w.session ? ` of session ${w.session}` : ''}`,
    since: w.since,
    blocking: true,
    stamp: `${w.wait}:${w.since}`,
  });
}

/** The row for a turn that ended waiting for a reply in chat, with the question it ended on when there was one. */
function answerRow(a: ActivityView): Row {
  const asked = questionText(a.question);
  return base({
    id: 'answer',
    kind: 'answer',
    title: 'Answer your agent in chat',
    detail: asked ? `It asks: ${asked}` : 'It is waiting for your reply',
    subject: 'in chat',
    facts: asked ? `the agent asks: ${asked}` : 'the agent waits for a reply in chat',
    since: a.startedAt ?? a.at ?? null,
    blocking: true,
    stamp: String(a.startedAt ?? ''),
  });
}

/**
 * What waits on the owner in this game, and what `pixelriver turn wait` watches beside it. `rows` are in Home's order:
 * the rows that block the agent first, then the oldest first. `play` is the open Play window's session and how many of
 * its notes, verdicts and device checks no wait has handed over yet (null with no window): a note is an answer too,
 * though a window with no checkpoint is no row. `gate`, while the agent's own gate runs (its session's: activity.mts
 * ownGate; gate-run.mts gateRunText): what the agent waits on instead of the owner. Never throws: a store that cannot be read gives no row.
 * @param root the game's folder
 */
export async function turnsWatch(root: string, { home, env = process.env, now = new Date() }: { home?: string; env?: Record<string, string | undefined>; now?: Date } = {}): Promise<{ rows: Row[]; play: { session: string; stamp: string; waiting: number } | null; gate?: string }> {
  const rows: Row[] = [];
  let play: { session: string; stamp: string; waiting: number } | null = null;
  const activity = safe(() => readActivity(root, { now }));
  // the agent stopped for the owner: at a terminal prompt, or at the end of a turn while no gate of its own runs (another
  // session's gate is not what this agent waits on)
  const agentWaits = activity?.state === 'waiting-on-owner' && (Boolean(activity.wait) || !activity.ownGate);
  const dir = safe(() => home ?? pixelriverHome(env));
  const names = dir ? pendingNames(dir) : [];
  const hash = gameHash(root);
  const step = async <T,>(f: () => T | Promise<T>): Promise<T | null> => {
    try {
      return await f();
    } catch {
      return null; // a module that would not load, a store that does not read: no row of that kind is known
    }
  };
  if (openReviewExists(root)) {
    const row = await step(() => markRow(root));
    if (row) rows.push(row);
  }
  rows.push(...((await step(() => pickRows(root))) ?? []));
  const styles = await step(() => stylesRow(root));
  if (styles) rows.push(styles);
  rows.push(...((await step(() => recipeRows(root, env))) ?? []));
  if (dir && names.includes(`${PLAY_KIND}-game-${hash}.json`)) {
    const r = await step(() => playRow(root, dir, now));
    if (r?.row) rows.push(r.row);
    play = r?.watch ?? null;
  }
  if (dir && names.some((n) => CONNECT_KINDS.some((k) => n.startsWith(`${k}-`)))) {
    rows.push(...((await step(() => connectRows(root, dir, names, now, agentWaits))) ?? []));
  }
  rows.push(...((await step(() => decideRows(root))) ?? []));
  const prompt = activity ? promptRow(activity) : null;
  if (prompt) rows.push(prompt);
  else if (activity && !rows.length && agentWaits) rows.push(answerRow(activity));
  const at = (r: Row) => (Number.isFinite(Date.parse(r.since ?? '')) ? Date.parse(r.since ?? '') : Number.MAX_SAFE_INTEGER);
  for (const r of rows) r.old = !r.blocking && r.state === 'waiting' && at(r) < now.getTime() - OLD_ROW_HOURS * 3600_000;
  // what blocks the agent first, then the fresh rows, oldest first; the old rows last
  rows.sort((a, b) => Number(b.blocking) - Number(a.blocking) || Number(a.old) - Number(b.old) || at(a) - at(b));
  // the gate this agent waits on: its own session's, never another session's run under this session's rows
  return { rows, play, ...(activity?.gate && activity.ownGate ? { gate: activity.gate } : {}) };
}

/**
 * The game's open Play window, as turnsWatch tells it (`{ session, stamp, waiting }`: `waiting` counts what the
 * owner sent there that no wait has handed over), or null, without reading anything else: no play ticket in the
 * PixelRiver home, and nothing loads.
 */
export async function openPlayWindow(root: string, { home, env = process.env, now = new Date() }: { home?: string; env?: Record<string, string | undefined>; now?: Date } = {}) {
  const dir = safe(() => home ?? pixelriverHome(env));
  if (!dir || !existsSync(path.join(dir, 'pending', `${PLAY_KIND}-game-${gameHash(root)}.json`))) return null;
  try {
    return (await playRow(root, dir, now))?.watch ?? null;
  } catch {
    return null; // a store that does not read: no window is known
  }
}

/**
 * The notes in the game's open Play window that a wait handed over and the agent never answered (play.mts
 * unansweredNotes): `{ session, notes: [{ n, rev }] }`, or null with no window open. A closed window's notes are left
 * out: the player sees no reply there. `at`: when the wait handed the note over. Never throws.
 */
export async function unansweredPlayNotes(root: string, { home, env = process.env, now = new Date() }: { home?: string; env?: Record<string, string | undefined>; now?: Date } = {}): Promise<{ session: string; notes: Array<{ n: number; rev: number; at: number }> } | null> {
  const open = await openPlayWindow(root, { home, env, now });
  if (!open) return null;
  try {
    const { owedSince, unansweredNotes } = await import('./play.mts');
    return { session: open.session, notes: unansweredNotes(root, open.session, now).map((n) => ({ n: n.n, rev: n.rev ?? 1, at: owedSince(n) ?? 0 })) };
  } catch {
    return null;
  }
}

/**
 * What is unanswered, one word per note hand-over (session, note, revision, when): a note joins with a new word, a note
 * the agent answers only leaves; '' when nothing is.
 */
export const unansweredNotesSignature = (u: Awaited<ReturnType<typeof unansweredPlayNotes>>) => (u?.notes ?? []).map((n) => `${u?.session}:${n.n}.${n.rev}@${n.at}`).join(' ');

/** "play notes: 2 handed over and never answered: …": what SessionStart, `pixelriver turn` and the hooks say for them. */
export const unansweredNotesLine = (n: number) => `play notes: ${n} handed over and never answered (the owner's Play window shows them as seen). Read them with pixelriver play notes --full and reply on each with pixelriver play reply <n> --say "<what you did>"`;

/**
 * The rows that wait on the owner in this game, in Home's order (the blocking ones first, then the oldest first).
 * @param root the game's folder
 */
export async function ownerTurns(root: string, opts: { home?: string; env?: Record<string, string | undefined>; now?: Date } = {}): Promise<Row[]> {
  return (await turnsWatch(root, opts)).rows;
}

/** "pick orchard trees": a row in the fewest words an agent can tell it by. */
export const rowName = (row: Pick<Row, 'kind' | 'subject'>) => `${row.kind} ${row.subject}`;

/**
 * The one line that says what waits: `owner's turn: 2 waiting (pick orchard trees · key lumenforge)`. With `now`, each
 * row says how long it has waited (`pick orchard trees, 14 min`). Empty for no rows.
 */
export function turnsLine(rows: readonly Row[], { now }: { now?: Date } = {}) {
  if (!rows?.length) return '';
  const age = (r: Row) => {
    const t = Date.parse(r.since ?? '');
    return now && Number.isFinite(t) ? `, ${durationText(Math.max(0, (now.getTime() - t) / 1000))}` : '';
  };
  const shown = rows.slice(0, 4).map((r) => `${rowName(r)}${age(r)}`);
  return `owner's turn: ${rows.length} waiting (${shown.join(' · ')}${rows.length > 4 ? ' · …' : ''})`;
}
