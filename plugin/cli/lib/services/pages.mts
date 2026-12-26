// Local pages: a one-shot HTTP server on 127.0.0.1 for the steps that need the user (paste a key so it never
// enters the agent's chat, argv or files; approve a card; review a bake-off). A ticket in
// `$PIXELRIVER_HOME/pending/<kind>-<name>.json` ties a page to the command that waits for it. Page kinds register
// `{ prepare?, render, onSubmit }`; the generic server enforces the rules for every kind:
//   - it listens on 127.0.0.1 only, on a random port (a kind that keeps state in the browser, the playtest window,
//     on a port of its own from its kind and name, else a random one); its address holds a 128-bit token, `/k/<token>`;
//   - first-load binding: the token is single-use. Its first GET swaps it for a session (a random id in an HttpOnly,
//     SameSite=Lax cookie scoped to the page's own path `/s/<random path id>/`) and a 303 to that path, so the
//     token leaves the address bar. Every later request needs the cookie; a second load of the token, or a request
//     without the cookie, gets the visible "opened somewhere else" page (logged in the ticket as `reopened`). When
//     the page ends, its last answer expires the cookie, and the page path answers nothing but "closed";
//   - the Host header must be exactly `127.0.0.1:<port>` (DNS rebinding), else 421;
//   - a POST needs `Origin: http://127.0.0.1:<port>` and the form token (CSRF), else 403;
//   - bodies are url-encoded forms, capped at 64 KB; responses forbid scripts, frames, caching and
//     external resources (CSP), and never send a Referer off the page;
//   - a kind that lists files (`files`) serves them read-only at `/s/<path id>/f/<n>` (relative `f/<n>` on the
//     page), by index and by an extension allowlist (`PAGE_FILE_TYPES`), and its page may then show images and media
//     from its own origin;
//   - a kind that is no consent gate (the bake-off review, the scene page, the playtest window) may also run its own inline script (`scripts`: a fresh
//     CSP nonce per response, nothing else), be opened by its token in more than one browser (`reopenable`: the
//     app's own browser pane and the default browser; up to MAX_SESSIONS sessions), take a larger form
//     (`maxBodyBytes`, at most MAX_BODY_BYTES_CAP) and let the browser cache its files for an hour (`cacheFiles`);
//     key and approval pages never do. Its script may also ask its own server (`connect-src 'self'`, nothing else) what
//     became of a send (`/s/<path id>/state`): a send is answered only once it is saved, which on a busy computer can
//     take a minute;
//   - the playtest window (`play`, no consent gate either) also asks its server for JSON (`/s/<path id>/api/<name>`,
//     the kind's `api`), gets JSON answers to its sends, and serves a game build at the origin root (`game`): the game
//     runs in the window's frame on the same origin, so the window can read its canvas and its playtest kit. The game's
//     files need a second cookie set at first load (`pixelriver_game_<port>`, Path=/), so only the browser that opened the
//     window gets them. Every path shaped like a page address (`/k/<32 hex digits>`, `/s/<32 hex digits>/…`) stays the
//     page server's: this page's own answer, any other (an older window's path, a wrong token) is 404. Any other
//     path under `/k/` or `/s/` is a game file too. No service worker is ever installed on a page-server origin (a game's
//     worker script is refused), so a game's worker can never answer a later window's `/k/` or `/s/`;
//   - it exits on a done submit, on its timeout, or when a newer ticket for the same page replaces it. Key and approval
//     pages show until when they stay open;
//   - the playtest window goes on when its server is replaced or was killed (`resumes`): the next server of the same
//     session (`payload.session`) takes over its paths, its links and its ports, so an open tab carries on where it was, a
//     note being written in it included. The ticket holds only SHA-256 of them (`bound`). A server of another session
//     tells the tabs of the one before that a newer window replaced them (`gone`). While no server runs, any program may
//     take the port, so nothing a tab sends by itself opens the next server: a tab first has its server prove itself
//     (`GET /proof/<nonce>`), its cookie ends with the server that set it, and it gets a new one for the token its page
//     holds (`POST /s/<path id>/session`);
//   - a page that can be opened again (`reopenable`) says whether it runs and when a tab last asked it anything:
//     `GET /alive/<ticket id>` answers `{ "seen": <seconds or null> }` for its own ticket id and for no other, so a
//     command asks the address, never a process id;
//   - the Home page (`rootRedirect`) also answers its plain address: `GET /` sends a browser on to the page's own
//     path once a browser has opened the page (no cookie is set there: only a browser that holds the session gets in),
//     and it refuses any request another site started (`Sec-Fetch-Site`) unless it is a top-level navigation. It lives
//     for as long as a tab or a PixelRiver command keeps asking (`idleMs`), up to `maxMs`.
// The Host check also refuses a page reached through a forwarded port (a remote editor, a codespace, a container) whose
// local port differs: pages are for a browser on the same computer.

/**
 * Threat model. A page is a CONSENT GATE against untrusted card data (cards an agent wrote from docs it
 * researched, cards that came with a cloned repo): the user sees what a card is allowed to do (where the
 * key goes, what may be downloaded or run) before a key goes anywhere, and the user's submit is what approves
 * the card. The page token (the 128-bit path and form secret) is never written to disk (outside a test or
 * unattended run with a test key store: `ticketMayHoldUrl`): the ticket in
 * `$PIXELRIVER_HOME/pending` holds only its SHA-256, the page server keeps it in memory (a detached server gets it on
 * stdin), and the tokened URL goes only to the browser launch and to the command that opened the page. So a
 * process that can only read the PixelRiver home (an agent in the Codex sandbox) cannot reach the form. On Windows the Codex
 * gateway opens key pages itself (only for approved cards, and its pages never approve): the URL goes to the browser
 * launch only, never back to the agent, and the Codex sandbox there cannot read other processes' command lines
 * (verified 2026-10-14). First-load binding makes the token single-use: once the user's browser has loaded the page,
 * a copy of the address (a browser command line, the history) opens nothing. A page is NOT a boundary against an
 * unsandboxed process running as the same user (Claude Code's agent, for one): it ran the command that printed
 * the URL, can list the browser launch's command line, forge Host and Origin, and POST to the page, just as it
 * could read the user's files and key store. The Host, Origin and token checks stop other web pages (DNS
 * rebinding, CSRF); the CLI's own paths (--stdin, --from-clipboard) refuse unreviewed cards so the easy path
 * never approves anything. The playtest window (`play`) is NOT a boundary against the game it shows either: the game
 * runs in a frame on the window's own origin, so any script the game loads (its own code, a dependency, a CDN file)
 * can read the window's page and its form token and send notes as the player. A send from the play kind is therefore
 * no proof of a user gesture: it tells the agent what to look at, and it approves or stores nothing. Its link opens the
 * window for as long as the session goes on, over its servers, so an old link followed while another user's program holds
 * the port hands that program the window. So does a file the game loads then: its frame goes on while the server is away,
 * and only the window's own requests ask for proof.
 * @module
 */
import { spawn as nodeSpawn } from 'node:child_process';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { closeSync, createReadStream, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { Stats } from 'node:fs';
import http from 'node:http';
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import path from 'node:path';
import { isoDateTime } from '../dates.mts';
import { FOCUS_HOLD_SCRIPT } from '../game-focus.mts';
import { FRAME_KEEP_SCRIPT } from '../game-frame.mts';
import { SOUND_GATE_SCRIPT } from '../game-sound.mts';
import { errorCode, errorMessage, isRecord } from '../guards.mts';
import { detectHostCard } from '../host.mts';
import { CliError } from '../output.mts';
import { CLI_ROOT } from '../paths.mts';
import { MIME } from '../serve.mts';
import { windowsSystemRoot } from '../proc.mts';
import { renameWithRetry, withFileLock } from './fsutil.mts';
import { assertHomeOpen } from './home-access.mts';
import { homePaths } from './home.mts';
import { inCodex } from './sandbox.mts';
import { testKeystoreFile } from './keystore.mts';
import { escapeHtml, htmlPage, renderMessagePage } from './page-html.mts';

// The pages' HTML, re-exported: ./page-html.mts (escaping, the page frame, the closing screen) and ./connect-page.mts
// (the key and approval pages).
export { closesAtText, escapeHtml, htmlPage, renderMessagePage, visibleHtml, visibleText } from './page-html.mts';
export { licenseRows, namedWithId, renderApprovePage, renderApprovedPage, renderConnectedPage, renderKeyPage, replacementContext } from './connect-page.mts';

export const DEFAULT_PAGE_TIMEOUT_MS = 15 * 60 * 1000;
/** How often a running page checks whether its ticket was replaced. */
const TICKET_POLL_MS = 2000;
/**
 * How long `startDetachedPage` waits for a child that runs to write its URL. A child that ends is said at once, so this
 * bounds only one that hangs: a start takes about a second, over five on a busy computer, and one that replaces a page
 * first waits for that page's port (PREFER_PORT_WAIT_MS). Under the 30 s a hook that opens Home gets.
 */
const START_TIMEOUT_MS = 20_000;
/** How long a page that replaces another waits for that page's port (it notices within one ticket poll). */
const PREFER_PORT_WAIT_MS = 2400;
/**
 * The same for a page that goes on with the one before it (`resumes`): its tabs know only that port, and the server that
 * holds it first answers what it has in hand, or still tells its tabs that it ended (TELL_END_MS).
 */
const RESUME_PORT_WAIT_MS = 10_000;
/** Pages listen on a port of their own in this range when it is free (stablePort). */
export const STABLE_PORTS = Object.freeze({ from: 41000, count: 8000 });
/**
 * A page's own port, from its kind and name: the same page (a game's playtest window) comes back on the same origin, so
 * what the browser keeps per origin (the window's layout, its size and tools) survives a new window. Two pages share one
 * only by chance (1 in 8000); servePage falls back to a random port when it is taken.
 */
export function stablePort(kind: string, name: string) {
  const h = createHash('sha256').update(`${kind}\u0000${name}`, 'utf8').digest();
  return STABLE_PORTS.from + (h.readUInt32BE(0) % STABLE_PORTS.count);
}
const MAX_BODY_BYTES = 64 * 1024;
/**
 * The largest form a page kind may ask for with `maxBodyBytes` (the playtest window sends a PNG frame and the input
 * recording that goes with it).
 */
const MAX_BODY_BYTES_CAP = 24 * 1024 * 1024;
/** The sessions a `reopenable` page keeps (each browser that loaded its token); the oldest gives way past it. */
export const MAX_SESSIONS = 8;
/** The CLI entry point, by absolute path (the detached page server runs `process.execPath <CLI> _page-server …`). */
const CLI_PATH = path.join(CLI_ROOT, 'pixelriver.mjs');

const LOOPBACK = '127.0.0.1';
/** Page names share the credential/provider id shape. */
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** Kinds have no dash, so `<kind>-<name>.json` is unambiguous. */
const KIND_RE = /^[a-z][a-z0-9]{0,30}$/;
const TOKEN_RE = /^[0-9a-f]{32}$/;
/** A path shaped like a page address (`/k/<token>`, `/s/<path id>` and below), whichever page it was made for. */
const PAGE_ADDRESS_RE = /^\/(?:k\/[0-9a-f]{32}\/?$|s\/[0-9a-f]{32}(?:\/|$))/;
const ID_RE = /^[0-9a-f]{16}$/;
/** The session cookie a page's first load sets (scoped to the page's own `/s/<path id>` path). */
const SESSION_COOKIE = 'pixelriver_session';
const SESSION_ID_RE = /^[0-9a-f]{64}$/;
/** The game cookie of a page that serves a game (`game`): Path=/, so its name carries the port (cookies ignore ports). */
export const gameCookieName = (port: number) => `pixelriver_game_${port}`;
/** `/s/<path id>/api/<name>`: the names a kind's `api` answers. */
const API_NAME_RE = /^[a-z][a-z0-9-]{0,31}$/;
/** What a page shows instead of its form to a second load of its token, or to any request without its session. */
export const REOPENED_MESSAGE = 'If that was not you, close this tab and run the command again. Nothing was saved.';
/**
 * The same page for a page your agent opened (the Codex gateway's keys_add, or a `pixelriver keys add` / `services approve`
 * your agent ran under Claude Code or Codex): the user ran no command, so there is none to run again.
 */
export const AGENT_REOPENED_MESSAGE = 'If that was not you, close this tab and request a new link in Agent Chat. Nothing was saved.';
/** What a page that saved a key says to any later load (its tab can go). */
export const KEY_SAVED_MESSAGE = 'This key was already saved.';
/** What an approval page that recorded its approval says to any later load. */
export const CARD_APPROVED_MESSAGE = 'This card was already approved.';
/** What an ended page says to any later load, when the user ran the command that opened it. */
const CLOSED_MESSAGE = 'Run the PixelRiver command again to get a new page.';
/** The same, for a page an agent opened (`startedByAgent`): the user ran no command. */
const AGENT_CLOSED_MESSAGE = 'Request a new link in Agent Chat.';

/**
 * Did an agent start this page? True when the page's env carries an agent host's own mark: `CLAUDECODE` (Claude Code),
 * one of the variables Codex sets for its commands (sandbox.mts inCodex: a user-set CODEX_HOME or CODEX_API_KEY is
 * configuration, not a Codex session), or another strong marker of a host card (host.mts detectHostCard: Copilot CLI,
 * Cursor, Gemini CLI, or a card the user added). A command the user runs in their own terminal carries none of them.
 */
export function startedByAgent(env: Record<string, string | undefined> = {}) {
  const e = env ?? {};
  if (Object.entries(e).some(([k, v]) => k.toUpperCase() === 'CLAUDECODE' && typeof v === 'string' && v.trim() !== '')) return true;
  if (inCodex(e)) return true;
  try {
    return detectHostCard({ env: e, strongOnly: true }) !== null;
  } catch {
    return false;
  }
}
/** How many `reopened` events a page writes into its ticket (it keeps answering them all). */
const MAX_REOPEN_WRITES = 20;

/** How many times a page's ticket recorded a second load or a request without its session (first-load binding), or 0. */
export function reopenedCount(ticket: { reopened?: unknown } | null | undefined) {
  const n = ticket && typeof ticket === 'object' ? ticket.reopened : undefined;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : 0;
}

/**
 * What a wait says about a page that was opened again elsewhere (`reopenedCount`): one sentence without a final period,
 * for `keys wait`, `keys_wait`, `services wait` and `bakeoff wait`.
 * @param [what] the page, as the user knows it (`key page`, `approval page`, `review page`)
 */
export const reopenedNote = (n: number, what: string = 'key page', { done = false } = {}) =>
  done
    ? `the ${what} was opened again elsewhere (${n} time${n === 1 ? '' : 's'}): ask the user whether their page said "opened somewhere else"; if it did, what was saved may not be theirs: open the ${what} again`
    : `the ${what} was opened again elsewhere (${n} time${n === 1 ? '' : 's'}); if that was not the user, they should close it and open a new ${what}`;
const MAX_TIMER_MS = 2 ** 31 - 1;
/** How often a page with an idle lifetime (`idleMs`) checks whether anyone still asks for it. */
const LIFE_CHECK_MS = 60_000;
/** A gap this long between two of those checks means the computer slept: the idle time starts again. */
const SLEEP_GAP_MS = 5 * 60_000;
const DURATION_RE = /^(\d+)(ms|s|m|h)$/;
const UNIT_MS: Record<string, number> = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** How long an ended page server keeps reading after its last answer before it stops listening (servePage shutdown). */
const SHUTDOWN_GRACE_MS = 250;
/** How long a window that ended (`resumes`) still answers, so every tab that polls it hears the end, and how lately one must have asked. */
const TELL_END_MS = 4000;
const POLLED_LATELY_MS = 15_000;
/** How recently a page's ticket ended for a new page of it to wait for the port its server may still hold (createTicket). */
const ENDED_PORT_MS = 10_000;

// ---------------------------------------------------------------------------------------- durations

/**
 * `<digits><ms|s|m|h>` to milliseconds (`250ms`, `30s`, `10m`, `2h`). Anything else, zero, or more than a
 * timer can hold (about 24 days) is a usage error (exit 2).
 */
export function parseDuration(text: unknown): number {
  const m = typeof text === 'string' ? DURATION_RE.exec(text) : null;
  const ms = m ? Number(m[1]) * UNIT_MS[m[2]] : NaN;
  if (!Number.isSafeInteger(ms) || ms <= 0 || ms > MAX_TIMER_MS) {
    throw new CliError('a duration is a whole number with ms, s, m or h (for example 30s or 10m)', 2);
  }
  return ms;
}

// ------------------------------------------------------------------------------------------ tickets

function checkKind(kind: unknown) {
  if (typeof kind !== 'string' || !KIND_RE.test(kind)) throw new CliError('a page kind is lowercase letters and digits (for example key)', 2);
}

function checkName(name: unknown) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    throw new CliError('a page name is lowercase letters, digits and dashes (up to 63 characters), like a provider id', 2);
  }
}

/** `$PIXELRIVER_HOME/pending/<kind>-<name>.json`. */
export function ticketFile(home: string, kind: unknown, name: unknown) {
  checkKind(kind);
  checkName(name);
  return path.join(homePaths(home).pendingDir, `${kind}-${name}.json`);
}

/** Parsed JSON object, or null when the file is missing, unreadable or not an object. */
function readJson(file: string) {
  const r = readTicketFile(file);
  return r.ticket ?? null;
}

/** The one read the ticket code makes (`fs.readFileSync(file, 'utf8')`), which tests replace to inject failures. */
type ReadTicketText = (file: string, encoding: 'utf8') => string;

/**
 * Read a ticket file and say why when it cannot: `{ ticket }`, `{ missing: true }` (ENOENT: the file is
 * really gone), or `{ error }`: a read error code that may be transient (EBUSY/EPERM/EACCES while a scanner or
 * the writer holds it), or `parse-error` / `not-an-object` for a file that was read whole but holds no ticket
 * (never transient: tickets are written by an atomic rename). Only `missing` or a different id mean "replaced".
 */
function readTicketFile(file: string, readFile: ReadTicketText = readFileSync): { ticket: Record<string, unknown>; missing?: undefined; error?: undefined } | { ticket?: undefined; missing: true; error?: undefined } | { ticket?: undefined; missing?: undefined; error: string } {
  let text;
  try {
    text = readFile(file, 'utf8');
  } catch (err) {
    return errorCode(err) === 'ENOENT' ? { missing: true } : { error: String(errorCode(err) || 'read-error') };
  }
  try {
    const value = JSON.parse(text);
    return isRecord(value) ? { ticket: value } : { error: 'not-an-object' };
  } catch {
    return { error: 'parse-error' };
  }
}

/** Sleep without spinning, synchronously (only between ticket read retries). */
function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const READ_RETRY_DELAYS_MS = Object.freeze([20, 40, 80]);
/** `readTicketFile` errors of a file that was read whole but holds no ticket. */
const NOT_A_TICKET = new Set(['parse-error', 'not-an-object']);

/** `readTicketFile`, retried a few times while the error may be transient (a file that is no ticket is not retried). */
function readTicketSettled(file: string, readFile: ReadTicketText = readFileSync) {
  let r = readTicketFile(file, readFile);
  for (const ms of READ_RETRY_DELAYS_MS) {
    if (!r.error || NOT_A_TICKET.has(r.error)) return r;
    sleepSync(ms);
    r = readTicketFile(file, readFile);
  }
  return r;
}

function writeJsonAtomic(file: string, data: unknown) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    renameWithRetry(tmp, file);
  } catch (err) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // best effort
    }
    throw err;
  }
}

/** SHA-256 of a page token, hex: what a ticket on disk holds instead of the token. */
export const tokenHash = (token: unknown) => createHash('sha256').update(String(token), 'utf8').digest('hex');

/**
 * May a ticket on disk also carry the page's tokened URL? Only in a test or unattended run (PIXELRIVER_TEST=1 with the test
 * keystore active): a test harness's autofill watcher plays the user from it. A normal process never writes it.
 */
export function ticketMayHoldUrl(env: Record<string, string | undefined> = process.env) {
  try {
    return Boolean(testKeystoreFile(env));
  } catch {
    return false;
  }
}

/**
 * Create the ticket for one page: `{ id, kind, name, tokenHash, createdAt, state: 'pending' }` (plus `payload` when
 * given; it must hold no secret). The 128-bit page token itself is never written: the ticket holds only its SHA-256
 * (`tokenHash`), and the token is returned to the caller, which hands it to the page server in memory (or over the
 * child's stdin) and puts it only in the URL it opens in the browser or returns. Anything that can read
 * `$PIXELRIVER_HOME/pending` (a sandboxed agent) learns no way into the page. A new ticket for the same kind+name REPLACES
 * the old one in place: the old page's server sees a different id at its next poll (every 2 s), treats that as
 * `superseded` and exits, and a submit it receives in the meantime is refused. The new ticket records the
 * replaced pending id as `supersedes`, and one that ended a moment ago (`pixelriver home stop`, then `pixelriver home`:
 * its server may still hold its port until its next poll) as `follows`.
 */
export function createTicket({ home, kind, name, payload }: { home: string; kind: string; name: string; payload?: object }): { id: string; token: string; file: string; superseded?: string } {
  const file = ticketFile(home, kind, name);
  if (kind === 'home') mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  return ticketWrite(file, () => createAt(file, kind, name, payload));
}

/**
 * What a page that `resumes` leaves in its ticket for the servers after it: SHA-256, in hex, of its path ids, of the
 * tokens in its links and forms, and of its game cookies (they open the game's files and nothing else). Never of its
 * session cookies: a tab sends those with every request, so they end with their server.
 */
type Bound = { paths: string[]; tokens: string[]; games: string[] };
/** The paths, tokens and game cookies a window remembers over its servers (one or two more with each `pixelriver play`). */
const MAX_BOUND = 64;
const HASH_RE = /^[0-9a-f]{64}$/;
const hashList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((h): h is string => typeof h === 'string' && HASH_RE.test(h)).slice(-MAX_BOUND) : []);
const boundOf = (v: unknown): Bound => {
  const b = isRecord(v) ? v : {};
  return { paths: hashList(b.paths), tokens: hashList(b.tokens), games: hashList(b.games) };
};
const isPort = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= 65535;
/** The ports a page's open tabs wait on, the last one first: more than one after another program held the page's own. */
const MAX_TAB_PORTS = 4;
const portList = (v: unknown): number[] => (Array.isArray(v) ? [...new Set(v.filter(isPort))].slice(0, MAX_TAB_PORTS) : []);

/**
 * What a new ticket takes over from the one it replaces, by the session both are for (`payload.session`): the same
 * session goes on (`bound`), another one, or a page that shows something else of it (`payload.apart`), leaves the pages
 * before it (`gone`), whose tabs are then told; and the ports either's tabs wait on. Only a kind that `resumes` reads them.
 */
function takenOver(old: Record<string, unknown> | null, payload: unknown): { bound?: Bound; gone?: Bound; ports?: number[] } {
  const session = isRecord(payload) ? payload.session : undefined;
  if (!old || typeof session !== 'string') return {};
  const before = boundOf(old.bound);
  before.tokens = hashList([...before.tokens, old.tokenHash]);
  const gone = boundOf(old.gone);
  const ports = portList([old.port, ...portList(old.ports)]);
  const same = isRecord(old.payload) && old.payload.session === session && !(isRecord(payload) && payload.apart === true);
  return same ? { bound: before, gone, ports } : { gone: { paths: hashList([...gone.paths, ...before.paths]), tokens: hashList([...gone.tokens, ...before.tokens]), games: [] }, ports };
}

function createAt(file: string, kind: string, name: string, payload?: object) {
  const old = readJson(file);
  const token = randomBytes(16).toString('hex');
  const ticket: { id: string; kind: string; name: string; tokenHash: string; createdAt: string; state: string; payload?: object; supersedes?: string; follows?: string; bound?: Bound; gone?: Bound; ports?: number[] } = {
    id: randomBytes(8).toString('hex'),
    kind,
    name,
    tokenHash: tokenHash(token),
    createdAt: isoDateTime(),
    state: 'pending',
  };
  if (payload !== undefined) ticket.payload = payload;
  const superseded = old && old.state === 'pending' && typeof old.id === 'string' ? old.id : null;
  if (superseded) ticket.supersedes = superseded;
  const ended = old && !superseded && typeof old.id === 'string' && typeof old.finishedAt === 'string' ? Date.parse(old.finishedAt) : NaN;
  if (Number.isFinite(ended) && Date.now() - ended < ENDED_PORT_MS) ticket.follows = old!.id as string;
  Object.assign(ticket, takenOver(old, payload));
  writeJsonAtomic(file, ticket);
  return { id: ticket.id, token, file, ...(superseded ? { superseded } : {}) };
}

/** The current ticket for a page, or null. */
export function readTicket(home: string, kind: unknown, name: unknown) {
  return readJson(ticketFile(home, kind, name));
}

/**
 * The current ticket for a page, saying why when there is none: `{ ticket }`, `{ missing: true }` (ENOENT) or
 * `{ error }` (still unreadable after a few short retries: the state is unknown, not "no page").
 */
export function readTicketResult(home: string, kind: unknown, name: unknown): ReturnType<typeof readTicketFile> {
  return readTicketSettled(ticketFile(home, kind, name));
}

/**
 * The ticket file that currently holds `id`, or null (it was replaced, or never existed). Each file is read with
 * the short retries of `readTicketSettled`, so a scanner holding a ticket for a moment (EBUSY/EPERM on Windows) is not
 * taken for "replaced"; when no file holds `id` and one stayed unreadable, the state is unknown and this throws
 * (`page-ticket-unreadable`) rather than answer null. A file that reads but is no ticket (not JSON, not an object) is
 * not ours: tickets are written by an atomic rename, so it cannot be one half-written.
 */
export function findTicket(home: string, id: string, { readFile = readFileSync }: { readFile?: ReadTicketText } = {}): { file: string; ticket: Record<string, unknown> } | null {
  if (typeof id !== 'string' || !ID_RE.test(id)) return null;
  const dir = homePaths(home).pendingDir;
  let names;
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return null;
  }
  let unreadable = null;
  for (const n of names) {
    const file = path.join(dir, n);
    const r = readTicketSettled(file, readFile);
    if (r.ticket && r.ticket.id === id) return { file, ticket: r.ticket };
    if (r.error && !NOT_A_TICKET.has(r.error)) unreadable = r.error;
  }
  if (unreadable) {
    throw new CliError(`a page ticket could not be read (${unreadable}), so whether this page is still current is not known`, 1, {
      error: { code: 'page-ticket-unreadable', fix: 'try again in a moment (a virus scanner may hold the file)' },
    });
  }
  return null;
}

/**
 * Merge `patch` into the ticket at `file`, but only while the file still holds ticket `id`: a page never
 * writes over the ticket that replaced it. With `ifPending`, only while that ticket is still `pending` (a
 * failure report never overwrites `done`, `timeout` or `superseded`). A read that keeps failing for a
 * reason other than "missing" throws instead of pretending the ticket was replaced.
 * @returns whether the ticket was updated
 */
export function updateTicket(file: string, id: string, patch: Record<string, unknown> | ((current: Record<string, unknown>) => Record<string, unknown> | null), { ifPending = false, readFile = readFileSync }: { ifPending?: boolean; readFile?: ReadTicketText } = {}): boolean {
  return ticketWrite(file, () => {
    const r = readTicketSettled(file, readFile);
    if (r.error) throw Object.assign(new Error(`the page ticket could not be read (${r.error})`), { code: r.error });
    const current = r.ticket;
    if (!current || current.id !== id) return false;
    if (ifPending && current.state !== 'pending') return false;
    const fields = typeof patch === 'function' ? patch(current) : patch;
    if (!fields) return false;
    writeJsonAtomic(file, { ...current, ...fields });
    return true;
  });
}

// Home has several writers. A simultaneous command, session bind or ticket replacement must neither
// drop a newly issued link nor write a redeemed link back into the ticket.
function ticketWrite<T>(file: string, write: () => T): T {
  if (!path.basename(file).startsWith('home-')) return write();
  return withFileLock(file + '.lock', write, { unlocked() { throw new CliError('Home is busy. Run pixelriver home again.', 1); } });
}

/** A fresh entry for an existing Home. Only its hash goes into the private ticket. No web endpoint can issue one. */
export function homeEntry(file: string, id: string) {
  const token = randomBytes(16).toString('hex');
  const ok = updateTicket(file, id, (current) => {
    if (current.kind !== 'home' || !Array.isArray(current.homeLinks)) return null;
    const now = Date.now();
    const links = current.homeLinks.filter((item: unknown) => isRecord(item) && typeof item.until === 'number' && item.until > now);
    if (links.length >= 64) throw new CliError('Too many unused Home links. Use the latest link or run pixelriver home --new-link.', 1);
    return { homeLinks: [...links, { hash: tokenHash(token), until: now + 10 * 60_000 }], touchedAt: isoDateTime() };
  }, { ifPending: true });
  if (!ok) throw new CliError('Home changed while opening. Run pixelriver home again.', 1);
  return token;
}

/** Only an unexpired, single-use entry for this running Home may bind a browser. Never a form token. */
function redeemHomeEntry(file: string, id: string, token: string) {
  const hash = tokenHash(token);
  return updateTicket(file, id, (current) => {
    if (current.kind !== 'home' || !Array.isArray(current.homeLinks)) return null;
    const links: unknown[] = current.homeLinks;
    const index = links.findIndex((item) => isRecord(item) && typeof item.until === 'number' && item.until > Date.now() &&
      typeof item.hash === 'string' && sameSecret(hash, item.hash));
    if (index < 0) return null;
    links.splice(index, 1);
    return { homeLinks: links };
  }, { ifPending: true });
}

/** The tone of a closing screen, as `renderMessagePage` takes it. */
type MessageTone = NonNullable<Parameters<typeof renderMessagePage>[0]['tone']>;

/** Messages a page may record or show: CliErrors are ours and value-free; anything else is summarized. */
function safeMessage(err: unknown) {
  if (err instanceof CliError) return err.message;
  const msg = err && typeof errorMessage(err) === 'string' ? (errorMessage(err) as string) : String(err); // the typeof test of the same read
  return msg.replace(/\s+/g, ' ').slice(0, 300);
}

/** `text` as a sentence: with a full stop when it ends without one. */
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/** Mark a still-pending ticket `failed`; a ticket that already ended (or was replaced) is left alone. */
function failTicket(file: string, id: string, err: unknown) {
  try {
    const fix = err instanceof CliError && typeof err.details?.error?.fix === 'string' ? err.details.error.fix : undefined;
    updateTicket(file, id, { state: 'failed', error: safeMessage(err), ...(fix ? { fix } : {}), finishedAt: isoDateTime() }, { ifPending: true });
  } catch {
    // best effort: the waiter times out instead
  }
}

// ------------------------------------------------------------------------------------------ server

/** The response headers of a page: one of the frozen header sets below, or one made from it. */
type PageHeaders = Readonly<Record<string, string>>;
// font-src data: lets a page use the title face its own CSS carries as a data: URL; no font is ever fetched
const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; font-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
const SECURITY_HEADERS = Object.freeze({
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  Pragma: 'no-cache',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  // same-origin, not no-referrer: with no-referrer a browser sends `Origin: null` on the form POST
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': PAGE_CSP,
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
});
/** A page that serves its own files may show them (`<img>`, `<audio>`, `<video>`) from its own origin only. */
const MEDIA_HEADERS = Object.freeze({ ...SECURITY_HEADERS, 'Content-Security-Policy': `${PAGE_CSP}; img-src 'self'; media-src 'self'` });
/**
 * The answer that ends such a page: its files are served no longer, so what it shows of them is inside the HTML, as
 * `data:` images.
 */
const MEDIA_DONE_HEADERS = Object.freeze({ ...SECURITY_HEADERS, 'Content-Security-Policy': `${PAGE_CSP}; img-src 'self' data:; media-src 'self'` });
/**
 * A page that serves a game (`game`) frames it from its own origin, and shows snapshots of it (`data:` and `blob:`
 * images, a decoded sound as a `blob:` medium). The page itself is still never framed.
 */
const GAME_WINDOW_HEADERS = Object.freeze({ ...SECURITY_HEADERS, 'Content-Security-Policy': `${PAGE_CSP}; img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'self'` });
/**
 * A page that shows its own files in a viewer (`viewer`, the Home page): the playtest window's images and media
 * (`data:` and `blob:`: a snapshot, a decoded sound), and never a frame.
 */
const VIEWER_HEADERS = Object.freeze({ ...SECURITY_HEADERS, 'Content-Security-Policy': `${PAGE_CSP}; img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'none'` });
/**
 * What a served game may load and reach: its own files (this origin), and what it makes in the page itself (inline
 * script and style, `eval` and WebAssembly as game engines use them, `data:` and `blob:` URLs, workers from its own
 * files or a blob). Nothing from or to another origin: no remote script, style, image, font, media or frame, no fetch,
 * XHR, WebSocket, EventSource or beacon to another host, no form sent elsewhere, no plugin object, no `<base>` to
 * another origin. Only this origin may frame it. The game shares the Play window's origin, so this does not keep it
 * from that window's own addresses, and it does not close every way out: a navigation (a link, `location`, the top
 * window's address), a pop-up (`window.open`, `target=_blank`) and WebRTC can still carry what the game reads to
 * another origin. Only a game served from an origin of its own would be kept from the window's addresses.
 */
export const GAME_CSP = [
  "default-src 'self' data: blob:",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' data: blob:",
  "style-src 'self' 'unsafe-inline' data: blob:",
  "connect-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "form-action 'self'",
  "base-uri 'self'",
  "frame-ancestors 'self'",
].join('; ');
/**
 * The game's own files (`game`): the game is the user's own code, so its inline script and style run, but it loads
 * and reaches nothing outside its own origin (`GAME_CSP`); only its own origin may frame it, nothing is sniffed, and
 * nothing goes to another origin's page. HTML is never cached; other files are revalidated by their ETag (a rebuild
 * serves a new folder).
 */
const GAME_FILE_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy': GAME_CSP,
  'Referrer-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
});
/** The largest game HTML file that gets `GAME_EARLY_SCRIPT`; a larger one is sent as it is. */
const MAX_GAME_HTML_BYTES = 8 * 1024 * 1024;
/**
 * The first scripts of a served game page. The first keeps what goes wrong before the frame's load event (console
 * errors and warnings, uncaught errors, unhandled rejections, and what `GAME_CSP` blocked) in
 * `window.__pixelriverEarly`, at most 50 lines, until the Play window takes them and sets `off` on that list. The
 * first also reserves the Editor's shortcut handlers ahead of the game's own key listeners. The
 * second is the window's sound switch (../game-sound.mts): every sound of the page goes through it, so the window's
 * Mute silences the game before its first sound. The third is the window's focus hold (../game-focus.mts): while the
 * owner writes a note, the game hears no blur from it. The fourth keeps every WebGL canvas's last frame
 * (../game-frame.mts), so a snap reads it although the game drew it frames ago.
 */
export const GAME_EARLY_SCRIPT = `<script data-pixelriver-early>(function(){var b=window.__pixelriverEarly=[];b.editorKey=null;function key(e){if(b.editorKey)b.editorKey(e)}addEventListener('keydown',key,true);addEventListener('keyup',key,true);function p(l,t){if(!b.off&&b.length<50)b.push({level:l,text:String(t).slice(0,400)})}function s(a){try{return a&&a.message?(a.name||'Error')+': '+a.message:String(a)}catch(e){return'?'}}['error','warn'].forEach(function(l){var o=console[l];console[l]=function(){if(!b.off)p(l,[].map.call(arguments,s).join(' '));return o.apply(this,arguments)}});addEventListener('error',function(e){p('error',e.message||'uncaught error')});addEventListener('unhandledrejection',function(e){p('error','unhandled rejection: '+s(e.reason))});document.addEventListener('securitypolicyviolation',function(e){p('error','The Play window blocked '+(e.blockedURI||e.violatedDirective)+': a game here loads and reaches only its own files')})})()</script>${SOUND_GATE_SCRIPT}${FOCUS_HOLD_SCRIPT}${FRAME_KEEP_SCRIPT}`;
/** What may stand before a page's first tag: white space, HTML comments and the doctype. */
const HTML_LEAD_RE = /^(?:\s+|<!--[\s\S]*?-->|<!doctype[^>]*>)*/i;
/**
 * `html` (a game page) with `GAME_EARLY_SCRIPT` as its first script: after `<head>`, else `<html>`, else the doctype
 * and the comments around it. A tag inside a leading comment is not the page's.
 */
export function withGameEarlyScript(html: string) {
  // HTML_LEAD_RE matches the empty string at the start, so it matches every string
  const lead = HTML_LEAD_RE.exec(html)![0].length;
  const rest = html.slice(lead);
  for (const re of [/<head\b[^>]*>/i, /<html\b[^>]*>/i]) {
    const m = re.exec(rest);
    if (m) return html.slice(0, lead + m.index + m[0].length) + GAME_EARLY_SCRIPT + rest.slice(m.index + m[0].length);
  }
  return html.slice(0, lead) + GAME_EARLY_SCRIPT + rest;
}
/** Whether a game page (its bytes) names an encoding other than UTF-8 in its first 1024 bytes, or starts with a UTF-16 mark. */
export function gameHtmlNotUtf8(bytes: Buffer) {
  if (bytes.length >= 2 && ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff))) return true;
  const m = /<meta\b[^>]*\bcharset\s*=\s*["']?\s*([\w-]+)/i.exec(bytes.subarray(0, 1024).toString('latin1'));
  return Boolean(m) && !/^utf-?8$/i.test(m![1]);
}
const GAME_TEXT_HEADERS = Object.freeze({ ...GAME_FILE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
/**
 * The page headers with `script-src 'nonce-<nonce>'` added: only the page's own inline script, tagged with that nonce,
 * runs; and `connect-src 'self'`: it may ask its own server what became of a send (`<page>/state`), and nothing else.
 */
const withScriptNonce = (headers: PageHeaders, nonce: string) =>
  headers === GAME_WINDOW_HEADERS || headers === VIEWER_HEADERS
    ? // the 3D viewer decodes meshopt geometry with WebAssembly and reads a model's embedded textures from blob: URLs
      { ...headers, 'Content-Security-Policy': `${headers['Content-Security-Policy']}; script-src 'nonce-${nonce}' 'wasm-unsafe-eval'; connect-src 'self' blob: data:` }
    : { ...headers, 'Content-Security-Policy': `${headers['Content-Security-Policy']}; script-src 'nonce-${nonce}'; connect-src 'self'` };
/** A page's own script module (`modules`): JavaScript, cached privately for the page's session, never sniffed. */
const MODULE_NAME_RE = /^[a-z0-9][a-z0-9.-]{0,62}\.m?js$/;
/** The answer to a page's `state` ask: a small JSON body, never cached, sniffed or read by another origin. */
const STATE_HEADERS = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  Pragma: 'no-cache',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
});

/**
 * What a page kind may serve at `/s/<path id>/f/<n>` (its files, behind the session cookie), by file extension only
 * (anything else is never served).
 * `raster` images can also go to a vision model; `download` types are offered as a download, never shown.
 */
const PAGE_FILE_TYPES: Readonly<Record<string, Readonly<{ type: string; media?: 'image' | 'audio' | 'video' | 'model'; raster?: boolean; download?: boolean }>>> = Object.freeze({
  '.png': Object.freeze({ type: 'image/png', media: 'image', raster: true }),
  '.jpg': Object.freeze({ type: 'image/jpeg', media: 'image', raster: true }),
  '.jpeg': Object.freeze({ type: 'image/jpeg', media: 'image', raster: true }),
  '.webp': Object.freeze({ type: 'image/webp', media: 'image', raster: true }),
  '.gif': Object.freeze({ type: 'image/gif', media: 'image', raster: true }),
  '.svg': Object.freeze({ type: 'image/svg+xml', media: 'image', raster: false }),
  '.wav': Object.freeze({ type: 'audio/wav', media: 'audio' }),
  '.mp3': Object.freeze({ type: 'audio/mpeg', media: 'audio' }),
  '.ogg': Object.freeze({ type: 'audio/ogg', media: 'audio' }),
  '.mp4': Object.freeze({ type: 'video/mp4', media: 'video' }),
  '.webm': Object.freeze({ type: 'video/webm', media: 'video' }),
  '.glb': Object.freeze({ type: 'model/gltf-binary', media: 'model', download: true }),
  '.gltf': Object.freeze({ type: 'model/gltf+json', media: 'model', download: true }),
  // what the look review (play-review.mts) also shows: no `media`, so bake-offs and pixelriver listen keep them as other files
  '.m4a': Object.freeze({ type: 'audio/mp4' }),
  '.flac': Object.freeze({ type: 'audio/flac' }),
  '.ttf': Object.freeze({ type: 'font/ttf', download: true }),
  '.otf': Object.freeze({ type: 'font/otf', download: true }),
  '.woff': Object.freeze({ type: 'font/woff', download: true }),
  '.woff2': Object.freeze({ type: 'font/woff2', download: true }),
  '.md': Object.freeze({ type: 'text/plain; charset=utf-8' }),
  '.txt': Object.freeze({ type: 'text/plain; charset=utf-8' }),
});
/** The `PAGE_FILE_TYPES` entry for a file name (plus its `ext`), or null when it is not servable. */
export function pageFileType(file: unknown) {
  const ext = path.extname(String(file ?? '')).toLowerCase();
  return Object.hasOwn(PAGE_FILE_TYPES, ext) ? { ext, ...PAGE_FILE_TYPES[ext] } : null;
}
/** Largest file a page serves. */
const MAX_PAGE_FILE_BYTES = 256 * 1024 * 1024;
/** File responses: never cached, never sniffed, never framed; an SVG opened on its own is sandboxed (no script). */
const FILE_HEADERS = Object.freeze({
  'Cache-Control': 'no-store',
  Pragma: 'no-cache',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'Cross-Origin-Resource-Policy': 'same-origin',
});
/**
 * The same for a page that redraws its images often (`cacheFiles`, no consent gate): the browser may keep them for an
 * hour, privately, under the page's own random path, so a redraw does not fetch every frame again.
 */
const CACHED_FILE_HEADERS = Object.freeze({ ...Object.fromEntries(Object.entries(FILE_HEADERS).filter(([k]) => k !== 'Pragma')), 'Cache-Control': 'private, max-age=3600' });

/** Constant-time string equality (length is public: tokens have a fixed size). */
function sameSecret(a: unknown, b: unknown) {
  const x = Buffer.from(String(a), 'utf8');
  const y = Buffer.from(String(b), 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

function clampTimer(ms: unknown, fallback: number) {
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? Math.min(Math.ceil(ms), MAX_TIMER_MS) : fallback;
}

/** Read a request body up to `max` bytes; rejects with code E2BIG beyond it. */
function readBody(req: IncomingMessage, max: number) {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (c) => {
      if (over) return;
      size += c.length;
      if (size > max) {
        over = true;
        reject(Object.assign(new Error('body too large'), { code: 'E2BIG' }));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!over) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

/** How much of a too-large form's body the page server reads and drops before it answers 413, and for how long. */
const DROP_BODY_MAX_BYTES = 64 * 1024 * 1024;
const DROP_BODY_MAX_MS = 10_000;

/**
 * Read the rest of a refused request's body and drop it as it arrives (nothing is kept), so that the answer, which
 * closes the connection, reaches the sender: a socket closed with received bytes still unread sends a reset, and a
 * client that has not read the answer yet loses it to the reset (on Windows) and shows a connection error instead.
 * Resolves `arrived` once the whole body has been read; `cut` past DROP_BODY_MAX_BYTES or DROP_BODY_MAX_MS, or at once
 * for a declared length beyond the byte cap (the answer is then sent without waiting and may still be lost); `gone`
 * when the sender went away first.
 */
function dropBody(req: IncomingMessage, declared: number) {
  return new Promise<'arrived' | 'cut' | 'gone'>((resolve) => {
    if (req.complete) return resolve('arrived');
    if (declared > DROP_BODY_MAX_BYTES) return resolve('cut');
    let dropped = 0;
    const settle = (how: 'arrived' | 'cut' | 'gone') => {
      clearTimeout(timer);
      req.off('data', onData);
      req.off('end', onEnd);
      req.off('close', onClose);
      req.off('error', onClose);
      resolve(how);
    };
    const onData = (chunk: Buffer) => {
      dropped += chunk.length;
      if (dropped > DROP_BODY_MAX_BYTES) settle('cut');
    };
    const onEnd = () => settle('arrived');
    const onClose = () => settle(req.complete ? 'arrived' : 'gone');
    const timer = setTimeout(() => settle('cut'), DROP_BODY_MAX_MS);
    timer.unref();
    req.on('data', onData);
    req.once('end', onEnd);
    req.once('close', onClose);
    req.once('error', onClose);
  });
}

/**
 * What servePage hands `render`, `onSubmit`, `files`, `api`, `game` and `modules`: the page token, when the page closes by
 * itself (set once it listens), the answer's script nonce (`scripts`), for `render` the address's query, and, for
 * `onSubmit` of a page that lists files, `dataImages`.
 */
type ServeCtx = { token: string; expiresAt: string | null; nonce?: string; query?: URLSearchParams; dataImages?: true };
/** What `onSubmit` answers (servePage): `{ html, done, result? }`, `{ json, done?, result? }` or `{ html, fail }`. */
type SubmitAnswer = { html?: string; json?: unknown; done?: boolean; result?: unknown; fail?: string };

/**
 * Serve one page for ticket `ticketId` (see the module comment for the rules) until a submit returns
 * `done`, the timeout passes, or the ticket is replaced. `token` is the page token (in memory; it must hash to the
 * ticket's `tokenHash`): the address and the form carry it, and it is checked by hash, in constant time.
 * On listen it writes `origin`, `port`, `pid`, `touchedAt`, `expiresAt` and, only with `publishUrl` (a test or unattended
 * run: `ticketMayHoldUrl`), the tokened `url` into the ticket; on finish it writes `state` (`done` also writes
 * `result`), except after `superseded`, when the file belongs to the newer ticket. The timeout and supersession wait for a
 * submission that is being handled.
 *
 * First-load binding: the token in the address is single-use. The first GET of `/k/<token>` answers 303 to the page's
 * own path `/s/<path id>/` (a random id; never on disk) with `Set-Cookie: pixelriver_session=<random 256-bit id>; Path=/s/<path
 * id>; HttpOnly; SameSite=Lax`, and writes `openedAt` into the ticket. Lax, not Strict: a first load
 * started from a link on another site (a browser-hosted terminal, IDE or chat) follows the 303 as part of that
 * cross-site navigation, which a browser sends a Strict cookie on never and a Lax one on always; the POST is still
 * guarded by the Host and Origin checks and the form token, and a browser sends a Lax cookie on no cross-site POST.
 * The final answer of a done or failed submit expires the cookie (`Max-Age=0`), and once the page has ended its path
 * answers only "closed" (410), whatever cookie comes with it. Only the SHA-256 of the session id is kept, in
 * memory, and compared in constant time. The page (GET), its form (POST) and its files (`f/<n>`) answer only a request
 * with that cookie; a second load of the token, or a request for the page's path without the cookie, gets the
 * "opened somewhere else" page (`REOPENED_MESSAGE`, 403) and never the form, and is counted in the ticket as
 * `reopened` (with `reopenedAt`). The path id is random because cookies are not port-isolated: another local server
 * the browser visits never learns the path the cookie is sent to.
 *
 * `render({ token })` returns the page HTML; `onSubmit(form, { token })` gets the URLSearchParams of a
 * checked POST and returns `{ html, done, result? }`, or `{ html, fail }` to end the page `failed` with that error (it
 * can never succeed any more, e.g. its card changed). Neither may put a submitted secret in its HTML.
 *
 * Supersession means the ticket file is gone (ENOENT), holds another id, or is no longer pending. A read
 * that fails for any other reason (a scanner holding the file, a partial read) is retried at the next poll
 * and never ends the page; a submit that meets one is answered 503 "try again" and acts on nothing.
 * `readFile` replaces `fs.readFileSync` for the ticket reads (tests inject failures with it).
 *
 * `files(ctx)` (optional) lists the files the page may show, as absolute paths (or `{ file }`), in a fixed order:
 * `GET /s/<path id>/f/<n>` (the page links it as the relative `f/<n>`) serves entry `n` (digits only; nothing from the
 * request ever becomes a path) with the content type of its extension from `PAGE_FILE_TYPES` (any other extension is
 * 404), and the page's HTML may then load images and media from its own origin (`img-src 'self'; media-src 'self'`).
 * The same Host and session checks apply. `onSubmit` of such a page gets `ctx.dataImages: true`: the answer that ends
 * the page (`done`) may hold `data:` images (`img-src 'self' data:`), since its files are served no longer.
 * `reopenedMessage` (default `REOPENED_MESSAGE`) is what that page says. `doneMessage` (`{ title, text, tone? }`) is
 * what any later request to a page that ended `done` gets instead of "This page is closed" (a key page: "This key was
 * already saved"), on the closing screen in its `tone` (default `done`). `closedMessage` is what "This page is closed"
 * goes on to say (default: run the command again; `runPage` says "Agent Chat" for a page an agent opened).
 * `render` and `onSubmit` also get `ctx.expiresAt` (ISO), when the page closes by itself.
 *
 * Some options are for a page that is no consent gate (a review the agent that opened it could answer itself, the
 * playtest window), never for a key or approval page. `scripts`: every HTML answer carries a fresh random nonce, in
 * its CSP (`script-src 'nonce-<nonce>'`, nothing else) and in `ctx.nonce` for `render` and `onSubmit`, so the page's own
 * inline `<script nonce>` runs and no other script does. `reopenable`: a later load of the token binds one more
 * session (another browser, or the same one again) instead of the "already opened" page, up to MAX_SESSIONS (the
 * oldest gives way); the Host, Origin and form-token checks are unchanged. `maxBodyBytes`: a larger form, up to
 * MAX_BODY_BYTES_CAP. `cacheFiles`: its files may be cached privately for an hour (CACHED_FILE_HEADERS), for a page
 * that redraws its images.
 *
 * A send is answered once `onSubmit` has saved it, and a save that writes many files on a busy computer can hold the
 * server for a minute. So a `scripts` page may ask what became of its send: `GET /s/<path id>/state` (same Host and
 * session checks; its CSP allows `connect-src 'self'` for it) answers JSON `{ state }`: `open` (nothing in hand),
 * `saving` (a send is being read or saved: it was received), or, once the page has ended, how (`done`, `timeout`,
 * `superseded`, `failed`; 410, without the session check, as the page's path answers "closed" then). The review kit's
 * `submitForm` asks it when a send is not answered within 15 s.
 *
 * Four more options are for the playtest window (no consent gate). `api(name, query, ctx)`: `GET /s/<path id>/api/<name>`
 * (a name of lower-case letters, digits and dashes; same Host and session checks) answers the JSON it returns, or 404
 * when it returns undefined. `onSubmit` may answer `{ json, done?, result? }` instead of `{ html, … }`: a JSON body.
 * `modules(ctx)`: a map of the page's own script modules (`name.mjs` to an absolute file), served behind the session at
 * `/s/<path id>/m/<name>` for its nonce'd script to load. `game(ctx)`: the absolute folder of a game build (or several,
 * in order: a file the first lacks comes from the next) to serve at the origin root (every path but those shaped like
 * a page address, `/k/<32 hex digits>` and `/s/<32 hex digits>/…`: this page's own, or 404), read-only, GET and HEAD, never a service worker script (a request with
 * `Service-Worker: script` is refused, so no worker ever controls the origin), resolved inside each folder by real
 * path (no link leads out), an extension-less path that is
 * no file answered with the first folder's index.html (as a static server does). Its first load also sets the game
 * cookie (`gameCookieName(port)`, HttpOnly, SameSite=Strict, the same random value for every session of the page), and
 * a game file answers only a request that carries it. Its Path is `/` (the game's own requests need it), so unlike the
 * session cookie it also reaches other servers on 127.0.0.1: it opens nothing but the game build's files. The page's own
 * CSP then allows `frame-src 'self'`, `data:`/`blob:` images and media, WebAssembly (`'wasm-unsafe-eval'`) and
 * `connect-src blob: data:` (GAME_WINDOW_HEADERS: the window's 3D viewer). A playtest page is reopenable for its whole
 * life (hours, not minutes): like every page, its link is no boundary against a process of the same user, and anyone
 * who has the link while it runs can send notes to the agent.
 * Five more are for the Home page (no consent gate). `viewer` (with `files`, without `game`): the playtest window's
 * image and media rules with `frame-src 'none'` (VIEWER_HEADERS). `rootRedirect`: `GET /` answers 303 to the page's own
 * path once a browser has opened the page, and sets no cookie (a browser that holds the session lands in the page; any
 * other gets the no-session page); and every request whose `Sec-Fetch-Site` is `same-site` or `cross-site` is refused
 * (403) unless it is a top-level navigation (`Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document`); a request
 * without that header goes on to the other checks. `noSession` (`{ title, text }`): what a request for the page
 * without its session gets, in place of "opened somewhere else" (it is not counted as a reopen), and what `GET /`
 * answers before any browser opened the page. `idleMs` and `maxMs`: the page's lifetime in place of `timeoutMs`. It
 * ends `idleMs` after the last request that carried a session and the last time a command touched its ticket
 * (`touchedAt`, read on the ticket poll), and `maxMs` after it started in any case. It checks every `lifeCheckMs`;
 * a gap of more than `sleepGapMs` between two checks (the computer slept) starts the idle time again. `clock`
 * replaces `Date.now` for those checks (tests).
 *
 * `resumes` (a `reopenable` page, the playtest window): the server goes on with the page the one before it served for the
 * same session (the ticket's `bound`: hashes only). Its tabs keep their address and form token, an older link still opens
 * the page, and it listens wherever its tabs wait (the ticket's `ports`: the page's own first, one that another program
 * holds as soon as that is free). What an earlier server handed out counts on those ports only. Another program may hold
 * a port between two servers, so what a tab sends by itself never opens the next one: `GET /proof/<nonce>` (32 hex
 * digits; no session) answers `{ proof: [...] }`, the nonce and this host signed (HMAC-SHA-256) with the hash of each
 * token a tab may hold, which a tab checks before it sends anything else; and `POST /s/<path id>/session` with the
 * page's form token gives a tab of an earlier server a session cookie of this one. While one server hands over to the
 * next, a request gets a JSON 503 `{ state: 'restarting' }` (nothing was read or saved) and no cookie expires; a tab of a
 * session this page replaced (`gone`) gets a JSON 410 `{ state: 'superseded' }`. A window that ended goes on answering for
 * TELL_END_MS while a tab polls it, so each tab hears how it ended.
 *
 * `GET /alive/<ticket id>` (a `reopenable` page; Host check only, no session) answers `{ "seen": <seconds> }`: how
 * long ago a request that carried a session arrived, null when none has. Any other id is 404.
 * `port` 0 (the default) listens on `preferPort` (a page's own port: stablePort) when free, else on a port its tabs wait
 * on, else on a random port; a ticket that supersedes an older page, or follows one that ended a moment ago, waits up to
 * `preferWaitMs` for that page to let its port go.
 */
export async function servePage({ home, ticketId, token, publishUrl = false, port = 0, preferPort = 0, preferWaitMs, timeoutMs = DEFAULT_PAGE_TIMEOUT_MS, pollMs = TICKET_POLL_MS, reopenedMessage = REOPENED_MESSAGE, closedMessage = CLOSED_MESSAGE, doneMessage = null, scripts = false, reopenable = false, resumes = false, cacheFiles = false, maxBodyBytes = MAX_BODY_BYTES, viewer = false, rootRedirect = false, noSession = null, idleMs = 0, maxMs = 0, lifeCheckMs = LIFE_CHECK_MS, sleepGapMs = SLEEP_GAP_MS, clock = Date.now, render, onSubmit, files, api, game, modules, readFile = readFileSync }: {
    home: string; ticketId: string; token: string; publishUrl?: boolean; port?: number; preferPort?: number; preferWaitMs?: number; timeoutMs?: number; pollMs?: number;
    reopenedMessage?: string; closedMessage?: string; doneMessage?: { title?: string; text: string; tone?: MessageTone } | null; scripts?: boolean; reopenable?: boolean; resumes?: boolean; cacheFiles?: boolean; maxBodyBytes?: number;
    viewer?: boolean; rootRedirect?: boolean; noSession?: { title: string; text: string } | null; idleMs?: number; maxMs?: number;
    lifeCheckMs?: number; sleepGapMs?: number; clock?: () => number;
    render: (ctx: ServeCtx) => string | Promise<string>;
    onSubmit: (form: URLSearchParams, ctx: ServeCtx) => SubmitAnswer | Promise<SubmitAnswer>;
    files?: (ctx: ServeCtx) => unknown;
    api?: (name: string, query: URLSearchParams, ctx: ServeCtx) => unknown;
    game?: (ctx: ServeCtx) => unknown;
    modules?: (ctx: ServeCtx) => unknown;
    readFile?: ReadTicketText;
  }): Promise<{ url: string; done: Promise<{ state: 'done' | 'timeout' | 'superseded' | 'failed'; result?: any; error?: string }>; close: () => void }> {
  if (typeof render !== 'function' || typeof onSubmit !== 'function') throw new TypeError('servePage needs render and onSubmit functions');
  if (files !== undefined && typeof files !== 'function') throw new TypeError('servePage files must be a function');
  if (api !== undefined && typeof api !== 'function') throw new TypeError('servePage api must be a function');
  if (game !== undefined && typeof game !== 'function') throw new TypeError('servePage game must be a function');
  if (modules !== undefined && typeof modules !== 'function') throw new TypeError('servePage modules must be a function');
  if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1 || maxBodyBytes > MAX_BODY_BYTES_CAP) throw new TypeError(`servePage maxBodyBytes must be a whole number from 1 to ${MAX_BODY_BYTES_CAP}`);
  if (viewer && (!files || game)) throw new TypeError('servePage viewer goes with files and without game');
  if (resumes && !reopenable) throw new TypeError('servePage resumes goes with reopenable');
  const baseHeaders = game ? GAME_WINDOW_HEADERS : viewer ? VIEWER_HEADERS : files ? MEDIA_HEADERS : SECURITY_HEADERS;
  const idle = clampTimer(idleMs, 0);
  // the game cookie's value (a page that serves a game): one per page, so every browser that opened it can load the game
  const gameSecret = game ? randomBytes(32).toString('hex') : null;
  const gameSecretHash = gameSecret ? createHash('sha256').update(gameSecret, 'utf8').digest() : null;
  const found = findTicket(home, ticketId);
  if (!found) throw new CliError('this page ticket no longer exists (it was replaced or removed)', 1, { error: { code: 'page-ticket-missing', fix: 'start the page again' } });
  if (found.ticket.state !== 'pending') throw new CliError(`this page ticket is already ${found.ticket.state}`, 1, { error: { code: 'page-ticket-used', fix: 'start the page again' } });
  const { file } = found;
  const homeEntries = rootRedirect && reopenable && found.ticket.kind === 'home';
  // The token comes from the caller (in memory, or the child's stdin), never from disk; the ticket holds its hash.
  const invalid = () => new CliError('this page was started without the token of its ticket', 1, { error: { code: 'page-ticket-invalid', fix: 'start the page again' } });
  if (typeof token !== 'string' || !TOKEN_RE.test(token) || typeof found.ticket.tokenHash !== 'string' || !sameSecret(tokenHash(token), found.ticket.tokenHash)) throw invalid();
  const expected = Buffer.from(tokenHash(token), 'hex');
  /** What this server goes on with (`resumes`), and the paths of the session it replaced. */
  const kept = boundOf(resumes ? found.ticket.bound : null);
  const gone = boundOf(resumes ? found.ticket.gone : null);
  const tabPorts = resumes ? portList(found.ticket.ports) : [];
  /** What the servers before this one handed out, for a request that comes where they did (on another port, nothing). */
  const keptFor = (req: IncomingMessage) => (tabPorts.includes(req.socket.localPort ?? 0) ? kept : boundOf(null));
  /** The address a request came to, and must name as its Host: this page's own, or a port its tabs wait on. */
  const hostOf = (req: IncomingMessage) => `${LOOPBACK}:${req.socket.localPort}`;
  /** Is the SHA-256 of `value` one of `hashes`? Compared in constant time. */
  const oneOf = (value: string, hashes: readonly string[]) => hashes.reduce((ok, h) => sameSecret(tokenHash(value), h) || ok, false);
  /** Is `candidate` this page's token (or one of the page it goes on with)? Hashed, then compared in constant time (no length or prefix leak). */
  const tokenOk = (req: IncomingMessage, candidate: unknown) => typeof candidate === 'string' && (timingSafeEqual(Buffer.from(tokenHash(candidate), 'hex'), expected) || oneOf(candidate, keptFor(req).tokens));
  const limit = clampTimer(idle && maxMs ? maxMs : timeoutMs, DEFAULT_PAGE_TIMEOUT_MS);
  /** What `render`, `onSubmit` and the other callbacks get; `expiresAt` is set once the page listens. */
  const ctx: { token: string; expiresAt: string | null } = { token, expiresAt: null };

  let live = false; // once listening
  // the page's own path once the token was used (first-load binding), and the hash of each browser session bound to the
  // page: more than one only when reopenable
  const ownPathId = randomBytes(16).toString('hex');
  let session: { pathId: string } | null = null;
  const hashes: Buffer[] = [];
  let binds = 0;
  let reopened = 0;
  let settled = false;
  let finalState: 'done' | 'timeout' | 'superseded' | 'failed' | null = null;
  /** What an ended page answers: "already saved" for a page that did its job (when the kind says so), else "closed". */
  const closed = (res: ServerResponse, extra?: OutgoingHttpHeaders) =>
    finalState === 'done' && doneMessage?.text
      ? message(res, 410, doneMessage.title ?? 'Already done', doneMessage.text, extra, doneMessage.tone ?? 'done')
      : message(res, 410, 'This page is closed', closedMessage, extra);
  let busy = false;
  let posting = 0; // sends in hand: from their headers until they are answered (body read, checks, onSubmit)
  let deferred: 'done' | 'timeout' | 'superseded' | null = null; // 'timeout' | 'superseded' waiting for a submission to finish
  let timer: ReturnType<typeof setTimeout> | null = null;
  let poller: ReturnType<typeof setInterval> | null = null;
  let lifeTimer: ReturnType<typeof setInterval> | null = null;
  // when a request that carried a session last arrived, and when a command last touched the ticket (ms; null: never)
  let lastSeen: number | null = null;
  let touched: number | null = null;
  type Ended = { state: 'done' | 'timeout' | 'superseded' | 'failed'; result?: unknown; error?: string };
  let resolveDone: (ended: Ended) => void;
  const done = new Promise<Ended>((resolve) => (resolveDone = resolve));
  /** One per port: the page's own, and any other its tabs wait on. */
  const servers: http.Server[] = [];
  const sockets = new Set<Socket>();

  /**
   * 'ours' (still our pending ticket), 'done' (ours, marked done by its command: `pixelriver play stop`), 'ended' (ours,
   * ended another way: timed out or failed), 'replaced' (missing, or another ticket) or 'unknown' (read failed: retry).
   */
  const ticketStatus = (r = readTicketFile(file, readFile)) => {
    if (r.missing) return 'replaced';
    if (r.error) return 'unknown';
    // readTicketFile's error is never empty (pages.mts:254, 258, 260), so a read past the two returns holds a ticket
    if (r.ticket!.id !== ticketId) return 'replaced';
    if (r.ticket!.state === 'pending') return 'ours';
    return r.ticket!.state === 'done' ? 'done' : 'ended';
  };

  function settle(state: Ended['state'], result?: unknown, error?: string) {
    if (settled) return;
    settled = true;
    finalState = state;
    clearTimeout(timer);
    clearInterval(poller);
    clearInterval(lifeTimer);
    if (state !== 'superseded') {
      try {
        updateTicket(file, ticketId, { state, finishedAt: isoDateTime(), ...(result !== undefined ? { result } : {}), ...(error ? { error } : {}) }, { readFile });
      } catch {
        // best effort: the in-process caller still gets `done`
      }
    }
    resolveDone({ state, ...(result !== undefined ? { result } : {}), ...(error ? { error } : {}) });
  }

  let shut = false;
  /**
   * Stop serving: keep reading for a moment first, then stop listening and close what is left. Node 26's
   * server.close() resets every connection it has not read a request from yet (Node 22 still read and answered those),
   * and an ask a browser sent just before the save ended is one of them: in the grace it is read and gets the final
   * state (410) like any ask after the end, instead of a dropped connection the page would take for a server gone. A
   * page that `resumes` and was polled lately reads on until each tab's next poll has heard the end; one that was
   * replaced lets its ports go at once (the next server tells its tabs).
   */
  function shutdown() {
    if (shut) return;
    shut = true;
    const polled = resumes && finalState !== 'superseded' && lastSeen !== null && clock() - lastSeen < POLLED_LATELY_MS;
    setTimeout(() => {
      for (const s of servers) {
        s.close();
        s.closeIdleConnections();
      }
      setTimeout(() => {
        for (const s of sockets) s.destroy();
      }, 1000).unref();
    }, polled ? TELL_END_MS : SHUTDOWN_GRACE_MS);
  }

  /** Does the ticket that replaced this one go on with this page (`resumes`: the same session)? Read once it was replaced. */
  const wentOn = () => resumes && oneOf(token, boundOf(readTicketSettled(file, readFile).ticket?.bound).tokens);
  /** This page goes on at the server that replaced this one: nothing ended for its tabs. */
  let handedOver = false;

  const end = (state: 'done' | 'timeout' | 'superseded') => {
    if (busy) {
      deferred ??= state;
      return;
    }
    handedOver ||= state === 'superseded' && wentOn();
    settle(state);
    shutdown();
  };

  /** Each answer's script nonce (scripts only): made once per request, in its CSP and in what render/onSubmit see. */
  const nonces = new WeakMap<ServerResponse, string>();
  function send(res: ServerResponse, status: number, html: string, extra: OutgoingHttpHeaders = {}, headers: PageHeaders = baseHeaders) {
    if (res.headersSent) return;
    const nonce = nonces.get(res);
    res.writeHead(status, { ...(nonce ? withScriptNonce(headers, nonce) : headers), ...extra });
    res.end(html);
  }
  /** A short page on the closing screen: an error tone for a server fault, the neutral one otherwise, or the `tone` given. */
  const message = (res: ServerResponse, status: number, title: string, text: string, extra?: OutgoingHttpHeaders, tone: MessageTone = status >= 500 ? 'error' : 'closed') => send(res, status, renderMessagePage({ title, message: text, tone }), extra);
  /** The same for a page that is still open (a reload or another send goes on): without the closing sentence. */
  const retry = (res: ServerResponse, status: number, title: string, text: string, extra?: OutgoingHttpHeaders) => send(res, status, renderMessagePage({ title, message: text, tone: status >= 500 ? 'error' : 'closed', next: false }), extra);
  /** `<page>/state` (scripts only): what became of a send, for the page's own script (see the comment above). */
  function sendState(res: ServerResponse, status: number, extra: OutgoingHttpHeaders = {}) {
    sendJson(res, status, { state: settled ? finalState : posting > 0 ? 'saving' : 'open' }, extra);
  }
  /** A JSON answer (`state`, `api`, a kind's `{ json }` send answer): never cached, sniffed or read by another origin. */
  function sendJson(res: ServerResponse, status: number, value: unknown, extra: OutgoingHttpHeaders = {}) {
    if (res.headersSent) return;
    res.writeHead(status, { ...STATE_HEADERS, ...extra });
    res.end(JSON.stringify(value ?? null));
  }
  /** This page goes on at the next server in a moment: nothing of this request was acted on, and no cookie goes. */
  const restarting = (res: ServerResponse, asks: boolean) => (asks
    ? sendJson(res, 503, { state: 'restarting' }, { 'Retry-After': '1' })
    : retry(res, 503, 'Starting again', 'This page starts again. Reload it in a moment.', { 'Retry-After': '1' }));
  /** A send's answer from `onSubmit`: its `json` when it has one, else its `html` (under `headers`). */
  function answer(res: ServerResponse, out: Awaited<ReturnType<typeof onSubmit>>, extra: OutgoingHttpHeaders = {}, headers: PageHeaders = baseHeaders) {
    if (out && Object.hasOwn(out, 'json')) return sendJson(res, 200, out.json, extra);
    return send(res, 200, String(out?.html ?? ''), extra, headers);
  }

  /** The game cookie's name where `req` came to (a socket that still reads has its port). */
  const gameCookieOf = (req: IncomingMessage) => gameCookieName(req.socket.localPort!);

  /** A session for the browser of `req` at `pathId`: the header that sets its cookie, and the game's. */
  function giveSession(req: IncomingMessage, pathId: string) {
    const id = randomBytes(32).toString('hex');
    hashes.push(createHash('sha256').update(id, 'utf8').digest());
    // reopenable only: the session used least recently gives way (hasSession moves each one it sees to the end), so a
    // tab in use survives any number of fresh loads of the link elsewhere
    if (hashes.length > MAX_SESSIONS) hashes.shift();
    const cookie = `${SESSION_COOKIE}=${id}; Path=/s/${pathId}; HttpOnly; SameSite=Lax`;
    return { 'Set-Cookie': gameSecret ? [cookie, `${gameCookieOf(req)}=${gameSecret}; Path=/; HttpOnly; SameSite=Strict`] : cookie };
  }

  /** The first GET of the token: a session for this browser, and a 303 to the page's own path (the token leaves the address bar). */
  function bind(req: IncomingMessage, res: ServerResponse) {
    session ??= { pathId: ownPathId };
    const cookies = giveSession(req, session.pathId);
    const where = `/s/${session.pathId}/`;
    try {
      const opens = hashes.length;
      binds += 1;
      updateTicket(file, ticketId, binds === 1 ? { openedAt: isoDateTime() } : { reopenedAt: isoDateTime(), opens }, { ifPending: true, readFile });
    } catch {
      // bookkeeping only: the page works without it
    }
    send(res, 303, htmlPage({ title: 'PixelRiver: opening the page', body: `<p><a href="${escapeHtml(where)}">Continue to the page</a></p>` }), { Location: where, ...cookies });
  }

  /** `POST /s/<path id>/session` (`resumes`): a tab of an earlier server of this page, by the token its page holds, gets a session of this one. */
  async function renew(req: IncomingMessage, res: ServerResponse, pathId: string) {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'not-allowed' }, { Allow: 'POST' });
    let form;
    try {
      form = new URLSearchParams(await readBody(req, MAX_BODY_BYTES));
    } catch {
      return sendJson(res, 413, { error: 'too-large' }, { Connection: 'close' });
    }
    if (req.headers.origin !== `http://${hostOf(req)}` || !tokenOk(req, form.get('token'))) return sendJson(res, 403, { error: 'no-session' });
    return sendJson(res, 200, { ok: true }, giveSession(req, pathId));
  }

  /** The header that removes the page's session cookie at `pathId` (and its game cookie) from the browser (sent with the page's final answer). */
  const expireSession = (req: IncomingMessage, pathId: string) => {
    const cookie = `${SESSION_COOKIE}=; Path=/s/${pathId}; Max-Age=0; HttpOnly; SameSite=Lax`;
    return { 'Set-Cookie': gameSecret ? [cookie, `${gameCookieOf(req)}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict`] : cookie };
  };

  /** Does the request carry this page's game cookie (a page that serves a game)? Hashed, compared in constant time. */
  function hasGameCookie(req: IncomingMessage) {
    if (!gameSecretHash || settled) return false;
    const header = typeof req.headers.cookie === 'string' ? req.headers.cookie : '';
    const name = gameCookieOf(req);
    let ok = false;
    // every part: the game cookie (Path=/, set last) comes after every older Path=/ cookie of 127.0.0.1, and the
    // header is bounded by the server's header size limit
    for (const part of header.split(';')) {
      const eq = part.indexOf('=');
      if (eq === -1 || part.slice(0, eq).trim() !== name) continue;
      const value = part.slice(eq + 1).trim();
      if (!SESSION_ID_RE.test(value)) continue;
      if (timingSafeEqual(createHash('sha256').update(value, 'utf8').digest(), gameSecretHash) || oneOf(value, keptFor(req).games)) ok = true;
    }
    return ok;
  }

  /** Does the request carry this page's session cookie? Each candidate is hashed and compared in constant time. */
  function hasSession(req: IncomingMessage) {
    if (settled) return false; // an ended page takes no session any more
    const header = typeof req.headers.cookie === 'string' ? req.headers.cookie : '';
    let found = -1;
    for (const part of header.split(';')) {
      const eq = part.indexOf('=');
      if (eq === -1 || part.slice(0, eq).trim() !== SESSION_COOKIE) continue;
      const value = part.slice(eq + 1).trim();
      if (!SESSION_ID_RE.test(value)) continue;
      const digest = createHash('sha256').update(value, 'utf8').digest();
      hashes.forEach((hash, i) => {
        if (timingSafeEqual(digest, hash)) found = i;
      });
    }
    if (found === -1) return false;
    lastSeen = clock();
    if (found !== hashes.length - 1) hashes.push(...hashes.splice(found, 1)); // most recently used last
    return true;
  }

  /** A second load of the token, or a request without the session: the visible "already opened" page, never the form. */
  function refuseReopen(res: ServerResponse, why: string) {
    reopened += 1;
    if (reopened <= MAX_REOPEN_WRITES) {
      try {
        updateTicket(file, ticketId, { reopened, reopenedAt: isoDateTime() }, { ifPending: true, readFile });
      } catch {
        // bookkeeping only
      }
    }
    // a browser that blocks cookies for 127.0.0.1 follows the redirect without the cookie and lands here too
    const hint = why === 'no-session' ? ' (PixelRiver pages need cookies for 127.0.0.1: a browser that blocks them shows this page too.)' : '';
    return message(res, 403, 'This page was opened somewhere else', `If you opened this page twice, return to the first tab. ${reopenedMessage}${hint}`, undefined, 'warn');
  }

  /** What a browser without this page's session gets when the kind says so (`noSession`): a page that stays open, so no closing sentence. */
  const lostSession = (res: ServerResponse) => (noSession ? retry(res, 403, noSession.title, noSession.text) : message(res, 404, 'Not found', 'There is no page here.'));

  /** `GET /s/<path id>/f/<n>`: entry `n` of `files(ctx)`, typed by its extension only. */
  async function serveFile(req: IncomingMessage, res: ServerResponse, index: string) {
    // at most five digits: Home's wiki media sit at 10000 and up (wiki-view.mts WIKI_FILES_FROM)
    if (!/^\d{1,5}$/.test(index)) return message(res, 404, 'Not found', 'There is no file here.');
    if (settled) return closed(res);
    if (req.method !== 'GET' && req.method !== 'HEAD') return message(res, 405, 'Not allowed', 'Files can only be read.', { Allow: 'GET, HEAD' });
    let list = null;
    try {
      list = await files!(ctx); // the router calls serveFile only for a page with files
    } catch {
      list = null;
    }
    const entry = Array.isArray(list) ? list[Number(index)] : undefined;
    const file = typeof entry === 'string' ? entry : isRecord(entry) && typeof entry.file === 'string' ? entry.file : null;
    const type = file && path.isAbsolute(file) ? pageFileType(file) : null;
    let st = null;
    try {
      st = type ? statSync(file!) : null; // type is set only for a file (the line above)
    } catch {
      st = null;
    }
    if (!st || !st.isFile() || st.size > MAX_PAGE_FILE_BYTES) return message(res, 404, 'Not found', 'There is no file here.');
    // st is set only when type is, and type only for a file
    const headers = {
      ...(cacheFiles ? CACHED_FILE_HEADERS : FILE_HEADERS),
      'Content-Type': type!.type,
      'Accept-Ranges': 'bytes',
      'Content-Disposition': type!.download ? `attachment; filename="file-${index}${type!.ext}"` : 'inline',
    };
    return streamFile(req, res, file!, st, headers);
  }

  /** Send `file` (stat `st`) with `headers`, or the one byte range the request asks for. */
  function streamFile(req: IncomingMessage, res: ServerResponse, file: string, st: Stats, headers: OutgoingHttpHeaders) {
    // one byte range (`bytes=a-b`, `a-`, `-n`): media players (Safari's audio and video) ask for parts and need 206
    const range = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(String(req.headers.range ?? '').trim());
    let start = 0;
    let end = st.size - 1;
    if (range && (range[1] || range[2])) {
      if (range[1]) {
        start = Number(range[1]);
        end = range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
      } else {
        start = Math.max(0, st.size - Number(range[2]));
      }
      if (start > end || start >= st.size) return void (res.writeHead(416, { ...headers, 'Content-Range': `bytes */${st.size}` }), res.end());
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': String(end - start + 1) });
    } else {
      res.writeHead(200, { ...headers, 'Content-Length': String(st.size) });
    }
    if (req.method === 'HEAD') return void res.end();
    if (st.size === 0) return void res.end();
    const stream = createReadStream(file, { start, end });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy()); // a load the browser abandoned (a redraw) must not hold the file open
    stream.pipe(res);
    return undefined;
  }

  /**
   * `GET /<path>` of a page that serves a game (`game`): a file of the game build, for the browser that holds the game
   * cookie. Nothing from the request becomes a path outside the build: `..` and drive segments are refused, and the
   * real path of what is served must lie inside the build's real path.
   */
  async function serveGame(req: IncomingMessage, res: ServerResponse, rawPath: string) {
    const text = (status: number, body: string, extra: OutgoingHttpHeaders = {}) => {
      if (res.headersSent) return;
      res.writeHead(status, { ...GAME_TEXT_HEADERS, ...extra });
      res.end(body);
    };
    if (settled && handedOver) return text(503, 'The playtest window starts again.', { 'Retry-After': '1' });
    if (settled) return text(410, 'This playtest window is closed. Request a new link in Agent Chat.');
    if (req.method !== 'GET' && req.method !== 'HEAD') return text(405, 'Game files can only be read.', { Allow: 'GET, HEAD' });
    // a worker installed here would outlive the window and could answer a later window's /k/ and /s/ on this origin
    if (String(req.headers['service-worker'] ?? '').trim().toLowerCase() === 'script') return text(404, 'The playtest window runs no service worker.');
    if (!hasGameCookie(req)) return text(403, 'Open the game through the playtest window PixelRiver opened (its link sets what this needs).');
    // the build folders, in order: a file the first lacks may come from the next (a rebuilt game's page asks for the
    // previous build's hashed chunks until it reloads)
    let roots: string[] = [];
    try {
      const got = await game!(ctx); // the router calls serveGame only for a page that serves a game
      roots = (Array.isArray(got) ? got : [got]).filter((r): r is string => typeof r === 'string' && path.isAbsolute(r));
    } catch {
      roots = [];
    }
    if (!roots.length) return text(404, 'No game build is being served.');
    let decoded;
    try {
      decoded = decodeURIComponent(rawPath);
    } catch {
      return text(400, 'Bad path.');
    }
    const segs = decoded.split(/[/\\]+/).filter(Boolean);
    // a colon is a drive or a stream on Windows; elsewhere it is an ordinary file name character
    if (decoded.includes('\0') || segs.some((s) => s === '..' || (process.platform === 'win32' && s.includes(':')))) return text(400, 'Bad path.');
    const statOf = (p: string) => {
      try {
        return statSync(p);
      } catch {
        return null;
      }
    };
    /** `[real path, stat]` of the file in `root`, or null: its real path must lie inside the root's real path. */
    const lookUp = (root: string, rel: string[]): [string, Stats] | null => {
      let file = path.join(root, ...rel);
      let st = statOf(file);
      if (st?.isDirectory()) {
        file = path.join(file, 'index.html');
        st = statOf(file);
      }
      if (!st?.isFile()) return null;
      let real, realRoot;
      try {
        real = realpathSync(file);
        realRoot = realpathSync(root);
      } catch {
        return null;
      }
      const inside = real === realRoot || real.startsWith(realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep);
      return inside && st.size <= MAX_PAGE_FILE_BYTES ? [real, st] : null;
    };
    let found: [string, Stats] | null = null;
    for (const r of roots) if (!found) found = lookUp(r, segs);
    // an app route (no extension): the current build's page, as a static server answers
    if (!found && !path.extname(segs.at(-1) ?? '')) found = lookUp(roots[0], ['index.html']);
    if (!found) return text(404, 'Not found.');
    const [real, st] = found;
    const ext = path.extname(real).toLowerCase();
    const isHtml = ext === '.html' || ext === '.htm';
    const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    const headers = { ...GAME_FILE_HEADERS, 'Content-Type': MIME[ext] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes', ...(isHtml ? { 'Cache-Control': 'no-store' } : { 'Cache-Control': 'no-cache', ETag: etag }) };
    if (!isHtml && req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      return void res.end();
    }
    if (isHtml && st.size <= MAX_GAME_HTML_BYTES) {
      let body;
      try {
        body = readFileSync(real);
      } catch {
        return text(404, 'Not found.');
      }
      // a page in another encoding is sent as it is: read as UTF-8 its text would change
      if (gameHtmlNotUtf8(body)) return streamFile(req, res, real, st, headers);
      body = Buffer.from(withGameEarlyScript(body.toString('utf8')), 'utf8');
      const { 'Accept-Ranges': _ranges, ...whole } = headers;
      res.writeHead(200, { ...whole, 'Content-Length': String(body.length) });
      return void res.end(req.method === 'HEAD' ? undefined : body);
    }
    return streamFile(req, res, real, st, headers);
  }

  /**
   * `GET /s/<path id>/m/<name>` (a kind with `modules`): one of the page's own script modules (`modules(ctx)` maps a name
   * such as `three-viewer.mjs` to an absolute file), for its nonce'd script to load as `<script type=module nonce>`.
   * Cached privately for an hour, typed as JavaScript, never sniffed.
   */
  async function serveModule(req: IncomingMessage, res: ServerResponse, name: string) {
    if (!modules || !MODULE_NAME_RE.test(name)) return message(res, 404, 'Not found', 'There is no file here.');
    if (req.method !== 'GET' && req.method !== 'HEAD') return message(res, 405, 'Not allowed', 'Files can only be read.', { Allow: 'GET, HEAD' });
    let file = null;
    try {
      const map = await modules(ctx);
      file = isRecord(map) && Object.hasOwn(map, name) && typeof map[name] === 'string' && path.isAbsolute(map[name]) ? map[name] : null;
    } catch {
      file = null;
    }
    let st = null;
    try {
      st = file ? statSync(file) : null;
    } catch {
      st = null;
    }
    if (!st || !st.isFile() || st.size > MAX_PAGE_FILE_BYTES) return message(res, 404, 'Not found', 'There is no file here.');
    return streamFile(req, res, file!, st, { ...CACHED_FILE_HEADERS, 'Content-Type': 'text/javascript; charset=utf-8' }); // st is set only for a file
  }

  /** `GET /s/<path id>/api/<name>` (a kind with `api`): the JSON it answers, 404 when it answers nothing. */
  async function serveApi(req: IncomingMessage, res: ServerResponse, name: string) {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'not-allowed' }, { Allow: 'GET' });
    let value;
    // the router calls serveApi only for a page with an api
    try {
      value = await api!(name, new URL(req.url ?? '/', `http://${hostOf(req)}`).searchParams, ctx);
    } catch (err) {
      return sendJson(res, 500, { error: safeMessage(err) });
    }
    return value === undefined ? sendJson(res, 404, { error: 'not-found' }) : sendJson(res, 200, value);
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    if (!live) return retry(res, 503, 'Starting', 'This page is starting; reload in a moment.');
    const host = hostOf(req);
    const origin = `http://${host}`;
    if (req.headers.host !== host) return retry(res, 421, 'Wrong address', `Open this page with the exact address PixelRiver printed (${origin}/…).`);
    let pathname = '';
    try {
      pathname = new URL(req.url ?? '/', origin).pathname;
    } catch {
      // stays empty: not found
    }
    if (rootRedirect) {
      // a request another site started is refused, unless a person followed a link or typed the address
      const site = String(req.headers['sec-fetch-site'] ?? '').trim().toLowerCase();
      const navigation = String(req.headers['sec-fetch-mode'] ?? '').trim().toLowerCase() === 'navigate' && String(req.headers['sec-fetch-dest'] ?? '').trim().toLowerCase() === 'document';
      if ((site === 'same-site' || site === 'cross-site') && !navigation) return retry(res, 403, 'Forbidden', 'This page answers only its own tab.');
    }
    // `/proof/<nonce>`: a tab asks whether its own server holds this port before it sends it anything
    const nonce = resumes ? /^\/proof\/([0-9a-f]{32})$/.exec(pathname) : null;
    if (nonce) {
      const signed = (hash: string) => createHmac('sha256', Buffer.from(hash, 'hex')).update(`${host} ${nonce[1]}`).digest('hex');
      return sendJson(res, 200, { proof: [tokenHash(token), ...kept.tokens, ...gone.tokens].map(signed) });
    }
    // `/alive/<ticket id>`: does this page run, and when did a tab last ask it anything
    const alive = reopenable ? /^\/alive\/([0-9a-f]{16})$/.exec(pathname) : null;
    if (alive && sameSecret(alive[1], ticketId)) {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'not-allowed' }, { Allow: 'GET' });
      if (settled) return sendJson(res, 410, { state: finalState });
      return sendJson(res, 200, { seen: lastSeen === null ? null : Math.max(0, Math.round((clock() - lastSeen) / 1000)) });
    }
    if (rootRedirect && pathname === '/') {
      if (settled) return closed(res);
      if (req.method !== 'GET' && req.method !== 'HEAD') return retry(res, 405, 'Not allowed', "Open this page's address in your browser.", { Allow: 'GET, HEAD' });
      if (!session) return lostSession(res);
      // no cookie here: only a browser that already holds the session gets past the page's own path
      const where = `/s/${session.pathId}/`;
      return send(res, 303, htmlPage({ title: 'PixelRiver: opening the page', body: `<p><a href="${escapeHtml(where)}">Continue to the page</a></p>` }), { Location: where });
    }
    // `/k/<token>`: the token is hashed and compared in constant time, and it opens the page once (first-load binding)
    const tokenPath = /^\/k\/([^/]*)\/?$/s.exec(pathname);
    if (tokenPath && (tokenOk(req, tokenPath[1]) ||
      (homeEntries && !settled && req.method === 'GET' && TOKEN_RE.test(tokenPath[1]) && redeemHomeEntry(file, ticketId, tokenPath[1])))) {
      if (settled) return handedOver ? restarting(res, false) : closed(res);
      if (session && !reopenable) return refuseReopen(res, 'token-reused');
      if (req.method !== 'GET') return retry(res, 405, 'Not allowed', "Open this page's address in your browser.", { Allow: 'GET' });
      return bind(req, res);
    }
    // `/s/<path id>/`, `/s/<path id>/f/<n>`, `/s/<path id>/state` or `/s/<path id>/api/<name>`: the page itself, for the
    // browser that holds its session cookie; `/s/<path id>/session` gives a tab of an earlier server one
    const parts = /^\/s\/([^/]*)\/(?:f\/(.*)|(state)|api\/([^/]*)|m\/([^/]*)|(session))?$/s.exec(pathname);
    const ownPath = Boolean(parts && ((session && sameSecret(parts[1], session.pathId)) || oneOf(parts[1], keptFor(req).paths)));
    // a page that serves a game: every other path is a file of the game build (a build may hold its own s/ or k/
    // folder), except one shaped like a page address: an older window's path or a wrong token is never a game file
    if (game && pathname && !ownPath && !PAGE_ADDRESS_RE.test(pathname)) return serveGame(req, res, pathname);
    // an address of an earlier page of a kind with `noSession` (an old link, a tab the new page replaced): the way back
    if (!ownPath && noSession && PAGE_ADDRESS_RE.test(pathname)) return parts?.[4] !== undefined ? sendJson(res, 403, { error: 'no-session' }) : lostSession(res);
    // a tab of the session before this one: a newer window replaced it, and its script hears that as JSON
    if (!ownPath && parts && oneOf(parts[1], gone.paths)) {
      if (parts[3] !== undefined || parts[4] !== undefined || req.method === 'POST') return sendJson(res, 410, { state: 'superseded' });
      return message(res, 410, 'This page was replaced', 'A newer page was opened for the same thing. Use that one.');
    }
    if (!ownPath) return message(res, 404, 'Not found', 'There is no page here.');
    // ownPath is true only for a match (parts)
    const pathId = parts![1];
    const asksState = parts![3] !== undefined;
    const asksApi = parts![4] !== undefined;
    if ((asksState && !scripts) || (parts![6] !== undefined && !resumes)) return message(res, 404, 'Not found', 'There is no page here.');
    if (asksApi && (!api || !API_NAME_RE.test(parts![4]))) return message(res, 404, 'Not found', 'There is no page here.');
    if (asksState && req.method !== 'GET') return message(res, 405, 'Not allowed', 'Only the page itself reads this.', { Allow: 'GET' });
    // an ended page shows nothing more, but tells its script how it ended (a send answered after a long save)
    if (settled && handedOver) return restarting(res, asksState || asksApi || req.method === 'POST');
    if (settled) return asksState || asksApi ? sendState(res, 410, expireSession(req, pathId)) : closed(res, expireSession(req, pathId));
    if (parts![6] !== undefined) return renew(req, res, pathId);
    // the window's own polls never count as a reopen: they answer JSON
    if (asksApi && !hasSession(req)) return sendJson(res, 403, { error: 'no-session' });
    if (!hasSession(req)) return noSession ? lostSession(res) : refuseReopen(res, 'no-session');
    if (asksState) return sendState(res, 200);
    if (asksApi) return serveApi(req, res, parts![4]);
    if (parts![5] !== undefined) return serveModule(req, res, parts![5]);
    if (parts![2] !== undefined) {
      if (!files) return message(res, 404, 'Not found', 'There is no page here.');
      return serveFile(req, res, parts![2]);
    }
    if (req.method === 'GET') {
      let html;
      try {
        // the address was read above, so it parses
        const query = new URL(req.url ?? '/', origin).searchParams;
        html = await render({ ...ctx, query, ...(nonces.has(res) ? { nonce: nonces.get(res) } : {}) });
      } catch (err) {
        return message(res, 500, 'Something went wrong', `${sentence(safeMessage(err))} Nothing was saved.`);
      }
      return send(res, 200, html);
    }
    if (req.method !== 'POST') return retry(res, 405, 'Not allowed', 'Use the form on this page.', { Allow: 'GET, POST' });
    if (req.headers.origin !== origin) return retry(res, 403, 'Forbidden', 'The form must be sent from this page.');
    const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/x-www-form-urlencoded') return retry(res, 415, 'Unsupported form', 'Use the form on this page.');
    posting += 1; // a send in hand from here until it is answered: the page's `state` ask hears "saving"
    try {
      return await receive(req, res, pathId);
    } finally {
      posting -= 1;
    }
  }

  /** A send of the page's form, from its body to its answer: read and check it, then `onSubmit` saves it. */
  async function receive(req: IncomingMessage, res: ServerResponse, pathId: string) {
    const declared = Number(req.headers['content-length']);
    let body;
    try {
      if (Number.isFinite(declared) && declared > maxBodyBytes) throw Object.assign(new Error('body too large'), { code: 'E2BIG' });
      body = await readBody(req, maxBodyBytes);
    } catch {
      // refused, and nothing of it is kept or acted on; the answer closes the connection, so the rest of the body is
      // read and dropped first (dropBody), and a sender that went away gets no answer
      if ((await dropBody(req, declared)) !== 'gone') retry(res, 413, 'Too large', 'That form was too large.', { Connection: 'close' });
      return undefined;
    }
    const form = new URLSearchParams(body);
    if (!tokenOk(req, form.get('token'))) return retry(res, 403, 'Forbidden', 'This form does not belong to this page. Reload it and try again.');
    if (busy) return retry(res, 409, 'Already received', 'Your earlier send was received and is still being saved or checked. There is no need to send it again: wait a moment, then reload this page.');
    busy = true;
    let status = ticketStatus();
    for (const ms of READ_RETRY_DELAYS_MS) {
      if (status !== 'unknown') break;
      await sleep(ms);
      status = ticketStatus();
    }
    if (status !== 'ours') {
      busy = false;
      if (status === 'replaced' && wentOn()) {
        restarting(res, true);
        end('superseded');
      } else if (status === 'replaced') {
        message(res, 410, 'This page was replaced', 'A newer page was opened for the same thing. Use that one; nothing was saved here.', expireSession(req, pathId));
        end('superseded');
      } else if (status === 'ended') {
        // the ticket keeps the state it ended with (`superseded` writes nothing)
        message(res, 410, 'This page is closed', `Nothing was saved here. ${closedMessage}`, expireSession(req, pathId));
        end('superseded');
      } else if (status === 'done') {
        message(res, 410, 'This page has ended', 'It was closed from the command that opened it. Nothing was saved here.', expireSession(req, pathId));
        end('done');
      } else {
        retry(res, 503, 'Try again', 'PixelRiver could not read this page\'s ticket just now. Nothing was sent or saved; send the form again in a moment.');
        if (deferred) end(deferred);
      }
      return undefined;
    }
    let out;
    try {
      out = await onSubmit(form, { ...ctx, ...(nonces.has(res) ? { nonce: nonces.get(res) } : {}), ...(files ? { dataImages: true } : {}) });
    } catch (err) {
      out = { html: renderMessagePage({ title: 'Something went wrong', message: 'PixelRiver could not confirm whether your submission was saved. Check the result before sending again.', tone: 'error', next: false, fresh: true }), done: false };
    } finally {
      busy = false;
    }
    // `fail`: the page can never succeed any more (its card changed): the ticket ends `failed` with that error
    if (typeof out?.fail === 'string' && out.fail) {
      settle('failed', undefined, out.fail);
      res.once('close', () => shutdown());
      answer(res, out, { Connection: 'close', ...expireSession(req, pathId) });
      setTimeout(shutdown, 2000).unref();
      return undefined;
    }
    if (out?.done) {
      settle('done', out.result);
      res.once('close', () => shutdown());
      answer(res, out, { Connection: 'close', ...expireSession(req, pathId) }, baseHeaders === MEDIA_HEADERS ? MEDIA_DONE_HEADERS : baseHeaders);
      setTimeout(shutdown, 2000).unref();
      return undefined;
    }
    answer(res, out);
    if (deferred) end(deferred);
    return undefined;
  }

  /** Listen on port `p` (0: a random one), with this page's answers. */
  const listenOn = (p: number) => new Promise<number>((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (scripts) nonces.set(res, randomBytes(16).toString('base64'));
      handle(req, res).catch((err) => message(res, 500, 'Something went wrong', `${sentence(safeMessage(err))} Nothing was saved.`));
    });
    server.headersTimeout = 30_000;
    server.requestTimeout = 60_000;
    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
    });
    server.once('error', reject);
    server.listen(p, LOOPBACK, () => {
      server.off('error', reject);
      resolve((server.address() as AddressInfo).port);
      if (shut) server.close();
      else servers.push(server);
    });
  });
  // the page's own port first, so what its browser keeps per origin (a window's layout) outlives the window; then those
  // its open tabs wait on. The page this ticket replaces may still hold one for a moment (it notices within a ticket
  // poll), so they are tried until `until`, then a random port is taken
  let wanted = port ? [] : [...new Set([preferPort, ...tabPorts])].filter(Boolean);
  let actual = 0;
  const until = Date.now() + (found.ticket.supersedes || found.ticket.follows ? preferWaitMs ?? (resumes ? RESUME_PORT_WAIT_MS : PREFER_PORT_WAIT_MS) : 0);
  while (!actual && wanted.length) {
    for (const p of wanted) {
      try {
        actual = await listenOn(p);
        break;
      } catch (err) {
        if (errorCode(err) !== 'EADDRINUSE') wanted = wanted.filter((x) => x !== p);
      }
    }
    if (actual || Date.now() >= until) break;
    await sleep(200);
  }
  if (!actual) actual = await listenOn(port);
  live = true;
  const origin = `http://${LOOPBACK}:${actual}`;
  const url = `${origin}/k/${token}`;
  /** The other ports this page's tabs wait on, once the program that holds one lets it go (the server before this one, or a stranger). */
  let claiming = false;
  const claimPorts = async () => {
    if (claiming) return;
    claiming = true;
    for (const p of tabPorts) if (!servers.some((s) => (s.address() as AddressInfo | null)?.port === p)) await listenOn(p).catch(() => {});
    claiming = false;
  };
  ctx.expiresAt = new Date(Date.now() + limit).toISOString();
  const close = () => end('superseded');

  let recorded = false;
  try {
    // The ticket gets the page's origin (no secret), never its tokened URL, except in a test or unattended run (publishUrl).
    // What the next server of its session needs to go on with this page is written now: hashes only (Bound).
    const bound = resumes ? { bound: { ...kept, paths: hashList([...kept.paths, tokenHash(ownPathId)]), games: hashList([...kept.games, ...(gameSecret ? [tokenHash(gameSecret)] : [])]) } } : {};
    recorded = updateTicket(file, ticketId, { ...bound, origin, port: actual, pid: process.pid, touchedAt: isoDateTime(), expiresAt: ctx.expiresAt, ...(homeEntries ? { homeLinks: [] } : {}), ...(publishUrl ? { url } : {}) }, { ifPending: true, readFile });
  } catch {
    recorded = false; // the ticket stayed unreadable: nobody can find this page, so it ends
  }
  if (!recorded) {
    settle('superseded');
    shutdown();
    return { url, done, close };
  }
  timer = setTimeout(() => end('timeout'), limit);
  poller = setInterval(() => {
    // Only a missing file or another id/state ends the page; an unreadable ticket is tried again next poll.
    const read = readTicketFile(file, readFile);
    const st = ticketStatus(read);
    if (st === 'replaced' || st === 'ended') end('superseded');
    else if (st === 'done') end('done');
    if (st === 'ours') void claimPorts();
    if (st === 'ours' && idle) {
      // a command that touched the ticket keeps the page alive
      // touchedAt: the ISO time updateTicket writes, not checked to be text
      const at = Date.parse((read.ticket!.touchedAt ?? '') as string); // ticketStatus says 'ours' only for a read ticket
      if (Number.isFinite(at)) touched = at;
    }
  }, clampTimer(pollMs, TICKET_POLL_MS));
  if (idle) {
    const startedAt = clock();
    let idleFrom = startedAt;
    let lastCheck = startedAt;
    lifeTimer = setInterval(() => {
      const t = clock();
      if (t - lastCheck > sleepGapMs) idleFrom = t; // the computer slept: nobody could have asked meanwhile
      lastCheck = t;
      if (t - startedAt >= limit || t - Math.max(idleFrom, lastSeen ?? 0, touched ?? 0) >= idle) end('timeout');
    }, clampTimer(lifeCheckMs, LIFE_CHECK_MS));
  }
  return { url, done, close };
}

// -------------------------------------------------------------------------------------- page kinds

const KINDS = new Map();
/** What a consent gate (`consent: true`) can never be registered with. */
export const CONSENT_FORBIDS = Object.freeze(['scripts', 'reopenable', 'resumes', 'files', 'api', 'game', 'modules', 'stablePort', 'viewer', 'rootRedirect'] as const);

/**
 * What runPage hands a page kind's `prepare`, `reopenedMessage` and `doneMessage`, before the page listens: the page's
 * own facts, no token yet, and `state`, what the kind keeps for the page's life (an empty object that `prepare` fills).
 */
export type PagePrepareCtx<State> = {
  home: string; kind: string; name: string; flags: Record<string, unknown>; cwd: string; env: Record<string, string | undefined>;
  deps: Record<string, unknown> | undefined; state: State; token: null;
};
/** What its `render`, `onSubmit`, `files`, `api`, `game` and `modules` get: a fresh copy of that ctx with what servePage adds. */
export type PageKindCtx<State> = Omit<PagePrepareCtx<State>, 'token'> & ServeCtx;
/** A page kind (registerPageKind), over the `state` it keeps. */
export type PageKindSpec<State> = {
  prepare?: (ctx: PagePrepareCtx<State>) => unknown; render: (ctx: PageKindCtx<State>) => string | Promise<string>;
  onSubmit: (form: URLSearchParams, ctx: PageKindCtx<State>) => SubmitAnswer | Promise<SubmitAnswer>;
  files?: (ctx: PageKindCtx<State>) => unknown; api?: (name: string, query: URLSearchParams, ctx: PageKindCtx<State>) => unknown;
  game?: (ctx: PageKindCtx<State>) => unknown; modules?: (ctx: PageKindCtx<State>) => unknown;
  reopenedMessage?: (ctx: PagePrepareCtx<State>) => unknown; doneMessage?: (ctx: PagePrepareCtx<State>) => unknown;
  scripts?: boolean; reopenable?: boolean; resumes?: boolean; cacheFiles?: boolean; maxBodyBytes?: number; stablePort?: boolean;
  consent?: boolean; viewer?: boolean; rootRedirect?: boolean; noSession?: { title: string; text: string }; idleMs?: number; maxMs?: number;
};

/**
 * Register a page kind. `prepare(ctx)` (optional) runs once before the server listens and may fill
 * `ctx.state`; a throw marks the ticket `failed`. `render(ctx)` and `onSubmit(form, ctx)` are as in
 * `servePage`, with `ctx = { home, kind, name, flags, cwd, env, deps, state, token, expiresAt, nonce? }`: a fresh copy
 * for each call of the ctx `prepare` filled, so what a call sets on its ctx is its own (a request's nonce never reaches
 * another), and what lasts from one call to the next goes in `ctx.state`.
 * The "closed" page of an ended page says to ask the agent when an agent opened it (`startedByAgent`). `files(ctx)` (optional) lists
 * the files the page shows (`servePage`'s `files`). `reopenedMessage(ctx)` (optional) is what its "already opened
 * elsewhere" page says (`servePage`'s `reopenedMessage`); `doneMessage(ctx)` (optional) what it says once done.
 * `scripts`, `reopenable`, `resumes`, `cacheFiles` (booleans) and `maxBodyBytes` (a number) are `servePage`'s, for a kind that is no
 * consent gate; so are `api(name, query, ctx)` and `game(ctx)` (the playtest window). `stablePort` (boolean): the page listens
 * on a port of its own (stablePort(kind, name)) when free, so what it keeps in the browser survives a new page.
 * `consent` (boolean) marks a consent gate (the key and approval pages): such a kind can have none of `scripts`,
 * `reopenable`, `resumes`, `files`, `api`, `game`, `modules`, `stablePort`, `viewer` and `rootRedirect`. `viewer`, `rootRedirect`
 * (booleans), `noSession` (`{ title, text }`), `idleMs` and `maxMs` (numbers) are `servePage`'s, for the Home page.
 */
export function registerPageKind<State>(kind: string, spec: PageKindSpec<State>) {
  checkKind(kind);
  if (!isRecord(spec) || typeof spec.render !== 'function' || typeof spec.onSubmit !== 'function') throw new TypeError(`page kind "${kind}" needs render and onSubmit functions`);
  if (spec.files !== undefined && typeof spec.files !== 'function') throw new TypeError(`page kind "${kind}": files must be a function`);
  for (const fn of ['api', 'game', 'modules'] as const) if (spec[fn] !== undefined && typeof spec[fn] !== 'function') throw new TypeError(`page kind "${kind}": ${fn} must be a function`);
  if (spec.reopenedMessage !== undefined && typeof spec.reopenedMessage !== 'function') throw new TypeError(`page kind "${kind}": reopenedMessage must be a function`);
  if (spec.doneMessage !== undefined && typeof spec.doneMessage !== 'function') throw new TypeError(`page kind "${kind}": doneMessage must be a function`);
  for (const flag of ['scripts', 'reopenable', 'resumes', 'cacheFiles', 'stablePort', 'consent', 'viewer', 'rootRedirect'] as const) if (spec[flag] !== undefined && typeof spec[flag] !== 'boolean') throw new TypeError(`page kind "${kind}": ${flag} must be a boolean`);
  for (const ms of ['idleMs', 'maxMs'] as const) if (spec[ms] !== undefined && (!Number.isSafeInteger(spec[ms]) || spec[ms] < 1 || spec[ms] > MAX_TIMER_MS)) throw new TypeError(`page kind "${kind}": ${ms} must be a whole number of milliseconds a timer can hold`);
  if (spec.noSession !== undefined && !(isRecord(spec.noSession) && typeof spec.noSession.title === 'string' && spec.noSession.title && typeof spec.noSession.text === 'string' && spec.noSession.text)) throw new TypeError(`page kind "${kind}": noSession must be { title, text }`);
  if (spec.viewer && (!spec.files || spec.game)) throw new TypeError(`page kind "${kind}": viewer goes with files and without game`);
  if (spec.consent) {
    // a consent gate stays a single-use document: nothing that runs a script, reopens, serves a file or keeps an address
    const not = CONSENT_FORBIDS.filter((k) => spec[k] !== undefined && spec[k] !== false);
    if (not.length) throw new TypeError(`page kind "${kind}": a consent page cannot have ${not.join(', ')}`);
  }
  if (spec.maxBodyBytes !== undefined && (!Number.isSafeInteger(spec.maxBodyBytes) || spec.maxBodyBytes < 1 || spec.maxBodyBytes > MAX_BODY_BYTES_CAP)) throw new TypeError(`page kind "${kind}": maxBodyBytes must be a whole number from 1 to ${MAX_BODY_BYTES_CAP}`);
  KINDS.set(kind, spec);
}

/** The registered spec, or undefined. */
export function getPageKind(kind: string) {
  return KINDS.get(kind);
}

/**
 * Run a registered page kind for an existing ticket: prepare, then serve. Used in-process (`--wait`) and
 * by the detached `_page-server`. Any failure before the server listens marks the ticket `failed` with a
 * value-free message, so a waiting command can report it, but only while the ticket is still `pending`:
 * a ticket that is already `done`, `timeout` or `superseded` keeps its state and result.
 */
export async function runPage({ home, kind, name, ticketId, token, flags = {}, cwd = process.cwd(), env = process.env, deps, port, timeoutMs, pollMs }: {
    home: string; kind: string; name: string; ticketId: string; token: string; flags?: Record<string, unknown>; cwd?: string;
    env?: Record<string, string | undefined>; deps?: Record<string, unknown>; port?: number; timeoutMs?: number; pollMs?: number;
  }): ReturnType<typeof servePage> {
  const found = findTicket(home, ticketId);
  try {
    const spec = getPageKind(kind);
    if (!spec) throw new CliError(`unknown page kind "${kind}"`, 2);
    if (!found) throw new CliError('this page ticket no longer exists (it was replaced or removed)', 1, { error: { code: 'page-ticket-missing', fix: 'start the page again' } });
    if (found.ticket.kind !== kind || found.ticket.name !== name) throw new CliError('this page ticket belongs to another page', 1, { error: { code: 'page-ticket-mismatch', fix: 'start the page again' } });
    const ctx = { home, kind, name, flags, cwd, env, deps, state: {}, token: null };
    if (spec.prepare) await spec.prepare(ctx);
    const reopenedMessage = spec.reopenedMessage ? spec.reopenedMessage(ctx) : undefined;
    const doneMessage = spec.doneMessage ? spec.doneMessage(ctx) : undefined;
    return await servePage({
      home,
      ticketId,
      token,
      ...(typeof reopenedMessage === 'string' && reopenedMessage ? { reopenedMessage } : {}),
      closedMessage: startedByAgent(env) ? AGENT_CLOSED_MESSAGE : CLOSED_MESSAGE,
      // text is checked here; title and tone are as the page kinds give them (home-page.mts:384, play-page.mts:525,
      // commands/keys.mts:485, services/extend.mts:462), not checked
      ...(isRecord(doneMessage) && typeof doneMessage.text === 'string' ? { doneMessage } as Pick<Parameters<typeof servePage>[0], 'doneMessage'> : {}),
      ...(spec.scripts ? { scripts: true } : {}),
      ...(spec.reopenable ? { reopenable: true } : {}),
      ...(spec.resumes ? { resumes: true } : {}),
      ...(spec.cacheFiles ? { cacheFiles: true } : {}),
      ...(spec.maxBodyBytes ? { maxBodyBytes: spec.maxBodyBytes } : {}),
      ...(spec.viewer ? { viewer: true } : {}),
      ...(spec.rootRedirect ? { rootRedirect: true } : {}),
      ...(spec.noSession ? { noSession: spec.noSession } : {}),
      ...(spec.idleMs ? { idleMs: spec.idleMs, ...(spec.maxMs ? { maxMs: spec.maxMs } : {}) } : {}),
      publishUrl: ticketMayHoldUrl(env),
      port,
      // a kind that keeps state in the browser (the playtest window's layout) asks for its own port: the same origin,
      // window after window (browser storage is per origin); other pages stay on a random port
      preferPort: port || !spec.stablePort ? 0 : stablePort(kind, name),
      timeoutMs,
      pollMs,
      // each call gets its own view (a request's nonce never reaches another's); `state` is the one object they share
      render: (page) => spec.render({ ...ctx, ...page }),
      onSubmit: (form, page) => spec.onSubmit(form, { ...ctx, ...page }),
      ...(spec.files ? { files: (page) => spec.files({ ...ctx, ...page }) } : {}),
      ...(spec.api ? { api: (apiName, query, page) => spec.api(apiName, query, { ...ctx, ...page }) } : {}),
      ...(spec.game ? { game: (page) => spec.game({ ...ctx, ...page }) } : {}),
      ...(spec.modules ? { modules: (page) => spec.modules({ ...ctx, ...page }) } : {}),
    });
  } catch (err) {
    if (found) failTicket(found.file, ticketId, err);
    throw err;
  }
}

// ---------------------------------------------------------------------------------------- browser

/** Only our own pages are ever opened: http://127.0.0.1:<port>/…, no credentials. */
function isPageUrl(url: string) {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' && u.hostname === LOOPBACK && !u.username && !u.password && u.href === url;
  } catch {
    return false;
  }
}

/** A PATH lookup: the absolute path of a program, or null (which.mts which, detect.mts pathLookup). */
type Which = (name: string, o: { env?: Record<string, string | undefined>; platform?: string }) => string | null;

/**
 * A lookup over PATH that skips the folders the project at `cwd` controls (detect.mts untrustedRoots: the project, its git
 * work trees): a cloned repo's node_modules/.bin/xdg-open, put on PATH by npm, direnv or a venv, never receives a page's
 * tokened address. Loaded on first use: detect.mts imports this module.
 */
async function trustedWhich(cwd: string): Promise<Which> {
  const { pathLookup, untrustedRoots } = await import('./detect.mts');
  const exclude = untrustedRoots(cwd);
  return (name, { env, platform }) => pathLookup({ env, platform, exclude })(name);
}

/**
 * The command that opens `url` in the default browser, never a bare name: Windows `<SystemRoot>\explorer.exe`
 * (SystemRoot only when drive-absolute), macOS `/usr/bin/open`, elsewhere `xdg-open` resolved on PATH outside the
 * project (`which`: trustedWhich).
 * @returns null when no opener exists
 */
function browserCommand(url: string, { platform, env, which }: { platform: string; env: Record<string, string | undefined>; which: Which | null }): { cmd: string; args: string[] } | null {
  if (platform === 'win32') return { cmd: path.win32.join(windowsSystemRoot(env), 'explorer.exe'), args: [url] };
  if (platform === 'darwin') return { cmd: '/usr/bin/open', args: [url] };
  const found = which ? which('xdg-open', { env, platform }) : null;
  return typeof found === 'string' && path.posix.isAbsolute(found) ? { cmd: found, args: [url] } : null;
}

/**
 * Open one of our local pages in the default browser: detached, `stdio: 'ignore'`, `shell: false`,
 * unref'd. It never throws: failures (no opener, spawn error, a URL that is not a local page) come back
 * as `{ ok: false, error }` so the caller can print the URL instead. With `PIXELRIVER_NO_BROWSER=1` in `env`
 * (an unattended run (CI, automation), a headless machine) nothing is started: `{ ok: false, skipped: true }`, and the
 * caller prints and returns the URL as it does for `--no-browser`.
 */
/** How openBrowser starts the opener: node:child_process spawn, or a test's stand-in. */
type OpenerSpawn = (cmd: string, args: string[], opts: { detached: boolean; stdio: 'ignore'; shell: false }) => { once(event: string, fn: (err?: unknown) => void): unknown; unref(): void };
/** A spawn error's code (ENOENT, EACCES), or 'error'. */
const spawnCode = (err: unknown): string => (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string' && err.code ? err.code : 'error');

export async function openBrowser(url: string, { platform = process.platform, spawn = nodeSpawn, env = process.env, which, cwd = process.cwd() }: { platform?: string; spawn?: OpenerSpawn; env?: Record<string, string | undefined>; which?: Which; cwd?: string } = {}): Promise<{ ok: true; skipped?: undefined } | { ok: false; error: string; skipped?: undefined } | { ok: false; skipped: true; reason: string }> {
  if (env?.PIXELRIVER_NO_BROWSER === '1') return { ok: false, skipped: true, reason: 'PIXELRIVER_NO_BROWSER=1' };
  if (!isPageUrl(url)) return { ok: false, error: 'refusing to open a URL that is not a local PixelRiver page' };
  let lookup: Which | null = null;
  try {
    lookup = platform === 'win32' || platform === 'darwin' ? null : (which ?? (await trustedWhich(cwd)));
  } catch (err) {
    return { ok: false, error: `xdg-open could not be looked up (${err instanceof Error ? err.message : String(err)})` };
  }
  const command = browserCommand(url, { platform, env, which: lookup });
  if (!command) return { ok: false, error: 'no browser opener: xdg-open was not found on PATH outside the project' };
  const label = command.cmd.split(/[\\/]/).pop();
  return new Promise((resolve) => {
    let child: ReturnType<OpenerSpawn>;
    try {
      child = spawn(command.cmd, command.args, { detached: true, stdio: 'ignore', shell: false });
    } catch (err) {
      resolve({ ok: false, error: `${label} could not start (${spawnCode(err)})` });
      return;
    }
    child.once('error', (err) => resolve({ ok: false, error: `${label} could not start (${spawnCode(err)})` }));
    child.once('spawn', () => {
      child.unref();
      resolve({ ok: true });
    });
  });
}

// ------------------------------------------------------------------------------------ detached page

/**
 * `$PIXELRIVER_HOME/logs/page-<kind>-<name>.log`: the stderr of the detached server of that page while it starts. It
 * exists to explain a start that failed: `startDetachedPage` removes it once the page is open, so what a running
 * server writes later (an uncaught error may print values it holds) is kept nowhere.
 */
export function pageLogFile(home: string, kind: unknown, name: unknown) {
  checkKind(kind);
  checkName(name);
  return path.join(home, 'logs', `page-${kind}-${name}.log`);
}

const LOG_TAIL_BYTES = 4096;
const LOG_TAIL_LINES = 6;
const LOG_TAIL_CHARS = 600;

/** A line of an uncaught error's report that says nothing about its cause: a stack frame, or Node's version line. */
const LOG_NOISE_RE = /^(?:at .+|Node\.js v\d[\w.-]*)$/;

/**
 * The last few lines of a log, as one line (controls shown as spaces), or '' when there are none. Stack frames and
 * Node's version line are left out, so an uncaught error ends with its message.
 */
function logTail(file: string) {
  let fd = null;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    const length = Math.min(size, LOG_TAIL_BYTES);
    const buf = Buffer.alloc(length);
    readSync(fd, buf, 0, length, size - length);
    const lines = buf.toString('utf8').split(/\r?\n/).map((l) => l.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim()).filter((l) => l && !LOG_NOISE_RE.test(l));
    const said = lines.slice(-LOG_TAIL_LINES).join(' | ');
    return said.length > LOG_TAIL_CHARS ? `…${said.slice(-LOG_TAIL_CHARS)}` : said;
  } catch {
    return '';
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
}

/**
 * Start a page in a detached child (`process.execPath <CLI> _page-server <kind> <name> --ticket <id>
 * --timeout <ms>ms ...args`, the page token on its stdin and nothing else piped, its stderr in `pageLogFile` until
 * the page is open, `windowsHide`, unref'd) so the command can return while the user takes their time. Creates the ticket first
 * (superseding an older page for the same kind+name), then polls it until the child has written its origin, and returns
 * the tokened URL to its caller only (the browser launch and the command's own output). Fails with the child's own error
 * when it marks the ticket `failed`, with the last lines of its log when it exits early, and kills it (through its
 * handle) when it does not start in time; each failure's fix names the log.
 * @param opts `readFile` replaces
 *   `fs.readFileSync` for the ticket polls (tests inject failures with it). A ticket that stays unreadable
 *   past the start deadline kills the child (through its handle) and fails with `page-ticket-unreadable`.
 *   Known limitation: when the ticket turns superseded or failed, or the child exits, this throws without killing
 *   the child; it exits on its own at its next ticket poll, once the ticket is no longer pending.
 */
export async function startDetachedPage({
  home,
  kind,
  name,
  args = [],
  payload,
  cwd = process.cwd(),
  env = process.env,
  timeoutMs = DEFAULT_PAGE_TIMEOUT_MS,
  startTimeoutMs = START_TIMEOUT_MS,
  spawn = nodeSpawn,
  cliPath = CLI_PATH,
  execPath = process.execPath,
  readFile = readFileSync,
}: {
    home: string; kind: string; name: string; args?: string[]; payload?: object; cwd?: string;
    env?: Record<string, string | undefined>; timeoutMs?: number; startTimeoutMs?: number; spawn?: typeof nodeSpawn;
    cliPath?: string; execPath?: string; readFile?: ReadTicketText;
  }): Promise<{ url: string; id: string }> {
  assertHomeOpen(home, { env, ...(kind === 'home' ? { tool: 'studio_open' as const } : {}) });
  const ticket = createTicket({ home, kind, name, payload });
  // The project directory goes in as --cwd; the child's own working directory is the PixelRiver home, so a page
  // left open never locks the project folder (Windows cannot delete or rename a process's cwd).
  const argv = [cliPath, '_page-server', kind, name, '--ticket', ticket.id, '--timeout', `${clampTimer(timeoutMs, DEFAULT_PAGE_TIMEOUT_MS)}ms`, '--cwd', path.resolve(cwd), ...args];
  // The child's stderr goes to a log of its own (started afresh for each page), so a server that dies before it opens
  // the page can say why. It is emptied, then opened for appending: a replaced server of the same page that still holds
  // the log writes after this server's lines, never at an offset of its own. The log is removed once the page is open.
  const log = pageLogFile(home, kind, name);
  let logFd = null;
  try {
    mkdirSync(path.dirname(log), { recursive: true, mode: 0o700 });
    writeFileSync(log, '', { mode: 0o600 });
    logFd = openSync(log, 'a', 0o600);
  } catch {
    logFd = null; // the page still starts; only its diagnostics are lost
  }
  const fix = logFd === null ? 'run the command again' : `run the command again; the page server's output is in ${log}`;
  const fail = (message: string, code: string, why: string = fix) => new CliError(message, 1, { error: { code, fix: why } });
  /** The last lines the child wrote to its log, as one line, or ''. */
  const tail = () => (logFd === null ? '' : logTail(log));
  let child;
  try {
    // stdin carries the page token (never argv, which other processes can list, and never the ticket on disk)
    child = spawn(execPath, argv, { cwd: home, env: { ...env, PIXELRIVER_HOME: home }, detached: true, stdio: ['pipe', 'ignore', logFd ?? 'ignore'], windowsHide: true, shell: false });
  } catch (err) {
    failTicket(ticket.file, ticket.id, new CliError(`the page server could not start (${errorCode(err) || 'error'})`));
    throw fail(`the page server could not start (${errorCode(err) || 'error'})`, 'page-start-failed');
  } finally {
    if (logFd !== null) {
      try {
        closeSync(logFd); // the child holds its own copy
      } catch {
        // already closed
      }
    }
  }
  let exited = null as { code: number | null; signal: NodeJS.Signals | null } | null;
  let spawnError = null as Error | null;
  child.on('exit', (code, signal) => (exited = { code, signal }));
  child.on('error', (err) => (spawnError = err));
  if (child.stdin) {
    child.stdin.on('error', () => {}); // a child that died early: reported below from its exit
    child.stdin.end(`${ticket.token}\n`);
  }
  child.unref();

  const deadline = Date.now() + startTimeoutMs;
  for (;;) {
    const read = readTicketFile(ticket.file, readFile);
    if (read.error) {
      // maybe transient (a scanner holding the file): look again, within the same deadline
      if (Date.now() > deadline) {
        if (child.exitCode === null && child.signalCode == null) child.kill(); // still ours: kill by handle, never by pid
        throw fail(`the page ticket could not be read (${read.error})`, 'page-ticket-unreadable');
      }
      await sleep(50);
      continue;
    }
    const t = read.ticket;
    if (!t || t.id !== ticket.id) throw fail('another page for the same thing was started meanwhile', 'page-superseded', 'use the newer page');
    if (t.state === 'failed') throw new CliError(String(t.error ?? 'the page server failed'), 1, { error: { code: 'page-failed', fix: typeof t.fix === 'string' ? t.fix : 'fix the problem above and run the command again' } });
    if (t.state !== 'pending') throw fail(`the page ended before it opened (${t.state})`, 'page-ended');
    // The child publishes only its origin; the tokened URL is built here and goes only to this caller.
    if (typeof t.origin === 'string' && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(t.origin)) {
      // the page is open: its start needs no explaining, and nothing the server writes from here on is kept
      try {
        rmSync(log, { force: true });
      } catch {
        // still held by something else: the next start empties it
      }
      return { url: `${t.origin}/k/${ticket.token}`, id: ticket.id };
    }
    if (spawnError) {
      failTicket(ticket.file, ticket.id, new CliError(`the page server could not start (${errorCode(spawnError) || 'error'})`));
      throw fail(`the page server could not start (${errorCode(spawnError) || 'error'})`, 'page-start-failed');
    }
    if (exited) {
      const again = readJson(ticket.file);
      if (again && again.id === ticket.id && again.state === 'failed') continue; // report its own error above
      failTicket(ticket.file, ticket.id, new CliError(`the page server exited early (code ${exited.code ?? exited.signal})`));
      const said = tail();
      throw fail(`the page server exited before it opened the page (code ${exited.code ?? exited.signal})${said ? `: ${said}` : ''}`, 'page-start-failed');
    }
    if (Date.now() > deadline) {
      if (child.exitCode === null && child.signalCode == null) child.kill(); // still ours: kill by handle, never by pid
      failTicket(ticket.file, ticket.id, new CliError(`the page server did not start within ${Math.round(startTimeoutMs / 1000)} s`));
      throw fail(`the page server did not start within ${Math.round(startTimeoutMs / 1000)} s`, 'page-start-timeout');
    }
    await sleep(50);
  }
}
