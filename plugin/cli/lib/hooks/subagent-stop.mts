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
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { addToInbox, reportLines } from '../wiki-learn.mts';
import { inboxFrom, onSubagentStop } from '../agent-auto.mts';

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
  const done = ctx.host === 'copilot' ? agentCompleted(p) : null;
  if (done) return { context: `PixelRiver: helper finished${done.what ? `: ${done.what}` : ''}. Read its result (read_agent) and its notes file, use what it wrote, then mark it done (pixelriver agent done <name>).` };
  const now = ctx.now instanceof Date ? ctx.now : typeof ctx.now === 'number' ? new Date(ctx.now) : new Date();
  let closed = null;
  try {
    closed = onSubagentStop(ctx.root, p, { now });
  } catch {
    closed = null; // the ledger is best effort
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
