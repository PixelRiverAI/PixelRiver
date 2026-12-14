// The owner's words in what reaches a session, found without relying on how anyone phrases them:
//   - a message from another session (the host's <cross-session-message> wrapper, or the first prompt of a session
//     another session started, "Background (from the session that started this one):") that quotes the owner: the
//     quoted spans that follow a mention of the owner or the user are their words, the rest is the relaying session's;
//   - the answers a question tool returns (Claude Code AskUserQuestion: { questions, answers }; Codex
//     request_user_input, read tolerantly); never the result of an asynchronous one (Codex request_user_input_async:
//     it says the questions were shown, and the answers come later as a message);
//   - a plain prompt that answers the question the last assistant message asked (hooks/stop.mts askedQuestion).
// Pure functions: no files, no network. hooks/owner-words.mts records what they find in pixelriver/sources/brief.md and
// `pixelriver wiki capture` runs them over a transcript.
import { field, isRecord } from './guards.mts';

/** Host notes that lead a prompt and are nobody's words: `<system-reminder>…</system-reminder>`. */
const LEAD_NOTE_RE = /^\s*<(system-reminder)\b[^>]*>[\s\S]*?<\/\1>\s*/i;
/** The line a host puts before a message from another session (Claude Code's desktop app). */
const PEER_LEAD_RE = /^another (?:claude |agent )?session sent (?:you )?a message:\s*/i;
const CROSS_RE = /^<cross-session-message\b([^>]*)>\s*([\s\S]*?)\s*(?:<\/cross-session-message>|$)/i;
/** Every cross-session element of a prompt (the host merges queued messages into one prompt, one element each). */
const CROSS_ALL_RE = /<cross-session-message\b([^>]*)>\s*([\s\S]*?)\s*(?:<\/cross-session-message>|$)/gi;
const AGENT_RE = /^<agent-message\b([^>]*)>/i;
/** The first prompt of a session another session started (the host's start_session framing). */
const STARTED_RE = /^background \(from the session that started (?:this one|it)\):/i;
/** Tagged text a host sends as a turn of its own: a task notification, a command's output, a hand-back. */
const TAGGED_RE = /^<[a-z][\w-]*(?:\s[^>]*)?>/i;
/** Host markers that are no one's words. */
const HOST_MARKER_RE = /^\[(?:request interrupted|image:|pasted text)/i;
/** A slash command (it runs a command; PixelRiver's front door "/pixelriver:pixelriver <words>" is the owner's words). */
const SLASH_RE = /^\/[\w:.-]+(?=\s|$)/;
const FRONT_DOOR_RE = /^\/pixelriver(?::pixelriver)?(?=\s|$)/i;

/** A mention of the owner or the user (not "user interface", "user-facing", "user story", …). */
const OWNER_REF_RE = /\b(?:owner|user)(?:'s|’s|s)?\b(?![-\s](?:interfaces?|facing|inputs?|stor(?:y|ies)|flows?|data|agents?|settings?|names?|ids?|folders?|accounts?|profiles?)\b)/gi;
/** "In their words", "his own words": a pronoun that stands for the owner once the paragraph has named them. */
const PRONOUN_WORDS_RE = /\b(?:their|his|her)\s+(?:own\s+)?words\b/gi;
/** A double-quoted span: straight or curly quotes, no blank line inside. */
const QUOTE_RE = /"([^"]{1,1500})"|“([^”]{1,1500})”/g;
/** A sentence ends between a mention and a quote (also inside a closing quote: "yes." Then): the quote is not what the mention introduces. */
const SENTENCE_END_RE = /[.!?;]["”')\]]*\s+\S/;
/** What joins a second quote to the owner's quote before it: "…" And: "…", "…" and "…", "…"; also "…". */
const CONNECTIVE_RE = /^\s*[,;.]?\s*(?:and|also|plus|then)\s*:?\s*$/i;
/**
 * Other people that "their words" may stand for once named after the owner (not "the player": in a game that is the
 * player character).
 */
const OTHER_PEOPLE_RE = /\b(?:play-?testers?|testers?|reviewers?|critics?|judges?|friends?|fans?|community|teammates?|colleagues?|someone|everyone|others)\b/i;

/** The question tools whose result is the answer (Claude Code, Codex, Copilot spellings): the call waits for the owner. */
export const QUESTION_TOOL_RE = /^(?:AskUserQuestion|request_user_input|ask_user|askQuestion)$/i;
/**
 * The asynchronous question tools (Codex request_user_input_async, the function name its hooks match): the
 * call returns at once with an acknowledgement that the questions were shown, and the answers come later as a message
 * of the owner. Kept apart from QUESTION_TOOL_RE on purpose: a turn that ends on one has no answer yet
 * (question-wait.mts keeps what is owed), and no reader of a transcript takes the next prompt for its answer.
 */
export const ASYNC_QUESTION_TOOL_RE = /^request_user_input_async$/i;
/** Any question tool, blocking or asynchronous: the owner is shown a question card. */
export const isQuestionToolName = (name: unknown): boolean => typeof name === 'string' && (QUESTION_TOOL_RE.test(name) || ASYNC_QUESTION_TOOL_RE.test(name));

const oneSpace = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').trim();

/** The prompt with leading host notes (`<system-reminder>` blocks) taken off and line endings made LF. */
export function stripHostNotes(text: unknown): string {
  let t = String(text ?? '').replace(/\r\n?/g, '\n');
  for (let i = 0; i < 8; i++) {
    const m = LEAD_NOTE_RE.exec(t);
    if (!m) break;
    t = t.slice(m[0].length);
  }
  return t.trim();
}

const attr = (attrs: string | null | undefined, name: string): string | null => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs ?? '')?.[1] ?? null;

/**
 * A message from another session or agent, by the host's own wrapper: `{ kind, from, fromName, body }` with kind
 * `cross-session` (another session's message), `started-by` (the first prompt of a session another one started; its
 * body is the whole prompt) or `agent` (a subagent's hand-back or note: never a relay), else null. When the host merged
 * several queued cross-session messages into one prompt, `messages` lists each `{ from, fromName, body }` and `body`
 * holds them all, a blank line apart.
 */
export function peerMessageOf(prompt: unknown) {
  const t = stripHostNotes(prompt).replace(PEER_LEAD_RE, '');
  const c = CROSS_RE.exec(t);
  if (c) {
    const messages = [...t.matchAll(CROSS_ALL_RE)].map((m) => ({ from: attr(m[1], 'from'), fromName: attr(m[1], 'from-name') ?? attr(m[1], 'from'), body: m[2].trim() }));
    const first = messages[0];
    const names = [...new Set(messages.map((m) => m.fromName).filter(Boolean))];
    return {
      kind: 'cross-session',
      from: first.from,
      fromName: names.length > 1 ? names.join(' and ') : first.fromName,
      body: messages.map((m) => m.body).join('\n\n'),
      ...(messages.length > 1 ? { messages } : {}),
    };
  }
  const a = AGENT_RE.exec(t);
  if (a) return { kind: 'agent', from: attr(a[1], 'from'), fromName: attr(a[1], 'from'), body: t };
  if (STARTED_RE.test(t)) return { kind: 'started-by', from: null, fromName: 'the session that started this one', body: t };
  return null;
}

/** A <placeholder> in a command template ("<task>", "<the user's words>"). */
const PLACEHOLDER_RE = /<[a-z][\w' -]{0,40}>/gi;
/** Command syntax beside a placeholder: a flag, a pixelriver command, an "accept:" clause. */
const COMMAND_SYNTAX_RE = /(?:^|\s)--[a-z]|\bpixelriver\s|\baccept:/i;

/**
 * A command template rather than someone's words: placeholders beside command syntax ("<task> — accept:
 * <observable>"), or several placeholders one of which is spelled out in words ("<the user's words>"). A single token
 * in angle brackets in plain words ("TypeError at <anonymous>:1:5", "the <canvas> goes black") is still words.
 */
function isTemplate(t: string): boolean {
  const ph = t.match(PLACEHOLDER_RE) ?? [];
  if (!ph.length) return false;
  return COMMAND_SYNTAX_RE.test(t) || (ph.length >= 2 && ph.some((p) => /\s/.test(p)));
}

/** A quoted span that is a path, a command, a placeholder or code rather than someone's words. */
function notWords(q: string): boolean {
  const t = q.trim();
  if (!/[\p{L}]/u.test(t)) return true;
  if (/^<[^>]*>$/.test(t) || /^[\w./\\:@-]+\.[a-z0-9]{1,6}$/i.test(t)) return true;
  if (isTemplate(t)) return true;
  if (/^(?:pixelriver|npm|node|git|npx)\s/.test(t)) return true;
  return /\n\s*\n/.test(q);
}

/**
 * The owner's words a message quotes: each double-quoted span introduced by a mention of the owner or the user. A
 * quote counts when, on its own line, the nearest mention before it is in the same sentence ("The owner approved this
 * plan: "Yes, tell it"") or a mention follows it closely ("…", the owner said), or when it sits under a lead-in line
 * that names the owner and ends with a colon ("The owner's decisions, quoted:" then a list), in the same paragraph or
 * the next. "In their words" (his, her) counts as a mention once the paragraph has named the owner ("The owner's next bug, as
 * high a priority as the other three. In their words: "LOADING SUCKS SUCKS""), unless other people (playtesters,
 * reviewers…) are named in between. A quote joined to a taken one by a connective ("…" And: "…", on the same line or
 * opening the next) is taken too. Exact text, in order, without repeats.
 */
export function ownerQuotes(body: unknown): string[] {
  const paras = String(body ?? '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/);
  const out: string[] = [];
  const seen = new Set();
  /** @returns whether the quote is someone's words (taken now or before) */
  const take = (q: string): boolean => {
    if (notWords(q)) return false;
    const key = oneSpace(q).toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(q.trim());
    }
    return true;
  };
  let carried = false;
  for (const para of paras) {
    const lines = para.split('\n');
    let leadIn: boolean = carried;
    // the text since the paragraph last named the owner (null: not named yet), for "their words"
    let sinceOwner = carried ? '' : null;
    // the last line ended on a quote that was taken: a next line that opens with "And:" continues it
    let lineChained = false;
    for (const line of lines) {
      const own = [...line.matchAll(OWNER_REF_RE)].map((m) => ({ at: m.index, end: m.index + m[0].length }));
      // "their words" after the owner was named in this paragraph (earlier on this line or on a line before), with no
      // other people named in between ("the playtesters disagreed; in their words") (never one inside a quote or a
      // code span: "<their words>" is a placeholder)
      const spans = [...line.matchAll(/"[^"]*"|“[^”]*”|`[^`]*`/g)].map((m) => [m.index, m.index + m[0].length]);
      const pronouns = [...line.matchAll(PRONOUN_WORDS_RE)]
        .map((m) => ({ at: m.index, end: m.index + m[0].length }))
        .filter((p) => {
          if (spans.some(([a, b]) => p.at > a && p.at < b)) return false;
          const lastOwn = own.filter((r) => r.end <= p.at).at(-1);
          const between = lastOwn ? line.slice(lastOwn.end, p.at) : sinceOwner === null ? null : `${sinceOwner}\n${line.slice(0, p.at)}`;
          return between !== null && !OTHER_PEOPLE_RE.test(between.replace(/"[^"]*"|“[^”]*”/g, ' '));
        });
      const refs = [...own, ...pronouns].sort((a, b) => a.at - b.at);
      sinceOwner = own.length ? line.slice(own.at(-1)!.end) : sinceOwner === null ? null : `${sinceOwner}\n${line}`;
      // the end of the last quote taken on this line, while a connective ("And:", "and", "also") may carry it on
      let chainEnd = -1;
      for (const m of line.matchAll(QUOTE_RE)) {
        const q = m[1] ?? m[2];
        const start = m.index;
        const before = refs.filter((r) => r.end <= start).at(-1);
        const after = refs.find((r) => r.at >= start + m[0].length && r.at - (start + m[0].length) <= 40);
        const sameSentence = before && !SENTENCE_END_RE.test(line.slice(before.end, start));
        const chained = chainEnd >= 0 ? CONNECTIVE_RE.test(line.slice(chainEnd, start)) : lineChained && CONNECTIVE_RE.test(line.slice(0, start));
        chainEnd = (sameSentence || after || leadIn || chained) && take(q) ? start + m[0].length : -1;
      }
      lineChained = chainEnd >= 0 && /^[\s.,;:!?)\]]*$/.test(line.slice(chainEnd));
      if (refs.length && /:\s*$/.test(line.trim())) leadIn = true;
    }
    carried = leadIn && /:\s*$/.test(para.trim());
  }
  return out;
}

/**
 * A message from another session that quotes the owner: `{ kind, from, fromName, body, ownerWords }`, else null (a
 * subagent's hand-back, or a session's own note that quotes no owner words).
 */
export function relayOf(prompt: unknown) {
  const peer = peerMessageOf(prompt);
  if (!peer || peer.kind === 'agent') return null;
  // merged messages: each is read on its own (a lead-in line of one never carries into the next)
  const seen = new Set();
  const ownerWords = (peer.messages ? peer.messages.flatMap((m) => ownerQuotes(m.body)) : ownerQuotes(peer.body)).filter((w) => {
    const key = oneSpace(w).toLowerCase();
    return seen.has(key) ? false : (seen.add(key), true);
  });
  return ownerWords.length ? { ...peer, ownerWords } : null;
}

/**
 * Could this prompt be the owner's own answer: text they typed, not a host turn (tagged text, a host marker, a
 * message from another session) and not a slash command (PixelRiver's front door with words is fine). A prompt that is
 * itself a question ("which one is the 3D one?") is no answer.
 */
export function ownWordsOf(prompt: unknown) {
  const t = typedWordsOf(prompt);
  return !t || /\?\s*$/.test(t) ? null : t;
}

/**
 * The text the owner typed, whatever it says (a question of their own too), or null: not a host turn (tagged text, a
 * host marker, a message from another session) and not a slash command (PixelRiver's front door with words is fine).
 */
export function typedWordsOf(prompt: unknown): string | null {
  let t = stripHostNotes(prompt);
  if (!t || TAGGED_RE.test(t) || HOST_MARKER_RE.test(t) || peerMessageOf(t)) return null;
  if (FRONT_DOOR_RE.test(t)) t = t.replace(FRONT_DOOR_RE, '').trim();
  else if (SLASH_RE.test(t)) return null;
  return t || null;
}

/** The question lines of an assistant message: its last lines that end with "?" (at most 2, near its end). */
export function questionLines(text: unknown): string[] {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
  const tail = lines.slice(-4).filter((l) => l.replace(/[*_`)"'\]\s]+$/, '').endsWith('?'));
  return tail.slice(-2).map((l) => (l.length > 300 ? `${l.slice(0, 299)}…` : l));
}

// each cast follows the typeof test of the same read
const labelOf = (o: unknown) => (typeof o === 'string' ? o : typeof field(o, 'label') === 'string' ? (field(o, 'label') as string) : typeof field(o, 'value') === 'string' ? (field(o, 'value') as string) : null);
const textOfAnswer = (a: unknown): string | null => {
  if (typeof a === 'string') return a;
  if (Array.isArray(a)) return a.map(textOfAnswer).filter(Boolean).join(', ');
  if (isRecord(a)) {
    for (const k of ['answer', 'answers', 'value', 'label', 'text', 'response']) if (a[k] !== undefined) return textOfAnswer(a[k]);
  }
  return null;
};

/** The keys a host may wrap a tool's result in. */
const RESULT_WRAPPERS: readonly string[] = ['output', 'result', 'content', 'text', 'structuredContent', 'tool_result', 'tool_response', 'data'];
/** A `status` of a result that says the questions never reached the owner, or were closed unanswered. */
const FAILED_STATUS_RE = /^(?:error|errored|failed|failure|rejected|denied|cancell?ed|dismissed|expired|timed?[-_ ]?out)$/i;
/** Does a result record say it failed: `is_error`, `success: false`, an `error`, a failed `status`? */
const saysFailed = (r: Record<string, unknown>): boolean => r.is_error === true || r.isError === true || r.success === false
  || (r.error !== undefined && r.error !== null && r.error !== false && r.error !== '')
  || (typeof r.status === 'string' && FAILED_STATUS_RE.test(r.status.trim()));

/**
 * The part of a tool result that says `accepted`, wherever a host put it: the result itself, JSON text (also after
 * words before it, or encoded twice), content blocks with text, or below a wrapper key (RESULT_WRAPPERS), a few levels
 * deep. Null when no part of the result says `accepted`. Only the result's own wrappers are read: an `accepted` in an
 * echo of the tool's input, or under any other key, is not the result's.
 */
function acceptedPart(response: unknown, depth = 0): Record<string, unknown> | null {
  if (depth > 4) return null;
  if (typeof response === 'string') {
    const text = response.trim();
    const from = text.startsWith('"') ? 0 : text.indexOf('{');
    if (from < 0) return null;
    try {
      return acceptedPart(JSON.parse(from === 0 ? text : text.slice(from, text.lastIndexOf('}') + 1)), depth + 1);
    } catch {
      return null; // plain text
    }
  }
  if (Array.isArray(response)) {
    for (const part of response) {
      const found = acceptedPart(isRecord(part) && typeof part.text === 'string' ? part.text : part, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (!isRecord(response)) return null;
  if (response.accepted !== undefined) return response;
  for (const key of RESULT_WRAPPERS) {
    const found = acceptedPart(response[key], depth + 1);
    if (found) return found;
  }
  return null;
}

/**
 * What an asynchronous question tool's result is. `acknowledged`: it says `accepted: true`, in whatever wrapper, and
 * says no failure beside it: the questions were shown and the answers are owed. `unconfirmed`: anything else, so
 * nothing says the questions were shown: a refusal in words ("... is unavailable in Default mode"), `accepted: false`,
 * an error, an empty or missing result, a shape this reader does not know. Never "answered": the tool's contract is
 * that the answers come later as a message, so nothing in its result is the owner's, whatever it holds (an option a
 * card shows as selected is no choice).
 * @param response the tool's result
 */
export function asyncQuestionResult(response: unknown): 'acknowledged' | 'unconfirmed' {
  const part = acceptedPart(response);
  if (!part || part.accepted !== true || saysFailed(part)) return 'unconfirmed';
  return isRecord(response) && saysFailed(response) ? 'unconfirmed' : 'acknowledged';
}

/**
 * The questions and the owner's answers of a question tool call, or null when there are none: `[{ n, header,
 * question, options: string[], answer }]`. Claude Code's AskUserQuestion result is `{ questions: [{ question, header,
 * options: [{ label }] }], answers: { "<question>": "<label or their own words>" } }`; a text result ("…"="…") and
 * Codex's request_user_input (answers keyed by question id, unverified) are read as well as they can be. An
 * asynchronous question tool's result holds no answer, whatever it carries: an acknowledgement is never the owner's
 * answer (asyncQuestionResult).
 * @param input the tool's input (its questions)
 * @param response the tool's result
 */
export function toolAnswers(toolName: unknown, input: unknown, response: unknown) {
  if (!QUESTION_TOOL_RE.test(String(toolName ?? ''))) return null;
  let res = response;
  if (typeof res === 'string') {
    try {
      res = JSON.parse(res);
    } catch {
      // a text result: "Question"="Answer" pairs
    }
  }
  const resQuestions = field(res, 'questions');
  const inputQuestions = field(input, 'questions');
  const qs: unknown[] = Array.isArray(resQuestions) ? resQuestions : Array.isArray(inputQuestions) ? inputQuestions : [];
  const answers = isRecord(res) ? (res.answers ?? res.responses ?? null) : null;
  const pairs = typeof res === 'string' ? [...res.matchAll(/"([^"\n]+)"\s*=\s*"([^"\n]*)"/g)].map((m): [string, string] => [m[1], m[2]]) : [];
  const out: { n: number; header: string; question: string; options: string[]; answer: string }[] = [];
  qs.forEach((q, i) => {
    const question = oneSpace(typeof q === 'string' ? q : field(q, 'question') ?? field(q, 'prompt') ?? field(q, 'text') ?? '');
    const qid = field(q, 'id');
    const id = typeof qid === 'string' ? qid : null;
    let answer: string | null = null;
    if (Array.isArray(answers)) answer = textOfAnswer(answers[i]);
    else if (isRecord(answers)) answer = textOfAnswer(answers[question] ?? (id ? answers[id] : undefined) ?? answers[String(field(q, 'question'))]);
    if (answer === null) answer = pairs.find(([k]) => oneSpace(k) === question)?.[1] ?? null;
    if (!question && answer === null) return;
    const qOptions = field(q, 'options');
    // filter(Boolean) drops the nulls labelOf returns, and leaves its strings
    const options = (Array.isArray(qOptions) ? qOptions : []).map(labelOf).filter(Boolean) as string[];
    out.push({ n: i + 1, header: oneSpace(field(q, 'header') ?? ''), question, options, answer: answer ?? '' });
  });
  if (!out.length && pairs.length) pairs.forEach(([question, answer], i) => out.push({ n: i + 1, header: '', question: oneSpace(question), options: [], answer }));
  return out.some((q) => q.answer.trim()) ? out : null;
}

/** The options of a question the answer picked (a multi-select answer joins labels with ", "). */
export function chosenOptions(q: { answer?: unknown; options?: readonly string[] } | null | undefined): string[] {
  const a = oneSpace(q?.answer).toLowerCase();
  if (!a) return [];
  // a is '' without q (oneSpace(undefined)), so q is set here
  return (q!.options ?? []).filter((o) => {
    const l = oneSpace(o).toLowerCase();
    return a === l || a.split(/\s*,\s*/).includes(l);
  });
}
