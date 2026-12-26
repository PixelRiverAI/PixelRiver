// Who answers when Codex asks to run something outside its sandbox: the user, Codex's own reviewer ("Approve for me"),
// or nobody (approval_policy never). In a build that runs without the user, a request only they can answer stops the work
// until they are back. Codex keeps the setting a task started with, so a switch made while it runs reaches only the next
// message, and its hooks do not carry it (permission_mode reads "default" for the first two). The session's transcript
// does: Codex writes a turn_context line as each task starts and after each compaction. That format is not a promise of
// Codex's, so a transcript that does not read answers null, and whoever asked then says and refuses nothing.
// `.pixelriver/hooks/codex-approvals.json` `{ told?: { session, at }, tipAt?, declined?: [{ at, what }] }`: the session whose user
// was told (prompt-submit.mts), when the game's one tip was given, and what hooks/permission-request.mts turned down since
// they last wrote.
import { closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import path from 'node:path';
import { field, isRecord } from './guards.mts';
import { linkBelowScratch } from './paths.mts';
import { ensureScratch, writeJsonAtomic } from './services/ledger.mts';

export const APPROVALS_FILE = path.join('.pixelriver', 'hooks', 'codex-approvals.json');
/**
 * How far back from its end a transcript is searched. A task that ran all night with pictures wrote its only turn_context
 * 150 MB back; a gigabyte takes about a second, and the search runs only on a user's message or an approval request.
 */
export const SCAN_MAX_BYTES = 1024 * 1024 * 1024;
const CHUNK = 1024 * 1024;
/** The longest turn_context line read. */
const LINE_MAX = 512 * 1024;
/** Unescaped quotes: the same words inside a message are written with backslashes, so they never match. */
const NEEDLE = Buffer.from('"type":"turn_context"');
const NEWLINE = 10;
/** Requests kept for the user's return: the newest. */
export const DECLINED_MAX = 20;

/** Who answers an approval request. */
export type Approver = 'user' | 'reviewer' | 'nobody';

const readAt = (fd: number, start: number, length: number) => {
  const buf = Buffer.alloc(length);
  return buf.subarray(0, readSync(fd, buf, 0, length, start));
};

/** The payload of the last turn_context line of a Codex transcript, or null. */
function lastTurnContext(file: string): unknown {
  const fd = openSync(file, 'r');
  try {
    const size = fstatSync(fd).size;
    const floor = Math.max(0, size - SCAN_MAX_BYTES);
    let after: Buffer = Buffer.alloc(0);
    for (let end = size; end > floor;) {
      const start = Math.max(floor, end - CHUNK);
      const chunk = Buffer.concat([readAt(fd, start, end - start), after]);
      const at = chunk.lastIndexOf(NEEDLE);
      if (at >= 0) {
        // the line's head (its time and number) is short, and may begin in the chunk before
        const from = Math.max(0, start + at - 1024);
        const text = readAt(fd, from, Math.min(size - from, LINE_MAX));
        const here = start + at - from;
        const close = text.indexOf(NEWLINE, here);
        const line: unknown = JSON.parse(text.subarray(text.lastIndexOf(NEWLINE, here) + 1, close < 0 ? text.length : close).toString('utf8'));
        return field(line, 'type') === 'turn_context' ? field(line, 'payload') : null;
      }
      after = chunk.subarray(0, NEEDLE.length - 1);
      end = start;
    }
    return null;
  } finally {
    closeSync(fd);
  }
}

/** Who answers the running task's approval requests, read from its transcript; null when it does not say. Never throws. */
export function taskApprover(transcript: unknown): Approver | null {
  if (typeof transcript !== 'string' || !transcript) return null;
  try {
    const turn = lastTurnContext(transcript);
    if (field(turn, 'approval_policy') === 'never') return 'nobody';
    const reviewer = field(turn, 'approvals_reviewer');
    return reviewer === 'user' ? 'user' : reviewer === 'auto_review' ? 'reviewer' : null;
  } catch {
    return null;
  }
}

/** A request turned down while the user was away: when, and what it was for. */
type Declined = { at: string; what: string };
type ApprovalsState = { told?: { session: string; at: string }; tipAt?: string; declined?: Declined[] };

function readState(root: string): ApprovalsState {
  try {
    const data: unknown = JSON.parse(readFileSync(path.join(root, APPROVALS_FILE), 'utf8'));
    const told = field(data, 'told');
    const session = field(told, 'session');
    const at = field(told, 'at');
    const tipAt = field(data, 'tipAt');
    const list = field(data, 'declined');
    const declined = (Array.isArray(list) ? list : []).filter((d): d is Declined => isRecord(d) && typeof d.at === 'string' && typeof d.what === 'string');
    return { ...(typeof session === 'string' && typeof at === 'string' ? { told: { session, at } } : {}), ...(typeof tipAt === 'string' ? { tipAt } : {}), ...(declined.length ? { declined } : {}) };
  } catch {
    return {};
  }
}

/** Best effort: a folder that cannot be written keeps nothing. */
function writeState(root: string, state: ApprovalsState): boolean {
  try {
    const file = path.join(root, APPROVALS_FILE);
    if (linkBelowScratch(file)) return false; // never written through a link
    ensureScratch(root, { noLinks: true });
    writeJsonAtomic(file, state);
    return true;
  } catch {
    return false;
  }
}

/** Keep a request that was turned down for the user's return. */
export function noteDeclined(root: string, what: string, now: Date): void {
  const state = readState(root);
  writeState(root, { ...state, declined: [...(state.declined ?? []), { at: now.toISOString(), what }].slice(-DECLINED_MAX) });
}

/** The requests turned down since the user last wrote, forgotten as they are handed over. */
export function takeDeclined(root: string): string[] {
  const { declined, ...rest } = readState(root);
  if (!declined?.length || !writeState(root, rest)) return [];
  return declined.map((d) => d.what);
}

/** What the user reads when their hands-off build would wait for them. */
export const APPROVALS_NOTICE =
  'PixelRiver: this build runs without you, but Codex is set to wait for you whenever a command needs approval. Before you leave: press Esc, ' +
  'type /permissions (in the app: the menu under the message box), choose Approve for me, then send "continue". Codex applies the change only to ' +
  'your next message. If you leave it as it is, PixelRiver turns such requests down while you are away, and the build goes on without them.';

/** What the agent is told beside it. */
const APPROVALS_LINE =
  'PixelRiver: approval requests of this Codex task wait for the user, and the build is hands-off. They were shown how to switch to "Approve for me". ' +
  'Say so in one line of your next message, and keep working. Ask for what needs approval now, while they may still be here; pixelriver guide host-codex ' +
  'lists what needs none.';

/**
 * The notice for a hands-off build whose approval requests wait for the user, once per session; null when the build is not
 * hands-off (`project` as granted on this machine), the host is not Codex, or someone else answers.
 */
export function approvalsNotice({ root, project, host, payload, now }: {
  root: string; project: unknown; host: string; payload: Record<string, unknown>; now: Date;
}): { context: string; systemMessage: string } | null {
  if (host !== 'codex' || field(project, 'handsOff') !== true || payload.agent_id) return null;
  const session = typeof payload.session_id === 'string' ? payload.session_id : '';
  const state = readState(root);
  if (!session || state.told?.session === session || taskApprover(payload.transcript_path) !== 'user') return null;
  if (!writeState(root, { ...state, told: { session, at: now.toISOString() } })) return null; // it would be said at every message
  return { context: APPROVALS_LINE, systemMessage: APPROVALS_NOTICE };
}

/** What the agent is told once per game whose build is not hands-off. */
const APPROVALS_TIP =
  'PixelRiver: in this Codex task every command that needs approval (an install, a commit) waits for the user. Tell them once, in one line of your ' +
  'next message: with /permissions (in the app: the menu under the message box) they can choose "Approve for me", and Codex\'s own reviewer answers ' +
  'instead, from their next message on. It is their choice: do not bring it up again.';

/**
 * The tip for a build that is not hands-off, once per game, when its approval requests wait for the user: a user of
 * Codex's command line who never heard of the setting is asked at every install and commit. Null otherwise.
 */
export function approvalsTip({ root, project, host, payload, now }: {
  root: string; project: unknown; host: string; payload: Record<string, unknown>; now: Date;
}): string | null {
  if (host !== 'codex' || field(project, 'handsOff') === true || payload.agent_id) return null;
  const state = readState(root);
  if (state.tipAt || taskApprover(payload.transcript_path) !== 'user') return null;
  return writeState(root, { ...state, tipAt: now.toISOString() }) ? APPROVALS_TIP : null;
}
