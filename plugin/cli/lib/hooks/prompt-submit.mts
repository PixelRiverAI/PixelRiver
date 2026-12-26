// UserPromptSubmit: at stage building, finishing or done (an unset stage counts as building once plan.md
// has a ticked task, as the keep-going Stop hook reads it: stop.mts hookStage), a request the owner types during the
// build is recorded word for word in pixelriver/sources/brief.md under "Request during the build <time>", and the agent is
// told which wiki pages cover it and whether a "(later request)" Asked-for line or a plan task exists for it yet. Fast,
// no network; null (nothing added) outside those stages, for an acknowledgement ("ok, keep going"), a turn the host
// started itself, or PixelRiver's own keep-going text that Copilot feeds back as a prompt. A prompt that reads as the owner's
// verdict ("combat still isn't fun", "happy with the music") also gets the exact `pixelriver wiki verdict` command, and while
// plan tasks are open a request or a question gets "back to <next task>": a side request never ends the build. While the
// owner's pause stands (../owner-hold.mts) nobody is sent back to the build: a message they type comes with how to end it
// (or, while a pause or a resume they asked for in the Play window or Home is not carried out yet, with that request), and
// a turn the host starts by itself (a background task that ended, a monitor's line) with that it starts nothing new.
// The owner's words that are no request come first (hooks/owner-words.mts): another session's message that
// quotes the owner is recorded as "Relayed <time> from <name>", a prompt that answers the last question as "Answer
// <time>", each with the `pixelriver wiki decision` command that files it; an answer that also asks for a change ("no, and
// make the falls wider") is a request block that quotes the question (planned like any request, its decision filed
// too); another session's note that quotes no owner words, a started session's first prompt with none, and a
// subagent's message are nobody's request. The session's transcript is noted for `pixelriver wiki capture`.
// Tracks: a host's task notification (Claude Code wakes the lead with one when a background helper ends) also gets the
// track-readiness line (tracks.mts) while helpers are out, once per state (.pixelriver/hooks/tracks.json): which track is in
// and can commit on its own now, so the lead never answers a wake-up with "still waiting".
// Wiki edit requests: at any stage, a prompt the owner types while requests they sent from the wiki in their Home page
// wait for a hand-over (edit-requests.mts) also gets the line that names them (a take-back the agent is not told of
// counted apart) and `pixelriver turn wait`, and so do the run requests they sent from the Workshop (run-requests.mts);
// never a task notification, PixelRiver's own keep-going text or another session's or agent's message.
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readWikiPage, wikiRootFor } from '../wiki.mts';
import { clip, planOutline } from '../progress.mts';
import { askedItems, coveringPages, isRequestPrompt, recordRequest, requestCoverage } from '../wiki-request.mts';
import { RESET_AFTER, areaState, readVerdicts, verdictLike } from '../verdicts.mts';
import { CONTINUATION_LEAD, hookStage } from './stop.mts';
import { noteOwnerWrote } from '../listening.mts';
import { isOwnStopReason, isOwnerMessage } from '../question-wait.mts';
import { OWNER_WORDS_STAGES, answeredRequestLine, ownerWordsOnPrompt } from './owner-words.mts';
import { captureTranscript, markCaptured, noteTranscript } from '../wiki-capture.mts';
import { scenePointer } from '../scene-pass.mts';
import { readinessKey, trackReadiness } from '../tracks.mts';
import { leaseResume } from '../build-lease.mts';
import { linkBelowScratch } from '../paths.mts';
import { ensureScratch } from '../services/ledger.mts';
import { count } from '../output.mts';
import { holdPromptLine, holdTurnLine, readHold, requestLine } from '../owner-hold.mts';
import { peerMessageOf } from '../owner-words.mts';
import { editsCounts, editsPromptLine, waitingEdits } from './edit-requests.mts';
import { runRequestsCounts, runRequestsPromptLine, waitingRunRequests } from './run-requests.mts';
import { standingRequest, unansweredNotesLine, unansweredPlayNotes } from '../turns.mts';
import { approvalsNotice, approvalsTip, takeDeclined } from '../codex-approvals.mts';
import { HOME_ASKED_REASON, homeAskedContext, isHomeWord, openHomeForOwner } from '../home-open.mts';

/** What the readiness line last said on a task notification (said again only when it changes). */
export const TRACKS_STATE = path.join('.pixelriver', 'hooks', 'tracks.json');
/** The most characters of the readiness line a notification gets. */
export const TRACK_NOTICE_MAX = 600;

/** A host's task notification (a background helper ended or stopped), not anyone's words. */
export const isTaskNotification = (prompt: unknown) => typeof prompt === 'string' && /^\s*<task-notification>/.test(prompt);

/**
 * The readiness line for a task notification: "PixelRiver tracks: …" while helpers are out, once per state (its tracks,
 * states and counts, not its minutes); null when nothing is out or it was said already.
 */
export function trackNotice(root: string, now: Date) {
  const r = trackReadiness(root, { now });
  const key = readinessKey(r);
  if (!key) return null;
  const file = path.join(root, TRACKS_STATE);
  let prev = null;
  try {
    prev = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    prev = null;
  }
  if (prev?.key === key) return null;
  try {
    if (linkBelowScratch(file)) throw new Error('linked'); // never written through a link
    ensureScratch(root, { noLinks: true });
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ key, at: now.toISOString() })}\n`);
  } catch {
    // said anyway: a repeat is better than silence
  }
  return clip(`PixelRiver ${r.line}`, TRACK_NOTICE_MAX);
}

/** A value with fields (a hook payload, a helper's record): checked before a field is read. */
const isFields = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** What the dispatcher (hooks/index.mts) hands this hook. */
type PromptCtx = {
  event: string; host?: string; payload: unknown; root: string | null; project: Record<string, unknown> | null; now?: Date;
  env?: Record<string, string | undefined>;
  /** A test's stand-in for the open of the owner's `home` (home-open.mts openHomeForOwner). */
  deps?: { openHome?: typeof openHomeForOwner };
  /** The owner's first message since an asynchronous question tool's questions (the dispatcher marks it: question-wait.mts). */
  questionReply?: { tool: string; count: number };
};

/** The stages at which a prompt is a request during the build (the interview writes the brief itself). */
export const RECORD_STAGES = OWNER_WORDS_STAGES;
/** The most characters of context this hook adds. */
export const CONTEXT_MAX = 2000;

/**
 * PixelRiver's own stop reasons (stop.mts's keep-going text first; question-wait.mts isOwnStopReason knows them all,
 * also behind words a host puts in front), which a host may send back as the next user prompt after a held stop
 * (Copilot after an agentStop block; Codex continues with the reason as a prompt): never the owner's request.
 */
export function isPixelRiverContinuation(prompt: unknown) {
  return typeof prompt === 'string' && (prompt.trimStart().startsWith(CONTINUATION_LEAD) || isOwnStopReason(prompt));
}

/** The prompt text of a host's payload (Claude Code and Codex: `prompt`), or null. */
export function promptOf(payload: unknown): string | null {
  if (!isFields(payload)) return null;
  for (const k of ['prompt', 'user_prompt', 'userPrompt']) {
    const v = payload[k];
    if (typeof v === 'string') return v;
  }
  return null;
}

const readPage = (wikiRoot: string, rel: string) => {
  try {
    const p = readWikiPage(wikiRoot, rel);
    return p && !p.error ? p : null;
  } catch {
    return null;
  }
};

/**
 * The context lines for a recorded request: where it is recorded, the pages and the plan lines that already cover it (a
 * miss says nothing), and how to file it: after the work when this turn finishes it, as a plan task first when not, so a
 * wish left for later is never lost to a compaction.
 */
export function requestContext({ rec, pages, cover, stage }: {
    rec: { written: boolean; time: string | null; heading: string; redacted?: number }; pages: Array<{ path: string; title: string }>;
    cover: { asked: { line: number; text: string } | null; task: { line: number; claim: string; closed?: boolean } | null }; stage: string;
  }) {
  const at = rec.time ? `--at "${rec.time}"` : '"<the request, word for word>"';
  const lines = [
    `PixelRiver: this request is ${rec.written ? 'now recorded' : 'already recorded'} word for word in pixelriver/sources/brief.md ("${rec.heading}")${rec.redacted ? `, with ${count(rec.redacted, 'value')} that looked like a key replaced by [redacted…] (a key goes in through pixelriver keys add <name>, never into the wiki)` : ''}.`,
    ...(pages.length ? [`Wiki pages that cover it: ${pages.map((p) => `${p.path} (${clip(p.title, 40)})`).join(', ')}.`] : []),
    ...(cover.asked ? [`design/scope.md:${cover.asked.line} Asked for already has it: "${clip(cover.asked.text, 100)}".`] : []),
    ...(cover.task ? [`plan.md:${cover.task.line} has a matching task${cover.task.closed ? ' (closed)' : ''}: "${clip(cover.task.claim, 100)}".`] : []),
  ];
  if (!cover.asked || !cover.task) {
    // a tune only while nothing covers the request yet: an Asked-for line without its task is a change still to plan
    const tune = !cover.asked && !cover.task ? ', or --tune "<what> <old> → <new>" for a changed value' : '';
    lines.push(`If this turn finishes it, build it now and file it after; if not, file it first, so it is not lost: pixelriver wiki request ${at} --task "<task> — accept: <in-game observable>"${tune} (--na "<why>" when it asks for no change).`);
  }
  if (stage === 'done') lines.push('It comes after done: it becomes a new milestone (pixelriver wiki request adds M<n+1>), checked again before done (a look request: one target check of the targets it touches, pixelriver targets packet --ids <ids>).');
  const text = lines.join('\n');
  return text.length <= CONTEXT_MAX ? text : `${text.slice(0, CONTEXT_MAX - 1)}…`;
}

/**
 * The line for a prompt that reads as the owner's verdict (verdicts.mts verdictLike): the exact `pixelriver wiki verdict`
 * command (by the request block's time when the hook just recorded the words), and on a rejection what it means: a
 * second one since the last accepted verdict or reset asks for a design reset, never particles or more tuning.
 */
export function verdictContext({ guess, time, rejections }: { guess: { area: string; verdict: string }; time: string | null; rejections: number }) {
  const words = time ? `--at "${time}"` : '"<their words, word for word>"';
  const lines = [`PixelRiver: this reads as the owner's verdict on ${guess.area} (${guess.verdict}): record it with pixelriver wiki verdict ${words} --on ${guess.area} --verdict ${guess.verdict} (use the area and verdict that read their words best; a new area label is fine).`];
  if (guess.verdict !== 'accepted' && rejections + 1 >= RESET_AFTER) lines.push(`It would be rejection ${rejections + 1} of ${guess.area} since its last accepted verdict or reset: stop polish and tuning on it and reset the design with the owner (pixelriver-build: two rejections); do not answer "not fun" with particles or more tuning.`);
  else if (guess.verdict !== 'accepted') lines.push('A rejection asks for a change to what they named, not particles or more tuning of the same thing: say what you will change, then offer the checkpoint again (pixelriver play --checkpoint <area>).');
  return lines.join('\n');
}

/**
 * "back to <task>" after a side request or question while the plan still has open tasks (building and finishing); a
 * message that asks to pause gets the pause instead, which only the agent can tell from its words.
 */
export function resumeContext(outline: { current: { id: string } | null; next: string | null }, stage: string) {
  if (stage === 'done' || !outline.current || !outline.next) return null;
  const where = outline.current.id === 'Finishing' ? 'Finishing' : outline.current.id;
  return `PixelRiver: a side request never ends the build: after answering it, say "back to ${clip(outline.next, 80)}" (${where}) and carry on with it in the same turn. If they asked to pause or stop instead: pixelriver hold "<their words>", then stop.`;
}

/** A question during the build (no change asked: wiki-request.mts isRequestPrompt leaves it out), not a host turn. */
function isSideQuestion(prompt: unknown) {
  const t = String(prompt ?? '').trim();
  return /\?\s*$/.test(t) && !/^[</]/.test(t) && t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length >= 3;
}

/**
 * The line for the owner's wiki edit requests no hand-over covered (take-backs the agent is not told of counted apart),
 * and the run requests, when `prompt` is text the owner typed (not a host's task notification, PixelRiver's keep-going
 * text or a message from another session or agent); with them, the open Play window's notes a wait handed over that the
 * agent never answered (on a host that does not wake its agent when a background wait ends, the owner's chat is often
 * the next thing it hears). null when none waits. `home` and `now`: the PixelRiver home and the time (a test's).
 */
export async function ownerEditsLine(root: string, prompt: string | null, { home, now = new Date() }: { home?: string; now?: Date } = {}) {
  if (typeof prompt !== 'string' || !prompt.trim() || isTaskNotification(prompt) || isPixelRiverContinuation(prompt)) return null;
  try {
    if (peerMessageOf(prompt)) return null;
    const edits = await waitingEdits(root);
    const runs = await waitingRunRequests(root);
    const owed = await unansweredPlayNotes(root, { home, now });
    const notes = owed?.notes.length ?? 0;
    if (!edits.length && !runs.length && !notes) return null;
    // a take-back the agent is not told of is counted apart: it asks nothing
    const { asked, back } = editsCounts(edits);
    const r = runRequestsCounts(runs);
    return [edits.length ? editsPromptLine(asked, back) : '', runs.length ? runRequestsPromptLine(r.asked, r.back) : '', notes ? unansweredNotesLine(notes, owed?.latest ?? null) : ''].filter(Boolean).join('\n');
  } catch {
    return null; // a hook never breaks a session
  }
}

/** `r` with `line` after its context, which is cut (never the line) to keep the whole within CONTEXT_MAX. */
function withLine(r: { context: string } | null, line: string | null): { context: string } | null {
  if (!line) return r;
  if (!r?.context) return { ...(r ?? {}), context: line };
  const room = CONTEXT_MAX - line.length - 1;
  const head = r.context.length <= room ? r.context : `${r.context.slice(0, Math.max(0, room - 1))}…`;
  return { ...r, context: `${head}\n${line}` };
}

/**
 * On Codex, with the user's own message (codex-approvals.mts): the notice for a hands-off build whose approval requests
 * wait for them, or a game's one tip about it in any other build, and the requests turned down while they were away.
 */
function codexApprovals({ root, project, payload, host, now }: PromptCtx): { lines: string[]; systemMessage?: string } {
  if (!root || host !== 'codex' || !isFields(payload) || !isOwnerMessage(promptOf(payload))) return { lines: [] };
  const about = { root, project, host, payload, now: now instanceof Date ? now : new Date() };
  const notice = approvalsNotice(about);
  const tip = approvalsTip(about);
  const declined = takeDeclined(root);
  const lines = [notice?.context, tip].filter((l): l is string => typeof l === 'string');
  if (declined.length) {
    const said = declined.slice(-5).map((d) => `"${d}"`).join('; ');
    lines.push(`PixelRiver: while the user was away it turned down ${count(declined.length, 'approval request')} (${declined.length > 5 ? 'the last: ' : ''}${said}). They are here now: tell them, and ask again for what the build still needs, work not committed yet first.`);
  }
  return { lines, ...(notice ? { systemMessage: notice.systemMessage } : {}) };
}

/**
 * The owner typed `home` as their whole message: open the game's Home page now (a fresh entry, even with a tab open) and,
 * where the host can stop a message (Claude Code, Codex), keep it from the agent, with the reason the owner sees. Where it
 * cannot (Copilot), or Home did not open, the agent is told instead. Never a request, a verdict or an answer: nothing is
 * recorded in the brief. Null for any other message.
 */
async function homeWord(ctx: PromptCtx): Promise<PromptResult | null> {
  const { root, project, payload } = ctx ?? {};
  const prompt = promptOf(payload);
  if (!root || !project || !isHomeWord(prompt) || !isOwnerMessage(prompt)) return null;
  const open = typeof ctx.deps?.openHome === 'function' ? ctx.deps.openHome : openHomeForOwner;
  const r = await open(root, { asked: true, env: ctx.env ?? process.env });
  noteOwnerWrote(root, ctx.now instanceof Date ? ctx.now : new Date());
  // a stopped message gives the agent nothing (an empty context prints none)
  if (r.result !== 'failed' && ctx.host !== 'copilot') return { context: '', decision: 'block', reason: HOME_ASKED_REASON };
  return { context: homeAskedContext(r) };
}

/**
 * The request handling below, plus the readiness line on a host's task notification, and on a prompt the owner typed
 * the line for their wiki edit requests that wait. The owner's `home` comes first (homeWord).
 */
/** What the hook answers: context for the agent, a line for the owner, or (the owner's `home`) a stopped message. */
type PromptResult = { context: string; systemMessage?: string; decision?: 'block'; reason?: string };

export async function handle(ctx: PromptCtx): Promise<PromptResult | null> {
  const home = await homeWord(ctx);
  if (home) return home;
  const r = await handleRequest(ctx);
  const { root, project, payload } = ctx ?? {};
  if (!root || !project) return r;
  // the owner wrote: the listen holds count again (stop.mts recordListenHold)
  const typed = isOwnerMessage(promptOf(payload));
  const at = ctx.now instanceof Date ? ctx.now : new Date();
  if (typed) noteOwnerWrote(root, at);
  const hold = readHold(root);
  if (!isTaskNotification(promptOf(payload))) {
    const line = await ownerEditsLine(root, promptOf(payload));
    const codex = codexApprovals(ctx);
    // a pause asked for and not made yet, or a resume: beside their message, which may take it back
    const request = typed ? standingRequest(root, at) : null;
    const stands = request && (request.mode === 'resume') === (hold !== null) ? `PixelRiver: ${requestLine(request, at)}` : null;
    const out = withLine(r, [stands ?? (hold ? (typed ? holdPromptLine : holdTurnLine)(hold, at) : null), line, ...codex.lines].filter(Boolean).join('\n') || null);
    return out && codex.systemMessage ? { ...out, systemMessage: codex.systemMessage } : out;
  }
  // the tracks' line (commit this one now) waits until the pause is over: nothing marks it as said
  if (hold) return withLine(r, holdTurnLine(hold, at));
  const now = ctx.now instanceof Date ? ctx.now : new Date(typeof ctx.now === 'number' && Number.isFinite(ctx.now) ? ctx.now : Date.now());
  let notice = null;
  try {
    notice = trackNotice(root, now);
  } catch {
    notice = null; // a hook never breaks a session
  }
  if (!notice) return r;
  const text = r?.context ? `${r.context}\n${notice}` : notice;
  return { ...(r ?? {}), context: text.length <= CONTEXT_MAX ? text : `${text.slice(0, CONTEXT_MAX - 1)}…` };
}

async function handleRequest(ctx: PromptCtx): Promise<{ context: string } | null> {
  const { root, project, payload, now = new Date() } = ctx ?? {};
  if (!root || !project) return null;
  const prompt = promptOf(payload);
  if (isPixelRiverContinuation(prompt)) return null;
  // the session's transcript is noted for `pixelriver wiki capture`; a session that ran before this PixelRiver kept the
  // owner's words is told once how to backfill them
  const backfill = backfillLine(root, payload, now, hookStage(root, project));
  const only = () => (backfill ? { context: backfill } : null);
  // a relay of the owner's words or an answer to the last question (hooks/owner-words.mts) is recorded as such;
  // an answer that also asks for a change is recorded as a request that quotes the question
  const owner = ownerWordsOnPrompt({ ...ctx, prompt, now, stages: RECORD_STAGES });
  if (owner && 'skip' in owner) return only();
  const answered = owner?.kind === 'answer-request' ? owner : null;
  const request = answered ? true : !owner && isRequestPrompt(prompt);
  const words = answered ? answered.words : prompt;
  const guess = owner?.kind === 'relayed' ? null : verdictLike(prompt);
  if (!owner && !request && !guess && !isSideQuestion(prompt)) return only();
  const stage = hookStage(root, project);
  if (!RECORD_STAGES.includes(stage)) return only();
  try {
    const wikiRoot = wikiRootFor(root, project);
    const outline = planOutline(readPage(wikiRoot, 'plan.md'));
    const parts = owner && owner.kind !== 'answer-request' && owner.context ? [owner.context] : [];
    let rec: ReturnType<typeof recordRequest> | null = null;
    // a request is never empty words (isRequestPrompt), so `words` is a string here
    if (request && words !== null) {
      rec = recordRequest(root, words, { now, stage, question: answered?.question ?? null });
      const scope = readPage(wikiRoot, 'design/scope.md');
      // plan.md's tasks as planOutline gives them (progress.mts: each with its claim and whether it is closed)
      const cover = requestCoverage<{ text: string; line: number; ticked?: boolean; claim: string; closed?: boolean }>({ asked: scope ? askedItems(scope.text) : [], tasks: outline.items }, words);
      parts.push(requestContext({ rec, pages: coveringPages(wikiRoot, words, 3), cover, stage }));
      // a new level, area, boss, screen, effect or feature: the scoped expert pass (scene-pass.mts: a word match; only
      // on a match a read of the scene, lead and world page names, so a part the game already has is no new one)
      const pointer = scenePointer(words, { root });
      if (pointer) parts.push(`PixelRiver: ${pointer}`);
      if (answered) parts.push(answeredRequestLine(rec.time ?? rec.heading, answered.question));
    }
    if (guess) parts.push(verdictContext({ guess, time: rec?.time ?? null, rejections: areaState(readVerdicts(root), guess.area).rejections }));
    // "back to <task>" goes to the session that drives the build (build-lease.mts); another session is told who does;
    // nobody goes back to a build the owner paused or asked to pause
    const back = readHold(root) || standingRequest(root, now)?.mode === 'pause' ? null : leaseResume(root, payload, resumeContext(outline, stage), { now });
    if (back) parts.push(back);
    if (backfill) parts.push(backfill);
    if (!parts.length) return null;
    const text = parts.join('\n');
    return { context: text.length <= CONTEXT_MAX ? text : `${text.slice(0, CONTEXT_MAX - 1)}…` };
  } catch {
    return null; // a hook never breaks a session
  }
}

/** The largest transcript the hook reads through for owner words brief.md lacks (a larger one gets the line unread). */
export const BACKFILL_SCAN_MAX_BYTES = 16 * 1024 * 1024;

/**
 * Note the session's transcript (wiki-capture.mts noteTranscript); the first time a session that already ran before
 * it was noted (its transcript holds earlier turns) is seen at a recording stage: the `pixelriver wiki capture` line,
 * once, only when those turns hold owner words brief.md lacks (a dry run of the capture: a new game's first request,
 * which init has the agent copy into brief.md, and the interview's answers are no backfill).
 */
function backfillLine(root: string, payload: unknown, now: Date, stage: string) {
  try {
    const n: unknown = noteTranscript(root, payload, { now });
    if (!isFields(n) || !n.added || !n.backfill || !RECORD_STAGES.includes(stage)) return null;
    const file = isFields(payload) && typeof payload.transcript_path === 'string' ? payload.transcript_path : null;
    let missing: number | null = null;
    if (file && statSync(file).size <= BACKFILL_SCAN_MAX_BYTES) missing = captureTranscript(root, file, { dryRun: true }).write.length;
    if (file && missing === 0) {
      // nothing to backfill: recorded as captured, so pixelriver wiki unfiled never asks for it either
      markCaptured(root, [file], { now });
      return null;
    }
    const what = missing === null ? 'relays and answers said in them may be missing' : `${count(missing, 'relay or answer', 'relays or answers')} said in them ${missing === 1 ? 'is' : 'are'} missing`;
    return `PixelRiver: earlier turns of this session were not recorded: ${what} from pixelriver/sources/brief.md. Backfill them once: pixelriver wiki capture (it reads this session's transcript; --dry-run lists first), then pixelriver wiki unfiled.`;
  } catch {
    return null;
  }
}
