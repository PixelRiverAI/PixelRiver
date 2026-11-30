// The ledger keeps itself (tracks): the hooks record each helper by the host's agent id, so no lead command and no
// hand-typed JSON line is needed (lines typed by hand go wrong: a start echoed twice, a done line with no startedAt, a
// helper never closed and so read as dead).
//   SubagentStart  starts a run by agent_id (its name from the host's meta file, Claude Code's
//                  <session>/subagents/agent-<id>.meta.json, else a provisional <type>-<id7>), or joins the run the lead
//                  started by hand under that name; for an agent id whose run is done (a resumed helper) a new run;
//   PostToolUse    on SendMessage opens that new run too when a helper whose run is done is resumed (a host that fires no
//                  SubagentStart for a resume);
//   PostToolUse    on the Agent/Task/spawn_agent call fills its name, role, time box and notes file from the call (a
//                  foreground helper's call comes after its SubagentStop: its notes are harvested then, once);
//   SubagentStop   closes it (doneBy host), harvests its notes file's report lines into the wiki inbox once (a run with
//                  no notes file yet: the one its prompt names, else .pixelriver/notes/<name>.md), and the inbox lines name
//                  the helper by its pixelriver agent name, not only its agent id. A SubagentStop that never arrived is
//                  made up from the helper's transcript once it ended with the hand-back (closeEndedRuns, which
//                  `pixelriver agent list` and the Stop hook run).
// Everything is best effort: an ambiguous payload writes nothing, and `pixelriver agent start|done` always work. A helper's
// file edits (a PostToolUse Edit/Write payload carrying agent_id, the outputs its Bash/PowerShell commands name, or its
// transcript) tell the gate which staged paths belong to which track (tracks.mts).
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, statSync, type Dirent } from 'node:fs';
import path from 'node:path';
import { budgetOf, deriveCaps } from './budget.mts';
import { isoDateTime } from './dates.mts';
import { linkBelowScratch, stripHeredocs, toPosix } from './paths.mts';
import { ensureScratch } from './services/ledger.mts';
import { memoAppend, memoRead, type FileMemo } from './file-memo.mts';
import { addToInbox, reportLines } from './wiki-learn.mts';
import {
  AGENT_NAME_RE, MAX_BOX_MINUTES, amendAgent, finishAgent, inferTrack, normAgentId, notesInProject, readAgentRuns, readAgents, runByAgentId, startAgent, trackOf,
  type AgentRun, type StartedRun,
} from './agent-ledger.mts';

/** Helpers' file edits by agent id (a subagent's Edit/Write PostToolUse carries agent_id on Claude Code). */
export const TOUCHED_FILE = path.join('.pixelriver', 'tracks', 'touched.jsonl');
/** The most of a notes file or a host meta file read. */
const NOTES_MAX_BYTES = 256 * 1024;
const META_MAX_BYTES = 64 * 1024;
/** The most of a helper's transcript read for the files it edited (its end; a whole transcript is usually far less). */
export const TRANSCRIPT_TAIL_BYTES = 32 * 1024 * 1024;
/** The tools that edit files (a helper's edits tell the gate which staged paths are its track's). */
const EDIT_TOOLS = /^(?:Edit|Write|MultiEdit|NotebookEdit|apply_patch)$/;
/** Shell tools: the files a helper's command writes (its outputs, by flag or position) are its track's too. */
const SHELL_TOOLS = /^(?:Bash|PowerShell)$/;
/** A shell call's output counts only when it changed this recently (the longest foreground call is 10 min). */
export const MADE_WINDOW_MS = 12 * 60_000;
/** The most files one shell call's output folder adds. */
const MAX_MADE = 200;
/** How much of a helper transcript's head is read for its prompt. */
const FIRST_PROMPT_BYTES = 256 * 1024;
/** Roles whose notes may carry Wiki: lines to file (code helpers edit the wiki themselves; their Wiki lines are reports). */
const READ_ONLY_ROLE_RE = /review|critic|audit|scor|skeptic|recorder|judge|lens/i;

const nowOf = (now: unknown) => (now instanceof Date ? now : typeof now === 'number' ? new Date(now) : new Date());

/** A JSON object's fields (a parsed file, a payload's part), or null for anything else. */
function fieldsOf(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const entries: Array<[string, unknown]> = Object.entries(v);
  return Object.fromEntries(entries);
}

/** A name the ledger accepts, from a host's free text ("Wave 9: audio" -> "wave-9-audio"), or null. */
export function ledgerName(raw: unknown) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (AGENT_NAME_RE.test(s)) return s;
  const slug = s.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+/, '').replace(/-+$/, '').slice(0, 64);
  return slug && AGENT_NAME_RE.test(slug) ? slug : null;
}

/** The provisional name of a helper the host started with no name: "<agent type>-<first 7 of its id>". */
export function provisionalName(agentType: unknown, id: unknown) {
  const type = ledgerName(String(agentType ?? '').replace(/^[^:]*:/, '')) ?? 'agent';
  return `${type.slice(0, 40)}-${String(id).slice(0, 7)}`;
}

/**
 * Where the host keeps a helper's transcript: the SubagentStop payload's agent_transcript_path, else Claude Code's
 * layout beside the parent transcript (<session>.jsonl -> <session>/subagents/agent-<id>.jsonl), or null.
 */
export function helperTranscript(payload: Record<string, any>) {
  const own = payload?.agent_transcript_path ?? payload?.agentTranscriptPath;
  if (typeof own === 'string' && own) return own;
  const parent = payload?.transcript_path;
  const id = normAgentId(payload?.agent_id);
  if (typeof parent !== 'string' || !parent.endsWith('.jsonl') || !id) return null;
  return path.join(parent.slice(0, -'.jsonl'.length), 'subagents', `agent-${id}.jsonl`);
}

/** The host's meta file beside a helper transcript (Claude Code: name, description, agentType), parsed, or null. */
export function hostMeta(transcript: unknown) {
  if (typeof transcript !== 'string' || !transcript.endsWith('.jsonl')) return null;
  const file = `${transcript.slice(0, -'.jsonl'.length)}.meta.json`;
  try {
    if (statSync(file).size > META_MAX_BYTES) return null;
    const m: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return fieldsOf(m);
  } catch {
    return null;
  }
}

/** The time box a prompt names ("a time box of about 40 minutes", "30-min box"), in 1..MAX_BOX_MINUTES, or null. */
export function boxFromPrompt(prompt: unknown) {
  const s = String(prompt ?? '').slice(0, 20_000);
  const m = /\bbox\s+(?:of\s+)?(?:about\s+|around\s+|~\s*)?(\d{1,3})\s*-?\s*min/i.exec(s) ?? /\b(\d{1,3})\s*-?\s*min(?:ute)?s?\s+(?:time\s*-?\s*)?box\b/i.exec(s);
  const n = m ? Number(m[1]) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= MAX_BOX_MINUTES ? n : null;
}

/**
 * The notes file a prompt names (a path through .pixelriver/notes/ ending .md), project-relative, or null. A path that ends
 * a sentence ("…\review-r10-frame.md. Output…") is that file; "x.md.bak" and "x.mdx" are not.
 */
export function notesFromPrompt(prompt: unknown, root: string, cwd: string = root) {
  const m = /((?:[A-Za-z]:)?[^\s`'"()<>]*?\.pixelriver[\\/]+notes[\\/]+[^\s`'"()<>]+?\.md)(?!\w|\.\w)/.exec(String(prompt ?? '').slice(0, 20_000));
  if (!m) return null;
  const rel = path.relative(root, path.resolve(cwd, m[1]));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return toPosix(rel);
}

/** The time box the budget gives a helper with none named. */
const defaultBox = (project: Record<string, unknown> | null) => deriveCaps(budgetOf(project)).agentMinutes;

/**
 * SubagentStart: start the helper's run by agent id, or join the run of that name the lead started. Returns the run (or
 * null when the payload names no agent).
 */
export function onSubagentStart(root: string, payload: Record<string, any>, { project = null, now }: { project?: Record<string, unknown> | null; now?: Date | number } = {}) {
  const id = normAgentId(payload?.agent_id);
  if (!id) return null;
  const at = nowOf(now);
  const known = runByAgentId(root, id);
  // a helper resumed (SendMessage) after SubagentStop closed its run: it works again, in a run of its own
  if (known?.doneAt) return reopenRun(root, known, { project, now: at });
  if (known) return known;
  const transcript = helperTranscript(payload);
  const meta = hostMeta(transcript);
  const agentType = typeof payload?.agent_type === 'string' && payload.agent_type ? payload.agent_type : typeof meta?.agentType === 'string' ? meta.agentType : null;
  const name = ledgerName(meta?.name) ?? provisionalName(agentType, id);
  startAgent(root, {
    name,
    role: agentType ?? 'helper',
    box: defaultBox(project),
    track: inferTrack(name),
    agentId: id,
    agentType,
    desc: typeof meta?.description === 'string' ? meta.description.slice(0, 160) : null,
    meta: transcript,
    auto: true,
    now: at,
  });
  return runByAgentId(root, id);
}

/**
 * A new run for a helper the host resumed after its run closed: the same name, agent id, role, notes, track and host
 * record, its box again from now (the run's own box, else the budget's). The run as the ledger has it now.
 */
function reopenRun(root: string, run: AgentRun, { project = null, now }: { project?: Record<string, unknown> | null; now: Date }) {
  startAgent(root, {
    name: run.name,
    role: run.role ?? 'helper',
    box: typeof run.box === 'number' && run.box > 0 ? run.box : defaultBox(project),
    notes: run.notes ?? null,
    track: run.track ?? null,
    agentId: run.agentId ?? null,
    agentType: run.agentType ?? null,
    desc: run.desc ?? null,
    meta: run.meta ?? null,
    auto: true,
    now,
  });
  return runByAgentId(root, run.agentId);
}

/** Is this PostToolUse payload a message to another agent (SendMessage), which resumes a helper that had ended? */
export const isResumeCall = (payload: { tool_name?: unknown } | null | undefined) => String(payload?.tool_name ?? '') === 'SendMessage';

/**
 * PostToolUse on SendMessage: a message to a helper whose ledger run is done resumes it (Claude Code wakes it from its
 * transcript), so its run opens again, for hosts that fire no SubagentStart for a resume. The helper is the one `to`
 * names (its agent id, or its ledger name) or the agent id the response carries. Nothing changes for "main", a peer
 * session, a run still open, or a helper whose transcript ends with a hand-back made after its run closed (the resumed
 * work ended before this hook ran, and its SubagentStop came; compared in whole seconds, as the ledger stamps the close).
 * A transcript that still ends with the hand-back the run closed on is reopened: the host may append the resume prompt
 * after this hook reads it. Returns the reopened run, or null.
 */
export function onResumeCall(root: string, payload: Record<string, unknown>, { project = null, now }: { project?: Record<string, unknown> | null; now?: Date | number } = {}) {
  const named = fieldsOf(payload.tool_input)?.to;
  const to = typeof named === 'string' ? named.trim() : '';
  const res = responseOf(payload);
  const byId = runByAgentId(root, res.agentId ?? res.agent_id) ?? runByAgentId(root, to);
  const name = ledgerName(to);
  const run = byId ?? (name ? readAgents(root).filter((a) => a.name === name && a.agentId).at(-1) ?? null : null);
  if (!run?.agentId || !run.doneAt) return null;
  const end = transcriptEnd(run.meta);
  // at the ledger's precision (whole seconds): a hand-back in the second its run closed is the one it closed on
  if (end !== null && wholeSecond(end) > wholeSecond(run.doneAt)) return null;
  return reopenRun(root, run, { project, now: nowOf(now) });
}

/** An ISO time's whole second (the ledger stamps doneAt to the second; a transcript keeps milliseconds). */
const wholeSecond = (iso: string) => Math.floor(Date.parse(iso) / 1000);

/** How much of a helper transcript's end is read for its last record. */
const END_TAIL_BYTES = 64 * 1024;

/**
 * When a helper's transcript shows its work ended (ISO time), or null: its last user or assistant record is the
 * hand-back's result (Claude Code marks it toolEndsTurn), a hand-back call, or a final message (stop_reason end_turn).
 * Null when it cannot be read or its last record is anything else (a resumed helper's new prompt, a tool call).
 */
export function transcriptEnd(transcript: unknown): string | null {
  if (typeof transcript !== 'string' || !transcript) return null;
  let fd = null;
  let tail = '';
  try {
    const size = statSync(transcript).size;
    const len = Math.min(size, END_TAIL_BYTES);
    const buf = new Uint8Array(len);
    fd = openSync(transcript, 'r');
    readSync(fd, buf, 0, len, size - len);
    tail = new TextDecoder().decode(buf);
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
  const lines = tail.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    let raw: unknown;
    try {
      raw = JSON.parse(lines[i]);
    } catch {
      continue; // the cut first line, or a torn last one
    }
    const rec = fieldsOf(raw);
    if (!rec || (rec.type !== 'user' && rec.type !== 'assistant')) continue;
    const at = typeof rec.timestamp === 'string' && Number.isFinite(Date.parse(rec.timestamp)) ? rec.timestamp : null;
    if (rec.type === 'user') return rec.toolEndsTurn === true ? at : null;
    const msg = fieldsOf(rec.message);
    const content = Array.isArray(msg?.content) ? msg.content : [];
    const handback = content.some((c: unknown) => {
      const f = fieldsOf(c);
      return f?.type === 'tool_use' && typeof f.name === 'string' && /handback/i.test(f.name);
    });
    return handback || msg?.stop_reason === 'end_turn' ? at : null;
  }
  return null;
}

/**
 * The backstop for a SubagentStop the host never delivered (or a hook it cut off): a helper the host tracks (an agent
 * id and its transcript path), out past its time box, whose transcript ended with its hand-back after the run started,
 * is closed at that time (doneBy transcript) and its notes harvested, as SubagentStop would have. `pixelriver agent list`
 * and the Stop hook run it, so a finished helper never reads as over its box. Returns the names closed.
 */
export function closeEndedRuns(root: string, { now = new Date() }: { now?: Date } = {}) {
  const closed: string[] = [];
  for (const run of readAgents(root)) {
    if (run.doneAt || run.supersededAt || !run.agentId || typeof run.meta !== 'string') continue;
    const box = typeof run.box === 'number' && run.box > 0 ? run.box : null;
    if (box === null || now.getTime() - Date.parse(run.startedAt) <= box * 60000) continue;
    const end = transcriptEnd(run.meta);
    if (end === null || Date.parse(end) < Date.parse(run.startedAt)) continue;
    const r = onSubagentStop(root, { agent_id: run.agentId, agent_transcript_path: run.meta }, { now: new Date(end), by: 'transcript' });
    if (r && !r.already) closed.push(run.name);
  }
  return closed;
}

/**
 * The open run with no agent id whose name the call names (its `name`, or a whole word of its description or the
 * prompt's first lines: "You are helper w11-cliff in wave 11").
 */
function nameFromCall(root: string, input: { name?: unknown; description?: unknown; prompt?: unknown } | null | undefined) {
  const own = ledgerName(input?.name);
  if (own) return own;
  const text = `${input?.description ?? ''}\n${String(input?.prompt ?? '').slice(0, 400)}`;
  // a name that ends a sentence ("You are helper w11-cliff.") is still that name
  const words = new Set(text.split(/[^\w.-]+/).map((w) => w.replace(/^[._-]+|[._-]+$/g, '')).filter(Boolean));
  const open = readAgents(root).filter((a) => !a.doneAt && !a.agentId && !a.supersededAt && words.has(a.name));
  return open.length ? open[open.length - 1].name : null;
}

/** A tool response as an object (some hosts send it as a JSON string). */
function responseOf(payload: Record<string, any>): Record<string, unknown> {
  const r: unknown = payload?.tool_response ?? payload?.toolResponse ?? payload?.tool_result;
  if (r && typeof r === 'object') return fieldsOf(r) ?? {};
  if (typeof r === 'string') {
    try {
      const v: unknown = JSON.parse(r);
      return fieldsOf(v) ?? {};
    } catch {
      return {};
    }
  }
  return {};
}

/** Is this PostToolUse payload a helper launch (Agent, Task, spawn_agent)? */
export const isAgentCall = (payload: { tool_name?: unknown } | null | undefined) => /^(?:Agent|Task|spawn_agent)$/.test(String(payload?.tool_name ?? ''));

/**
 * PostToolUse on the Agent/Task/spawn_agent call: fill the helper's name, role, time box, notes file and description
 * from the call (by the agent id its response carries; a call whose agent the ledger does not hold yet starts it).
 * Without an agent id only an open run of the named helper is amended: a run the host cannot close is never started.
 */
export function onAgentCall(root: string, payload: Record<string, any>, { project = null, now }: { project?: Record<string, unknown> | null; now?: Date | number } = {}) {
  const input = payload?.tool_input ?? {};
  const res = responseOf(payload);
  // Claude Code: tool_response.agentId (async_launched and completed alike); nothing else is taken for an id
  const id = normAgentId(res.agentId ?? res.agent_id);
  const name = nameFromCall(root, input);
  const cwd = typeof payload?.cwd === 'string' ? payload.cwd : root;
  const fields = {
    role: typeof input.subagent_type === 'string' && input.subagent_type ? input.subagent_type : null,
    box: boxFromPrompt(input.prompt),
    notes: notesFromPrompt(input.prompt, root, cwd),
    desc: typeof input.description === 'string' ? input.description.slice(0, 160) : null,
  };
  if (id) {
    const run = runByAgentId(root, id);
    if (run) {
      const amended = amendAgent(root, { name: name ?? run.name, agentId: id, ...fields, track: name && name !== run.name ? inferTrack(name) : null, auto: true });
      // a foreground helper: SubagentStop closed it before this call named its notes file, so nothing was harvested then
      return harvestLate(root, runByAgentId(root, id) ?? amended, { now: nowOf(now) }) ?? amended;
    }
    const final = name ?? provisionalName(fields.role, id);
    startAgent(root, { name: final, role: fields.role ?? 'helper', box: fields.box ?? defaultBox(project), notes: fields.notes, desc: fields.desc, track: inferTrack(final), agentId: id, agentType: fields.role, auto: true, now: nowOf(now) });
    return runByAgentId(root, id);
  }
  if (!name) return null;
  const open = readAgents(root).find((a) => a.name === name && !a.doneAt);
  return open ? amendAgent(root, { name, ...fields, auto: true }) : null;
}

/** The text of a notes file (at most NOTES_MAX_BYTES, its end), or ''. */
function readNotes(root: string, notes: unknown) {
  if (typeof notes !== 'string' || !notesInProject(root, notes)) return '';
  const file = path.resolve(root, notes);
  let fd = null;
  try {
    const size = statSync(file).size;
    const len = Math.min(size, NOTES_MAX_BYTES);
    const buf = Buffer.alloc(len);
    fd = openSync(file, 'r');
    readSync(fd, buf, 0, len, size - len);
    return buf.toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** The result a notes file ends with ("Done: <one-line result>" as its last non-empty line), or null. */
export function notesResult(text: unknown) {
  const last = String(text ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() ?? '';
  const m = /^(?:[-*]\s*)?(?:\*\*)?Done(?:\*\*)?\s*:\s*(.+)$/i.exec(last);
  return m ? m[1].replace(/\*\*$/, '').trim().slice(0, 200) : null;
}

/** How a helper is named in the wiki inbox: its pixelriver agent name, with its type and agent id. */
export const inboxFrom = (run: { name?: string; agentType?: string; agentId?: string } | null | undefined, payload: { agent_type?: unknown; agent_id?: unknown } = {}) => {
  const type = run?.agentType ?? payload.agent_type ?? null;
  const id = run?.agentId ?? normAgentId(payload.agent_id);
  return [run?.name, [type, id].filter(Boolean).join(' ')].filter(Boolean).map((s, i) => (i ? `(${s})` : s)).join(' ') || 'a subagent';
};

/**
 * The report lines a helper's notes file holds (Learning: always; Wiki: only from a read-only role), into the wiki inbox
 * (an item already waiting is not added twice). The count added.
 */
export function harvestNotes(root: string, run: Record<string, any>, { now = new Date() }: { now?: Date } = {}) {
  const text = readNotes(root, run?.notes);
  if (!text) return 0;
  const readOnly = READ_ONLY_ROLE_RE.test(`${run.role ?? ''} ${run.agentType ?? ''}`);
  const items = reportLines(text).filter((i) => i.kind === 'Learning' || readOnly).slice(0, 20);
  return items.length ? addToInbox(root, items, { from: `${inboxFrom(run)} notes`, now }) : 0;
}

/**
 * SubagentStop: close the helper's run (by agent id; else, when the host's meta names it, the open run of that name the
 * lead started by hand) and harvest its notes file once. Returns { run, harvested } or null when no run is the helper's.
 */
export function onSubagentStop(root: string, payload: Record<string, any>, { now, by = 'host' }: { now?: Date | number; by?: 'host' | 'transcript' } = {}) {
  const id = normAgentId(payload?.agent_id);
  if (!id) return null;
  const at = nowOf(now);
  let run = runByAgentId(root, id);
  if (!run) {
    const metaName = ledgerName(hostMeta(helperTranscript(payload))?.name);
    const open = metaName ? readAgents(root).find((a) => a.name === metaName && !a.doneAt && !a.agentId && !a.supersededAt) : null;
    if (!open) return null;
    amendAgent(root, { name: open.name, agentId: id, agentType: typeof payload?.agent_type === 'string' ? payload.agent_type : null, meta: helperTranscript(payload), auto: true });
    run = runByAgentId(root, id);
    if (!run) return null;
  }
  if (run.doneAt) return { run, harvested: 0, already: true };
  // no notes file named yet (a foreground helper: its Agent call's PostToolUse, which names it, comes after this stop):
  // the one the helper's prompt names (its transcript's first message), else .pixelriver/notes/<name>.md when it exists
  let notes = typeof run.notes === 'string' && run.notes ? run.notes : null;
  if (!notes) {
    notes = notesFromPrompt(firstPrompt(helperTranscript(payload)), root, typeof payload?.cwd === 'string' ? payload.cwd : root) ?? defaultNotes(root, run.name);
    if (notes) amendAgent(root, { name: run.name, agentId: id, notes, auto: true });
  }
  const withNotes = notes ? { ...run, notes } : run;
  // harvested stays unset while no notes file is known, so the Agent call (or `pixelriver agent done`) harvests it later
  const harvested = notes && run.harvested === undefined ? harvestNotes(root, withNotes, { now: at }) : null;
  const r = finishAgent(root, run.name, { now: at, by, agentId: id, result: notes ? notesResult(readNotes(root, notes)) : null, harvested });
  return { run: r?.record ?? run, harvested: harvested ?? 0, already: false };
}

/**
 * A run the host closed before its notes file was known (harvested unset): harvest that file now, once, and record the
 * count and its `Done:` result (an amend line). Returns the run as it is now, or null when there was nothing to do.
 */
export function harvestLate(root: string, run: Record<string, any> | null, { now = new Date() }: { now?: Date } = {}) {
  if (!run?.doneAt || typeof run.notes !== 'string' || !run.notes || run.harvested !== undefined) return null;
  const harvested = harvestNotes(root, run, { now });
  const result = run.result ? null : notesResult(readNotes(root, run.notes));
  return amendAgent(root, { name: run.name, agentId: run.agentId ?? null, harvested, result, auto: true });
}

/** .pixelriver/notes/<name>.md when that file exists (project-relative), else null. */
function defaultNotes(root: string, name: unknown) {
  const rel = `.pixelriver/notes/${name}.md`;
  return typeof name === 'string' && AGENT_NAME_RE.test(name) && existsSync(path.join(root, rel)) ? rel : null;
}

/** The first user message of a helper's transcript (its prompt), from the first FIRST_PROMPT_BYTES; '' when unreadable. */
export function firstPrompt(transcript: unknown) {
  if (typeof transcript !== 'string' || !transcript) return '';
  let fd = null;
  try {
    const len = Math.min(statSync(transcript).size, FIRST_PROMPT_BYTES);
    const buf = Buffer.alloc(len);
    fd = openSync(transcript, 'r');
    readSync(fd, buf, 0, len, 0);
    for (const line of buf.toString('utf8').split('\n').slice(0, 20)) {
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      const msg = entry?.message;
      if (entry?.type !== 'user' && msg?.role !== 'user') continue;
      const c = msg?.content;
      if (typeof c === 'string') return c.slice(0, 20_000);
      if (Array.isArray(c)) return c.filter((x) => x?.type === 'text' && typeof x.text === 'string').map((x) => x.text).join('\n').slice(0, 20_000);
    }
    return '';
  } catch {
    return '';
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/**
 * The project files an edit tool call names (file_path, notebook_path, path; apply_patch's file headers), any folder
 * but .pixelriver/, project-relative.
 */
export function editedFiles(payload: Record<string, any>, root: string) {
  const input = payload?.tool_input ?? {};
  const base = typeof payload?.cwd === 'string' ? payload.cwd : root;
  const named = [input.file_path, input.filePath, input.notebook_path, input.path].filter((x) => typeof x === 'string' && x);
  for (const k of ['input', 'patch', 'command']) {
    const text = typeof input[k] === 'string' ? input[k] : Array.isArray(input[k]) ? input[k].filter((x) => typeof x === 'string').join('\n') : '';
    for (const m of text.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)) named.push(m[1].trim());
  }
  const out = new Set<string>();
  for (const f of named) {
    const rel = path.relative(root, path.resolve(base, f));
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    const p = toPosix(rel);
    if (!p.startsWith('.pixelriver/')) out.add(p);
  }
  return [...out];
}

/** Flags whose value is a file or folder a command writes (ffmpeg's last word, a copy's destination: by position). */
const OUT_FLAG_RE = /^(?:-o|-O|--out|--output|--out-file|--outfile|--output-file|--out-dir|--outdir|--output-dir|--dest|--destination|-OutFile|-Destination|-FilePath)$/i;
const OUT_PAIR_RE = /^(--out|--output|--out-file|--outfile|--output-file|--out-dir|--outdir|--output-dir|--dest|--destination)=(.+)$/i;
const LAST_WORD_TOOLS = /^(?:ffmpeg|cp|mv|copy|move|rsync|copy-item|move-item|magick|convert|sox|oggenc|cwebp)$/i;

/**
 * The words of a shell command that name what it writes: a redirect's target (> file), an output flag's value (-o, --out,
 * --out-dir, -OutFile, -Destination), the last word of ffmpeg, cp, mv, Copy-Item and the like, Out-File / Set-Content's
 * path. Quoted words keep their spaces; heredoc bodies are not read.
 */
export function commandOutputs(command: string): string[] {
  const out = [];
  const text = stripHeredocs(String(command ?? '').slice(0, 20_000));
  for (const seg of text.split(/&&|\|\||[;\n|]/)) {
    const words = [...seg.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    if (!words.length) continue;
    const prog = path.basename(String(words[0]).replace(/\\/g, '/')).replace(/\.exe$/i, '');
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const redirect = /^\d?>>?(.*)$/.exec(w);
      if (redirect) {
        if (redirect[1]) out.push(redirect[1]);
        else if (words[i + 1]) out.push(words[i + 1]);
        continue;
      }
      if (OUT_FLAG_RE.test(w) && words[i + 1]) out.push(words[i + 1]);
      const pair = OUT_PAIR_RE.exec(w);
      if (pair) out.push(pair[2]);
    }
    if (LAST_WORD_TOOLS.test(prog) && words.length > 1 && !String(words[words.length - 1]).startsWith('-')) out.push(words[words.length - 1]);
    if (/^(?:out-file|set-content|add-content)$/i.test(prog) && words[1] && !words[1].startsWith('-')) out.push(words[1]);
    const pathFlag = words.findIndex((x) => /^-(?:Path|LiteralPath)$/i.test(x));
    if (/^(?:out-file|set-content|add-content|new-item)$/i.test(prog) && pathFlag > 0 && words[pathFlag + 1]) out.push(words[pathFlag + 1]);
  }
  return [...new Set(out.filter((w) => w && w !== '/dev/null' && !/^(?:nul|\$null|&\d)$/i.test(w) && !/^[a-z][\w+.-]*:\/\//i.test(w)))];
}

/**
 * The project files a helper's shell call wrote: the outputs its command names (commandOutputs) that exist and changed
 * within MADE_WINDOW_MS (a folder: its files that did, at most MAX_MADE), any folder but .pixelriver/, .git/ and
 * node_modules/, project-relative.
 */
export function shellMadeFiles(payload: Record<string, any>, root: string, { now = Date.now() }: { now?: number } = {}) {
  const input = payload?.tool_input ?? {};
  const command = typeof input.command === 'string' ? input.command : Array.isArray(input.command) ? input.command.join(' ') : '';
  if (!command) return [];
  const base = typeof payload?.cwd === 'string' ? payload.cwd : root;
  const since = now - MADE_WINDOW_MS;
  const out = new Set<string>();
  const keep = (abs: string) => {
    const rel = path.relative(root, abs);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
    const p = toPosix(rel);
    return /^(?:\.pixelriver|\.git)(?:\/|$)/.test(p) || p.split('/').includes('node_modules') ? null : p;
  };
  const walk = (dir: string, depth: number) => {
    let entries: Dirent[] = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.size >= MAX_MADE) return;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < 3 && e.name !== 'node_modules' && !e.name.startsWith('.')) walk(abs, depth + 1);
      } else if (e.isFile()) {
        const p = keep(abs);
        try {
          if (p && statSync(abs).mtimeMs >= since) out.add(p);
        } catch {
          // gone
        }
      }
    }
  };
  for (const w of commandOutputs(command)) {
    const abs = path.resolve(base, w);
    if (!keep(abs)) continue;
    let st = null;
    try {
      st = statSync(abs);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(abs, 0);
    else if (st.isFile() && st.mtimeMs >= since) out.add(keep(abs)!); // keep(abs) passed the check at the loop's top
  }
  return [...out];
}

/**
 * A helper's own file edit, from a PostToolUse payload that carries its agent_id (Edit, Write, MultiEdit,
 * NotebookEdit, apply_patch; a Bash or PowerShell call: the files its command wrote, shellMadeFiles): appended to
 * .pixelriver/tracks/touched.jsonl. Best effort, silent: whether it wrote. Its lines go into this process's parse of the
 * file instead of being handed back, so the track gate after the edit reads them from there and not from the disk.
 */
export function noteTouched(root: string, payload: Record<string, any>, { now }: { now?: Date | number } = {}) {
  const id = normAgentId(payload?.agent_id);
  const tool = String(payload?.tool_name ?? '');
  if (!id) return false;
  const shell = SHELL_TOOLS.test(tool);
  if (!shell && !EDIT_TOOLS.test(tool)) return false;
  const at = nowOf(now);
  const files = shell ? shellMadeFiles(payload, root, { now: at.getTime() }) : editedFiles(payload, root);
  if (!files.length) return false;
  try {
    const file = path.join(root, TOUCHED_FILE);
    if (linkBelowScratch(file)) return false; // never written through a link
    ensureScratch(root, { noLinks: true });
    mkdirSync(path.dirname(file), { recursive: true });
    const lines = files.map((f) => `${JSON.stringify({ agentId: id, file: f, at: isoDateTime(at), ...(shell ? { via: tool } : {}) })}\n`).join('');
    appendFileSync(file, lines);
    // this process's own lines go into its parse as they are: the track gate after this edit reads nothing again
    memoAppend(touchedMemo, file, lines, (s) => takeTouched(s, lines));
    return true;
  } catch {
    return false;
  }
}

/**
 * touched.jsonl read so far: each line's agent id, file and time (ms; a line with no readable time is -Infinity), in
 * file order, and the files of each agent id.
 */
type TouchedState = { lines: Array<{ id: string; file: string; at: number }>; byAgent: Map<string, Set<string>> };

/** Read the lines in `text` into the state. A torn line, or one with no agent id or file, is skipped. */
function takeTouched(s: TouchedState, text: string) {
  for (const line of text.split(/\r?\n/)) {
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      continue; // a torn line
    }
    const r = fieldsOf(raw);
    const id = normAgentId(r?.agentId);
    const file = r?.file;
    if (!r || !id || typeof file !== 'string') continue;
    const when = r.at;
    const at = Date.parse(when === undefined || when === null ? '' : String(when));
    s.lines.push({ id, file, at: Number.isFinite(at) ? at : -Infinity });
    const own = s.byAgent.get(id) ?? new Set<string>();
    own.add(file);
    s.byAgent.set(id, own);
  }
}

/** touched.jsonl read so far, by its path: one status line or Stop hook asks for it several times (file-memo.mts). */
const touchedMemo: FileMemo<TouchedState> = new Map();

/** The touched.jsonl of `root` as it is now: parsed once while the file is unchanged, an empty one when there is none. */
function touchedState(root: string): TouchedState {
  return memoRead(touchedMemo, path.join(root, TOUCHED_FILE), (text) => {
    const s: TouchedState = { lines: [], byAgent: new Map() };
    takeTouched(s, text);
    return s;
  }) ?? { lines: [], byAgent: new Map() };
}

/** The files each agent id touched (.pixelriver/tracks/touched.jsonl): Map agentId -> Set of project-relative paths. */
export function touchedByAgent(root: string): Map<string, Set<string>> {
  // the caller's own sets: the memo's grow as lines are appended
  return new Map([...touchedState(root).byAgent].map(([id, files]) => [id, new Set(files)]));
}

/**
 * The latest touch of each file (.pixelriver/tracks/touched.jsonl) among the given agent ids: Map project-relative path ->
 * { agentId, at } (at: ms; a line with no readable time counts as older than any with one, in file order).
 */
export function lastTouches(root: string, ids: Iterable<string>) {
  const want = new Set([...ids].map(normAgentId).filter((id): id is string => id !== null));
  const out = new Map<string, { agentId: string; at: number }>();
  if (!want.size) return out;
  for (const { id, file, at } of touchedState(root).lines) {
    if (!want.has(id)) continue;
    const prev = out.get(file);
    if (!prev || at >= prev.at) out.set(file, { agentId: id, at });
  }
  return out;
}

/**
 * The files a helper's transcript shows it editing (Edit/Write/MultiEdit/NotebookEdit file_path, apply_patch file
 * headers), project-relative; [] when the transcript cannot be read. Reads its last TRANSCRIPT_TAIL_BYTES.
 */
export function transcriptEdits(root: string, transcript: string | null | undefined) {
  if (typeof transcript !== 'string' || !transcript || !existsSync(transcript)) return [];
  let fd = null;
  const out = new Set<string>();
  try {
    const size = statSync(transcript).size;
    const len = Math.min(size, TRANSCRIPT_TAIL_BYTES);
    const buf = Buffer.alloc(len);
    fd = openSync(transcript, 'r');
    readSync(fd, buf, 0, len, size - len);
    for (const line of buf.toString('utf8').split('\n')) {
      if (!line.includes('"tool_use"')) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      const content = entry?.message?.content;
      if (!Array.isArray(content)) continue;
      for (const c of content) {
        if (c?.type !== 'tool_use' || !EDIT_TOOLS.test(String(c.name ?? ''))) continue;
        const named = [c.input?.file_path, c.input?.notebook_path, c.input?.path].filter((x) => typeof x === 'string');
        for (const m of String(c.input?.input ?? c.input?.patch ?? '').matchAll(/^\*\*\* (?:Update|Add|Delete) File: (.+)$/gm)) named.push(m[1].trim());
        for (const f of named) {
          const rel = path.relative(root, path.resolve(root, f));
          if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) out.add(toPosix(rel));
        }
      }
    }
  } catch {
    return [...out];
  } finally {
    if (fd !== null) closeSync(fd);
  }
  return [...out];
}

/**
 * The files each recorded helper edited: its --files globs are kept as globs; touched.jsonl and its transcript give
 * paths. Map run name -> { track, out, globs, paths }. A helper still out has its transcript read; a done one only when
 * `transcripts(run)` says so (a non-lead track's gate takes only its own helpers' files, done ones included).
 */
export function helperFiles(root: string, runs: ReturnType<typeof readAgents> = readAgents(root), { transcripts = null }: { transcripts?: ((run: StartedRun) => boolean) | null } = {}) {
  const touched = touchedByAgent(root);
  const out = new Map();
  for (const r of runs) {
    const open = !r.doneAt && !r.supersededAt;
    const read = open || Boolean(transcripts?.(r));
    const paths = new Set([...(r.agentId ? touched.get(r.agentId) ?? [] : []), ...(read ? transcriptEdits(root, r.meta) : [])]);
    out.set(r.name, { track: trackOf(r), out: !r.doneAt && !r.supersededAt, globs: Array.isArray(r.files) ? r.files.filter((g) => typeof g === 'string') : [], paths });
  }
  return out;
}

export { readAgentRuns };
