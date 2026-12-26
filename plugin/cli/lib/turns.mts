// The owner's turn: what in this game waits on the owner right now, as rows. A reader: it computes the rows on demand
// from what exists (page tickets in the PixelRiver home, the play and review sessions, the bake-offs' own state, the
// style review, the scenes, the agent's activity record) and stores nothing. `pixelriver turn`, `pixelriver status`, the status line and the hooks all
// print these rows, so they never disagree.
//
//   Row = { id, kind: 'interview'|'mark'|'pick'|'styles'|'take'|'result'|'unclear'|'request'|'play'|'key'|'approve'|'decide'|'answer', title, detail, since, blocking,
//           state: 'waiting'|'closed'|'building'|'failed', button, to, tell, stamp, subject, facts, window, reopen, old }
//
// `old`: a row that does not block the agent and has waited longer than OLD_ROW_HOURS; the game may have moved past it,
// so it sorts after the fresh rows and the agent is told to ask the owner whether it still stands.
//
// `title`, `detail` and `button` are the owner's words; `subject` and `facts` are the same row in the words an agent
// reads in a terminal. `to` is the row's place in the Home page (`/`: the row itself, where the play row has its
// button; `/new-game`: the interview or the design review in Studio; `/review/<id>`: the review that opens there, a round, a pick, the Style Browser, a recipe run's pick among its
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
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { awaitedHelpers, chatWait, durationText, questionText, readActivity, waitWhat } from './activity.mts';
import { gameHash, playPageNames, playTicket } from './game-hash.mts';
import { field, isRecord } from './guards.mts';
import { listensFor } from './listening.mts';
import { count } from './output.mts';
import { lastHold } from './owner-hold.mts';
import { pixelriverHome } from './services/home.mts';
import { ID_RE, keyAddCommand } from './services/pathutil.mts';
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
export const TURN_KINDS = Object.freeze(['interview', 'mark', 'pick', 'styles', 'take', 'result', 'unclear', 'request', 'play', 'key', 'approve', 'decide', 'answer']);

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

/** An ended review can still have an approved send waiting. Avoid loading the store for games without a review. */
function reviewExists(root: string) {
  const dir = path.join(root, '.pixelriver', 'play');
  for (const id of safe(() => readdirSync(dir), [])) {
    const session: unknown = safe(() => JSON.parse(readFileSync(path.join(dir, id, 'session.json'), 'utf8')));
    if (isRecord(session) && isRecord(session.review)) return true;
  }
  return false;
}

/** Whose move the interview in Studio is (interview.mts interviewTurn), as the round that stands says it. */
type InterviewTurn = { round: string; review: boolean; move: 'owner' | 'chat' | 'sent' | 'again' | null; again?: true; why?: string };

/**
 * The interview or the design review that stands in Studio before the build: whose move it is, and its row while it is the
 * owner's. Nothing of it loads while this PixelRiver home holds no interview, nor once the build started.
 */
async function interviewWatch(root: string, home: string): Promise<{ turn: InterviewTurn; row: Row | null } | null> {
  if (!existsSync(path.join(home, 'interviews'))) return null;
  const [{ beforeBuild, orderOf }, { readProject }] = await Promise.all([import('./game-start.mts'), import('./project-root.mts')]);
  const project = readProject(root);
  if (!beforeBuild(root, project)) return null;
  const turn = (await import('./interview.mts')).interviewTurn(root, { home });
  if (!turn) return null;
  const { round, review, move, again } = turn;
  return { turn, row: move !== 'owner' ? null : base({
    id: 'interview',
    kind: 'interview',
    title: again ? 'Approve your plan again' : review ? 'Review your game plan' : 'Answer your game interview',
    detail: again ? 'Your earlier approval no longer counts.' : review ? 'Check the plan before building starts.' : 'Your agent designs from what you send',
    subject: review ? 'design review' : 'in Studio',
    facts: again ? 'open again, their earlier approval no longer counts' : 'open, not sent yet',
    since: null,
    // an ordered build waits for neither
    blocking: orderOf(project) === null,
    button: review ? 'Review plan' : 'Open interview',
    to: '/new-game',
    reopen: 'pixelriver home --interview',
    stamp: round,
  }) };
}

/** Pin the same session Studio displays even when the owner has no outstanding mark row. */
async function reviewWatch(root: string) {
  const [{ newestReview, readLooks, reviewImages, waitingReview }, { readTargets }, { orderOf }, { readProject }] = await Promise.all([import('./play-review.mts'), import('./game-targets.mts'), import('./game-start.mts'), import('./project-root.mts')]);
  const session = safe(() => newestReview(root, { open: true }) ?? newestReview(root));
  if (!session) return null;
  const waiting = safe(() => waitingReview(root, session));
  if (!waiting) return { session: session.id, row: null };
  const latest = session.review.rounds?.at(-1) ?? null;
  const items: Array<{ round?: unknown; kind?: unknown; n?: unknown }> = safe(() => reviewImages(root, session.id), []);
  const mine = latest ? items.filter((im) => im.round === latest.r) : items;
  const looks = safe(() => readLooks(root, session.id), {});
  const marked = mine.filter((im) => field(looks[String(im.n)], 'mark')).length;
  const n = mine.length;
  const what = n && mine.every((im) => (im.kind ?? 'image') === 'image') ? count(n, 'target image') : n ? count(n, 'item') : 'the target images';
  const round = latest?.r ?? 1;
  const targets = safe(() => readTargets(root));
  const row = base({
    id: 'mark:target-images',
    kind: 'mark',
    title: waiting === 'replace' ? 'Check pending feedback' : waiting === 'changed' ? 'Unsent review changes' : `Mark ${what}`,
    detail: `Round ${round} · ${marked} of ${n} marked`,
    subject: what,
    facts: `round ${round} · ${marked} of ${n} marked`,
    since: waiting === 'mark' ? latest?.at ?? session.startedAt ?? null : null,
    // until a look is locked the build has nothing to match, so the agent waits on this row, unless they ordered the
    // build: then it goes on beside the round
    blocking: !(targets?.ok && targets.data?.locks?.length) && safe(() => orderOf(readProject(root))) === null,
    button: waiting !== 'mark' ? 'Review' : n === 1 ? 'Mark it' : 'Mark them',
    // its place is the review in the Home page; the command prints its link line again
    to: '/review/target-images',
    reopen: 'pixelriver targets review',
    stamp: `${round}:${n}`,
  });
  return { session: session.id, row };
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

/**
 * The play row (the Play window is open on a checkpoint the owner has not answered) and what a wait watches: the
 * playtest window, or Play latest when something the owner sent there waits or it is the only one open.
 */
async function playRow(root: string, home: string, now: Date) {
  const [gamePage, latestPage] = playPageNames(root);
  const game = await windowRow(root, home, gamePage, now);
  const latest = await windowRow(root, home, latestPage, now);
  if (!game || !latest) return game ?? latest;
  return { row: game.row, watch: latest.watch.waiting && !game.watch.waiting ? latest.watch : game.watch };
}

/** playRow for one window, by its page name. */
async function windowRow(root: string, home: string, page: string, now: Date) {
  const { readTicketResult } = await import('./services/pages.mts');
  const read = readTicketResult(home, PLAY_KIND, page);
  const ticket = 'ticket' in read ? read.ticket : null;
  if (!ticketOpen(read, now) || !ticket) return null;
  const { readSession, undeliveredDevices, undeliveredNotes, undeliveredVerdicts, checkpointOpen } = await import('./play.mts');
  const id: unknown = isRecord(ticket.payload) ? ticket.payload.session : undefined;
  if (typeof id !== 'string') return null;
  const session = safe(() => readSession(root, id));
  if (!session || session.ended) return null;
  const waiting = safe(() => undeliveredNotes(root, id).length + undeliveredVerdicts(root, id).length + undeliveredDevices(root, id).length, 0);
  const watch = { session: id, stamp: String(waiting), waiting };
  if (!isRecord(session.checkpoint) || !safe(() => checkpointOpen(root, session), true)) return { watch, row: null };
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
      detail: state === 'failed' ? 'The build failed. Play returns after a successful build.' : state === 'building' ? building : 'About a minute of play, then one question',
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

/** A closed key page may predate a switch to another account in this game. */
async function stillDefault(root: string, name: string) {
  const { credentialForProvider } = await import('./services/credentials.mts');
  return safe(() => credentialForProvider(root, name)) === name;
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
    if (!ID_RE.test(name)) continue;
    const open = ticketOpen({ ticket }, now);
    const closed = open ? null : closedAt(ticket, now);
    if (!open && !closed) continue;
    const provider = ticket.payload.provider;
    const service = typeof provider === 'string' && ID_RE.test(provider) ? provider : name;
    const account = kind === 'key' && service !== name ? ` for ${name}` : '';
    const label = await serviceName(home, root, service);
    const page = kind === 'key' ? 'key page' : 'approval page';
    const until = typeof ticket.expiresAt === 'string' ? clockTime(ticket.expiresAt) : null;
    // An expired named account may no longer be the project's choice. Only the same game's own default can reopen directly.
    const check = kind === 'key' && !open && (from !== game || ticket.kind !== kind || ticket.name !== name || provider !== name || !(await stillDefault(root, name)));
    const again = check ? 'pixelriver services status' : kind === 'key' ? keyAddCommand(name, name) : `pixelriver services approve ${name}`;
    const action = check ? 'check the account' : 'open it again';
    rows.push(base({
      id: `${kind}:${name}`,
      kind,
      state: open ? 'waiting' : 'closed',
      title: kind === 'approve' ? `Approve ${label}` : open ? `Paste your ${label} key${account}` : `${label} key page${account} closed`,
      detail: open
        ? `The secure ${page} is waiting${until ? ` until ${until}` : ''}. If no tab appeared, request ${service}${account} setup in Agent Chat. Keep keys out of chat.`
        : `The ${page} closed at ${clockTime(closed)}. Tell your agent: ${check ? 'check the account for this project' : `open the ${page} again`}.`,
      subject: name,
      facts: open ? `${page} pending${until ? ` until ${until}` : ''}` : `${page} closed at ${clockTime(closed)} · ${action}: ${again}`,
      since: textOf(ticket.createdAt),
      // the agent can go on with other work while a Connect page is open, unless it already stopped to wait
      blocking: open && agentWaits,
      tell: open ? `the ${label} ${page}${account} is waiting. If no tab appeared, request secure setup in Agent Chat. Keep keys out of chat.` : null,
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
 * its notes, verdicts and device checks no wait has handed over yet, with what the owner asks of the build from anywhere
 * else (withSteering; null with neither): a note is an answer too, though a window with no checkpoint is no row. `interview` is the round that stands in Studio and whose move it is. `gate`, while the agent's own gate runs (its session's: activity.mts
 * ownGate; gate-run.mts gateRunText): what the agent waits on instead of the owner. Never throws: a store that cannot be read gives no row.
 * @param root the game's folder
 */
export async function turnsWatch(root: string, { home, env = process.env, now = new Date() }: { home?: string; env?: Record<string, string | undefined>; now?: Date } = {}): Promise<{ rows: Row[]; play: { session: string; stamp: string; waiting: number } | null; interview?: InterviewTurn; review?: string; gate?: string }> {
  const rows: Row[] = [];
  let play: { session: string; stamp: string; waiting: number } | null = null;
  const activity = safe(() => readActivity(root, { now }));
  // the agent stopped for the owner: at a terminal prompt, or at the end of a turn while no gate and no helper of its own
  // runs (another session's gate is not what this agent waits on)
  const agentWaits = activity?.state === 'waiting-on-owner' && (Boolean(activity.wait) || !(activity.ownGate || awaitedHelpers(activity)));
  const dir = safe(() => home ?? pixelriverHome(env));
  const names = dir ? pendingNames(dir) : [];
  const step = async <T,>(f: () => T | Promise<T>): Promise<T | null> => {
    try {
      return await f();
    } catch {
      return null; // a module that would not load, a store that does not read: no row of that kind is known
    }
  };
  const interview = dir ? await step(() => interviewWatch(root, dir)) : null;
  if (interview?.row) rows.push(interview.row);
  const review = reviewExists(root) ? await step(() => reviewWatch(root)) : null;
  if (review?.row) rows.push(review.row);
  rows.push(...((await step(() => pickRows(root))) ?? []));
  const styles = await step(() => stylesRow(root));
  if (styles) rows.push(styles);
  rows.push(...((await step(() => recipeRows(root, env))) ?? []));
  if (dir && playTicket(root, dir)) {
    const r = await step(() => playRow(root, dir, now));
    if (r?.row) rows.push(r.row);
    play = r?.watch ?? null;
  }
  play = (await step(() => withSteering(root, play, now))) ?? play;
  if (dir && names.some((n) => CONNECT_KINDS.some((k) => n.startsWith(`${k}-`)))) {
    rows.push(...((await step(() => connectRows(root, dir, names, now, agentWaits))) ?? []));
  }
  rows.push(...((await step(() => decideRows(root))) ?? []));
  const prompt = activity ? promptRow(activity) : null;
  if (prompt) rows.push(prompt);
  // a turn that ended while an interview stands waits in Studio, not in chat, and while the agent owes a reply there it is
  // not the owner's turn: only a question it asked in chat is theirs to answer
  else if (activity && agentWaits && rows.every((r) => r.kind === 'interview') && (questionText(activity.question) || !interview?.turn.move)) rows.push(answerRow(activity));
  const at = (r: Row) => (Number.isFinite(Date.parse(r.since ?? '')) ? Date.parse(r.since ?? '') : Number.MAX_SAFE_INTEGER);
  for (const r of rows) r.old = !r.blocking && r.state === 'waiting' && at(r) < now.getTime() - OLD_ROW_HOURS * 3600_000;
  // what blocks the agent first, then the fresh rows, oldest first; the old rows last
  rows.sort((a, b) => Number(b.blocking) - Number(a.blocking) || Number(a.old) - Number(b.old) || at(a) - at(b));
  // the gate this agent waits on: its own session's, never another session's run under this session's rows
  return { rows, play, ...(interview ? { interview: interview.turn } : {}), ...(review ? { review: review.session } : {}), ...(activity?.gate && activity.ownGate ? { gate: activity.gate } : {}) };
}

/**
 * The game's open Play window, as turnsWatch tells it (`{ session, stamp, waiting }`: `waiting` counts what the
 * owner sent there that no wait has handed over), or null, without reading anything else: no play ticket in the
 * PixelRiver home, and nothing loads.
 */
export async function openPlayWindow(root: string, { home, env = process.env, now = new Date() }: { home?: string; env?: Record<string, string | undefined>; now?: Date } = {}) {
  const dir = safe(() => home ?? pixelriverHome(env));
  if (!dir || !playTicket(root, dir)) return null;
  try {
    return (await playRow(root, dir, now))?.watch ?? null;
  } catch {
    return null; // a store that does not read: no window is known
  }
}

/**
 * A direction, a pause or a resume of the owner's: a note with `context.steer`, in whichever session it was sent. `had`:
 * when a wait last handed it over (ms), null before; `taken`: the same, but null once they edited it, answered on it or
 * deleted it since (`rev`, `answers`, `deleted`: as it reads now). `replied`: the agent said something on it, so it read it.
 * `settled`: a pause or a resume that asks nothing any more (standing).
 */
export type Steer = { session: string; n: number; mode: 'direction' | 'pause' | 'resume'; at: number; had: number | null; taken: number | null; rev: number; answers: number; deleted: boolean; replied: boolean; settled: boolean };
type SteerNote = Omit<Steer, 'settled'> & { declined: boolean };

/** A pause or a resume nobody took up counts this long: a Play window stays open no longer, and no step of the agent's lasts as long. */
const REQUEST_MS = 8 * 3600_000;

/** The steering notes as their files hold them, session by session; `news`: only those written after a wait last handed them over. */
function readSteer(root: string, { news = false } = {}): SteerNote[] {
  const dir = path.join(root, '.pixelriver', 'play');
  const json = (...at: string[]): unknown => safe(() => JSON.parse(readFileSync(path.join(dir, ...at), 'utf8')));
  const written = (...at: string[]) => safe(() => statSync(path.join(dir, ...at)).mtimeMs, 0);
  const sessions = safe(() => readdirSync(dir), []).filter((id) => /^\d{8}T/.test(id) && existsSync(path.join(dir, id, 'session.json'))).sort();
  return sessions.flatMap((session) => safe(() => readdirSync(path.join(dir, session, 'notes')), []).filter((n) => /^\d{1,3}$/.test(n)).sort((a, b) => Number(a) - Number(b)).flatMap((n) => {
    if (news && written(session, 'notes', n, 'delivered.json') > written(session, 'notes', n, 'note.json')) return [];
    // the other notes, with their pictures' marks, are not worth parsing
    const text = safe(() => readFileSync(path.join(dir, session, 'notes', n, 'note.json'), 'utf8'), '');
    const note: unknown = text.includes('"steer"') ? safe(() => JSON.parse(text)) : null;
    const mode = field(field(note, 'context'), 'steer');
    if (mode !== 'direction' && mode !== 'pause' && mode !== 'resume') return [];
    const handed = json(session, 'notes', n, 'delivered.json');
    const deleted = Boolean(field(note, 'deleted'));
    if (deleted && !handed) return [];
    const [items, rev] = [field(note, 'items'), Number(field(note, 'rev')) || 1];
    const answers = Array.isArray(items) ? items.filter((it: unknown) => { const tags = field(it, 'tags'); return Array.isArray(tags) && tags.includes('answer'); }).length : 0;
    const had = handed ? timeOf(field(handed, 'at')) || 0 : null;
    const changed = (deleted && field(handed, 'deleted') !== true) || Number(field(handed, 'rev')) < rev || (Number(field(handed, 'answers')) || 0) < answers;
    const messages = field(json(session, 'notes', n, 'thread.json'), 'messages');
    const thread: unknown[] = Array.isArray(messages) ? messages : [];
    const said = thread.findLast((m) => field(m, 'status') && (Number(field(m, 'rev')) || 1) === rev);
    return [{ session, n: Number(n), mode, at: timeOf(field(note, 'sentAt')) || 0, had, taken: changed ? null : had, rev, answers, deleted, replied: thread.length > 0, declined: field(said, 'status') === 'wontfix' }];
  }));
}

/**
 * The pause or the resume that still asks something of the agent, or null: only the newest of the project can, wherever it
 * was sent from, until the agent carried it out (`pixelriver hold`, `hold --end`: owner-hold.mts) or declined it on its
 * note, the owner deleted it, or REQUEST_MS passed. What the owner writes in the chat reaches the agent itself and changes
 * nothing here: only the agent can tell what it asks. In the order things happened (`has`: a wait handed it over):
 *
 *   what happened                              Home       what still goes to the agent
 *   pause                                      Pausing    the pause
 *   pause, has, a chat message                 Pausing    the pause again, beside that message (requestLine)
 *   pause, has or not, hold                    On hold
 *   pause, has or not, resume                  (runs)     the resume
 *   pause, has, resume, hold                   Resuming   the resume: that hold was for the pause
 *   pause, resume, has, hold                   On hold    the resume, by `hold`, unless the agent replied on it: a newer word in chat
 *   hold, resume, has or not                   Resuming   the resume, unread for as long as the hold stands
 *   hold, resume, has or not, hold --end       (runs), and it stays carried out under any later hold
 *   hold, resume, pause                        On hold
 *   hold, resume, has, pause                   On hold    the pause: the agent is about to go on
 *   hold, resume, has, pause, hold --end       Pausing    the pause
 *
 * `hold` and `hold --end` name a request they leave standing, or carry out before a wait handed it over: it may say more
 * (commands/owner-hold.mts). A note's time has whole seconds.
 */
function standing(root: string, sent: readonly SteerNote[], now: Date): SteerNote | null {
  const asks = sent.filter((s) => s.mode !== 'direction');
  const last = asks.at(-1);
  if (!last || last.declined || last.deleted) return null;
  const hold = lastHold(root);
  const unread = last.mode === 'resume' && last.had === null && hold?.ended === null;
  if (!unread && now.getTime() - last.at > REQUEST_MS) return null;
  if (!hold) return last;
  const since = Math.floor(hold.set / 1000) * 1000;
  /** Did the agent get it only once that hold was set? */
  const later = (s: SteerNote) => s.had !== null && s.had >= since;
  if (last.mode === 'resume' && hold.ended === null) return last.at > (hold.before ?? -Infinity) && (last.had === null || later(last)) ? last : null;
  // a pause sent while the hold stood asks nothing more, but where the agent already had a resume to end that hold
  const goingOn = last.mode === 'pause' && last.at > hold.set && asks.some((s) => s.mode === 'resume' && later(s) && Math.floor((s.had ?? 0) / 1000) * 1000 <= last.at);
  return last.at <= (hold.ended ?? Infinity) && !goingOn ? null : last;
}

/** What readSteer last read of each game, for the notes as they stood (noteTimes): Home and the Editor ask every few seconds. */
const steerRead = new Map<string, { stamp: string; sent: SteerNote[] }>();
/** A read this soon after a change is not kept: a second change within one tick of the file system's clock (4 ms on Linux, 2 s on a memory stick) leaves the folder's time as it was. */
const TICK_MS = 2_000;

/** Everything the owner asked of the build, whichever window, page or session it was sent from, in the order it was sent. */
export function steerNotes(root: string, now = new Date()): Steer[] {
  const times = noteTimes(root);
  if (times === null) return [];
  const kept = steerRead.get(root);
  const sent = kept?.stamp === times.stamp ? kept.sent : readSteer(root).sort((a, b) => a.at - b.at);
  if (Date.now() - times.newest > TICK_MS) steerRead.set(root, { stamp: times.stamp, sent });
  const asks = standing(root, sent, now);
  return sent.map(({ declined: _d, ...s }, i) => ({ ...s, settled: s.mode !== 'direction' && sent[i] !== asks }));
}

/** The pause or the resume that still asks something of the agent (standing), or null. */
export const standingRequest = (root: string, now = new Date()) => steerNotes(root, now).find((s) => s.mode !== 'direction' && !s.settled) ?? null;

/** One word for a note and its state: an edit, an answer or a deletion is a new word. */
const noteWord = (n: { session: string; n: number; rev: number; answers: number; deleted: boolean }) => `${n.session}:${n.n}.${n.rev}.${n.answers}${n.deleted ? 'd' : ''}`;

/**
 * What the owner asks of the build that no wait handed over, or null: a request the agent never had while it asks
 * something, and every edit, answer and deletion of one it has. Home sends it with no window open, so whatever hears
 * the open window's notes hears it wherever it is. Files only, and no module of the Play store, and no more than the notes
 * written since a wait handed them over while none of them steers: the status line asks on every refresh.
 */
export function steeringWaiting(root: string, now = new Date()): { session: string; stamp: string; waiting: number; steer: Steer[] } | null {
  if (readSteer(root, { news: true }).every((s) => s.taken !== null)) return null;
  const steer = steerNotes(root, now).filter((s) => s.taken === null && (s.had !== null || !s.settled));
  const last = steer.at(-1);
  return last ? { session: last.session, stamp: steer.map(noteWord).join(' '), waiting: steer.length, steer } : null;
}

/** The open Play window as a wait hears it: what it holds, with what the owner asks of the build from anywhere else; `steer`: that alone waits. */
function withSteering(root: string, open: { session: string; stamp: string; waiting: number } | null, now: Date): { session: string; stamp: string; waiting: number; steer?: true } | null {
  const sent = steeringWaiting(root, now);
  const elsewhere = sent?.steer.filter((s) => s.session !== open?.session).length ?? 0;
  if (!sent || !elsewhere) return open;
  const { session, stamp, waiting } = open ?? { session: sent.session, stamp: '0', waiting: 0 };
  return { session, stamp: `${stamp} ${sent.stamp}`, waiting: waiting + elsewhere, ...(waiting ? {} : { steer: true as const }) };
}

/** What the owner sent that a wait would hand over at once: in the open Play window, and for the build from anywhere. */
export async function sentToAgent(root: string, opts: { home?: string; env?: Record<string, string | undefined>; now?: Date } = {}) {
  return withSteering(root, await openPlayWindow(root, opts), opts.now ?? new Date());
}

/**
 * Where the owner's Play notes stand, told by their folders' times alone, so a hook on every call need not load the Play
 * store to learn that nothing changed: play.mts keeps each note in `.pixelriver/play/<session>/notes/<n>/` and writes
 * every change of it (an edit, an answer, a hand-over, a reply) as a file there. Null when no session holds a note.
 */
export const playNotesStamp = (root: string): string | null => noteTimes(root)?.stamp ?? null;

/** playNotesStamp, with when the newest change was (ms). */
function noteTimes(root: string): { stamp: string; newest: number } | null {
  const dir = path.join(root, '.pixelriver', 'play');
  const notes = safe(() => readdirSync(dir), []).flatMap((id) => safe(() => readdirSync(path.join(dir, id, 'notes')), []).map((n) => ({ name: `${id}/${n}`, at: safe(() => statSync(path.join(dir, id, 'notes', n)).mtimeMs, 0) })));
  return notes.length ? { stamp: notes.map((n) => `${n.name}:${n.at}`).join(' '), newest: Math.max(...notes.map((n) => n.at)) } : null;
}

/**
 * The notes a wait handed over and the agent never answered (play.mts unansweredNotes), in the game's open Play window
 * and in its Play latest session, open or closed (Home reopens it, so its replies are seen):
 * `{ session, latest, notes: [{ session, n, rev, at }] }`, or null with neither, or no note at all. Another closed window's notes are
 * left out: the player sees no reply there. `latest`: the Play latest session when its notes are among them (a reply
 * there names it with --session). `at`: when the wait handed the note over. Never throws.
 */
export async function unansweredPlayNotes(root: string, { home, env = process.env, now = new Date() }: { home?: string; env?: Record<string, string | undefined>; now?: Date } = {}): Promise<{ session: string; latest: string | null; notes: Array<{ session: string; n: number; rev: number; at: number }> } | null> {
  if (playNotesStamp(root) === null) return null;
  const open = await openPlayWindow(root, { home, env, now });
  try {
    const { latestSession, owedSince, unansweredNotes } = await import('./play.mts');
    const kept = latestSession(root)?.id ?? null;
    const ids = [...new Set([open?.session, kept])].filter((id): id is string => typeof id === 'string');
    if (!ids.length) return null;
    const notes = ids.flatMap((id) => unansweredNotes(root, id, now).map((n) => ({ session: id, n: n.n, rev: n.rev ?? 1, at: owedSince(n) ?? 0 })));
    return { session: ids[0], latest: kept && notes.some((n) => n.session === kept) ? kept : null, notes };
  } catch {
    return open ? { session: open.session, latest: null, notes: [] } : null;
  }
}

/**
 * What the PostToolUse hook tells the lead of: the notes in the Play latest session (pixelriver play --latest, started from
 * Home) that no wait handed over, since nobody runs a wait on a window the owner opened while the agent works, and what the
 * owner asks of the build from anywhere (steeringWaiting; `steer`), unless a wait listens: that hands it over.
 * `{ session, notes }`, `session` the one to wait on, or null with no such session or no note at all. Never throws.
 */
export async function waitingLatestNotes(root: string, now = new Date()): Promise<{ session: string; notes: Array<{ session: string; n: number; rev: number; answers: number; deleted: boolean }>; steer?: true } | null> {
  if (playNotesStamp(root) === null) return null;
  try {
    const { latestSession, noteAnswers, steeringMode, undeliveredNotes } = await import('./play.mts');
    const kept = latestSession(root);
    const heard = listensFor(root, 'play');
    const notes = kept ? undeliveredNotes(root, kept.id).filter((n) => !heard || !steeringMode(n)).map((n) => ({ session: kept.id, n: n.n, rev: n.rev ?? 1, answers: noteAnswers(n).length, deleted: Boolean(n.deleted) })) : [];
    const sent = heard ? null : steeringWaiting(root, now);
    if (sent) return { session: notes.length ? kept!.id : sent.session, notes: [...notes, ...sent.steer.filter((s) => s.session !== kept?.id).map(({ session, n, rev, answers, deleted }) => ({ session, n, rev, answers, deleted }))], steer: true };
    return kept ? { session: kept.id, notes } : null;
  } catch {
    return null;
  }
}

/** One word per note waitingLatestNotes names and its state (noteWord); '' when none. */
export const latestNotesSignature = (w: Awaited<ReturnType<typeof waitingLatestNotes>>) => (w?.notes ?? []).map(noteWord).join(' ');

/** What the PostToolUse hook tells the lead of the Play latest notes no wait handed over, or of what the owner asks of the build (`steer`). */
export const latestNotesLine = (n: number, session: string, steer = false) => steer ? `build: the owner sent ${n === 1 ? 'a request' : `${n} requests or notes`} for the build (a direction, a pause or to go on) that no wait handed over. Run pixelriver play wait --session ${session} now (it returns at once with ${n === 1 ? 'it' : 'them'}).` : `play latest: the owner sent ${n === 1 ? 'a note' : `${n} notes`} while playing a kept version (Play latest) that no wait handed over. Run pixelriver play wait --session ${session} now (it returns at once with ${n === 1 ? 'it' : 'them'}). Fix small things now, add bigger ones to the plan, and reply on each with pixelriver play reply <n> --session ${session} --say "<what you will do>". Never stop working to wait for more.`;

/**
 * What is unanswered, one word per note hand-over (session, note, revision, when): a note joins with a new word, a note
 * the agent answers only leaves; '' when nothing is.
 */
export const unansweredNotesSignature = (u: Awaited<ReturnType<typeof unansweredPlayNotes>>) => (u?.notes ?? []).map((n) => `${n.session}:${n.n}.${n.rev}@${n.at}`).join(' ');

/** "play notes: 2 handed over and never answered: …": what SessionStart, `pixelriver turn` and the hooks say for them. */
export const unansweredNotesLine = (n: number, latest: string | null = null) => `play notes: ${n} handed over and never answered (the owner's Play window shows them as seen). Read them with pixelriver play notes --full and reply on each with pixelriver play reply <n> --say "<what you did>"${latest ? ` (those from Play latest: add --session ${latest} to both)` : ''}`;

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
  const waiting = rows.filter((r) => r.state !== 'closed');
  const closed = rows.filter((r) => r.state === 'closed');
  const shown = [...waiting, ...closed].slice(0, 4).map((r) => `${rowName(r)}${r.state === 'closed' ? ', closed' : age(r)}`);
  return `owner's turn: ${waiting.length} waiting${closed.length ? `, ${closed.length} closed` : ''} (${shown.join(' · ')}${rows.length > 4 ? ' · …' : ''})`;
}
