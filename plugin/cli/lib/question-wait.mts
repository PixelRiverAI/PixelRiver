// The questions an asynchronous question tool asked and the owner still owes an answer to: one small record per session
// in `.pixelriver/hooks/question-waits/`, kept apart from "the tool that runs now" (activity.mts). A blocking question
// tool (AskUserQuestion, request_user_input) needs none of this: its result is the answer. An asynchronous one (Codex
// request_user_input_async, owner-words.mts ASYNC_QUESTION_TOOL_RE) returns at once with an acknowledgement that the
// questions were shown, and the answers come later as an ordinary message, so "the call came back" says nothing about
// the answers.
//
// The states of a batch of questions (one call of the tool):
//   asked     its PreToolUse was seen and no result yet;
//   awaiting  its result was an acknowledgement (`accepted: true`): the answers are owed;
//   replied   the owner wrote a message since. Hooks cannot tell an answer from a side question, so no hook ever
//             calls a batch answered: the agent is told to read the message against the questions, and nothing is
//             recorded as an answer. This is where an answered batch is, as far as PixelRiver can know;
//   retired   no longer waited on: the result did not confirm that the questions were shown (`unconfirmed`: a refusal,
//             an error, a result this reader does not know; the agent is told to ask in plain text), the turn that
//             read the owner's reply ended (`read`), or the session started again (`session`). A new batch replaces
//             the record, which remembers the calls it replaced (`past`), so a late event of an older call opens
//             nothing again.
// What does not move a batch on: another tool's result, time (short of WAIT_HORIZON_MS, after which the record is a
// session long gone), anything the tool's own result holds (an option a card shows as selected is no choice), a
// host's own turn (a task notification, a slash command, another session's message, PixelRiver's own continuation
// text), a helper's events, and anything another session does (a record is read and written only under its own
// session id).
//
// The Stop hook (hooks/stop.mts) holds a turn's end while a batch is asked or awaiting, and the hold is bounded: once
// per batch (`heldAt`, recorded before the hold is given, so a record that cannot be written never holds twice), and
// under the Stop hook's own loop cap. It comes on a stop the host already continued too: on Codex every stop after any
// earlier continuation of the turn is one. The owner's first message ends the hold: from then on a turn's end is a
// reply to a person who is there, and a hold after a real answer would tell the agent the opposite of the truth.
// What rests on the host and is not verified (Codex's docs do not name the tool): that its hooks fire for this tool,
// and that the owner's answers reach UserPromptSubmit as a prompt. Where they do not, nothing is recorded and nothing
// holds, or a batch stays awaiting until the owner's next typed message (the one hold says "no message has reached
// PixelRiver", never "the owner has not answered").
// Pure decisions (nextWait, holdsStop, waitEventOf) and best-effort files: nothing here throws into a hook.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { payloadSession } from './build-lease.mts';
import { field, isRecord } from './guards.mts';
import { redactKeyShapes } from './key-shapes.mts';
import { count } from './output.mts';
import { ASYNC_QUESTION_TOOL_RE, asyncQuestionResult, stripHostNotes, typedWordsOf } from './owner-words.mts';
import { linkBelowScratch } from './paths.mts';
import { ensureScratch, writeJsonAtomic } from './services/ledger.mts';

/** Where the records are: one file per session, named by a hash of its id (an id may hold characters a file name may not). */
export const QUESTION_WAITS_DIR = path.join('.pixelriver', 'hooks', 'question-waits');
/** A batch asked longer ago than this is a session long gone: its record no longer reads. */
export const WAIT_HORIZON_MS = 24 * 3600_000;
/** How many replaced calls a record remembers. */
const PAST_CALLS = 8;
/** The longest question text a record keeps (the first question of the batch, for the owner's row). */
const QUESTION_KEPT = 300;
/**
 * How the Stop hook's hold starts. Codex and Copilot hand a held stop's reason back to the agent as a prompt, so the
 * lifecycle and the prompt hook know it by this: it is PixelRiver's text, never the owner's message.
 */
export const QUESTION_HOLD_LEAD = 'PixelRiver question wait:';
/**
 * PixelRiver's own stop reasons (stop.mts: the hands-off continuation, the hold to start a wait, the link line reason;
 * and the hold above), by how each starts: a host may feed one back as a prompt, also under a line of its own, and it
 * is not the owner's message. A reason starts the prompt or a line within its first OWN_TEXT_HEAD characters: a
 * message of the owner's that quotes one in the middle of a sentence is still theirs.
 */
const OWN_TEXT_RES: readonly RegExp[] = [/(?:^|\n)\s*PixelRiver hands-off build:/, /(?:^|\n)\s*PixelRiver question wait:/, /(?:^|\n)\s*PixelRiver: the owner has .{1,60} and nothing listens/, /(?:^|\n)\s*the owner has \d+ things? waiting: end your message with the link line/];
const OWN_TEXT_HEAD = 300;
/** Is a prompt one of PixelRiver's own stop reasons, handed back by the host? */
export const isOwnStopReason = (prompt: unknown): boolean => typeof prompt === 'string' && OWN_TEXT_RES.some((re) => re.test(prompt.slice(0, OWN_TEXT_HEAD)));

/**
 * How an agent waits for the owner's answers after an acknowledgement, once nothing else is left to do: said the same
 * way by the hold below and by the skills' reference (question-handoff.md). One bounded wait, then plain text. What is
 * known of Codex (one live run): a turn kept open with a sleep keeps the questions answerable, and the owner's message
 * arrives inside the running turn.
 */
export const WAIT_RULE = 'wait once, for at most five minutes, in sleeps of about a minute (your host\'s own wait or sleep tool, else one plain sleep command at a time, never a loop inside a command), and read what the owner sent after each. pixelriver turn wait does not hear an answer given in chat, and a tool that waits for helpers is not this wait. When the five minutes pass with no message from the owner, write the open questions once in plain text as your reply and end the turn: that is how a plain-text question waits';

export type WaitState = 'asked' | 'awaiting' | 'replied' | 'retired';
const WAIT_STATES: readonly WaitState[] = ['asked', 'awaiting', 'replied', 'retired'];
/** Why a batch was retired. */
export type RetiredWhy = 'unconfirmed' | 'read' | 'session';
const RETIRED_WHYS: readonly RetiredWhy[] = ['unconfirmed', 'read', 'session'];
/**
 * One batch of questions: `call` names the tool call (the host's id for it, else a hash of the turn and the
 * questions), `count` how many it asked (0: not told), `question` the first of them (one line), `heldAt` when the Stop
 * hook held a turn's end for it, `past` the calls of the batches this record replaced.
 */
export type QuestionWait = {
  v: 1; session: string; call: string; tool: string; count: number; state: WaitState; askedAt: string; at: string;
  question?: string; heldAt?: string; why?: RetiredWhy; past?: string[];
};
/** What a tool call of a batch says: its id, the tool, how many questions and the first of them. */
type Asked = { call: string; tool: string; count: number; question?: string };
/** What a hook event says about a session's questions. */
export type WaitEvent =
  | ({ kind: 'asked' } & Asked)
  | ({ kind: 'result'; outcome: 'acknowledged' | 'unconfirmed' } & Asked)
  | { kind: 'owner-message' }
  | { kind: 'held' }
  | { kind: 'turn-end' }
  | { kind: 'session-start' };

const isTime = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
const iso = (now: Date) => now.toISOString().replace(/\.\d{3}Z$/, 'Z');
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, QUESTION_KEPT);

/** Are a batch's answers still owed with no word from the owner since (asked or awaiting)? */
export const isOpen = (wait: QuestionWait | null | undefined): wait is QuestionWait & { state: 'asked' | 'awaiting' } => wait?.state === 'asked' || wait?.state === 'awaiting';

/** The prompt text of a UserPromptSubmit payload, or null. */
function promptOf(payload: Record<string, unknown>): string | null {
  for (const k of ['prompt', 'user_prompt', 'userPrompt']) {
    const v = payload[k];
    if (typeof v === 'string') return v;
  }
  return null;
}

/**
 * A message of the owner's: text they typed (owner-words.mts typedWordsOf), also behind a picture or pasted text they
 * attached, and not one of PixelRiver's own stop reasons handed back as a prompt. A host's turn (tagged text, an
 * interrupt marker, a slash command, another session's message) is none.
 */
export function isOwnerMessage(prompt: unknown): boolean {
  const text = stripHostNotes(prompt);
  if (isOwnStopReason(text)) return false;
  return /^\[(?:image:|pasted text)/i.test(text) || typedWordsOf(text) !== null;
}

/** A helper's event (its tool calls carry an agent id beside its lead's session id): never the lead's questions. */
const fromHelper = (payload: Record<string, unknown>) => typeof payload.agent_id === 'string' && payload.agent_id.trim() !== '';

/** The first question a tool's input asks, as one line, or undefined. */
function firstQuestion(input: Record<string, unknown>): string | undefined {
  const first: unknown = Array.isArray(input.questions) ? input.questions[0] : input.question;
  const text = typeof first === 'string' ? first : [field(first, 'question'), field(first, 'prompt'), field(first, 'text'), field(first, 'title')].find((v): v is string => typeof v === 'string' && v.trim() !== '');
  // kept in a file: anything shaped like a key is replaced first (what is shown also goes through activity.mts questionText)
  const kept = text ? oneLine(redactKeyShapes(text).text) : '';
  return kept || undefined;
}

/**
 * What a hook event says about the session's questions, or null for an event that says nothing: an asynchronous
 * question tool's PreToolUse (asked), its PostToolUse (the result as owner-words.mts asyncQuestionResult reads it) and
 * PostToolUseFailure (unconfirmed), a message of the owner's, and a session start that is no compaction. Every other
 * tool's events, a helper's events, a host's own turn and a Stop say nothing here (the Stop hook asks
 * holdQuestionStop, and the dispatcher reports a turn's end with endQuestionTurn).
 */
export function waitEventOf(event: string, payload: Record<string, unknown>): WaitEvent | null {
  if (fromHelper(payload)) return null;
  if (event === 'UserPromptSubmit') return isOwnerMessage(promptOf(payload)) ? { kind: 'owner-message' } : null;
  if (event === 'SessionStart') return payload.source === 'compact' ? null : { kind: 'session-start' };
  const tool = typeof payload.tool_name === 'string' ? payload.tool_name : '';
  if (!ASYNC_QUESTION_TOOL_RE.test(tool)) return null;
  const input = isRecord(payload.tool_input) ? payload.tool_input : {};
  const questions = input.questions;
  const question = firstQuestion(input);
  const id = [payload.tool_use_id, payload.toolUseId, payload.tool_call_id].find((v): v is string => typeof v === 'string' && v !== '');
  const asked: Asked = {
    // no id from the host: the same questions in the same turn are the same call
    call: id ? `id:${id}` : `q:${hash(`${typeof payload.turn_id === 'string' ? payload.turn_id : ''}\n${JSON.stringify(input)}`).slice(0, 24)}`,
    tool,
    count: Array.isArray(questions) ? Math.min(questions.length, 99) : typeof input.question === 'string' ? 1 : 0,
    ...(question ? { question } : {}),
  };
  if (event === 'PreToolUse') return { kind: 'asked', ...asked };
  if (event === 'PostToolUseFailure') return { kind: 'result', outcome: 'unconfirmed', ...asked };
  if (event !== 'PostToolUse') return null;
  return { kind: 'result', outcome: asyncQuestionResult(payload.tool_response ?? payload.tool_output ?? payload.toolResult), ...asked };
}

/**
 * The session's record after an event, or null when the event changes nothing. The rules, by event:
 * - asked: a new batch (it replaces the record of an older one and remembers that one's call); the same call again,
 *   or a call the record replaced, changes nothing.
 * - result, acknowledged: asked becomes awaiting; a call whose PreToolUse no hook saw starts awaiting; an
 *   acknowledgement of a call already awaiting, replied to or retired, or of a call the record replaced, changes
 *   nothing, so a repeated or late event never opens a wait again or gives back a hold already spent.
 * - result, unconfirmed: a batch of that call that is still asked is retired (one already acknowledged stays owed);
 *   with no record or a settled one it is kept as a retired batch (so its repeat is known); it never opens a wait,
 *   and leaves another call's open batch alone.
 * - owner-message: an open batch becomes replied.
 * - held: an open batch notes the hold (once).
 * - turn-end: a replied batch is retired (the turn that read the reply ended); an open one stays open, so the owner's
 *   later message is still read against it.
 * - session-start: an open or replied batch is retired.
 */
export function nextWait(prev: QuestionWait | null, ev: WaitEvent, { session, now }: { session: string; now: Date }): QuestionWait | null {
  const at = iso(now);
  const past = prev ? [...(prev.past ?? []), prev.call].slice(-PAST_CALLS) : [];
  const fresh = (state: WaitState, e: Asked): QuestionWait => ({
    v: 1, session, call: e.call, tool: e.tool, count: e.count, state, askedAt: at, at,
    ...(e.question ? { question: e.question } : {}), ...(past.length ? { past } : {}),
  });
  switch (ev.kind) {
    case 'asked':
      return prev?.call === ev.call || prev?.past?.includes(ev.call) ? null : fresh('asked', ev);
    case 'result': {
      if (prev?.past?.includes(ev.call)) return null;
      const same = prev !== null && prev.call === ev.call;
      if (ev.outcome === 'unconfirmed') {
        // an acknowledgement stands: a later result of the same call that reads as nothing does not take it back
        if (same) return prev.state === 'asked' ? { ...prev, state: 'retired', why: 'unconfirmed', at } : null;
        return isOpen(prev) ? null : { ...fresh('retired', ev), why: 'unconfirmed' };
      }
      if (!same) return fresh('awaiting', ev);
      return prev.state === 'asked' ? { ...prev, state: 'awaiting', at } : null;
    }
    case 'owner-message':
      return isOpen(prev) ? { ...prev, state: 'replied', at } : null;
    case 'held':
      return isOpen(prev) && !prev.heldAt ? { ...prev, heldAt: at, at } : null;
    case 'turn-end':
      return prev?.state === 'replied' ? { ...prev, state: 'retired', why: 'read', at } : null;
    case 'session-start':
      return prev && (isOpen(prev) || prev.state === 'replied') ? { ...prev, state: 'retired', why: 'session', at } : null;
    default:
      return null;
  }
}

/**
 * Does the Stop hook hold a turn's end for the session's questions: a batch asked or awaiting, not held before. One
 * hold per batch is the bound: the hold exists to catch a final reply sent right after the acknowledgement, the agent
 * told once has all a second hold could tell it, and on a host with no way to wait a second hold would loop. A stop
 * the host already continued is held too (the keep-going and listen holds are not): after any continuation of a turn
 * every later stop of it is one, and this hold cannot repeat.
 */
export function holdsStop(wait: QuestionWait | null): boolean {
  return isOpen(wait) && !wait.heldAt;
}

const fileFor = (root: string, session: string) => path.join(root, QUESTION_WAITS_DIR, `${hash(session).slice(0, 32)}.json`);

/** The record a file holds, when every field reads; null otherwise. */
function waitFrom(v: unknown): QuestionWait | null {
  if (!isRecord(v) || v.v !== 1 || typeof v.session !== 'string' || typeof v.call !== 'string' || typeof v.tool !== 'string') return null;
  const state = WAIT_STATES.find((s) => s === v.state);
  const tally = typeof v.count === 'number' && Number.isInteger(v.count) && v.count >= 0 ? v.count : null;
  if (!state || tally === null || !isTime(v.askedAt) || !isTime(v.at)) return null;
  const why = RETIRED_WHYS.find((w) => w === v.why);
  const past = Array.isArray(v.past) ? v.past.filter((c): c is string => typeof c === 'string').slice(-PAST_CALLS) : [];
  const question = typeof v.question === 'string' ? oneLine(v.question) : '';
  return {
    v: 1, session: v.session, call: v.call, tool: v.tool, count: tally, state, askedAt: v.askedAt, at: v.at,
    ...(question ? { question } : {}), ...(isTime(v.heldAt) ? { heldAt: v.heldAt } : {}), ...(why ? { why } : {}), ...(past.length ? { past } : {}),
  };
}

/**
 * The session's record (any state), or null: none, one of another session (never read across), one that does not
 * read, one below a link, or one asked more than WAIT_HORIZON_MS ago.
 */
export function readWait(root: string, session: string | null, now: Date = new Date()): QuestionWait | null {
  if (!session) return null;
  try {
    const file = fileFor(root, session);
    if (linkBelowScratch(file)) return null;
    const wait = waitFrom(JSON.parse(readFileSync(file, 'utf8')));
    if (!wait || wait.session !== session) return null;
    return now.getTime() - Date.parse(wait.askedAt) > WAIT_HORIZON_MS ? null : wait;
  } catch {
    return null;
  }
}

/** Write the session's record; false when it could not be written (a read-only folder, a linked one). */
function save(root: string, wait: QuestionWait): boolean {
  try {
    const file = fileFor(root, wait.session);
    if (linkBelowScratch(file)) return false;
    ensureScratch(root, { noLinks: true });
    writeJsonAtomic(file, wait);
    return true;
  } catch {
    return false;
  }
}

/** "your 3 questions", "your question", "your questions" (a count the tool's input did not give). */
const yours = (wait: { count: number }) => (wait.count > 0 ? `your ${count(wait.count, 'question')}` : 'your questions');
const were = (wait: { count: number }) => (wait.count === 1 ? 'was' : 'were');

/** What the agent is told when the tool's result is an acknowledgement. */
export function acknowledgedContext(wait: { tool: string; count: number }): string {
  return `PixelRiver: ${wait.tool} only confirmed that ${yours(wait)} ${were(wait)} shown. That result is not the owner's answer, and no option counts as chosen: the answers come later, as a message from the owner. Until then do only work that needs none of them, and do not end the turn with a final reply that leaves them unasked (pixelriver guide question-handoff).`;
}

/** What the agent is told when the tool's result does not say the questions were shown. */
export function unconfirmedContext(wait: { tool: string; count: number }): string {
  return `PixelRiver: ${wait.tool} did not confirm that ${yours(wait)} ${were(wait)} shown: its result is no acknowledgement (a refusal, an error, or a result PixelRiver does not know). Read it. Nothing in it is the owner's answer. Unless it plainly says the questions are on the owner's screen, write them once in plain text as your reply and end the turn: that is how a plain-text question waits (pixelriver guide question-handoff).`;
}

/** What the agent is told with the owner's first message after the questions. */
export function replyContext(wait: { tool: string; count: number }): string {
  return `PixelRiver: ${yours(wait)} (${wait.tool}) had no answer on record when this message came. Read the message against them: what it answers is settled ("you decide" hands you that choice, as your choice, not theirs), what it does not answer is not answered by it, a cancel, a "later" or a new task retires them, and a question of the owner's own is answered first with yours kept open. An option the card showed as selected is not a choice (pixelriver guide question-handoff).`;
}

/**
 * The reason the Stop hook holds a turn's end with (it starts with QUESTION_HOLD_LEAD). It says only what the hooks
 * saw: the acknowledgement (or, for a batch still `asked`, no result at all) and no message from the owner since.
 */
export function holdReason(wait: { tool: string; count: number; state?: WaitState }): string {
  const saw = wait.state === 'asked'
    ? `${wait.tool} asked ${yours(wait)}, and PixelRiver saw no result of that call`
    : `${wait.tool} only confirmed that ${yours(wait)} ${were(wait)} shown`;
  return `${QUESTION_HOLD_LEAD} ${saw}, and no message from the owner has reached PixelRiver since: a final reply now may end the turn before they could answer. A shown default, the time that passed and this message are no answer. If the owner has answered you since, carry on with their answers. If your reply already was the open questions in plain text (after the wait below, or because the call failed), it stands: end the turn again and write nothing twice. If the call failed and you have not asked in plain text yet, do that and end the turn. Otherwise do the work that needs none of the answers, then ${WAIT_RULE}. Do not ask them with the tool again. This hold comes once for these questions.`;
}

/**
 * Keep the session's questions after a hook event (the dispatcher calls it before anything reads the activity):
 * `context` for the agent when a result was an acknowledgement or confirmed nothing (said whether or not the record
 * could be written, and for a session with no id; a PostToolUseFailure only records, since hosts print nothing for
 * that event) and when the owner's first message since arrives; `reply` marks that
 * message, so the prompt hook records it as a reply made while questions were open, never as an answer or a request by
 * itself. Null when the event says nothing or the record could not be written. Never throws.
 */
export function noteQuestionWait(root: string, { event, payload, now = new Date() }: { event: string; payload: Record<string, unknown>; now?: Date }): { context?: string; reply?: { tool: string; count: number } } | null {
  try {
    const ev = waitEventOf(event, payload);
    if (!ev) return null;
    const session = payloadSession(payload);
    const said = ev.kind !== 'result' ? null : ev.outcome === 'acknowledged' ? acknowledgedContext(ev) : unconfirmedContext(ev);
    if (!session) return said ? { context: said } : null;
    const prev = readWait(root, session, now);
    const next = nextWait(prev, ev, { session, now });
    if (ev.kind === 'result') {
      if (next) save(root, next);
      // the same result again, or a late one of a call the record replaced or settled: said once
      const repeat = prev !== null && (prev.past?.includes(ev.call) === true || (prev.call === ev.call && prev.state !== 'asked'));
      return repeat || !said ? null : { context: said };
    }
    if (!next || !save(root, next)) return null;
    if (ev.kind === 'owner-message') return { context: replyContext(next), reply: { tool: next.tool, count: next.count } };
    return {};
  } catch {
    return null;
  }
}

/** A turn of the session ended (a Stop no hook held): a batch the owner replied to is retired. Never throws. */
export function endQuestionTurn(root: string, payload: Record<string, unknown>, now: Date = new Date()): void {
  try {
    const session = fromHelper(payload) ? null : payloadSession(payload);
    if (!session) return;
    const next = nextWait(readWait(root, session, now), { kind: 'turn-end' }, { session, now });
    if (next) save(root, next);
  } catch {
    // best effort
  }
}

/**
 * The reason to hold this Stop for the session's questions, or null (holdsStop). The hold is recorded before it is
 * given: a record that cannot be written gives no hold, so the same batch never holds twice. `unless` is asked only
 * when a hold is due (the Stop hook's "nobody is at the chat", which reads the transcript, and its loop cap): true
 * gives no hold and spends none. Never throws.
 */
export function holdQuestionStop(root: string, payload: Record<string, unknown>, { now = new Date(), unless }: { now?: Date; unless?: () => boolean } = {}): string | null {
  try {
    const session = fromHelper(payload) ? null : payloadSession(payload);
    if (!session) return null;
    const wait = readWait(root, session, now);
    if (!holdsStop(wait) || !wait || unless?.()) return null;
    const held = nextWait(wait, { kind: 'held' }, { session, now });
    if (!held || !save(root, held)) return null;
    return holdReason(wait);
  } catch {
    return null;
  }
}

/**
 * The session's questions the owner still owes an answer to, for the activity record: the tool, since when and the
 * first question asked; else null.
 */
export function owedAnswer(root: string, payload: Record<string, unknown>, now: Date = new Date()): { tool: string; since: string; question?: string } | null {
  const wait = readWait(root, payloadSession(payload), now);
  return isOpen(wait) ? { tool: wait.tool, since: wait.askedAt, ...(wait.question ? { question: wait.question } : {}) } : null;
}
