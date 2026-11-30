// `pixelriver wiki capture [--transcript <file.jsonl>] [--dry-run]`: a backfill. It reads a finished (or running) session's
// transcript and records in pixelriver/sources/brief.md the owner's words the hooks did not see: messages from other
// sessions that quote the owner (Relayed blocks), question-tool answers and prompts that answered the last question
// (Answer blocks; one that also asks for a change: a request block that quotes the question), each at the time it was
// said. The same owner-words rules as the hooks (owner-words.mts), the stage rule included: what the interview asked
// (after `pixelriver init` or the new-game or onboarding skill, before `pixelriver project set stage=building` or the build skill)
// is the interview's to file, so it is skipped and counted. A compaction summary is nobody's words. Blocks already in
// brief.md (by their words) are not written again, so a re-run writes nothing new. Reads whole lines only, one chunk
// at a time; a line over LINE_MAX (an API request blob) is skipped unparsed. Claude Code JSONL transcripts; an unknown
// format yields nothing. Without --transcript it reads the transcripts the prompt hook noted (noteTranscript).
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { normalizeText } from './frontmatter.mts';
import { ownWordsOf, peerMessageOf, questionLines, QUESTION_TOOL_RE, relayOf, toolAnswers } from './owner-words.mts';
import { briefBlocks } from './brief-blocks.mts';
import { asksForChange, isRequestPrompt, readBrief, recordRequest, requestStamp } from './wiki-request.mts';
import { recordAnswer, recordRelay } from './wiki-decision.mts';
import { LOCK_DIR, withLock } from './wiki-learn.mts';
import { renameWithRetry } from './services/fsutil.mts';

/** The longest transcript line parsed (an API request record can be megabytes: skipped). */
export const LINE_MAX = 4 * 1024 * 1024;
const CHUNK = 1024 * 1024;
/** Where the prompt hook notes each session's transcript (git-ignored state). */
export const TRANSCRIPTS_FILE = path.join('.pixelriver', 'hooks', 'transcripts.json');
/** The most transcripts noted (the oldest go first). */
const TRANSCRIPTS_MAX = 30;
/** A transcript this large when the hook first sees it held turns from before the hook noted it: worth a backfill. */
export const BACKFILL_MIN_BYTES = 256 * 1024;

/**
 * Every whole line of a file, chunk by chunk; a line longer than `max` is passed as null (skipped, never held).
 */
export function eachLine(file: string, onLine: (line: string | null, n: number) => void, { max = LINE_MAX } = {}) {
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(CHUNK);
    let parts = [];
    let size = 0;
    let over = false;
    let n = 0;
    for (;;) {
      const got = readSync(fd, buf, 0, CHUNK, null);
      if (!got) break;
      let start = 0;
      for (;;) {
        const nl = buf.indexOf(10, start);
        const end = nl === -1 || nl >= got ? got : nl;
        if (!over) {
          size += end - start;
          if (size > max) {
            over = true;
            parts = [];
          } else parts.push(Buffer.from(buf.subarray(start, end)));
        }
        if (nl === -1 || nl >= got) break;
        onLine(over ? null : Buffer.concat(parts).toString('utf8'), n++);
        parts = [];
        size = 0;
        over = false;
        start = nl + 1;
      }
    }
    if (parts.length && !over) onLine(Buffer.concat(parts).toString('utf8'), n++);
  } finally {
    closeSync(fd);
  }
}

const textOf = (content: unknown) => (typeof content === 'string' ? content : Array.isArray(content) ? content.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n') : '');

/** `pixelriver project set … stage=<x>` in a shell command: the stage it sets. */
const STAGE_SET_RE = /\bproject\s+set\b[^\n;&|]*?\bstage=(interviewing|building|finishing|done)\b/;
/** `pixelriver init` in a shell command (a new game's interview, or an onboarding survey, starts). */
const INIT_RE = /\bpixelriver(?:\.mjs)?\s+init\b/;
/** The skills that run the interview or the onboarding survey, and the build. */
const INTERVIEW_SKILL_RE = /^(?:pixelriver:)?pixelriver-(?:new-game|onboard)$/;
const BUILD_SKILL_RE = /^(?:pixelriver:)?pixelriver-build$/;

/**
 * The stage a tool call moves the session to, else null: `pixelriver init` or the new-game or onboarding skill start the
 * interview; `pixelriver project set stage=<x>` sets <x>; the build skill means building (an unset stage counts as building).
 */
function stageOf(tool: { name?: unknown; input?: { skill?: unknown; command?: unknown } | null } | null | undefined) {
  if (tool?.name === 'Skill' && typeof tool.input?.skill === 'string') {
    if (INTERVIEW_SKILL_RE.test(tool.input.skill)) return 'interviewing';
    if (BUILD_SKILL_RE.test(tool.input.skill)) return 'building';
    return null;
  }
  const cmd = typeof tool?.input?.command === 'string' ? tool.input.command : null;
  if (!cmd) return null;
  const set = STAGE_SET_RE.exec(cmd);
  if (set) return set[1];
  return INIT_RE.test(cmd) ? 'interviewing' : null;
}

/** The text of a queued message's prompt: a string, or the text parts of a content list (images are no words). */
const promptText = (p: unknown) => (typeof p === 'string' ? p : Array.isArray(p) ? p.filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('\n') : '');
const attrText = (s: unknown) => String(s ?? '').replace(/["<>\n]/g, ' ').trim();

/**
 * A message delivered while the session was working (Claude Code writes it as an `attachment` record of type
 * `queued_command`, shown to the model inside a system reminder: "Another Claude session sent a message while you were
 * working:" or "The user sent a new message while you were working:"; the prompt hook never sees it): `{ kind, text }`
 * with kind peer (another session or a subagent: the host's wrapper in `text`), human (the owner typed it), task (a task
 * notification) or image (the owner sent only an image), else null.
 * @param rec a transcript record
 */
export function midTurnMessage(rec: any) {
  const a = rec?.type === 'attachment' ? rec.attachment : null;
  if (a?.type !== 'queued_command') return null;
  const kind = a.origin?.kind ?? (a.humanTurn === true ? 'human' : null);
  let text = promptText(a.prompt);
  if (kind === 'task-notification' || a.commandMode === 'task-notification' || /^\s*<task-notification>/.test(text)) return { kind: 'task', text };
  if (kind === 'peer') {
    // the prompt carries the host's wrapper; a record without one still names the sender and the body
    if (!/<(?:cross-session|agent)-message\b/i.test(text) && typeof a.origin.body === 'string') {
      const tag = a.origin.handback === true ? 'agent-message' : 'cross-session-message';
      text = `<${tag} from="${attrText(a.origin.from)}"${tag === 'cross-session-message' ? ` from-name="${attrText(a.origin.name ?? a.origin.from)}"` : ''}>\n${a.origin.body}\n</${tag}>`;
    }
    return { kind: 'peer', text, agent: a.origin.handback === true };
  }
  if (kind === 'human') return text.trim() ? { kind: 'human', text } : { kind: 'image', text: '' };
  return null;
}

type Relay = NonNullable<ReturnType<typeof relayOf>>;
type Asked = NonNullable<ReturnType<typeof toolAnswers>>;
/** A transcript entry as scanned: `midTurn` and `stage` are set when it is pushed. */
type Said =
  | { kind: 'relayed'; at: string | null; line: number; relay: Relay; midTurn?: boolean; words?: undefined; question?: undefined; questions?: undefined }
  | { kind: 'answer'; at: string | null; line: number; relay?: undefined; midTurn?: boolean; words?: string; question?: string[]; questions?: Asked }
  | { kind: 'request'; at: string | null; line: number; relay?: undefined; midTurn?: boolean; words: string; question?: undefined; questions?: undefined };
type Entry = Said & { midTurn: boolean; stage: string | null };
/** A tool call of the newest assistant message. */
type ToolCall = { name: string; id: unknown; input: unknown };
/** A noted transcript the entry was written for (or already had). */
type Recorded = Entry & { request: boolean; time: string | null; heading: string; written?: boolean };
/**
 * A noted transcript as notedTranscripts reads it from transcripts.json: a string `path`, and what noteTranscript and
 * markCaptured wrote beside it (`session`, `first`, `bytes`, `backfill`, `captured`), not checked.
 */
export type NotedTranscript = { path: string; [key: string]: unknown };

/**
 * What a transcript holds of the owner's words: `{ entries, skipped, lines }`. Each entry is `{ kind: 'relayed'|'answer'
 * |'request', at (ISO), line, stage, midTurn, relay?, words?, question?, questions? }` (`stage`: the session's stage
 * then, by its own tool calls; null when it set none; `midTurn`: delivered while the session was working, so no hook
 * saw it). A message delivered mid-turn is read like one that opens a turn: another session's message that quotes the
 * owner is a relay; the owner's own typed words answer the last question, or (the prompt hook never saw them) are a
 * request when they ask for something. `skipped` counts the messages left out by why: another session's notes that
 * quote no owner words (with who and when), subagents' messages, task notifications, compaction summaries, the
 * interview's answers (it files its own), the owner's mid-turn messages that hold only an image or no request, and how
 * many of the skipped arrived mid-turn.
 */
export function scanTranscript(file: string) {
  const entries: Entry[] = [];
  const skipped: { notes: Array<{ from: string; at: string | null; line: number; first: string; midTurn: boolean }>; agents: number; notifications: number; summaries: number; interview: number; unparsed: number; images: number; plain: Array<{ at: string | null; line: number; first: string }>; midTurn: number } = { notes: [], agents: 0, notifications: 0, summaries: 0, interview: 0, unparsed: 0, images: 0, plain: [], midTurn: 0 };
  let lines = 0;
  /** The newest assistant message: id → its text and tool names (one message spans several records). */
  let last: { id: unknown; text: string; tools: ToolCall[] } = { id: null, text: '', tools: [] };
  /** The session's stage by its own tool calls (null until one sets it). */
  let stage: string | null = null;
  const push = (e: Said) => {
    if (stage === 'interviewing') skipped.interview += 1;
    else entries.push({ midTurn: false, ...e, stage });
  };
  /** Another session's message (turn-opening or mid-turn): a relay when it quotes the owner, else skipped. */
  const peerText = (text: string, at: string | null, line: number, midTurn: boolean) => {
    const relay = relayOf(text);
    if (relay) {
      push({ kind: 'relayed', at, line, relay, midTurn });
      return true;
    }
    const peer = peerMessageOf(text);
    if (peer?.kind === 'agent') {
      skipped.agents += 1;
      skipped.midTurn += midTurn ? 1 : 0;
      return true;
    }
    if (peer) {
      skipped.notes.push({ from: peer.fromName ?? peer.from ?? 'another session', at, line, first: peer.body.split('\n').find((l) => l.trim()) ?? '', midTurn });
      skipped.midTurn += midTurn ? 1 : 0;
      return true;
    }
    return false;
  };
  const asked = () => last.tools.some((t) => QUESTION_TOOL_RE.test(t.name)) || questionLines(last.text).length > 0;
  eachLine(file, (line, n) => {
    lines += 1;
    if (line === null) {
      skipped.unparsed += 1;
      return;
    }
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"') && !line.includes('"queued_command"')) return;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      skipped.unparsed += 1;
      return;
    }
    if (rec?.isSidechain === true) return;
    if (rec?.type === 'attachment') {
      // a message delivered mid-turn (inside a system reminder): no hook saw it
      const mid = midTurnMessage(rec);
      if (!mid) return;
      const at = typeof rec.timestamp === 'string' ? rec.timestamp : typeof rec.attachment?.timestamp === 'string' ? rec.attachment.timestamp : null;
      if (mid.kind === 'task') {
        skipped.notifications += 1;
        skipped.midTurn += 1;
      } else if (mid.kind === 'image') {
        skipped.images += 1;
        skipped.midTurn += 1;
      } else if (mid.kind === 'peer') {
        if (mid.agent) {
          skipped.agents += 1;
          skipped.midTurn += 1;
        } else if (!peerText(mid.text, at, n + 1, true)) {
          skipped.notes.push({ from: 'another session', at, line: n + 1, first: mid.text.split('\n').find((l) => l.trim()) ?? '', midTurn: true });
          skipped.midTurn += 1;
        }
      } else {
        const words = ownWordsOf(mid.text);
        if (words && asked()) push({ kind: 'answer', at, line: n + 1, words, question: questionLines(last.text), midTurn: true });
        else if (words && isRequestPrompt(words)) push({ kind: 'request', at, line: n + 1, words, midTurn: true });
        else {
          skipped.plain.push({ at, line: n + 1, first: mid.text.split('\n').find((l) => l.trim()) ?? '' });
          skipped.midTurn += 1;
        }
      }
      return;
    }
    if (rec?.type === 'assistant') {
      const content = Array.isArray(rec.message?.content) ? rec.message.content : [];
      const id = rec.message?.id ?? rec.uuid ?? null;
      if (id !== last.id) last = { id, text: '', tools: [] };
      const text = textOf(content);
      if (text.trim()) last.text = last.text ? `${last.text}\n${text}` : text;
      for (const c of content) {
        if (c?.type !== 'tool_use' || typeof c.name !== 'string') continue;
        last.tools.push({ name: c.name, id: c.id, input: c.input });
        stage = stageOf(c) ?? stage;
      }
      return;
    }
    if (rec?.type !== 'user') return;
    // a compaction summary (Claude Code writes it as a plain user record) is the host's, never the owner's words
    if (rec.isCompactSummary === true || rec.isVisibleInTranscriptOnly === true) {
      skipped.summaries += 1;
      return;
    }
    // a message from another session or agent comes as a meta record (origin.kind peer); other meta records (a skill's
    // text, an image note) are nobody's words
    if (rec.isMeta === true && rec.origin?.kind !== 'peer') return;
    const at = typeof rec.timestamp === 'string' ? rec.timestamp : null;
    const content = rec.message?.content;
    const results = Array.isArray(content) ? content.filter((c) => c?.type === 'tool_result') : [];
    if (results.length) {
      // a question tool's result: { questions, answers } in toolUseResult (Claude Code)
      for (const r of results) {
        const call = last.tools.find((t) => t.id === r.tool_use_id);
        if (!call || !QUESTION_TOOL_RE.test(call.name)) continue;
        const qs = toolAnswers(call.name, call.input, rec.toolUseResult ?? r.content);
        if (qs) push({ kind: 'answer', at, line: n + 1, questions: qs });
      }
      last.tools = last.tools.filter((t) => !QUESTION_TOOL_RE.test(t.name));
      return;
    }
    const text = textOf(content);
    if (!text.trim()) return;
    if (rec.origin?.kind === 'task-notification' || /^\s*<task-notification>/.test(text)) {
      skipped.notifications += 1;
      return;
    }
    if (peerText(text, at, n + 1, false)) return;
    const words = ownWordsOf(text);
    if (words && asked()) push({ kind: 'answer', at, line: n + 1, words, question: questionLines(last.text) });
  });
  return { entries, skipped, lines };
}

const norm = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Is an entry an answer that also asks for a change (recorded as a request block that quotes the question)? */
export const isAnswerRequest = (e: Entry): e is Entry & { kind: 'answer'; words: string } => e.kind === 'answer' && !e.questions && typeof e.words === 'string' && asksForChange(e.words);
/** Is an entry recorded as a request block: an answer that asks for a change, or the owner's own request typed mid-turn? */
const isRequestEntry = (e: Entry): e is Entry & { kind: 'request' | 'answer'; words: string } => e.kind === 'request' || isAnswerRequest(e);

/**
 * Is an entry already in brief.md: a relay's message in any block; an answer's words to the same question, or the same
 * words in a request block (an older PixelRiver recorded a typed answer as a request)?
 */
function inBrief(entry: Entry, blocks: ReturnType<typeof briefBlocks>) {
  if (entry.kind === 'relayed') {
    const want = norm(entry.relay.body);
    return blocks.find((b) => b.texts.some((t) => norm(t) === want) || norm(b.texts.join('\n\n')) === want) ?? null;
  }
  if (typeof entry.words === 'string') {
    const want = norm(entry.words);
    const asRequest = blocks.find((b) => b.kind === 'request' && (b.texts.some((t) => norm(t) === want) || norm(b.texts.join('\n\n')) === want));
    if (asRequest) return asRequest;
  }
  const qs = entry.questions ?? [{ question: (entry.question ?? []).join(' '), answer: entry.words }];
  const key = norm(qs.map((q) => `${q.question}\n${q.answer}`).join('\n'));
  return blocks.find((b) => b.kind === 'answer' && norm(b.questions.map((q) => `${q.question}\n${q.answer}`).join('\n')) === key) ?? null;
}

/** The heading an entry gets at a time stamp. */
function headingFor(e: Entry, stamp: string) {
  if (e.kind === 'relayed') return `Relayed ${stamp} from ${e.relay.fromName ?? 'another session'}`;
  return isRequestEntry(e) ? `Request during the build ${stamp}${e.stage === 'done' ? ' (after done)' : ''}` : `Answer ${stamp}`;
}

/**
 * Backfill brief.md from a transcript: each entry not there yet is recorded at its own time (dry run: listed only).
 * @param root project root
 * @param file the transcript
 */
export function captureTranscript(root: string, file: string, { dryRun = false, env = process.env }: { dryRun?: boolean; env?: Record<string, string | undefined> } = {}): { found: number; write: Recorded[]; have: Recorded[]; skipped: ReturnType<typeof scanTranscript>['skipped']; lines: number } {
  const scan = scanTranscript(file);
  const write: Recorded[] = [];
  const have: Recorded[] = [];
  for (const e of scan.entries) {
    const blocks = briefBlocks(normalizeText(readBrief(root) ?? ''));
    const hit = inBrief(e, blocks);
    const when = e.at && Number.isFinite(Date.parse(e.at)) ? new Date(e.at) : new Date();
    const request = isRequestEntry(e);
    if (hit) {
      have.push({ ...e, request, heading: hit.heading, time: hit.time });
      continue;
    }
    // the same message twice in one transcript (a resend) is one entry
    if (write.some((w) => w.kind === e.kind && norm(w.relay?.body ?? w.words ?? JSON.stringify(w.questions)) === norm(e.relay?.body ?? e.words ?? JSON.stringify(e.questions)))) continue;
    if (dryRun) {
      write.push({ ...e, request, time: requestStamp(when), heading: headingFor(e, requestStamp(when)) });
      continue;
    }
    const rec = e.kind === 'relayed'
      ? recordRelay(root, { ...e.relay, now: when, by: 'pixelriver wiki capture', env })
      : request
        ? recordRequest(root, e.words, { now: when, stage: e.stage, question: e.question ?? null, by: 'pixelriver wiki capture', env })
        : recordAnswer(root, { questions: e.questions ?? null, words: e.words ?? null, question: e.question ?? null, now: when, by: 'pixelriver wiki capture', env });
    write.push({ ...e, request, time: rec.time, heading: rec.heading, written: rec.written });
  }
  return { found: scan.entries.length, write, have, skipped: scan.skipped, lines: scan.lines };
}

// ---------------------------------------------------------------------------------------- the transcripts the hook saw

/** The noted transcripts: `[{ path, session, first, bytes, backfill, captured }]`, oldest first; [] when none. */
export function notedTranscripts(root: string) {
  try {
    const data = JSON.parse(readFileSync(path.join(root, TRANSCRIPTS_FILE), 'utf8'));
    // a file writeNoted writes: the filter keeps the entries with a string path; nothing checks the other fields
    return Array.isArray(data?.transcripts) ? (data.transcripts as NotedTranscript[]).filter((t) => t && typeof t.path === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Write the list whole (a reader never sees half a file). A rename that a scanner or a reader blocks is retried; when it
 * still fails, the temporary file is removed and the error thrown.
 * @param [opts] `rename` (tests) replaces the retried rename
 */
export function writeNoted(root: string, list: object[], { rename = renameWithRetry }: { rename?: (from: string, to: string) => void } = {}) {
  const file = path.join(root, TRANSCRIPTS_FILE);
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ transcripts: list.slice(-TRANSCRIPTS_MAX) }, null, 2)}\n`);
  try {
    rename(tmp, file);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

/** Read, change and write the list under .pixelriver/locks/transcripts.lock, so two sessions' hooks never drop each other's entry. */
const editNoted = <T,>(root: string, fn: () => T) => withLock(path.join(root, LOCK_DIR, 'transcripts.lock'), fn, { timeoutMs: 300, orRun: true, what: TRANSCRIPTS_FILE });

/**
 * Note a hook payload's transcript (transcript_path) once, so `pixelriver wiki capture` finds it with no path: `{ added,
 * backfill }`, `backfill` when the transcript already held BACKFILL_MIN_BYTES or more the first time (turns from before
 * this PixelRiver noted it, whose owner words its hooks may not have kept). null without a transcript path. Small and fast:
 * one stat, one small read, a write only for a new transcript.
 * @param root project root
 * @param payload the hook payload
 */
export function noteTranscript(root: string, payload: any, { now = new Date() }: { now?: Date } = {}) {
  const file = typeof payload?.transcript_path === 'string' ? payload.transcript_path : null;
  if (!root || !file) return null;
  if (notedTranscripts(root).some((t) => t.path === file)) return { added: false, backfill: false };
  let bytes = 0;
  try {
    bytes = statSync(file).size;
  } catch {
    return null;
  }
  const backfill = bytes >= BACKFILL_MIN_BYTES;
  return editNoted(root, () => {
    const list = notedTranscripts(root);
    if (list.some((t) => t.path === file)) return { added: false, backfill: false };
    list.push({ path: file, session: typeof payload?.session_id === 'string' ? payload.session_id : null, first: now.toISOString(), bytes, backfill, captured: null });
    writeNoted(root, list);
    return { added: true, backfill };
  });
}

/** Mark transcripts as captured (by path), noting the ones not noted yet. */
export function markCaptured(root: string, files: Iterable<string>, { now = new Date() }: { now?: Date } = {}) {
  editNoted(root, () => {
    const list = notedTranscripts(root);
    for (const f of files) {
      const t = list.find((x) => x.path === f);
      if (t) t.captured = now.toISOString();
      else list.push({ path: f, session: null, first: now.toISOString(), bytes: null, backfill: false, captured: now.toISOString() });
    }
    writeNoted(root, list);
  });
}

/** The noted transcripts that still exist: what a capture with no --transcript reads. */
export function captureCandidates(root: string) {
  return notedTranscripts(root).filter((t) => existsSync(t.path));
}
