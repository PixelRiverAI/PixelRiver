// PostToolUse handler: after an edit, by the Edit/Write tools or a shell patch, name the wiki page that owns
// each changed file when it says something the agent needs: tuning values the file holds, a learning or a decision that
// names it (a page that only maps or cites the file is left to `pixelriver wiki owners`). Once per file per session, and
// again when a tuning constant's value changes. Changes are found by
// diffing an mtime snapshot of src/, public/, index.html and a root assets/ (so heredocs, sed and apply_patch count), plus the file the
// tool names; an Edit or a Write changes only the file it names, so no tree is walked for it. At most MAX_CHARS characters, at most one message per MIN_GAP_MS (what is held back is said next time),
// silent when nothing the wiki knows changed. The wiki side comes from the cached owner index.
// Also, once per session per kind, a nudge (hand-nudge.mts) when the agent measures image regions by hand; once per
// signature (edit-requests.mts, run-requests.mts) the owner's wiki edit requests and run requests no hand-over covered (a
// take-back the agent is not told of counted apart), with the command that hands them over; when one joins them, the open
// Play window's notes a wait handed over that the agent never answered (turns.mts unansweredPlayNotes: on a host that
// does not wake its agent when a background wait ends, a hand-over can sit unread in its output); once per set the notes
// the owner sent from Play latest that no wait handed over (turns.mts waitingLatestNotes), and what they ask of the build
// from any window or Home; once per pause of theirs that stands, that it does (owner-hold.mts); and once per change the
// wiki requests that no longer read (only on the lead's own calls: a helper's call carries the lead's session id and
// would spend the lines). Those, what waits on the owner, lead the message under a heading of their own (OWNER_HEAD).
// The hook files' PostToolUse matcher also names the question tools (AskUserQuestion, Codex's request_user_input and
// request_user_input_async) and the helper tools (Agent|Task, Codex's spawn_agent) and SendMessage. A question tool's answers go to owner-words.mts first. The helper
// tools fill the helper's ledger run (agent-auto.mts onAgentCall: name, role, time box, notes file) and add no context;
// a SendMessage that resumes a helper whose run is done opens a new run of it (onResumeCall); Task* lookalikes a matcher may catch do nothing. A
// helper's own Edit/Write (its payload carries agent_id) is noted in .pixelriver/tracks/touched.jsonl for the track gate.
// A media file the call wrote into public/, src/ or a root assets/ that no run, receipt or record names is named once per
// session, with the ways to give it one (pixelriver made, or the custom recipe), under a heading of its own. A batch (more
// than BULK files at once) is not one edit, so it names no owners, but its media with no record are still counted: one
// line per folder, once per session, naming pixelriver audit receipts; the Stop hook counts them too.
// On Codex, the command that makes the build hands-off is answered with who approves what (codex-approvals.mts), while the
// user is still there to change it.
//
// It runs after every edit and shell call, so what it imports is what most calls need: the wiki, the asset records, the
// helper ledger, the Play store and the question tools' work are loaded by the call that has something for them.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { WATCHED, linkBelowScratch, projectRel } from '../paths.mts';
import { handInWords } from '../recipes/hand-in-words.mts';
import { ensureScratch } from '../services/ledger.mts';
import { writeFileAtomic } from '../services/fsutil.mts';
import { NUDGES, handNudge } from './hand-nudge.mts';
import { damagedEdits, damagedSignature, editsCounts, editsDamagedLine, editsPostToolLine, editsSignature, waitingEdits } from './edit-requests.mts';
import { runRequestsCounts, runRequestsPostToolLine, runRequestsSignature, waitingRunRequests } from './run-requests.mts';
import { isQuestionToolName } from '../owner-words.mts';
import { latestNotesLine, latestNotesSignature, playNotesStamp, unansweredNotesLine, unansweredNotesSignature, unansweredPlayNotes, waitingLatestNotes } from '../turns.mts';
import { count as countOf } from '../output.mts';
import { approvalsNotice } from '../codex-approvals.mts';
import { holdStepLine, readHold } from '../owner-hold.mts';
import type { ownersFrom } from '../wiki-owners.mts';

export const STATE_FILE = path.join('.pixelriver', 'hooks', 'post-tool.json');
export const MAX_CHARS = 700;
export const MIN_GAP_MS = 15_000;
/** Files the snapshot holds at most (a huge public/ is cut, never walked forever). */
export const MAX_SNAPSHOT = 5000;
/**
 * More files changed at once than this (a checkout, an install, a batch of generated assets) is not one edit: no owner
 * is named for them, and their media with no record are counted by folder (bulkLine).
 */
export const BULK = 60;
/** What the snapshot walks: the folders the wiki owners watch, and a root assets/ (media only: no owner is named there). */
const SNAPSHOT_ROOTS = Object.freeze([...WATCHED, 'assets']);

/** How long an unchanged set of Play notes is taken as read: time alone makes a handed-over note an unanswered one. */
const PLAY_AGAIN_MS = 60_000;
/** A host that sends no session id: a gap this long starts a new "session" for the once-per-file rule. */
export const IDLE_SESSION_MS = 4 * 3600_000;

const nowMs = (now: unknown) => (now instanceof Date ? now.getTime() : typeof now === 'number' ? now : typeof now === 'string' && Number.isFinite(Date.parse(now)) ? Date.parse(now) : Date.now());
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * mtimes of the watched files: project-relative posix path → mtimeMs (dot folders and node_modules skipped).
 */
export function snapshotTree(root: string) {
  const out: Record<string, number> = {};
  let count = 0;
  const visit = (abs: string, rel: string) => {
    let entries;
    try {
      entries = readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (count >= MAX_SNAPSHOT) return;
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) visit(path.join(abs, e.name), r);
      else if (e.isFile()) {
        try {
          out[r] = statSync(path.join(abs, e.name)).mtimeMs;
          count += 1;
        } catch {
          // gone meanwhile
        }
      }
    }
  };
  for (const w of SNAPSHOT_ROOTS) {
    const abs = path.join(root, w);
    try {
      const st = statSync(abs);
      if (st.isDirectory()) visit(abs, w);
      else if (st.isFile()) out[w] = st.mtimeMs;
    } catch {
      // not there
    }
  }
  return out;
}

/** Tools this handler leaves alone (see the header): Task* lookalikes. The question and helper tools are listed too, as
 * a backstop: handle() hands them to owner-words.mts and agent-auto.mts before this check. */
export const RESERVED_TOOLS = /^(?:AskUserQuestion|request_user_input|request_user_input_async|Agent|spawn_agent|SendMessage|Task\w*)$/;

/** The tools that change exactly the file their call names (the host's names, normalized: hooks/index.mts normalizePayload). */
const NAMED_EDIT_TOOLS = /^(?:Edit|MultiEdit|Write)$/;

/** The snapshot `before` with the files a call named read again: what an Edit or a Write can have changed. */
function snapshotNamed(root: string, before: Readonly<Record<string, number>>, named: readonly string[]): Record<string, number> {
  const out = { ...before };
  for (const rel of named) {
    try {
      out[rel] = statSync(path.join(root, rel)).mtimeMs;
    } catch {
      delete out[rel]; // gone meanwhile
    }
  }
  return out;
}

/** Files that are never media: the ones most edits are to, so the asset code is not loaded for them. */
const TEXT_FILE_RE = /\.(?:[cm]?[jt]sx?|css|s[ac]ss|html?|md|glsl|frag|vert|wgsl)$/i;
/** The media files among `rels` (services/licenses.mts isAssetMedia). */
async function mediaAmong(root: string, rels: readonly string[]): Promise<string[]> {
  const maybe = rels.filter((r) => !TEXT_FILE_RE.test(r));
  if (!maybe.length) return [];
  const { isAssetMedia } = await import('../services/licenses.mts');
  return maybe.filter((r) => isAssetMedia(r, root));
}

/** Where a subagent's report lines wait (wiki-learn.mts INBOX_FILE, kept in step: a test compares them). */
export const INBOX_PATH = path.join('.pixelriver', 'wiki-inbox.md');

/** The asset library's lookup (recipes/shipped.mts unrecordedFiles), loaded only for a call that has a media file to ask about. */
const unrecordedAmong = async (root: string, paths: readonly string[]) => (paths.length ? (await import('../recipes/shipped.mts')).unrecordedFiles(root, { paths }) : []);

/** Is a project-relative path one the hook watches? */
const watched = (rel: string) => WATCHED.some((w) => rel === w || rel.startsWith(`${w}/`));
/** Is a project-relative path one the snapshot walks (a watched one, or under a root assets/)? */
const snapped = (rel: string) => SNAPSHOT_ROOTS.some((w) => rel === w || rel.startsWith(`${w}/`));

/**
 * The files a tool call names: Edit/Write/MultiEdit file_path, Copilot's toolArgs, an apply_patch's "*** Update File:".
 * @returns the project-relative paths the snapshot walks
 */
export function payloadFiles(payload: any, root: string): string[] {
  const found = [];
  const input = payload?.tool_input ?? payload?.toolInput ?? (typeof payload?.toolArgs === 'string' ? safeJson(payload.toolArgs) : payload?.toolArgs) ?? {};
  const base = typeof payload?.cwd === 'string' ? payload.cwd : root;
  for (const k of ['file_path', 'filePath', 'path', 'notebook_path']) if (typeof input?.[k] === 'string') found.push(input[k]);
  for (const k of ['input', 'patch', 'command']) {
    // Codex may pass a command as an argv array ("apply_patch", "<patch>")
    const text = typeof input?.[k] === 'string' ? input[k] : Array.isArray(input?.[k]) ? input[k].filter((x) => typeof x === 'string').join('\n') : null;
    if (text === null) continue;
    for (const m of text.matchAll(/^\*\*\* (?:Update|Add) File: (.+)$/gm)) found.push(m[1].trim());
  }
  const out: string[] = [];
  for (const f of found) {
    const rel = projectRel(root, f, base);
    if (rel && snapped(rel) && !out.includes(rel)) out.push(rel);
  }
  return out;
}

function safeJson(s: string) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

/** Sessions whose once-per-file record is kept (the newest by their last call); an older one starts fresh. */
export const MAX_SESSIONS = 4;

type Session = {
  spoken: Record<string, number>;
  pending: string[];
  lastSpokeAt: number;
  inboxSaid: string;
  editsSaid: string;
  damagedSaid: string;
  /** The run requests said last (run-requests.mts signature); absent in a record an older version wrote. */
  runsSaid?: string;
  /** The never-answered Play notes said last (turns.mts unansweredNotesSignature: a word per note); absent in an older record. */
  notesSaid?: string;
  /** The Play latest notes no wait handed over, said last (turns.mts latestNotesSignature); absent in an older record. */
  latestSaid?: string;
  /** The owner's pause said last (when it was set); absent in an older record. */
  holdSaid?: string;
  /** Where the Play notes stood when the Play store was last read with no news held back, and when (turns.mts playNotesStamp). */
  playSeen?: { stamp: string; at: number };
  /** Asset files with no record already named to this session, and those waiting for its next message. */
  unrecSaid?: Record<string, number>;
  unrecPending?: string[];
  /** Those the Stop hook looked at (unrecordedAtStop), named or found recorded: each once per session. */
  unrecStopSaid?: Record<string, number>;
  /** Batches: the folders whose media with no record were counted to this session (folder → count), those waiting, and those the Stop hook looked at (0: every file had a record). */
  bulkSaid?: Record<string, number>;
  bulkPending?: Record<string, number>;
  bulkStopSaid?: Record<string, number>;
  nudged: Record<string, number>;
  nudgePending: keyof typeof NUDGES | null;
  lastAt: number;
};
type State = { snapshot: Record<string, number> | null; consts: Record<string, Record<string, string>>; sessions: Record<string, Session> };

/** One session's record: the files named to it, what waits for its next message, its rate limit, inbox, edit requests (and damaged ones) and nudges. */
const freshSession = (): Session => ({ spoken: {}, pending: [], lastSpokeAt: 0, inboxSaid: '', editsSaid: '', damagedSaid: '', nudged: {}, nudgePending: null, lastAt: 0 });

/**
 * The handler's state for this project: the mtime snapshot and tuning values (shared: one tree) and a record per
 * session (`sessions`, by session id; '' for a host that sends none). A fresh one when missing or unreadable.
 */
function readState(root: string): State {
  try {
    const s = JSON.parse(readFileSync(path.join(root, STATE_FILE), 'utf8'));
    if (s && typeof s === 'object') {
      // parsed JSON, typed as State unchecked: only the state, its sessions and its consts are tested to be objects
      const sessions = s.sessions && typeof s.sessions === 'object' && !Array.isArray(s.sessions) ? s.sessions : {};
      return { snapshot: s.snapshot ?? null, consts: s.consts && typeof s.consts === 'object' ? s.consts : {}, sessions };
    }
  } catch {
    // first call
  }
  return { snapshot: null, consts: {}, sessions: {} };
}

/**
 * What the inbox holds, as one string: its count and its newest line (each line carries its agent and time), so a
 * cleared inbox that fills again differs from the one already mentioned, even at the same count. '' when empty.
 */
function inboxSignature(items: Array<{ kind: string; text: string; from: string | null }>) {
  const last = items[items.length - 1];
  return last ? [items.length, last.kind, last.text, last.from ?? ''].join('\n') : '';
}

/** Write the state (the MAX_SESSIONS newest sessions) atomically (fsutil.mts writeFileAtomic); a failed write leaves no temp file. */
function writeState(root: string, state: State) {
  const file = path.join(root, STATE_FILE);
  try {
    if (linkBelowScratch(file)) return; // never written through a link
    ensureScratch(root, { noLinks: true });
    const sessions = Object.fromEntries(Object.entries(state.sessions).sort((a, b) => (b[1]?.lastAt ?? 0) - (a[1]?.lastAt ?? 0)).slice(0, MAX_SESSIONS));
    writeFileAtomic(file, JSON.stringify({ ...state, sessions }));
  } catch {
    // a read-only folder: the next call starts fresh
  }
}

/** One line for a changed file: its owners (best first), the tuning change, and the learnings and decisions citing it. */
function fileLine(o: ReturnType<typeof ownersFrom>, change: string) {
  const where = (w: (typeof o.owners)[number]) => `${w.page}${w.line ? `:${w.line}` : ''}`;
  const [top, ...rest] = o.owners;
  const parts = [];
  if (change) parts.push(`tuning changed (${change})`);
  if (top) parts.push(`owner ${where(top)}${top.section ? ` ${top.section}` : ''} (${clip(top.reason, 140)})`);
  if (rest.length) parts.push(`also ${rest.slice(0, 2).map(where).join(', ')}`);
  if (o.learnings.length) parts.push(`learning${o.learnings.length > 1 ? 's' : ''} ${o.learnings.slice(0, 2).map((l) => `learnings.md:${l.line} "${clip(l.title, 60)}"`).join(', ')}`);
  if (o.decisions.length) parts.push(`decision ${o.decisions.slice(0, 2).map((d) => `${d.page} (${d.status ?? 'no status'})`).join(', ')}`);
  return `- ${o.file}: ${parts.join('; ')}`;
}

/** The heading of the record lines (never the wiki owners'). */
const RECORDS_HEAD = 'PixelRiver records: media written into the game that no run, receipt or record says how it was made:';
/**
 * The heading of what the owner sent that waits on the agent (edit and run requests, Play notes): first in the message,
 * never under the wiki owners' heading, where it read as wiki upkeep and the agent went on to its next step.
 */
export const OWNER_HEAD = 'PixelRiver: the owner is waiting on these. Handle them before your next step:';

/** The longest hand-in command the message holds whole (MAX_CHARS cuts from the end); a longer one is named by the command that prints it. */
const MAX_HAND_IN = 400;
/** What to do with art just written into the game: a run, which the owner can follow, pick from and compare; the record alone only for what no run can hold. */
const RUN_FIRST = (files: readonly string[]) => {
  const words = files.length ? handInWords(files) : '';
  return `${words && words.length <= MAX_HAND_IN ? words : 'hand them in as runs the owner can follow: pixelriver audit receipts prints the command for each folder'}. What no run can hold: pixelriver made <file>… --tool … --what "…" (--brought: there before)`;
};
/** The line for media written into the game that nothing records: the files and the ways to give them a record. */
export function unrecordedHookLine(files: readonly string[]): string {
  const shown = files.slice(0, 3).join(', ') + (files.length > 3 ? ` and ${files.length - 3} more` : '');
  return `- ${shown}: ${RUN_FIRST(files)}`;
}

/** The line for a batch's media with no record under one folder: how many, and the command that lists them. */
export function bulkLine(dir: string, n: number): string {
  return `- ${countOf(n, 'media file')} under ${dir}/, written in one batch: ${RUN_FIRST([])}`;
}

/** Files counted by the folder that holds them all: their deepest common folder (the game's root as `.`). */
function byFolder(files: readonly string[]): Record<string, number> {
  if (!files.length) return {};
  let common = files[0].split('/').slice(0, -1);
  for (const f of files.slice(1)) {
    const dirs = f.split('/').slice(0, -1);
    let i = 0;
    while (i < common.length && i < dirs.length && common[i] === dirs[i]) i++;
    common = common.slice(0, i);
  }
  return { [common.join('/') || '.']: files.length };
}

/**
 * For the Stop hook: the media this session wrote into the game (the files the handler named or held back) that still
 * have no record, as a line, each file once per session; null when there is none. One lookup for all of them, whatever
 * number of batches they came in, and none for a file or a folder an earlier stop looked at: a new batch into a folder
 * found clean is looked at again (the handler forgets it).
 */
export async function unrecordedAtStop(root: string, payload: unknown): Promise<string | null> {
  const state = readState(root);
  const id = payload !== null && typeof payload === 'object' && 'session_id' in payload ? payload.session_id : null;
  const ses = state.sessions[id === null || id === undefined ? '' : String(id)];
  if (!ses || typeof ses !== 'object') return null;
  const cand = [...new Set([...Object.keys(ses.unrecSaid ?? {}), ...(ses.unrecPending ?? [])])].filter((f) => !ses.unrecStopSaid?.[f]);
  // the batches' folders, each counted again as it is now (once per session)
  const batches = Object.keys({ ...(ses.bulkSaid ?? {}), ...(ses.bulkPending ?? {}) }).filter((d) => ses.bulkStopSaid?.[d] === undefined).sort();
  if (!cand.length && !batches.length) return null;
  const { ASSET_DIRS, shippedMedia } = await import('../services/licenses.mts');
  const inBatch = new Map(batches.map((d) => [d, shippedMedia(root, d === '.' ? ASSET_DIRS : [d])]));
  const bare = new Set(await unrecordedAmong(root, [...new Set([...cand, ...[...inBatch.values()].flat()])]));
  const files = cand.filter((f) => bare.has(f)).sort();
  const counts = Object.fromEntries([...inBatch].map(([d, media]) => [d, media.filter((f) => bare.has(f) && !files.includes(f)).length]));
  ses.unrecStopSaid = { ...(ses.unrecStopSaid ?? {}), ...Object.fromEntries(cand.map((f) => [f, 1])) };
  ses.bulkStopSaid = { ...(ses.bulkStopSaid ?? {}), ...counts };
  writeState(root, state);
  const counted = Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0));
  const dirs = Object.keys(counted);
  if (!files.length && !dirs.length) return null;
  const shown = files.slice(0, 3).join(', ') + (files.length > 3 ? ` and ${files.length - 3} more` : '');
  const batch = dirs.map((d) => `${countOf(counted[d], 'media file')} under ${d}/`).join(', ');
  const said = [shown, batch ? `${batch} (written in a batch)` : ''].filter(Boolean).join('; and ');
  const one = files.length + dirs.reduce((n, d) => n + counted[d], 0) === 1;
  return `PixelRiver: ${said} ${one ? 'was' : 'were'} written into the game this session with no record of how: hand ${one ? 'it in as a run' : 'them in as runs'} the owner can follow (pixelriver audit receipts lists every such file by folder, with the command for each), or, for what no run can hold, pixelriver made <file>… --tool <name> --what "<words>" (--brought for a file that was there before)`;
}

/**
 * The handler.
 */
type PostCtx = { event: string; host?: string; payload: any; root: string; project?: any; now?: Date | number };

/** A command that makes the build hands-off (control=hands-off sets the same). */
const SETS_HANDS_OFF = /\bhandsOff=["']?true\b|\bcontrol=["']?hands-off\b/;

/** `pixelriver hold "<words>"`, by any path to the CLI: the call that sets the pause. */
const SETS_HOLD = /\bpixelriver(?:\.mjs|\.cmd)?["']?\s+hold\s+(?!check\b|--end\b)\S/;

/**
 * The owner's pause while it stands, once to each session that works: another session may have taken it up, and this one
 * is told of nothing before its turn ends. Only to the lead, and not where its own call set it.
 */
function pauseLine({ root, payload, now }: PostCtx): string | null {
  const hold = root && !payload?.agent_id ? readHold(root) : null;
  if (!hold) return null;
  const state = readState(root);
  const ses = (state.sessions[String(payload?.session_id ?? '')] ??= freshSession());
  const set = hold.at ?? 'unread';
  if (ses.holdSaid === set) return null;
  ses.holdSaid = set;
  writeState(root, state);
  return SETS_HOLD.test(String(payload?.tool_input?.command ?? '')) ? null : holdStepLine(hold, new Date(nowMs(now)));
}

export async function handle(ctx: PostCtx): Promise<null | { context: string; systemMessage?: string }> {
  const news = await handleResult(ctx);
  const paused = pauseLine(ctx);
  const r = paused ? { context: [paused, news?.context].filter(Boolean).join('\n') } : news;
  const command: unknown = ctx?.payload?.tool_input?.command;
  if (!ctx?.root || ctx.host !== 'codex' || typeof command !== 'string' || !SETS_HANDS_OFF.test(command)) return r;
  const notice = approvalsNotice({ root: ctx.root, project: ctx.project, host: ctx.host, payload: ctx.payload, now: new Date(nowMs(ctx.now)) });
  return notice ? { context: [notice.context, r?.context].filter(Boolean).join('\n'), systemMessage: notice.systemMessage } : r;
}

async function handleResult(ctx: PostCtx): Promise<null | { context: string }> {
  const root = ctx?.root;
  if (!root) return null;
  const tool = String(ctx.payload?.tool_name ?? '');
  // a question tool's answers (reaches here only when the hook file's PostToolUse matcher names the question tools)
  if (isQuestionToolName(tool)) return (await import('./owner-words.mts')).ownerWordsOnQuestionTool(ctx);
  if (RESERVED_TOOLS.test(tool)) {
    try {
      const auto = await import('../agent-auto.mts');
      const about = { project: ctx.project ?? null, now: ctx.now };
      if (auto.isAgentCall(ctx.payload)) auto.onAgentCall(root, ctx.payload, about);
      // a message that resumes a helper whose run is done opens its run again (agent-auto.mts onResumeCall)
      else if (auto.isResumeCall(ctx.payload)) auto.onResumeCall(root, ctx.payload, about);
    } catch {
      // the ledger is best effort
    }
    return null;
  }
  if (ctx.payload?.agent_id) {
    try {
      (await import('../agent-auto.mts')).noteTouched(root, ctx.payload, { now: ctx.now });
    } catch {
      // best effort
    }
  }
  const now = nowMs(ctx.now);
  const state = readState(root);
  const session = ctx.payload?.session_id ?? null;
  const key = session === null ? '' : String(session);
  let ses = state.sessions[key];
  // a host that sends no session id: a long gap starts a new "session"
  if (!ses || typeof ses !== 'object' || (session === null && now - (ses.lastAt ?? 0) > IDLE_SESSION_MS)) ses = freshSession();
  ses = { ...freshSession(), ...ses, lastAt: now };
  state.sessions[key] = ses;
  const nudge = handNudge(ctx.payload);
  if (nudge && !ses.nudged?.[nudge]) ses.nudgePending = nudge;

  const named = payloadFiles(ctx.payload, root);
  const before = state.snapshot;
  const oneEdit = before !== null && NAMED_EDIT_TOOLS.test(tool);
  const snap = oneEdit ? snapshotNamed(root, before, named) : snapshotTree(root);
  let changed = before && !oneEdit ? Object.keys(snap).filter((r) => snap[r] !== before[r]) : [];
  // a batch names no owners; its media with no record are counted by folder, once per session a folder
  const batch = changed.length > BULK ? changed : [];
  if (batch.length) changed = [];
  state.snapshot = snap;
  const pending = [...new Set([...(ses.pending ?? []), ...changed, ...named])].filter((r) => watched(r) && r in snap);
  // the media just written that nothing records: named once per session (the record may follow in the next call)
  const unrecCand = await mediaAmong(root, [...new Set([...(ses.unrecPending ?? []), ...changed, ...named])].filter((r) => r in snap && !ses.unrecSaid?.[r]));
  let unrec: string[] = [];
  const bulk: Record<string, number> = { ...(ses.bulkPending ?? {}) };
  // held back by the rate limit, a file is looked up once it may be named, not at every call until then
  const heldBack = now - (ses.lastSpokeAt ?? 0) < MIN_GAP_MS;
  try {
    unrec = heldBack ? unrecCand : await unrecordedAmong(root, unrecCand);
    const media = await mediaAmong(root, batch.filter((r) => r in snap));
    for (const [dir, n] of Object.entries(byFolder(await unrecordedAmong(root, media)))) {
      if (!ses.bulkSaid?.[dir]) bulk[dir] = n;
      // a stop found every file here recorded: these are new, so the next stop looks again
      if (ses.bulkStopSaid?.[dir] === 0) delete ses.bulkStopSaid[dir];
    }
  } catch {
    // the hook never fails the call: a library that cannot be read names nothing
  }

  // the wiki is opened only when a watched file changed
  const wiki = pending.length ? await import('../wiki-owners.mts') : null;
  const index = wiki ? wiki.ownerIndex(root) : null;
  const speak: Array<{ rel: string; owners: ReturnType<typeof ownersFrom>; tuned: Record<string, string>; change: string }> = [];
  if (wiki && index) {
    const { feelKeys, fileConstants, ownersFrom } = wiki;
    const feelNames = new Set(index.feel.map((f) => f.name));
    const keys = feelKeys(index);
    for (const rel of pending) {
      const { consts } = fileConstants(root, rel, { keys });
      const tuned = Object.fromEntries([...consts].filter(([n]) => feelNames.has(n)).map(([n, c]) => [n, c.raw]));
      const was = state.consts[rel];
      const moved = was ? [...new Set([...Object.keys(was), ...Object.keys(tuned)])].filter((n) => was[n] !== tuned[n]) : [];
      if (!ses.spoken[rel] || moved.length) {
        const owners = ownersFrom(index, root, rel, { consts });
        // a page that only maps or cites the file asks nothing of the agent
        if (moved.length || (owners.owners.length && Object.keys(tuned).length) || owners.learnings.length || owners.decisions.length) {
          speak.push({ rel, owners, tuned, change: moved.slice(0, 3).map((n) => `${n} ${was[n] ?? 'new'}→${tuned[n] ?? 'gone'}`).join(', ') });
          continue;
        }
        ses.spoken[rel] = 1;
      }
      state.consts[rel] = tuned;
    }
  }
  const items = existsSync(path.join(root, INBOX_PATH)) ? (await import('../wiki-learn.mts')).inboxItems(root) : [];
  const inbox = items.length;
  const inboxSig = inboxSignature(items);
  // mentioned once per session for what it holds now: lines added later, or after `pixelriver wiki inbox` cleared it, count again
  const inboxNew = inbox > 0 && inboxSig !== (ses.inboxSaid ?? '');
  // the owner's wiki edit requests no hand-over covered: said once per signature, like the inbox (a new request, or an
  // answer on an older one, is said again; a hand-over that covered them all ends it). Only to the lead: a helper's call
  // carries the lead's session id, so saying it there would spend it where the lead never hears it
  const edits = ctx.payload?.agent_id ? [] : await waitingEdits(root);
  const editsSig = editsSignature(edits);
  const editsNew = edits.length > 0 && editsSig !== (ses.editsSaid ?? '');
  // the ones that no longer read (no wait hands them over: the agent tells the owner), only to the lead too: said once
  // per change of which and why; once none is damaged the record clears, so a request damaged again later is said again
  const damaged = ctx.payload?.agent_id ? null : await damagedEdits(root);
  const damagedSig = damaged ? damagedSignature(damaged) : '';
  if (damaged && !damaged.length) ses.damagedSaid = '';
  const damagedNew = damaged !== null && damaged.length > 0 && damagedSig !== (ses.damagedSaid ?? '');
  // the owner's run requests from the Workshop: said once per signature, only to the lead, as the wiki's are
  const runs = ctx.payload?.agent_id ? [] : await waitingRunRequests(root);
  const runsSig = runRequestsSignature(runs);
  const runsNew = runs.length > 0 && runsSig !== (ses.runsSaid ?? '');
  // the open Play window's notes a wait handed over and the agent never answered: said only to the lead, and again only
  // when a note joins them (an answer to one of them is no news); once none is left the record clears
  // (the Play store is read again only once a note's folder changed, or a minute later: a note counts as unanswered some
  // minutes after its hand-over)
  const play = ctx.payload?.agent_id ? null : playNotesStamp(root);
  const playRead = !ctx.payload?.agent_id && (play === null || ses.playSeen?.stamp !== play || !(now - ses.playSeen.at < PLAY_AGAIN_MS));
  const unansweredNotes = playRead ? await unansweredPlayNotes(root, { now: new Date(now) }) : null;
  const notesSig = unansweredNotesSignature(unansweredNotes);
  if (!notesSig && playRead) ses.notesSaid = '';
  const notesHeard = new Set((ses.notesSaid ?? '').split(' '));
  const notesNew = notesSig !== '' && notesSig.split(' ').some((w) => !notesHeard.has(w));
  // the notes the owner sent from Play latest (a window Home opened while the agent works), or a direction for the build
  // from Home, that no wait handed over: said only to the lead, again only when a note joins them or changes; once none
  // waits the record clears
  const latestNotes = playRead ? await waitingLatestNotes(root, new Date(now)) : null;
  const latestSig = latestNotesSignature(latestNotes);
  if (!latestSig && playRead) ses.latestSaid = '';
  const latestHeard = new Set((ses.latestSaid ?? '').split(' '));
  const latestNew = latestSig !== '' && latestSig.split(' ').some((w) => !latestHeard.has(w));
  // news the rate limit holds back is read again at the next call
  if (play !== null && playRead && !(heldBack && (notesNew || latestNew))) ses.playSeen = { stamp: play, at: now };
  const bulkDirs = Object.keys(bulk).sort();
  if (!speak.length && !inboxNew && !editsNew && !damagedNew && !runsNew && !notesNew && !latestNew && !unrec.length && !bulkDirs.length && !ses.nudgePending) {
    ses.pending = [];
    ses.unrecPending = [];
    ses.bulkPending = {};
    writeState(root, state);
    return null;
  }
  if (heldBack) {
    ses.pending = speak.map((s) => s.rel);
    ses.unrecPending = unrec;
    ses.bulkPending = bulk;
    writeState(root, state);
    return null;
  }
  const head = `PixelRiver wiki (${index?.wikiRel ?? 'pixelriver/wiki'}/): owners of the files just changed; when a fact changed, update the row or section:`;
  const inboxLine = inboxNew ? `- wiki inbox: ${countOf(inbox, 'report line')} from subagents ${inbox === 1 ? 'waits' : 'wait'}: pixelriver wiki inbox` : '';
  const { asked, back } = editsCounts(edits);
  const editsLine = editsNew ? editsPostToolLine(asked, back) : '';
  const damagedLine = damagedNew && damaged ? `- ${editsDamagedLine(damaged)}` : '';
  const runCounts = runRequestsCounts(runs);
  const runsLine = runsNew ? runRequestsPostToolLine(runCounts.asked, runCounts.back) : '';
  const notesLine = notesNew && unansweredNotes ? `- ${unansweredNotesLine(unansweredNotes.notes.length, unansweredNotes.latest)}` : '';
  const latestLine = latestNew && latestNotes ? `- ${latestNotesLine(latestNotes.notes.length, latestNotes.session, latestNotes.steer)}` : '';
  const nudgeLine = ses.nudgePending ? NUDGES[ses.nudgePending] ?? '' : '';
  const unrecLine = unrec.length ? unrecordedHookLine(unrec) : '';
  const bulkLines = bulkDirs.map((d) => bulkLine(d, bulk[d]));
  // the record lines stand under a heading of their own, never under the wiki owners'
  const recordLines = [unrecLine, ...bulkLines].filter(Boolean);
  const recordBlock = recordLines.length ? [RECORDS_HEAD, ...recordLines] : [];
  const ownerWaits = [editsLine, damagedLine, runsLine, notesLine, latestLine].some(Boolean);
  let room = MAX_CHARS - head.length - (ownerWaits ? OWNER_HEAD.length + 1 : 0) - [inboxLine, editsLine, damagedLine, runsLine, notesLine, latestLine, ...recordBlock, nudgeLine].reduce((n, l) => n + (l ? l.length + 1 : 0), 0);
  const lines = [];
  const owner = [];
  const left = [];
  for (const s of speak) {
    const line = clip(fileLine(s.owners, s.change), Math.min(320, MAX_CHARS - head.length - 1));
    if (line.length + 1 > room) {
      left.push(s.rel);
      continue;
    }
    room -= line.length + 1;
    lines.push(line);
    ses.spoken[s.rel] = 1;
    state.consts[s.rel] = s.tuned;
  }
  if (inboxLine) {
    lines.push(inboxLine);
    ses.inboxSaid = inboxSig;
  }
  if (editsLine) {
    owner.push(editsLine);
    ses.editsSaid = editsSig;
  }
  if (damagedLine) {
    owner.push(damagedLine);
    ses.damagedSaid = damagedSig;
  }
  if (runsLine) {
    owner.push(runsLine);
    ses.runsSaid = runsSig;
  }
  if (notesLine) {
    owner.push(notesLine);
    ses.notesSaid = notesSig;
  }
  if (latestLine) {
    owner.push(latestLine);
    ses.latestSaid = latestSig;
  }
  if (unrecLine) ses.unrecSaid = { ...(ses.unrecSaid ?? {}), ...Object.fromEntries(unrec.map((f) => [f, 1])) };
  if (bulkDirs.length) ses.bulkSaid = { ...(ses.bulkSaid ?? {}), ...bulk };
  ses.unrecPending = [];
  ses.bulkPending = {};
  ses.pending = left;
  if (nudgeLine) { // nudgeLine is non-empty only when ses.nudgePending was set (line 267)
    ses.nudged = { ...(ses.nudged ?? {}), [ses.nudgePending!]: 1 };
    ses.nudgePending = null;
  }
  if (!lines.length && !owner.length && !recordBlock.length && !nudgeLine) {
    writeState(root, state);
    return null;
  }
  ses.lastSpokeAt = now;
  writeState(root, state);
  // what waits on the owner first, then the record block: the clip to MAX_CHARS takes from the end
  return { context: clip([...(owner.length ? [OWNER_HEAD, ...owner] : []), ...recordBlock, ...(lines.length ? [head, ...lines] : []), ...(nudgeLine ? [nudgeLine] : [])].join('\n'), MAX_CHARS) };
}
