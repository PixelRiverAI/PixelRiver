// The build lease: which session drives the build. A build can run one driving session beside side sessions (one that
// relays the owner's decisions, an older session answering questions), and the UserPromptSubmit hook told every one of
// them "a side request never ends the build ... carry on with it in the same turn": following it, two sessions would
// run the same build step (an owner checkpoint twice). The lease is .pixelriver/build-lease.json, keyed by the host's session id:
// - taken by the session whose own turns run build work: the pixelriver commands the build loop runs (BUILD_WORK: pixelriver
//   milestone close, scenario run --commit, wiki tick of plan.md, wave start/keep/revert, scene record, the new-game
//   and onboard handoff `pixelriver project set stage=building`, and `pixelriver lease take`), read as the shell runs them (the
//   command at the start of a segment; quoted text, grep patterns, heredocs, commit messages and --help are not build
//   work), seen by the PreToolUse hook with the payload's session_id (Claude Code, Codex and Copilot send one; a
//   subagent's commands carry its parent session's id, so a helper's gate run keeps its lead's lease); `pixelriver lease
//   take` itself also takes it with the CLI's own session id where the host sets one (Claude Code's
//   CLAUDE_CODE_SESSION_ID; Copilot's COPILOT_AGENT_SESSION_ID; Codex sets none, its hook does it);
// - kept fresh by any shell command of the holder (written at most every REFRESH_MIN minutes): a driver between two
//   build commands is still driving;
// - an explicit take (`pixelriver lease take`, the user moving the build) holds while fresh: another session's build
//   command is refused with who took it, instead of taking the lease back;
// - stale after LEASE_STALE_MIN quiet minutes, so a new driving session takes over by just carrying on;
// - read by the Stop hook too: a hands-off build never keeps a session going that another session's lease leaves out;
// - read by the prompt hook: the holder (and any session while there is no fresh lease, or no session id) gets the
//   plain "back to <task>"; another session gets one line naming the driver and how to take over.
// The tracks ledger (agent-ledger.mts) keeps the lead's helpers by agent id inside one session; the lease is the
// level above it: which session is the lead.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isIsoDateTime } from './dates.mts';
import { errorMessage, field, isRecord } from './guards.mts';
import { commandWords, segments } from './link-guard.mts';
import { ensureScratch, writeJsonAtomic } from './services/ledger.mts';
import { inCodex } from './services/sandbox.mts';

export const LEASE_FILE = path.join('.pixelriver', 'build-lease.json');
/**
 * Quiet minutes after which the lease is stale. Any shell command of the holder keeps it fresh: a busy
 * session (subagents included) can go close to an hour between two shell commands, and well over an hour and a half
 * between two build commands, so every shell command counts and not build commands alone. 90 minutes keeps a live driver, and a driver that
 * stopped (a usage limit, a closed window) hands over within an hour and a half.
 */
export const LEASE_STALE_MIN = 90;
/** How often (minutes) a holder's ordinary shell commands rewrite the lease's time. */
export const REFRESH_MIN = 5;
const ID_RE = /^[\w.:-]{4,128}$/;

/** The build commands the lease records, by the words of the pixelriver command after its global flags. */
export const BUILD_WORK: ReadonlyArray<readonly [string, (w: string[]) => boolean]> = Object.freeze([
  ['pixelriver milestone close', (w) => w[0] === 'milestone' && w[1] === 'close'],
  ['pixelriver scenario run --commit', (w) => w[0] === 'scenario' && w[1] === 'run' && w.includes('--commit')],
  ['pixelriver wiki tick plan.md', (w) => w[0] === 'wiki' && w[1] === 'tick' && w.slice(2).some((x) => /(?:^|[\\/])plan\.md$/i.test(x))],
  ['pixelriver wave', (w) => w[0] === 'wave' && ['start', 'keep', 'revert'].includes(w[1])],
  ['pixelriver scene record', (w) => w[0] === 'scene' && w[1] === 'record'],
  ['the build handoff (stage=building)', (w) => w[0] === 'project' && w[1] === 'set' && w.slice(2).some((x) => /^stage=building$/i.test(x))],
  ['pixelriver lease take', (w) => w[0] === 'lease' && w[1] === 'take'],
]);

/** The `by` values a lease is written with: the BUILD_WORK labels and the release labels. Anything else is never printed. */
const BY_LABELS = new Set([...BUILD_WORK.map(([label]) => label), 'pixelriver lease release', 'pixelriver lease take (no session id here)']);
const knownBy = (v: unknown) => (typeof v === 'string' && BY_LABELS.has(v) ? v : null);
/** A host name as the hooks write it (claude, codex, copilot): one short word. */
const knownHost = (v: unknown) => (typeof v === 'string' && /^[a-z][a-z0-9-]{0,23}$/i.test(v) ? v : null);
/** Minutes a lease's time may be ahead of this clock (two clocks a little apart) and still count. */
const AHEAD_OK_MIN = 2;

/** The pixelriver CLI's arguments when a segment's words run it (pixelriver, pixelriver.mjs, pixelriver.cmd by any path, node <path>/pixelriver.mjs, npx pixelriver, PowerShell's & and cmd's call), else null. */
function pixelriverArgs(w: string[]): string[] | null {
  const head = w[0] ?? '';
  const base = (x: unknown) => path.posix.basename(String(x).replace(/\\/g, '/'));
  if (head === '&' || /^call$/i.test(head)) return pixelriverArgs(w.slice(1));
  if (/^npx(?:\.cmd)?$/i.test(base(head))) {
    const at = w.findIndex((x, i) => i > 0 && !x.startsWith('-'));
    return at > 0 && /^pixelriver$/i.test(w[at]) ? w.slice(at + 1) : null;
  }
  if (/^pixelriver(?:\.mjs|\.cmd)?$/i.test(base(head))) return w.slice(1);
  if (/^node(?:\.exe)?$/i.test(base(head))) {
    const at = w.findIndex((x, i) => i > 0 && !x.startsWith('-'));
    return at > 0 && /^pixelriver\.mjs$/i.test(base(w[at])) ? w.slice(at + 1) : null;
  }
  return null;
}

/**
 * The build work a shell command runs (its BUILD_WORK words), or null: only a pixelriver command at the start of a segment
 * (after cd, env assignments, sudo and the like), never the same words inside quotes, a heredoc, a commit message, a
 * grep pattern or a --help.
 */
export function buildWork(command: string) {
  for (const seg of segments(command)) {
    let w = pixelriverArgs(commandWords(seg));
    if (!w || w.some((x) => /^(?:--help|-h)$/.test(x))) continue;
    // global flags before the subcommand (--json, --cwd <dir>)
    while (w.length && w[0].startsWith('-')) w = w.slice(/^--(?:cwd|host)$/.test(w[0]) ? 2 : 1);
    const hit = BUILD_WORK.find(([, is]) => is(w));
    if (hit) return hit[0];
  }
  return null;
}

/** A time as the lease is written with (Date toISOString): a full ISO date and time, never free text that ends in a date. */
const isTime = (v: unknown): v is string => isIsoDateTime(v);
/** A short form of a session id for the lines (its first 8 characters). */
export const shortId = (id: unknown) => String(id ?? '').slice(0, 8);

/** A lease as readLease returns it: the fields PixelRiver reads, each checked there; `explicit` and `previous` are as the file has them. */
type Lease = { session: string; at: string; since: string | null; by: string | null; host: string | null; explicit?: unknown; previous?: unknown; via?: unknown };

/**
 * The lease, or null (none, unreadable, released, or its `at` is not an ISO time). A `by` or `host` other than the
 * values PixelRiver writes and a `since` that is not an ISO time read as null.
 */
export function readLease(root: string): Lease | null {
  try {
    const d: unknown = JSON.parse(readFileSync(path.join(root, LEASE_FILE), 'utf8').replace(/^\uFEFF/, ''));
    if (!isRecord(d) || typeof d.session !== 'string' || !ID_RE.test(d.session) || !isTime(d.at)) return null;
    // the check above proves session and at; `explicit` and `previous` stay as the file has them
    return { ...d, since: isTime(d.since) ? d.since : null, by: knownBy(d.by), host: knownHost(d.host) } as Lease;
  } catch {
    return null;
  }
}

/** A session id from a hook payload (normalized: session_id), or null. */
export function payloadSession(payload: unknown) {
  const id = field(payload, 'session_id');
  return typeof id === 'string' && ID_RE.test(id) ? id : null;
}

/**
 * The CLI process's own session id, where the host sets one: `{ session, host }` or null. Codex 0.153.1 sets none for
 * the commands it runs (its PreToolUse hook takes the lease instead).
 */
export function envSession(env: Record<string, string | undefined> = process.env) {
  const ok = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v.trim());
  if (!inCodex(env) && env?.CLAUDECODE === '1' && ok(env.CLAUDE_CODE_SESSION_ID)) return { session: env.CLAUDE_CODE_SESSION_ID.trim(), host: 'claude' };
  if (ok(env?.COPILOT_AGENT_SESSION_ID)) return { session: env.COPILOT_AGENT_SESSION_ID.trim(), host: 'copilot' };
  return null;
}

/** Minutes since the lease's last build work. */
const ageMin = (lease: { at: string }, now: Date) => Math.max(0, Math.floor((now.getTime() - Date.parse(lease.at)) / 60_000));

/** Where the lease stands: `lease` null with none, and then every other field is at rest. */
type LeaseState =
  | { lease: null; holder: null; fresh: false; mine: false; ageMin: null; ahead: false }
  | { lease: Lease; holder: string; fresh: boolean; mine: boolean; ageMin: number; ahead: boolean };

/**
 * Where the lease stands for a session: `{ lease, holder, fresh, mine, ageMin, ahead }` (`lease` null with none). A
 * lease quiet for LEASE_STALE_MIN minutes or more is not fresh, nor is one dated more than AHEAD_OK_MIN minutes ahead
 * of `now` (`ahead`: a planted file or a clock set back; holders always write their own current time).
 */
export function leaseState(root: string, { session = null, now = new Date() }: { session?: string | null; now?: Date } = {}): LeaseState {
  const lease = readLease(root);
  if (!lease) return { lease: null, holder: null, fresh: false, mine: false, ageMin: null, ahead: false };
  const age = ageMin(lease, now);
  const ahead = Date.parse(lease.at) - now.getTime() > AHEAD_OK_MIN * 60_000;
  return { lease, holder: lease.session, fresh: !ahead && age < LEASE_STALE_MIN, mine: Boolean(session) && session === lease.session, ageMin: age, ahead };
}

/**
 * Take or refresh the lease for a session that ran build work. Returns `{ lease, took, from }`: `took` when it moved
 * to this session, `from` the session it moved from while that one was still fresh (the caller warns: two drivers).
 * Best effort: an unwritable folder never fails the caller (the hooks); `lease` is then null and `error` says why.
 *   `explicit`: a `pixelriver lease take` (kept while the lease stays with this session); `via`: "cli" when the lease command
 *   wrote it with the host's own session id (so a later take with no id never reads it as its own hook's)
 */
export function touchLease(root: string, { session, host = null, by = null, now = new Date(), explicit = false, via = null }: { session: string; host?: string | null; by?: string | null; now?: Date; explicit?: boolean; via?: string | null }) {
  if (!session || !ID_RE.test(session)) return { lease: null, took: false, from: null };
  const before = leaseState(root, { session, now });
  const at = now.toISOString();
  const took = !before.mine;
  const lease = {
    session,
    host: host ?? before.lease?.host ?? null,
    since: took ? at : before.lease.since ?? at,
    at,
    by: by ?? null,
    ...(via ? { via } : {}),
    ...(explicit || (!took && before.lease?.explicit) ? { explicit: true } : {}),
    ...(took && before.lease ? { previous: { session: before.lease.session, host: before.lease.host ?? null, at: before.lease.at } } : before.lease?.previous ? { previous: before.lease.previous } : {}),
  };
  try {
    ensureScratch(root);
    writeJsonAtomic(path.join(root, LEASE_FILE), lease);
  } catch (err) {
    return { lease: null, took: false, from: null, error: String(errorMessage(err) ?? err) };
  }
  return { lease, took, from: took && before.fresh ? before.lease : null };
}

/**
 * Release the lease (`pixelriver lease release`, or `lease take` with no session id): the next build command takes it.
 * Returns null when written, else the write error's message.
 */
export function releaseLease(root: string, { now = new Date(), by = 'pixelriver lease release' }: { now?: Date; by?: string } = {}) {
  const before = readLease(root);
  try {
    ensureScratch(root);
    writeJsonAtomic(path.join(root, LEASE_FILE), { released: now.toISOString(), by, ...(before ? { previous: { session: before.session, host: before.host ?? null, at: before.at } } : {}) });
    return null;
  } catch (err) {
    return String(errorMessage(err) ?? err);
  }
}

/** "12 min ago", "3 h ago": how long ago the holder ran build work. */
export const agoText = (min: number) => (min < 1 ? 'under 1 min ago' : min < 120 ? `${min} min ago` : `${Math.floor(min / 60)} h ago`);
/** The local "HH:MM" of an ISO time. */
const clock = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/**
 * The prompt hook's line for a session that does not drive the build, or null when it does (its own lease), when no
 * lease is fresh (anyone may carry on: the first build command takes it) or when the session has no id (the host gives
 * none).
 */
export function otherDriverLine(root: string, { session, now = new Date() }: { session?: string | null; now?: Date }) {
  if (!session) return null;
  const st = leaseState(root, { session, now });
  if (!st.lease || st.mine || !st.fresh) return null;
  return `PixelRiver: the build is driven by session ${shortId(st.holder)}${st.lease.host ? ` (${st.lease.host})` : ''} (last active ${clock(st.lease.at)}, ${agoText(st.ageMin)}${st.lease.by ? `: ${st.lease.by}` : ''}): answer this here and do not resume the build in this session. To take over (the user asked you to drive it): pixelriver lease take, or run the first build command here.`;
}

/** What a new session does when another one holds the lease: a session opened after a usage limit carries on. */
const TAKE_OVER = 'if that session has ended (a usage limit, a closed window) and the user asked you to carry on the build, run pixelriver lease take first';

/**
 * The SessionStart line for a session that starts while another session holds a fresh lease (a new session after a
 * usage limit, a side session): who drives and how this one takes over when that session has ended. Null when this
 * session holds it, no lease is fresh, or the session has no id.
 */
export function sessionStartLeaseLine(root: string, { session, now = new Date() }: { session?: string | null; now?: Date }) {
  if (!session) return null;
  const st = leaseState(root, { session, now });
  if (!st.lease || st.mine || !st.fresh) return null;
  return `PixelRiver build lease: session ${shortId(st.holder)}${st.lease.host ? ` (${st.lease.host})` : ''} drives this build (last build work ${agoText(st.ageMin)}${st.lease.by ? `: ${st.lease.by}` : ''}): ${TAKE_OVER}; else answer here and leave the build to it.`;
}

/**
 * The prompt hook's resume line (resumeContext's "back to <task>") for the session that drives the build, or the
 * other-driver line for any other session. `resume` null: nothing to resume, nothing said.
 */
export function leaseResume(root: string, payload: unknown, resume: string | null, { now = new Date() }: { now?: Date } = {}) {
  if (!resume) return null;
  try {
    return otherDriverLine(root, { session: payloadSession(payload), now }) ?? resume;
  } catch {
    return resume;
  }
}

/** A hook payload from a helper (a subagent's tool call carries its agent_id beside its lead's session id). */
const fromHelper = (payload: unknown) => {
  const agentId = field(payload, 'agent_id');
  return typeof agentId === 'string' && agentId.trim() !== '';
};

/**
 * The PreToolUse deny for a build command from a session the user moved the build away from: another session holds a
 * fresh lease it took with `pixelriver lease take`. `pixelriver lease take` itself is never refused (the user moving it back).
 * A helper of the old driver (its payload carries an agent_id) cannot answer the user: it is told to keep its partial
 * results in its notes file and report to its lead. Null otherwise (no session id, no explicit lease, a stale one,
 * this session's own).
 */
export function leaseRefusal(root: string, payload: unknown, command: string, { now = new Date() }: { now?: Date } = {}) {
  try {
    const session = payloadSession(payload);
    if (!session) return null;
    const by = buildWork(command);
    if (!by || by === 'pixelriver lease take') return null;
    const st = leaseState(root, { session, now });
    if (!st.lease || st.mine || !st.fresh || st.lease.explicit !== true) return null;
    const moved = `session ${shortId(st.holder)}${st.lease.host ? ` (${st.lease.host})` : ''} took over the build at ${clock(st.lease.since ?? st.lease.at)} (pixelriver lease take)`;
    if (fromHelper(payload)) return `PixelRiver: refused: ${moved}, so your lead's session no longer drives it: do not run ${by} and do not commit; write your partial results to your notes file and report to your lead, which leaves the build to that session.`;
    return `PixelRiver: refused: ${moved}, so this session no longer drives it: do not run ${by} here; answer the user and leave the build to that session. If the user wants this session to drive again: pixelriver lease take here first.`;
  } catch {
    return null;
  }
}

/**
 * The PreToolUse part: a shell command that runs build work takes or refreshes the lease for the payload's session,
 * and any other shell command of the holder keeps it fresh (rewritten at most every REFRESH_MIN minutes). Returns a
 * context line only when the lease moved from another session that was still fresh (two drivers), else null.
 */
export function leaseOnCommand(root: string, payload: unknown, command: string, { host = null, now = new Date() }: { host?: string | null; now?: Date } = {}) {
  try {
    const session = payloadSession(payload);
    if (!session) return null;
    const by = buildWork(command);
    if (!by) {
      const st = leaseState(root, { session, now });
      if (st.mine && Number.isFinite(Date.parse(st.lease.at)) && now.getTime() - Date.parse(st.lease.at) >= REFRESH_MIN * 60_000) touchLease(root, { session, host: st.lease.host ?? host, by: st.lease.by ?? null, now });
      return null;
    }
    const explicit = by === 'pixelriver lease take';
    const r = touchLease(root, { session, host, by, now, explicit });
    if (!r.from) return null;
    if (explicit) return `PixelRiver: this session now drives the build (pixelriver lease take); session ${shortId(r.from.session)} ran build work ${agoText(ageMin(r.from, now))}: its next build command is refused and its next prompt is told that this session drives it.`;
    return `PixelRiver: this session now drives the build (${by}); it took the lease from session ${shortId(r.from.session)}, which ran build work ${agoText(ageMin(r.from, now))}: if that session is still building, stop one of them (pixelriver lease shows the holder).`;
  } catch {
    return null;
  }
}

/** The `pixelriver status` line: who drives the build, or null with no lease file. */
export function leaseStatusLine(root: string, { now = new Date() }: { now?: Date } = {}) {
  let raw: unknown = null;
  try {
    raw = JSON.parse(readFileSync(path.join(root, LEASE_FILE), 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  if (isRecord(raw) && isTime(raw.released)) return `build lease: released ${clock(raw.released)} (${knownBy(raw.by) ?? 'by hand'}): the next build command takes it`;
  const st = leaseState(root, { now });
  if (!st.lease) return null;
  const who = `session ${shortId(st.holder)}${st.lease.host ? ` (${st.lease.host})` : ''}`;
  if (st.ahead) return `build lease: ${who}'s lease is dated ${st.lease.at}, ahead of this clock, so it counts as stale: the next session to run a build command takes it`;
  return st.fresh
    ? `build lease: ${who} drives the build, last active ${agoText(st.ageMin)}${st.lease.by ? ` (${st.lease.by})` : ''}; other sessions answer and leave the build to it (pixelriver lease take moves it: ${TAKE_OVER.replace(/ first$/, '')})`
    : `build lease: stale, ${who} last ran build work ${agoText(st.ageMin)} (quiet ${LEASE_STALE_MIN}+ min): the next session to run a build command takes it`;
}
