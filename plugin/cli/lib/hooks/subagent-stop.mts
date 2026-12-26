// SubagentStop handler: the "Learning: …" and "Wiki: …" lines a subagent ended its report with are copied,
// silently, into .pixelriver/wiki-inbox.md, so gotchas reach the wiki without parallel agents editing learnings.md. The owner
// hook mentions a non-empty inbox once; `pixelriver wiki inbox` lists and clears it. Under Copilot this event also serves the
// notification hook on agent_completed (copilot-hooks.json), with one "helper finished" line.
// Claude Code helpers in auto mode report through a SubagentHandback tool call: its message is no text block, so the
// payload's last_assistant_message is missing or only a preamble, and the report is read from the helper's transcript.
// Known limit: a workflow agent that ends with another tool call (StructuredOutput) and puts report lines inside it is
// not read; PixelRiver's workflows record their results in their own files.
// Tracks: the helper's ledger run closes here by its agent id (doneBy host), its notes file's report lines reach the
// inbox once, and every inbox line names the helper by its pixelriver agent name (a bare "from <host agent id>" line never
// joined up with `pixelriver agent done <name>`).
// The done audit: at an auditor's stop, each audit notes file it started is kept as it stands (AUDIT_STOPS_FILE), so the
// lead's later lines in that file (its short-form checks, a Result line of its own) never stand in for the auditor's:
// `pixelriver wiki note final` quotes the auditor's own result line from there. `pixelriver agent done` keeps them too
// (Codex, Copilot and a lead's own close).
import { appendFileSync, closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { AUDIT_NOTES_RE } from '../audit-checks.mts';
import { addToInbox, reportLines } from '../wiki-learn.mts';
import { inboxFrom, onSubagentStop } from '../agent-auto.mts';
import { isIsoDateTime, isoDateTime } from '../dates.mts';
import { isRecord } from '../guards.mts';
import { holdTurnLine, readHold } from '../owner-hold.mts';
import { linkBelowScratch, toPosix } from '../paths.mts';
import type { AgentRun } from '../agent-ledger.mts';

/** Report lines kept per subagent. */
export const MAX_ITEMS = 20;
/** Bytes read from the end of a subagent transcript when the payload's last message has no report lines. */
export const TAIL_BYTES = 256 * 1024;
/** A tool call that hands a helper's report back to its caller (Claude Code's SubagentHandback), by name. */
const HANDBACK_RE = /handback/i;

/**
 * The report text of one assistant message's content: its text blocks and the message of a hand-back call, or ''.
 */
export function reportText(content: unknown) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((c) => (c?.type === 'text' && typeof c.text === 'string' ? c.text : c?.type === 'tool_use' && HANDBACK_RE.test(String(c.name ?? '')) && typeof c.input?.message === 'string' ? c.input.message : ''))
    .filter(Boolean)
    .join('\n');
}

/**
 * The last assistant text, or the report a SubagentHandback call delivered, in the tail of a JSONL transcript (Claude
 * Code's subagent transcript), or ''.
 */
export function transcriptTail(file: unknown) {
  if (typeof file !== 'string' || !file) return '';
  let fd = null;
  try {
    const size = statSync(file).size;
    const len = Math.min(size, TAIL_BYTES);
    const buf = Buffer.alloc(len);
    fd = openSync(file, 'r');
    readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      let entry;
      try {
        entry = JSON.parse(lines[i]);
      } catch {
        continue;
      }
      const msg = entry?.type === 'assistant' ? entry.message : null;
      if (!msg) continue;
      const text = reportText(msg.content);
      if (text.trim()) return text;
    }
  } catch {
    return '';
  } finally {
    if (fd !== null) closeSync(fd);
  }
  return '';
}

/** Where the done audit's notes are (commands/critic.mts AUDIT_DIR). */
const AUDIT_DIR = path.join('.pixelriver', 'audit');
/** The done audit's notes as each auditor left them at its stop: one JSON line per notes file it started (keepAuditorNotes). */
export const AUDIT_STOPS_FILE = path.join(AUDIT_DIR, 'at-stop.jsonl');
/** The largest notes file kept: an auditor writes a line per check, so a bigger file is no auditor's notes. */
const AUDIT_NOTES_MAX_BYTES = 1024 * 1024;
/**
 * How long before its ledger start an auditor's own start (the time at the top of its notes) may be: off Claude Code's
 * hooks the lead records the run (pixelriver agent start) as it spawns it, which can land after the auditor's first
 * command. An earlier auditor's notes were started a whole run before this one.
 */
const START_SLACK_MS = 60_000;
/** The auditor's start at the top of its notes (agents/auditor.md: `date +%s`, written first): epoch seconds. */
const NOTES_START_RE = /(?<![\d-])(1[5-9]\d{8}|2\d{9})(?![\d-])/;

/** The start (ms) an auditor wrote at the top of its notes: epoch seconds among its first 4 lines with text; else null. */
export function notesStartMs(text: string): number | null {
  const top = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 4).map((l) => NOTES_START_RE.exec(l)?.[1]).find((x) => x !== undefined);
  return top === undefined ? null : Number(top) * 1000;
}

/** An auditor's ledger run, by its role or agent type ("pixelriver:auditor"; a lead's `--role auditor`). */
export const isAuditorRun = (run: { role?: unknown; agentType?: unknown }) => /audit/i.test(`${typeof run.role === 'string' ? run.role : ''} ${typeof run.agentType === 'string' ? run.agentType : ''}`);

/**
 * One notes file as an auditor left it: its ledger name, when it stopped (ms), the file (project-relative), its text and
 * the start written at its top (ms, notesStartMs: which audit's file it is; keepAuditorNotes keeps none without one).
 */
export type AuditStop = { name: string; stoppedAt: number; file: string; text: string; notesStart: number | null };

/**
 * At an auditor's stop (its ledger run, closed by the SubagentStop hook or `pixelriver agent done`): each done-audit
 * notes file it started, as it stands now, appended to AUDIT_STOPS_FILE. A file is this auditor's when the start
 * written at its top is no earlier than the run's start (less START_SLACK_MS): a file an earlier auditor started, which
 * the lead may have added to since, is not, nor one with no start at its top. Never through a link. The number of files
 * kept.
 */
export function keepAuditorNotes(root: string, run: AgentRun, now: Date): number {
  const started = run.startedAt;
  if (!isAuditorRun(run) || typeof started !== 'string' || !isIsoDateTime(started)) return 0;
  const from = Date.parse(started) - START_SLACK_MS;
  const dir = path.join(root, AUDIT_DIR);
  const out = path.join(root, AUDIT_STOPS_FILE);
  if (linkBelowScratch(dir) || linkBelowScratch(out)) return 0;
  let names: string[];
  try {
    // a link is no file here (Dirent reads the entry itself)
    names = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile() && AUDIT_NOTES_RE.test(d.name)).map((d) => d.name).sort();
  } catch {
    return 0; // no audit folder: the auditor wrote no notes
  }
  const lines: string[] = [];
  for (const name of names) {
    const file = path.join(dir, name);
    try {
      const st = statSync(file);
      // unchanged since the auditor started, or too big for its notes: not its file
      if (st.mtimeMs < from || st.size > AUDIT_NOTES_MAX_BYTES) continue;
      const text = readFileSync(file, 'utf8');
      const notesStart = notesStartMs(text);
      if (notesStart === null || notesStart < from) continue;
      lines.push(JSON.stringify({ name: run.name, ...(run.agentId ? { agentId: run.agentId } : {}), startedAt: started, stoppedAt: isoDateTime(now), file: toPosix(path.join(AUDIT_DIR, name)), text }));
    } catch {
      continue; // gone or unreadable since the listing: nothing to keep of it
    }
  }
  if (!lines.length) return 0;
  appendFileSync(out, `${lines.join('\n')}\n`);
  return lines.length;
}

/**
 * The notes the auditors left at their stops (keepAuditorNotes), oldest first; lines that do not read as one are
 * skipped. Empty when there is none, or the file sits behind a link.
 */
export function readAuditStops(root: string): AuditStop[] {
  const file = path.join(root, AUDIT_STOPS_FILE);
  if (linkBelowScratch(file)) return [];
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  return text.split(/\r?\n/).flatMap((line): AuditStop[] => {
    if (!line.trim()) return [];
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      return []; // a torn line
    }
    if (!isRecord(raw)) return [];
    const { name, stoppedAt, file: rel, text: notes } = raw;
    if (typeof name !== 'string' || typeof stoppedAt !== 'string' || !isIsoDateTime(stoppedAt) || typeof rel !== 'string' || typeof notes !== 'string') return [];
    if (!AUDIT_NOTES_RE.test(path.posix.basename(rel)) || path.posix.dirname(rel) !== toPosix(AUDIT_DIR)) return [];
    return [{ name, stoppedAt: Date.parse(stoppedAt), file: rel, text: notes, notesStart: notesStartMs(notes) }];
  });
}

/** The longest helper description the agent_completed line quotes. */
const FINISHED_MAX = 160;

/**
 * Copilot's notification hook payload for a finished background helper (notification_type agent_completed; Copilot
 * documents no agent name for it, only `message` and an optional `title`), or null for anything else.
 */
export function agentCompleted(payload: { notification_type?: unknown; title?: unknown; message?: unknown } | null | undefined) {
  if (payload?.notification_type !== 'agent_completed') return null;
  const words = [payload.title, payload.message].filter((s): s is string => typeof s === 'string' && !!s.trim()).map((s) => s.replace(/\s+/g, ' ').trim().replace(/[.:;,\s]+$/, '')).filter(Boolean);
  const text = [...new Set(words)].join(': ');
  return { what: text.length > FINISHED_MAX ? `${text.slice(0, FINISHED_MAX - 1)}…` : text };
}

/**
 * The handler: null (nothing goes back to the host), except for Copilot's notification hook on agent_completed (mapped
 * to this event), which gets one "helper finished" line: Copilot's subagentStop output takes no context.
 */
export async function handle(ctx: { event: string; host?: string; payload: any; root: string; now?: Date | number }): Promise<null | { context: string }> {
  const p = ctx?.payload ?? {};
  if (!ctx?.root) return null;
  const now = ctx.now instanceof Date ? ctx.now : typeof ctx.now === 'number' ? new Date(ctx.now) : new Date();
  const done = ctx.host === 'copilot' ? agentCompleted(p) : null;
  const hold = done ? readHold(ctx.root) : null;
  if (done) return { context: `PixelRiver: helper finished${done.what ? `: ${done.what}` : ''}. Read its result (read_agent) and its notes file. Match the task and scope to the open assignment. Check the evidence and any missing work. Mark that assignment done once (pixelriver agent done <name>). Ignore duplicate completion notices. Owner decisions stay with the owner.${hold ? `\n${holdTurnLine(hold, now)}` : ''}` };
  let closed = null;
  try {
    closed = onSubagentStop(ctx.root, p, { now });
  } catch {
    closed = null; // the ledger is best effort
  }
  // an auditor's notes as it left them: the lead writes into that file after it (under 2 h its checks 9-13)
  if (closed?.run && !closed.already) {
    try {
      keepAuditorNotes(ctx.root, closed.run, now);
    } catch {
      // best effort, as the ledger is: the final note then says the line's author is not known
    }
  }
  const message = typeof p.last_assistant_message === 'string' ? p.last_assistant_message : typeof p.lastAssistantMessage === 'string' ? p.lastAssistantMessage : '';
  // no report lines in the payload (none sent, or a preamble beside a hand-back call): the transcript's report
  let items = reportLines(message);
  if (!items.length) items = reportLines(transcriptTail(p.agent_transcript_path));
  items = items.slice(0, MAX_ITEMS);
  if (!items.length) return null;
  const who = closed?.run ? inboxFrom(closed.run, p) : [p.agent_type, p.agent_id].filter((x) => typeof x === 'string' && x).join(' ');
  addToInbox(ctx.root, items, { from: who || 'a subagent', now });
  return null;
}
