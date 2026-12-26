// The owner's words kept: the relay and answer handler the UserPromptSubmit hook calls (prompt-submit.mts) and
// the question-tool handler the PostToolUse hook calls (post-tool.mts). At stage building, finishing or done:
//   - a message from another session that quotes the owner (a cross-session message, or the first prompt of a session
//     another session started) is recorded under "Relayed <time> from <name>" in pixelriver/sources/brief.md, the owner's
//     quoted words listed apart, the whole message word for word;
//   - a prompt that answers the question the last assistant message asked ("Yes, upgrade", "3D kit backdrop") is
//     recorded under "Answer <time>" with the question; one that also asks for a change ("no, and make the falls
//     wider") is handed back to prompt-submit.mts, which records it as a request block quoting the question;
//   - the answers of a question tool (AskUserQuestion, request_user_input) are recorded under "Answer <time>" with each
//     question and its options. PostToolUse reaches this only when the hook file's PostToolUse matcher names the question
//     tools; without that entry it never runs. An asynchronous question tool's result holds no answer and records
//     nothing, and the owner's first message after its questions (question-wait.mts: it may answer all, some or none of
//     them) is recorded under "Reply while questions were open <time>": neither an answer nor a request, which the
//     agent reads and files.
// Each tells the agent the exact `pixelriver wiki decision` command that files it. Detection goes by the host's wrappers and
// by quotation marks next to a mention of the owner (owner-words.mts), never by the relaying session's phrasing.
// Never throws: a hook never breaks a session.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isQuestionToolName, ownWordsOf, peerMessageOf, questionLines, relayOf, stripHostNotes, toolAnswers, typedWordsOf } from '../owner-words.mts';
import { recordAnswer, recordRelay, recordReply } from '../wiki-decision.mts';
import { asksForChange } from '../wiki-request.mts';
import { askedQuestion, hookStage, lastAssistant } from './stop.mts';
import { count } from '../output.mts';
import { field } from '../guards.mts';

/** The stages at which the owner's words are recorded (the interview files its own answers). */
export const OWNER_WORDS_STAGES = Object.freeze(['building', 'finishing', 'done']);
/** The most characters of context this handler adds. */
const CONTEXT_MAX = 2000;

const clip = (s: unknown, n: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const cap = (text: string) => (text.length <= CONTEXT_MAX ? text : `${text.slice(0, CONTEXT_MAX - 1)}…`);

/**
 * The filing lines for a recorded block: `lead` opens the decision line, `source` (a message with several owner words:
 * each decision cites the words it rests on) adds --source, `change` (the words that ask for a change) the request line.
 */
function fileLines(time: string, { lead, q = false, source = false, change = null }: { lead?: string; q?: boolean; source?: boolean; change?: string | null } = {}) {
  const at = `--at "${time}"`;
  return [
    `${lead}: pixelriver wiki decision "<what was decided>" --why "<why>" ${at}${q ? ' --q <n>' : ''}${source ? ' --source "<the owner\'s words it decides, word for word>"' : ''} [--changes <page>]${q ? ' (the options not picked become its Alternatives)' : ''}; when it decides nothing: pixelriver wiki decision ${at} --na "<why>". pixelriver wiki unfiled lists what is still unfiled.`,
    ...(change ? [`${change}: pixelriver wiki request ${at} --task "<task> — accept: <in-game observable>" plans it.`] : []),
  ];
}

/**
 * The line for an answer that also asks for a change, recorded as a request block that quotes the question: the
 * decision it carries is filed apart from the plan.
 */
export function answeredRequestLine(time: string, asked: string[] | null | undefined) {
  return `It also answers your question${asked?.length ? ` ("${clip(asked.at(-1), 140)}")` : ''}: when the answer decides something, file that too: pixelriver wiki decision "<what was decided>" --why "<why>" --at "${time}" (a decision page does not plan the change; pixelriver wiki request does).`;
}

/**
 * The UserPromptSubmit branch for the owner's words.
 * @returns null: not the owner's words (the request path goes
 *   on); skip: another session's or agent's message that quotes no owner words (nobody's request: nothing is
 *   recorded); answer-request: an answer that also asks for a change (wiki-request.mts asksForChange), recorded by the
 *   caller as a request block that quotes the question; else what was recorded and the context lines (`reply`: the
 *   owner's first message since an asynchronous question tool's questions, which the dispatcher marks with
 *   `questionReply`: recorded as a reply made while questions were open, never as an answer or a request)
 */
export function ownerWordsOnPrompt(ctx: {
    root: string | null; project: Record<string, any> | null; payload: any; prompt: string | null; now?: Date;
    stages?: readonly string[]; questionReply?: { tool: string; count: number };
  }): null | { skip: true } | { kind: 'relayed' | 'answer' | 'reply'; time: string | null; context: string } |
{ kind: 'answer-request'; words: string | null; question: string[] } {
  try {
    const { root, project, payload, prompt, now = new Date(), stages = OWNER_WORDS_STAGES } = ctx ?? {};
    if (!root || !project || typeof prompt !== 'string') return null;
    const relay = relayOf(prompt);
    const peer = relay ?? peerMessageOf(prompt);
    // another session's message, a started session's first prompt or a subagent's note with no owner words in it:
    // the relaying session's own words, never the owner's request
    if (peer && !relay) return { skip: true };
    // the owner's first message since an asynchronous question tool's questions (the dispatcher marks it): it may
    // answer all, some or none of them, so it is recorded as what it is, a reply made while questions were open (a
    // question of the owner's own too), never as the answer to a question and never as a request to plan
    const reply = relay ? null : ctx?.questionReply ?? null;
    if (reply) {
      const said = typedWordsOf(prompt) ?? stripHostNotes(prompt);
      if (!said || !stages.includes(hookStage(root, project))) return null;
      const rec = recordReply(root, { words: said, tool: reply.tool, count: reply.count, now, by: 'the PixelRiver prompt hook' });
      const at = `--at "${rec.time ?? rec.heading}"`;
      return {
        kind: 'reply',
        time: rec.time,
        context: cap(`PixelRiver: this message is ${rec.written ? 'now recorded' : 'already recorded'} word for word in pixelriver/sources/brief.md ("${rec.heading}")${rec.redacted ? `, ${count(rec.redacted, 'value')} that looked like a key replaced` : ''}, as a reply made while your questions were open: not as an answer, and not as a request. What it decides, file: pixelriver wiki decision "<what was decided>" --why "<why>" ${at} [--source "<their words it decides>"]. A change it asks for: pixelriver wiki request "<their words>" --task "<task> — accept: <in-game observable>".`),
      };
    }
    const words = relay ? null : ownWordsOf(prompt);
    if (!relay && !words) return null;
    if (!relay && !askedQuestion(payload)) return null;
    if (!stages.includes(hookStage(root, project))) return relay ? { skip: true } : null;
    if (relay) {
      const rec = recordRelay(root, { ...relay, now, by: 'the PixelRiver prompt hook' });
      const first = `"${clip(relay.ownerWords[0], 120)}"${relay.ownerWords.length > 1 ? ` and ${relay.ownerWords.length - 1} more` : ''}`;
      return {
        kind: 'relayed',
        time: rec.time,
        context: cap([
          `PixelRiver: this message from ${relay.fromName ?? 'another session'} relays the owner's words (${first}): ${rec.written ? 'now recorded' : 'already recorded'} word for word in pixelriver/sources/brief.md ("${rec.heading}")${rec.redacted ? `, ${count(rec.redacted, 'value')} that looked like a key replaced` : ''}.`,
          ...fileLines(rec.time ?? rec.heading, { lead: 'File each decision it carries', source: relay.ownerWords.length > 1, change: 'A change it asks for' }),
        ].join('\n')),
      };
    }
    const asked = questionLines(lastAssistant(payload)?.text ?? '');
    // an answer that also asks for a change takes the request path (request-unplanned, the after-done milestone)
    if (asksForChange(words)) return { kind: 'answer-request', words, question: asked };
    const rec = recordAnswer(root, { words, question: asked, now, by: 'the PixelRiver prompt hook' });
    return {
      kind: 'answer',
      time: rec.time,
      context: cap([
        `PixelRiver: this answers your question${asked.length ? ` ("${clip(asked.at(-1), 140)}")` : ''}: ${rec.written ? 'now recorded' : 'already recorded'} word for word in pixelriver/sources/brief.md ("${rec.heading}").`,
        ...fileLines(rec.time ?? rec.heading, { lead: 'If it decides something, file it' }),
      ].join('\n')),
    };
  } catch {
    return null;
  }
}

/**
 * The PostToolUse branch for a question tool: its answers recorded under "Answer <time>". null for any other tool, at
 * another stage, or when the result holds no answer.
 */
export function ownerWordsOnQuestionTool(ctx: { root: string | null; project?: Record<string, any> | null; payload: any; now?: Date | number; stages?: readonly string[] }): null | { context: string } {
  try {
    const { root, project = null, payload, stages = OWNER_WORDS_STAGES } = ctx ?? {};
    const now = ctx?.now instanceof Date ? ctx.now : typeof ctx?.now === 'number' ? new Date(ctx.now) : new Date();
    if (!root || !isQuestionToolName(payload?.tool_name)) return null;
    if (!stages.includes(hookStage(root, project ?? readProjectSafe(root)))) return null;
    const qs = toolAnswers(payload.tool_name, payload.tool_input, payload.tool_response ?? payload.tool_output ?? payload.toolResult);
    if (!qs) return null;
    const rec = recordAnswer(root, { questions: qs, now, by: 'the PixelRiver question hook' });
    return {
      context: cap([
        `PixelRiver: the owner's answers are ${rec.written ? 'now recorded' : 'already recorded'} word for word in pixelriver/sources/brief.md ("${rec.heading}", ${qs.length} question${qs.length === 1 ? '' : 's'}).`,
        ...fileLines(rec.time ?? rec.heading, { lead: 'File each answer that decides something', q: qs.length > 1 }),
      ].join('\n')),
    };
  } catch {
    return null;
  }
}

/** Is this PostToolUse a question tool's (the branch post-tool.mts hands over before its file-owner work)? */
export const isQuestionTool = (payload: unknown) => isQuestionToolName(field(payload, 'tool_name'));

function readProjectSafe(root: string) {
  try {
    return JSON.parse(readFileSync(path.join(root, 'pixelriver', 'project.json'), 'utf8'));
  } catch {
    return null;
  }
}
