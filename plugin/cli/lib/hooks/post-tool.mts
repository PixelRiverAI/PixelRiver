// PostToolUse handler: after an edit, by the Edit/Write tools or a shell patch, name the wiki page that owns
// each changed file: once per file per session, and again when a tuning constant's value changes. Changes are found by
// diffing an mtime snapshot of src/, public/, index.html and a root assets/ (so heredocs, sed and apply_patch count), plus the file the
// tool names. At most MAX_CHARS characters, at most one message per MIN_GAP_MS (what is held back is said next time),
// silent when nothing the wiki knows changed. The wiki side comes from the cached owner index.
// Also, once per session per kind, a nudge (hand-nudge.mts) when the agent measures image regions by hand; once per
// signature (edit-requests.mts, run-requests.mts) the owner's wiki edit requests and run requests no hand-over covered (a
// take-back the agent is not told of counted apart), with the command that hands them over; when one joins them, the open
// Play window's notes a wait handed over that the agent never answered (turns.mts unansweredPlayNotes: on a host that
// does not wake its agent when a background wait ends, a hand-over can sit unread in its output); and once per change the
// wiki requests that no longer read (only on the lead's own calls: a helper's call carries the lead's session id and
// would spend the lines).
// hooks.json's PostToolUse matcher also names the question tools (AskUserQuestion|request_user_input|request_user_input_async) and the helper
// tools (Agent|Task|spawn_agent) and SendMessage. A question tool's answers go to owner-words.mts first. The helper
// tools fill the helper's ledger run (agent-auto.mts onAgentCall: name, role, time box, notes file) and add no context;
// a SendMessage that resumes a helper whose run is done opens a new run of it (onResumeCall); Task* lookalikes a matcher may catch do nothing. A
// helper's own Edit/Write (its payload carries agent_id) is noted in .pixelriver/tracks/touched.jsonl for the track gate.
// A media file the call wrote into public/, src/ or a root assets/ that no run, receipt or record names is named once per
// session, with the ways to give it one (pixelriver made, or the custom recipe), under a heading of its own. A batch (more
// than BULK files at once) is not one edit, so it names no owners, but its media with no record are still counted: one
// line per folder, once per session, naming pixelriver audit receipts; the Stop hook counts them too.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { linkBelowScratch } from '../paths.mts';
import { ensureScratch } from '../services/ledger.mts';
import { writeFileAtomic } from '../services/fsutil.mts';
import { NUDGES, handNudge } from './hand-nudge.mts';
import { ownerIndex, ownersFrom, feelKeys, fileConstants, projectRel, WATCHED } from '../wiki-owners.mts';
import { inboxItems } from '../wiki-learn.mts';
import { damagedEdits, damagedSignature, editsCounts, editsDamagedLine, editsPostToolLine, editsSignature, waitingEdits } from './edit-requests.mts';
import { runRequestsCounts, runRequestsPostToolLine, runRequestsSignature, waitingRunRequests } from './run-requests.mts';
import { isQuestionTool, ownerWordsOnQuestionTool } from './owner-words.mts';
import { unansweredNotesLine, unansweredNotesSignature, unansweredPlayNotes } from '../turns.mts';
import { isAgentCall, isResumeCall, noteTouched, onAgentCall, onResumeCall } from '../agent-auto.mts';
import { count as countOf } from '../output.mts';
import { isAssetMedia, shippedMedia } from '../services/licenses.mts';
import { unrecordedFiles } from '../recipes/shipped.mts';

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
  /** Asset files with no record already named to this session, and those waiting for its next message. */
  unrecSaid?: Record<string, number>;
  unrecPending?: string[];
  /** Those the Stop hook named (unrecordedAtStop): each once per session. */
  unrecStopSaid?: Record<string, number>;
  /** Batches: the folders whose media with no record were counted to this session (folder → count), those waiting, and those the Stop hook counted. */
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

/** The line for media written into the game that nothing records: the files and the ways to give them a record. */
export function unrecordedHookLine(files: readonly string[]): string {
  const shown = files.slice(0, 3).join(', ') + (files.length > 3 ? ` and ${files.length - 3} more` : '');
  return `- ${shown}: pixelriver made <file> --tool <name> --what "<words>" records work just done (--brought, a file that was there before), or make it through a recipe (pixelriver recipe run custom …)`;
}

/** The line for a batch's media with no record under one folder: how many, and the command that lists them. */
export function bulkLine(dir: string, n: number): string {
  return `- ${countOf(n, 'media file')} under ${dir}/, written in one batch: pixelriver audit receipts lists them and the line that records each`;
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
 * have no record, as a line, each file once per session; null when there is none. Reads only those files' records.
 */
export function unrecordedAtStop(root: string, payload: unknown): string | null {
  const state = readState(root);
  const id = payload !== null && typeof payload === 'object' && 'session_id' in payload ? payload.session_id : null;
  const ses = state.sessions[id === null || id === undefined ? '' : String(id)];
  if (!ses || typeof ses !== 'object') return null;
  const cand = [...new Set([...Object.keys(ses.unrecSaid ?? {}), ...(ses.unrecPending ?? [])])].filter((f) => !ses.unrecStopSaid?.[f]);
  const files = cand.length ? unrecordedFiles(root, { paths: cand }) : [];
  // the batches' folders, each counted again as it is now (once per session)
  const batches = Object.keys({ ...(ses.bulkSaid ?? {}), ...(ses.bulkPending ?? {}) }).filter((d) => !ses.bulkStopSaid?.[d]).sort();
  const counted: Record<string, number> = {};
  for (const d of batches) {
    const n = (d === '.' ? unrecordedFiles(root) : unrecordedFiles(root, { paths: shippedMedia(root, [d]) })).filter((f) => !files.includes(f)).length;
    if (n) counted[d] = n;
  }
  const dirs = Object.keys(counted);
  if (!files.length && !dirs.length) return null;
  ses.unrecStopSaid = { ...(ses.unrecStopSaid ?? {}), ...Object.fromEntries(files.map((f) => [f, 1])) };
  ses.bulkStopSaid = { ...(ses.bulkStopSaid ?? {}), ...counted };
  writeState(root, state);
  const shown = files.slice(0, 3).join(', ') + (files.length > 3 ? ` and ${files.length - 3} more` : '');
  const batch = dirs.map((d) => `${countOf(counted[d], 'media file')} under ${d}/`).join(', ');
  const said = [shown, batch ? `${batch} (written in a batch)` : ''].filter(Boolean).join('; and ');
  const one = files.length + dirs.reduce((n, d) => n + counted[d], 0) === 1;
  return `PixelRiver: ${said} ${one ? 'was' : 'were'} written into the game this session with no record of how: pixelriver made <file> --tool <name> --what "<words>" records ${one ? 'it' : 'them'} (--brought for a file that was there before), or make ${one ? 'it' : 'them'} again through a recipe (pixelriver recipe run custom …); pixelriver audit receipts lists every such file`;
}

/**
 * The handler.
 */
export async function handle(ctx: { event: string; host?: string; payload: any; root: string; project?: any; now?: Date | number }): Promise<null | { context: string }> {
  const root = ctx?.root;
  if (!root) return null;
  // a question tool's answers (reaches here only when hooks.json's PostToolUse matcher names the question tools)
  if (isQuestionTool(ctx.payload)) return ownerWordsOnQuestionTool(ctx);
  if (isAgentCall(ctx.payload)) {
    try {
      onAgentCall(root, ctx.payload, { project: ctx.project ?? null, now: ctx.now });
    } catch {
      // the ledger is best effort
    }
    return null;
  }
  // a message that resumes a helper whose run is done opens its run again (agent-auto.mts onResumeCall)
  if (isResumeCall(ctx.payload)) {
    try {
      onResumeCall(root, ctx.payload, { project: ctx.project ?? null, now: ctx.now });
    } catch {
      // the ledger is best effort
    }
    return null;
  }
  if (RESERVED_TOOLS.test(String(ctx.payload?.tool_name ?? ''))) return null;
  if (ctx.payload?.agent_id) {
    try {
      noteTouched(root, ctx.payload, { now: ctx.now });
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

  const snap = snapshotTree(root);
  let changed = state.snapshot ? Object.keys(snap).filter((r) => snap[r] !== state.snapshot![r]) : [];
  // a batch names no owners; its media with no record are counted by folder, once per session a folder
  const batch = changed.length > BULK ? changed : [];
  if (batch.length) changed = [];
  state.snapshot = snap;
  const named = payloadFiles(ctx.payload, root);
  const pending = [...new Set([...(ses.pending ?? []), ...changed, ...named])].filter((r) => watched(r) && r in snap);
  // the media just written that nothing records: named once per session (the record may follow in the next call)
  const unrecCand = [...new Set([...(ses.unrecPending ?? []), ...changed, ...named])].filter((r) => r in snap && isAssetMedia(r, root) && !ses.unrecSaid?.[r]);
  let unrec: string[] = [];
  const bulk: Record<string, number> = { ...(ses.bulkPending ?? {}) };
  try {
    unrec = unrecCand.length ? unrecordedFiles(root, { paths: unrecCand }) : [];
    const media = batch.filter((r) => r in snap && isAssetMedia(r, root));
    for (const [dir, n] of Object.entries(byFolder(media.length ? unrecordedFiles(root, { paths: media }) : []))) if (!ses.bulkSaid?.[dir]) bulk[dir] = n;
  } catch {
    // the hook never fails the call: a library that cannot be read names nothing
  }

  const index = ownerIndex(root);
  const feelNames = new Set(index.feel.map((f) => f.name));
  const keys = feelKeys(index);
  const speak = [];
  for (const rel of pending) {
    const { consts } = fileConstants(root, rel, { keys });
    const tuned = Object.fromEntries([...consts].filter(([n]) => feelNames.has(n)).map(([n, c]) => [n, c.raw]));
    const before = state.consts[rel];
    const moved = before ? [...new Set([...Object.keys(before), ...Object.keys(tuned)])].filter((n) => before[n] !== tuned[n]) : [];
    if (!ses.spoken[rel] || moved.length) speak.push({ rel, consts, tuned, change: moved.slice(0, 3).map((n) => `${n} ${before[n] ?? 'new'}→${tuned[n] ?? 'gone'}`).join(', ') });
    else state.consts[rel] = tuned;
  }
  const items = inboxItems(root);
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
  const unansweredNotes = ctx.payload?.agent_id ? null : await unansweredPlayNotes(root, { now: new Date(now) });
  const notesSig = unansweredNotesSignature(unansweredNotes);
  if (!notesSig) ses.notesSaid = '';
  const notesHeard = new Set((ses.notesSaid ?? '').split(' '));
  const notesNew = notesSig !== '' && notesSig.split(' ').some((w) => !notesHeard.has(w));
  const bulkDirs = Object.keys(bulk).sort();
  if (!speak.length && !inboxNew && !editsNew && !damagedNew && !runsNew && !notesNew && !unrec.length && !bulkDirs.length && !ses.nudgePending) {
    ses.pending = [];
    ses.unrecPending = [];
    ses.bulkPending = {};
    writeState(root, state);
    return null;
  }
  if (now - (ses.lastSpokeAt ?? 0) < MIN_GAP_MS) {
    ses.pending = speak.map((s) => s.rel);
    ses.unrecPending = unrec;
    ses.bulkPending = bulk;
    writeState(root, state);
    return null;
  }
  const head = `PixelRiver wiki (${index.wikiRel}/): owners of the files just changed; when a fact changed, update the row or section:`;
  const inboxLine = inboxNew ? `- wiki inbox: ${countOf(inbox, 'report line')} from subagents ${inbox === 1 ? 'waits' : 'wait'}: pixelriver wiki inbox` : '';
  const { asked, back } = editsCounts(edits);
  const editsLine = editsNew ? editsPostToolLine(asked, back) : '';
  const damagedLine = damagedNew && damaged ? `- ${editsDamagedLine(damaged)}` : '';
  const runCounts = runRequestsCounts(runs);
  const runsLine = runsNew ? runRequestsPostToolLine(runCounts.asked, runCounts.back) : '';
  const notesLine = notesNew && unansweredNotes ? `- ${unansweredNotesLine(unansweredNotes.notes.length)}` : '';
  const nudgeLine = ses.nudgePending ? NUDGES[ses.nudgePending] ?? '' : '';
  const unrecLine = unrec.length ? unrecordedHookLine(unrec) : '';
  const bulkLines = bulkDirs.map((d) => bulkLine(d, bulk[d]));
  // the record lines stand under a heading of their own, never under the wiki owners'
  const recordLines = [unrecLine, ...bulkLines].filter(Boolean);
  const recordBlock = recordLines.length ? [RECORDS_HEAD, ...recordLines] : [];
  let room = MAX_CHARS - head.length - [inboxLine, editsLine, damagedLine, runsLine, notesLine, ...recordBlock, nudgeLine].reduce((n, l) => n + (l ? l.length + 1 : 0), 0);
  const lines = [];
  const left = [];
  for (const s of speak) {
    const o = ownersFrom(index, root, s.rel, { consts: s.consts });
    if (!o.owners.length && !o.learnings.length && !o.decisions.length && !s.change) {
      ses.spoken[s.rel] = 1;
      state.consts[s.rel] = s.tuned;
      continue;
    }
    const line = clip(fileLine(o, s.change), Math.min(320, MAX_CHARS - head.length - 1));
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
    lines.push(editsLine);
    ses.editsSaid = editsSig;
  }
  if (damagedLine) {
    lines.push(damagedLine);
    ses.damagedSaid = damagedSig;
  }
  if (runsLine) {
    lines.push(runsLine);
    ses.runsSaid = runsSig;
  }
  if (notesLine) {
    lines.push(notesLine);
    ses.notesSaid = notesSig;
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
  if (!lines.length && !recordBlock.length && !nudgeLine) {
    writeState(root, state);
    return null;
  }
  ses.lastSpokeAt = now;
  writeState(root, state);
  // the record block first: the clip to MAX_CHARS takes from the end
  return { context: clip([...recordBlock, ...(lines.length ? [head, ...lines] : []), ...(nudgeLine ? [nudgeLine] : [])].join('\n'), MAX_CHARS) };
}
