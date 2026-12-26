// The Stop hook (Claude Stop, Codex Stop, Copilot agentStop; the handler of `pixelriver hook Stop`). While the owner's pause
// stands (`pixelriver hold "<their words>"`, ../owner-hold.mts) every stop goes through, whatever follows here. Else first,
// in every project: while an asynchronous question tool (Codex request_user_input_async) only confirmed that its questions were
// shown and the owner has not written since (question-wait.mts), it continues the turn once with one reason: the
// answers are owed, so no final reply yet. Once per batch of questions, at any stage, with or without keep-going, also
// on a stop the host already continues (on Codex every stop after an earlier continuation of the turn is one, and this
// hold cannot repeat); never in an unattended run or past the loop cap below. Then, in every project:
// while the owner has the game's Play window open, or a Home tab they used in the last 30 minutes, and no `pixelriver
// play wait` or `turn wait` listens (listening.mts; never in a hands-off build, which takes what they send between tasks), it continues the turn once with one reason: start the wait (in the background on Claude Code),
// so what the owner sends there never goes unnoticed. Not in an unattended run (CI, PIXELRIVER_UNATTENDED, a print or SDK
// session), nor when the host is already continuing from a stop hook. On Claude Code, in any build past the design round,
// a stop that ends while PixelRiver work runs in the background gets the owner's line about it (below). The rest is the
// hands-off keep-going hook. It holds a turn only when pixelriver/project.json records a hands-off build (`handsOff:
// true`) or `hooks.keepGoing: true` that the user confirmed on this machine (the dispatcher, commands/hook.mts, hands
// every handler the project as machine-record.mts grantedProject reads it: a cloned project's own yes is unset), so it
// is off by default. It lets the stop through when the host is already continuing
// from a stop hook (stop_hook_active), the project is still in the design round (stage `interviewing`, or unset while
// plan.md has no ticked task: the build sets stage=building, and a build that never did counts from its first tick), a
// helper is still at work (Claude Code names its running tasks in the payload's `background_tasks`; where a host sends no
// such list, the ledger's runs inside their time box: .pixelriver/agents.jsonl, a helper whose transcript ended with its
// hand-back but whose SubagentStop never came closed first), the last message asked the user a question or
// ends with a local page's link line, the
// stage is done or the budget has passed, or another session holds the build lease (build-lease.mts; this session was
// told not to resume the build). When a row of the owner's turn has a place in the Home page and the message does not
// end with a link line, it continues the turn with one reason: end the message with the link line. It lets the stop
// through when, on Claude Code, the session's own PixelRiver work runs in the background (a PixelRiver command, a gate
// or a packet, its main agent started with run_in_background in this host process and that has not ended, as
// `background_tasks` says or, without it, the transcript: its task notification wakes the turn, as the pre-tool hook's
// sleep-loop denial says; a wait on the owner or a server is no such work). On Claude Code a stop let through for a helper inside its box or for that work, a continued
// one too, and in a build that does not keep going as well, comes with a line the owner sees (`systemMessage`): what runs, and that the agent carries on by itself when
// it finishes, so the turn's end does not look like the end of the work. No line when the turn ends on the owner (a
// question, a link line, a row waiting in Home), and a helper is named only when it started after this session's host
// process did. Otherwise it continues the turn with the next open plan task.
// Claude Code marks a continued stop (stop_hook_active) and caps continuations itself; for a host with no
// stop_hook_active and no verified cap (Copilot agentStop), the hook keeps its own: after MAX_BLOCKS continuations within
// BLOCK_WINDOW_MIN it lets the stop through (.pixelriver/hooks/stop-blocks.json). Fast, no network.
// A stop that goes through also names, once per session and never holding it, the media this session wrote into the game
// that still have no record (post-tool.mts unrecordedAtStop), in the line the owner sees.
import { closeSync, mkdirSync, openSync, readFileSync, readSync, fstatSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { HELPER_TASKS } from '../activity.mts';
import { normAgentId, readAgentRuns } from '../agent-ledger.mts';
import { budgetOf, budgetReport, capsOf, fmtClock } from '../budget.mts';
import { otherDriverLine, payloadSession } from '../build-lease.mts';
import { gateRunText, liveGateRun, type GateRunRead } from '../gate-run.mts';
import { clampText, processStartedAt } from './index.mts';
import { field } from '../guards.mts';
import { count } from '../output.mts';
import { OPEN_OK_RE, budgetFactsAt, bulkOpenCover, checklistItems, wikiRootFor } from '../wiki.mts';
import { linkBelowScratch } from '../paths.mts';
import { ensureScratch } from '../services/ledger.mts';
import { QUESTION_TOOL_RE } from '../owner-words.mts';
import { holdQuestionStop } from '../question-wait.mts';
import { agoWords, readHold } from '../owner-hold.mts';
import { playTicket } from '../game-hash.mts';
import { LISTEN_HOLDS_FILE, homeTabOpen, homeUsedRecently, listeners, listensFor, ownerLastWrote, readListenHolds, writeListenHolds } from '../listening.mts';
import { pixelriverHome } from '../services/home.mts';
import { unattendedReason } from '../unattended.mts';
import { unrecordedAtStop } from './post-tool.mts';

/** Minutes after an agent's time box during which its run still counts as live, where the host does not say what runs. */
export const AGENT_GRACE_MIN = 5;
/** An unfinished ledger run older than this (minutes) is left out: a session long gone, not a running agent. */
const AGENT_HORIZON_MIN = 24 * 60;
/** Continuations the hook gives within BLOCK_WINDOW_MIN before it lets the stop through. */
export const MAX_BLOCKS = 8;
/** The window, in minutes, MAX_BLOCKS continuations are counted in: that many stops so close together is a loop. */
export const BLOCK_WINDOW_MIN = 10;
/** The hook's own record of its recent continuations. */
export const STOP_BLOCKS_FILE = path.join('.pixelriver', 'hooks', 'stop-blocks.json');
/** Bytes read from the end of the transcript to find the last assistant message. */
const TRANSCRIPT_TAIL = 64 * 1024;
/** The most characters the continuation reason holds (the hook output cap). */
const REASON_MAX = 1500;
/**
 * The link line a message that hands the owner a local page ends with (`pixelriver turn`, `pixelriver targets review` and
 * `pixelriver bakeoff review` tell the agent to end with it): `**[Your turn: mark 4 target images](http://127.0.0.1:<port>/…)**`,
 * `**[Your turn: pick the <aspect>](…)**`. A turn that ends on one hands the user a page to answer.
 */
export const REVIEW_LINK_LINE = /^\*\*\[[^\]]+\]\(http:\/\/127\.0\.0\.1:\d{1,5}\/[^)]*\)\*\*$/;
/** Stages in which the hook never keeps going: unset (no build yet, hookStage) and the interview's design round. */
const DESIGN_STAGES = new Set(['', 'interviewing']);

/** The parts of a project the hook reads. */
type StopProject = { stage?: unknown; paths?: { wiki?: unknown } };
/**
 * What the hook answers: a continuation (`decision: "block"` with its reason), or a line the owner sees while the turn
 * ends (Claude Code's `systemMessage`; no decision, so the stop goes through).
 */
export type StopResult = { decision: 'block'; reason: string; systemMessage?: undefined } | { systemMessage: string; decision?: undefined; reason?: undefined };

type StopContext = {
  event?: string; host?: string; payload?: Record<string, any>; root?: string | null; env?: Record<string, string | undefined>;
  project?: Record<string, any> | null; now?: Date;
};

export async function handle(ctx: StopContext): Promise<StopResult | null> {
  // the owner asked to pause: no reason of PixelRiver's holds a stop until `pixelriver hold --end`
  const result = ctx?.root && ctx.project && readHold(ctx.root) ? null : await held(ctx);
  if (result?.decision === 'block' || !ctx?.root || !ctx.project) return result;
  // the stop goes through: the files this session wrote into the game with no record, once per session, never held
  let line: string | null = null;
  try {
    line = await unrecordedAtStop(ctx.root, ctx.payload ?? {});
  } catch {
    // the hook never fails the stop: a record that cannot be read names nothing
  }
  if (line === null) return result;
  return { systemMessage: result?.systemMessage ? `${result.systemMessage}\n${line}` : line };
}

/** Whether the stop is held (a continuation) or goes through, with the owner's line about background work. */
async function held(ctx: StopContext): Promise<StopResult | null> {
  const { root = null, project = null, now = new Date() } = ctx ?? {};
  const payload = ctx?.payload && typeof ctx.payload === 'object' ? ctx.payload : {};
  if (!root || !project) return null;
  const host = ctx?.host ?? 'claude';
  const env = ctx?.env ?? process.env;
  // an asynchronous question tool only confirmed its questions were shown, and the owner has not written since: the
  // answers are owed, so the turn does not end on a final reply yet. Once per batch (question-wait.mts holdsStop), at
  // any stage, whether or not the build keeps going, and on a stop the host already continues too (after any earlier
  // continuation of a turn every stop is one; the batch's own "held" mark is the bound). With nobody at the chat there
  // is no one to wait for, and at the loop cap the stop goes through: neither spends the hold
  let capped = false;
  const owed = holdQuestionStop(root, payload, { now, unless: () => nobodyThere(env, payload) || (capped = !recordBlock(root, now)) });
  if (owed) return { decision: 'block', reason: owed };
  if (capped) return null; // the loop cap let this stop through: no other hold starts the count again on it
  // the host already continues from a stop hook: this stop goes through, never held again by what follows; on Claude
  // Code it still carries the owner's line about what runs in the background (below)
  const continued = payload.stop_hook_active === true;
  // the owner has the Play window or Home open: a turn ends only while a wait listens for what they send there, in
  // any project (no keep-going needed). A host that no finished background command wakes (Codex, Copilot) listens in
  // short waits inside the turn, so on any stop there (Copilot marks none as continued) a message that tells the owner
  // nobody listens (toldNotListening) lets it end, and a stop without one is held again, a continued one too (a short
  // wait that ran out is not listening), at most LISTEN_HOLDS_MAX times within LISTEN_HOLD_WINDOW_MIN
  if (host !== 'claude') {
    const told = toldNotListening(payload);
    if (continued && told) return null;
    const listen = told ? null : await listenReason(root, { env, now, host, payload, project });
    if (listen) return recordListenHold(root, now) && recordBlock(root, now) ? { decision: 'block', reason: listen } : null;
    if (continued) return null;
  } else {
    const listen = continued ? null : await listenReason(root, { env, now, host, payload, project });
    if (listen) return recordBlock(root, now) ? { decision: 'block', reason: listen } : null;
  }
  // a build that does not keep going is never held; on Claude Code it still gets the owner's line about what runs in
  // the background (below), since the host's task notification wakes that turn too
  const keepGoing = keepGoingOn(project);
  if (!keepGoing && host !== 'claude') return null;
  if (project.stage === 'done') return null;
  if (designRound(project, root)) return null;
  // another session drives the build (build-lease.mts): this one was told not to resume it, so it may stop
  if (keepGoing && drivenElsewhere(root, payload, now)) return null;
  let report: ReturnType<typeof budgetReport> | null = null; // set only when the build keeps going
  if (keepGoing) {
    let facts = {};
    try {
      facts = budgetFactsAt(root, project) ?? {};
    } catch {
      facts = {};
    }
    report = budgetReport(project, { now, ...facts });
    if (report.set && report.clock?.known && (report.clock.past || report.clock.done)) return null;
  }
  const caps = capsOf(project);
  // what Claude Code itself says runs in this session (null: an older version, or another host)
  const tasks = host === 'claude' ? hostTasks(payload) : null;
  // a build that does not keep going and has nothing of PixelRiver's running ends here, before the Home and ledger reads
  if (!keepGoing && !backgroundWork(root, payload, now).length && !backgroundAgents(root, now, caps.agentMinutes, tasks).live.length) return null;
  // a helper whose SubagentStop never came, though its transcript ended with the hand-back: closed first, so it is
  // neither a live agent nor an overdue one (agent-auto.mts closeEndedRuns)
  await closeEnded(root, now);
  const agents = backgroundAgents(root, now, caps.agentMinutes, tasks);
  // the turn ends on the owner (a question, or a page's link line): it goes through with no line of PixelRiver's under it
  if (askedQuestion(payload) || endsWithReviewLink(payload)) return null;
  // a helper at work: it wakes the turn when it finishes, so the stop goes through whatever waits in Home; on
  // Claude Code the owner sees a line naming the helpers this host process started, unless a row of theirs waits there
  if (agents.live.length) {
    if (host !== 'claude') return null;
    const mine = tasks ? agents.live : helpersSince(root, payload, agents.live);
    return mine.length && !linkReason(await ownerRows(root, { env, now })) ? { systemMessage: helpersNote(mine) } : null;
  }
  // a row of the owner's turn waits in Home: the message that ends the turn ends with its link line, whatever runs in
  // the background meanwhile (a gate, or `pixelriver turn wait` for that very answer)
  const link = linkReason(await ownerRows(root, { env, now }));
  if (link) return keepGoing && !continued && recordBlock(root, now) ? { decision: 'block', reason: link } : null;
  // the session's own PixelRiver background work (a gate, a packet, a playtest): Claude Code's task notification wakes
  // the turn when it ends (other hosts send none, so a stop there would end the build); the owner sees a line naming
  // it, so a turn that ends meanwhile does not look like the end of the work
  if (host === 'claude') {
    const work = backgroundWork(root, payload, now);
    if (work.length) return { systemMessage: backgroundNote(work, ownGateRun(root, payload, now), now) };
  }
  if (!report || continued) return null; // no report: a build that does not keep going is never held
  if (!recordBlock(root, now)) return null; // MAX_BLOCKS within BLOCK_WINDOW_MIN: a loop; let this stop through
  return { decision: 'block', reason: continuation({ root, project, report, overdue: agents.overdue, host, now }) };
}

/** One task Claude Code says is running in this session: its id, its kind (`shell`, `subagent`, `workflow`, …), its command and what it is called. */
type HostTask = { id: string | null; type: string; command: string | null; label: string | null };
/** A status that says a task is over; the list holds what is in flight, so any other counts as running. */
const TASK_OVER_RE = /^(?:completed|done|failed|error|errored|killed|stopped|cancell?ed)$/i;

/**
 * The tasks the Stop payload's `background_tasks` lists as in flight (Claude Code; an empty list says nothing runs), or
 * null when the payload has no such list (an older Claude Code, one whose task registry was out of reach, another host).
 */
export function hostTasks(payload: Record<string, unknown>): HostTask[] | null {
  const list = payload.background_tasks;
  if (!Array.isArray(list)) return null;
  return list.flatMap((raw: unknown) => {
    const t = fieldsOf(raw);
    if (!t || typeof t.type !== 'string' || (typeof t.status === 'string' && TASK_OVER_RE.test(t.status))) return [];
    const text = (...keys: string[]) => keys.map((k) => t[k]).find((v): v is string => typeof v === 'string' && v.trim() !== '') ?? null;
    return [{ id: text('id'), type: t.type, command: text('command'), label: text('name', 'description') }];
  });
}

/**
 * A run with nobody at its chat: CI or PIXELRIVER_UNATTENDED (unattended.mts), or a print or SDK session (`claude -p`,
 * the Agent SDK: the transcript's `entrypoint` starts with "sdk"), which a wait in the background would hold open.
 */
function nobodyThere(env: Record<string, string | undefined>, payload: Record<string, unknown>) {
  if (unattendedReason(env)) return true;
  const file = typeof payload.transcript_path === 'string' ? payload.transcript_path : null;
  if (!file) return false;
  let fd = null;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    const len = Math.min(size, TRANSCRIPT_TAIL);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    const all = [...buf.toString('utf8').matchAll(/"entrypoint":"([^"]{1,40})"/g)];
    return /^sdk/i.test(all.at(-1)?.[1] ?? '');
  } catch {
    return false;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** How long each wait runs on a host that no finished background command wakes: the owner's chat waits at most this long. */
const HOST_WAIT = '1m';
/** How long such a host's agent listens before it ends the turn with NOT_LISTENING_LINE. */
const HOST_LISTEN_MIN = 10;
/** The last line of a turn that ends while the owner has a page open and nothing listens (a host with no task notification). */
export const NOT_LISTENING_LINE = "I'm not listening now: when you send playtest notes or Workshop requests, tell me here in chat.";

/** How many of the last message's last lines may tell the owner nobody listens: a link line or a sign-off may follow. */
const TOLD_LINES = 3;

/**
 * The agent saying, as one phrase, that it is not listening: "I'm not listening", "I am no longer listening", "I'm not
 * currently listening", "I've stopped listening", "I'll stop listening", "I won't be listening"; not when what follows
 * says it is about code ("I stopped listening for resize events": listening to or for anything but the owner, their
 * pages or their notes).
 */
const TOLD_RE = /\bI(?:(?:['’]m|\s+am)?\s+(?:not|no\s+longer)\s+(?:(?:currently|now|actively|be)\s+)?|(?:['’]ve|\s+have)?\s+stopped\s+|(?:['’]ll|\s+will)\s+stop\s+|\s+won['’]t\s+(?:be\s+)?)listening\b(?!\s+(?:to|for|on)\s+(?!(?:you|your|the\s+(?:play|workshop|home|chat|page)|play|workshop|home|notes|new|feedback|messages|requests|anything|anyone|more)\b))/i;

/**
 * Whether one of the last message's last lines (TOLD_LINES) tells the owner, in the first person, that the agent is not
 * listening (TOLD_RE): NOT_LISTENING_LINE or its own words. A line on something else that is not listening ("I found
 * it: the input handler was not listening for keyup") says nothing to the owner.
 */
export function toldNotListening(payload: Record<string, unknown> | null | undefined) {
  const last = lastAssistant(payload);
  const lines = last?.text.split('\n').map((l) => l.trim()).filter(Boolean).slice(-TOLD_LINES) ?? [];
  return lines.some((l) => TOLD_RE.test(l));
}

/**
 * The listen hold on a host with no task notification is given at most this many times within LISTEN_HOLD_WINDOW_MIN:
 * its own waits set minutes between stops, so the loop cap (MAX_BLOCKS within BLOCK_WINDOW_MIN) never fills, and on
 * Copilot each hold comes back as a prompt of its own.
 */
export const LISTEN_HOLDS_MAX = 3;
export const LISTEN_HOLD_WINDOW_MIN = 60;

/**
 * Records a listen hold and says whether it may be given: fewer than LISTEN_HOLDS_MAX within the window, counted since
 * the owner last wrote in the chat (noteOwnerWrote: the bound is for an owner away from it). A hold's own reason that a
 * host hands back as a prompt is not the owner writing.
 */
export function recordListenHold(root: string, now = new Date()) {
  const file = path.join(root, LISTEN_HOLDS_FILE);
  const { holds, ownerAt } = readListenHolds(file);
  const wrote = Date.parse(ownerAt ?? '');
  const since = Math.max(now.getTime() - LISTEN_HOLD_WINDOW_MIN * 60000, Number.isFinite(wrote) ? wrote : -Infinity);
  const recent = holds.filter((t) => Date.parse(t) >= since && Date.parse(t) <= now.getTime());
  if (recent.length >= LISTEN_HOLDS_MAX) return false;
  writeListenHolds(root, file, { holds: [...recent, now.toISOString()], ownerAt });
  return true;
}

/**
 * The reason a stop is held so the owner is heard, or null: the game's Play window is open, or a tab of its Home page
 * (one asked Home anything in the last TAB_SEEN_MS: listening.mts homeTabOpen) that the owner used in the last
 * HOME_USED_MS (homeUsedRecently), and no `pixelriver play wait` or
 * `pixelriver turn wait` listens for it (listening.mts: Home needs `turn wait`, which hands over everything Home holds).
 * Files only, no request; nothing more is read while neither page is open. Never in a hands-off build (`project.handsOff`,
 * as the dispatcher grants it). Never throws.
 */
export async function listenReason(root: string, { env = process.env, now = new Date(), host = 'claude', payload = {}, project = null }: { env?: Record<string, string | undefined>; now?: Date; host?: string; payload?: Record<string, unknown>; project?: Record<string, unknown> | null } = {}) {
  try {
    const home = pixelriverHome(env);
    const playOpen = playTicket(root, home);
    // a hands-off build never waits for the owner: what they send reaches it between tasks
    if (project?.handsOff === true) return null;
    // a Home tab holds only when the owner used it lately: one that opened by itself and sits untouched holds nothing
    const homeOpen = homeTabOpen(root, now) && homeUsedRecently(root, now);
    if (!playOpen && !homeOpen) return null;
    if (nobodyThere(env, payload)) return null;
    // turns.mts (and the play store under it) loads only for a window that may be open
    const play = playOpen ? await (await import('../turns.mts')).openPlayWindow(root, { home, now }) : null;
    if (!play && !homeOpen) return null;
    if (listensFor(root, homeOpen ? 'all' : 'play', now)) return null;
    const where = play && homeOpen ? 'the Play window and Home open' : play ? 'the Play window open' : 'Home open';
    const what = play ? 'their notes' : 'what they do there (Play, a review, a pick)';
    // a wait for one kind alone (recipe requests wait, wiki edits wait, turn wait --only) is named: it misses the rest,
    // and turn wait, which hands its kind over too, takes its place
    const partial = [...new Set(listeners(root, now).flatMap((l) => (l.covers === 'all' ? [] : [l.command])))];
    const heard = partial.length ? `only ${partial.slice(0, 2).map((c) => `pixelriver ${c}`).join(' and ')} ${partial.length === 1 ? 'listens' : 'listen'}, for one kind alone, so ${homeOpen ? 'the rest of what they do there (Play, a review, a pick)' : what}` : `nothing listens for ${what}, so it`;
    const waiting = play?.waiting ? ` ${count(play.waiting, 'thing')} they sent already ${play.waiting === 1 ? 'waits' : 'wait'}: it hands ${play.waiting === 1 ? 'it' : 'them'} over at once.` : '';
    const instead = partial.length ? ' (it hands that kind over too: one wait is enough)' : '';
    // (on a host with no task notification the line to end on comes last, so the agent copies it as it stands)
    if (host === 'claude') return `PixelRiver: the owner has ${where} and ${heard} would go unnoticed: start pixelriver turn wait with run_in_background before you end this turn${instead} (its task notification brings you what they send; run it again after each answer), then end the turn.${waiting}`;
    return `PixelRiver: the owner has ${where} and ${heard} would go unnoticed: run pixelriver turn wait --timeout ${HOST_WAIT} now${instead} (it returns with the first thing they send, and the owner's chat reaches you between waits), act on what it returns, and run it again.${waiting} After ${HOST_LISTEN_MIN} minutes with nothing from them, end the turn with this line last, alone, so they know to write in the chat: ${NOT_LISTENING_LINE}`;
  } catch {
    return null; // a store that does not read: nothing is known to wait
  }
}

/** closeEndedRuns (agent-auto.mts, loaded only here); a failure changes nothing. */
async function closeEnded(root: string, now: Date) {
  try {
    const { closeEndedRuns } = await import('../agent-auto.mts');
    closeEndedRuns(root, { now });
  } catch {
    // the ledger is best effort
  }
}

/** A background command older than this (minutes) with no notification is no longer waited on (a lost notification). */
export const BACKGROUND_HORIZON_MIN = 90;
/** Bytes read from the end of the transcript for the background commands still running. */
const BACKGROUND_TAIL = 8 * 1024 * 1024;
/** A command that runs the PixelRiver CLI (pixelriver, pixelriver.mjs or pixelriver.cmd by any path, then a subcommand). */
const PIXELRIVER_COMMAND = /(?:^|[\s"'&;|(\\/])pixelriver(?:\.mjs|\.cmd)?["']?\s+[a-z]/i;
/**
 * A command that loops (a shell `while`/`until`/`for` … `do`, a PowerShell `while (…)` or `do { … }`): it may never end
 * though it names pixelriver (`while true; do pixelriver status; sleep 60; done`), so it never lets a stop through.
 * Read in shellText, where a quote before it opens a shell's script (`bash -c "while …"`).
 */
const LOOP_COMMAND = /(?:^|[;&|({\n"'])\s*(?:(?:while|until|for)\s[\s\S]*?[;\n]\s*do(?:\s|$)|while\s*\(|do\s*\{)/i;
/** A gate command (pixelriver scenario run): its own fresh gate record keeps it waited on past the horizon. */
const GATE_COMMAND = /pixelriver(?:\.mjs|\.cmd)?["']?\s(?:[^;&|\n]*\s)?scenario\s+run\b/i;
/**
 * A PixelRiver command that waits on the owner or serves until stopped: a wait (`turn wait`, `targets wait`, `play
 * wait`, `bakeoff wait`, `wiki edits wait` and the others; `keys add` or `services approve` with `--wait`), `watch` (not `--once`) and
 * `mcp`. No work of the agent's ends it, so it never lets a stop through: a hands-off build keeps building meanwhile,
 * and a row the owner answers holds the stop for its link line (linkReason). `home` and `play` start their page
 * detached and end (so do `home stop` and `play stop`, `notes` and `reply`). Read in shellText: a word in a commit
 * message is no command.
 */
const OWNER_WAIT_COMMAND = /pixelriver(?:\.mjs|\.cmd)?["']?\s+(?:(?:turn|styles|keys|services|bakeoff|targets|play|wiki\s+edits|recipe\s+requests)\s+wait\b|(?:keys\s+add|services\s+approve)\b[^;&|\n]*\s--wait\b|watch\b(?![^;&|\n]*\s--once\b)|mcp\b)/i;
/** A quoted string in a shell command: double quotes (a backslash or PowerShell's backtick escapes) or single. */
const QUOTED = /"(?:[^"\\`]|[\\`][\s\S])*"|'[^']*'/g;
/** A quoted path to the CLI (`node "C:/Tools/plugin/cli/pixelriver.mjs" …`): part of the command, not data. */
const QUOTED_CLI = /pixelriver(?:\.mjs|\.cmd)?$/i;
/** A shell run on the quoted script that follows (`bash -c`, `bash -lc`, `cmd /c`, `pwsh -NoProfile -Command`). */
const SCRIPT_SHELL = /(?:^|[\s;&|(])(?:bash|sh|zsh|cmd(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?)(?:\s+[^\s"';&|]+)*?\s+(?:-\w*c|\/c|-Command)\s*$/i;
/**
 * A command's shell text: its quoted data blanked (`-m "…"`, `--say "…"`: a word in a commit message is no
 * command), a quoted path to the CLI and a shell's quoted script (`bash -c "…"`) kept.
 */
export function shellText(command: string): string {
  return command.replace(QUOTED, (quoted: string, at: number) => (QUOTED_CLI.test(quoted.slice(1, -1)) || SCRIPT_SHELL.test(command.slice(0, at)) ? quoted : '""'));
}
/** A `cd <dir>` before a wait loop (`cd /games/demo && until …`). */
const LEADING_CD = /^\s*(?:cd|Set-Location)\s+(?:"[^"\n]*"|'[^'\n]*'|[^\s;&|]+)[ \t]*(?:&&|;|\n)/i;
/**
 * A shell wait loop that only sleeps, on one line or several (`until grep -q "passed, " gate.log; do sleep 3; done;`):
 * its condition, then `;`, `&&` or a new line before what follows.
 */
const SH_WAIT_LOOP = /^\s*(?:until|while)[ \t]+([^\n]*?)[ \t]*(?:;|\n)\s*do\s+sleep[ \t]+[\d.]+[smhd]?[ \t]*;?\s*done[ \t]*(?:;|&&|\n|$)/i;
/** PowerShell's wait loop that only sleeps (`while (-not (…)) { Start-Sleep -Seconds 3 }`): its condition. */
const PS_WAIT_LOOP = /^\s*while[ \t]*\(([^{}\n]*)\)\s*\{\s*Start-Sleep(?:[ \t]+-(?:Seconds|Milliseconds|s|m))?[ \t]+[\d.]+[ \t]*;?\s*\}[ \t]*(?:;|&&|\n|$)/i;
/** A loop condition that never changes: a constant (`true`, `:`, `[ 1 ]`, `(( 1 ))`, `$true`, `1`) or a sleep. */
const CONSTANT_CONDITION = /^(?:!|-not\b)?\s*(?:true|false|:|\$true|\$false|\d+|\[\[?\s*[^\s\]]*\s*\]\]?|\(\(\s*\d+\s*\)\)|sleep\b.*)$/i;
/**
 * What follows a wait loop that only sleeps at the start of a command's shell text (after a `cd <dir>`, if any): a gate
 * queued behind the running one. Null when there is none, or when the loop may never end: its condition is a constant
 * (`while true`, `while [ 1 ]`, `while ($true)`) or a PixelRiver command (`until pixelriver scenario run …`, a retry
 * loop on a gate that may keep failing).
 */
export function afterWaitLoop(text: string): string | null {
  const body = text.replace(LEADING_CD, '');
  const loop = SH_WAIT_LOOP.exec(body) ?? PS_WAIT_LOOP.exec(body);
  const condition = loop?.[1];
  if (!loop || condition === undefined) return null;
  if (CONSTANT_CONDITION.test(condition.trim()) || PIXELRIVER_COMMAND.test(condition)) return null;
  return body.slice(loop[0].length);
}

/** A JSON object's fields, or null for anything else. */
const fieldsOf = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v)) : null);

/** What one background command the session waits on is. */
export type BackgroundWork = { what: string; since: string | null };

/**
 * The text of a background command whose end the turn can wait on, or null: a PixelRiver command that is no wait on the
 * owner and no server, and no loop that may never end. A gate queued behind a wait loop that only sleeps counts while
 * this session's gate runs (`gateIsMine`: the one it waits for, then its own), as the gate does unqueued.
 */
function waitedOn(command: string, gateIsMine: boolean): string | null {
  // the command as the shell runs it: a word inside a quoted argument (a commit message) is no command
  const text = shellText(command);
  if (!PIXELRIVER_COMMAND.test(command) || OWNER_WAIT_COMMAND.test(text)) return null;
  if (!LOOP_COMMAND.test(text)) return text;
  const queued = afterWaitLoop(text);
  return queued === null || LOOP_COMMAND.test(queued) || !GATE_COMMAND.test(queued) || !gateIsMine ? null : queued;
}

/** A background command as the note names it: from its pixelriver on, 70 characters at most. */
function workWords(command: string): string {
  const words = command.replace(/\s+/g, ' ').trim();
  const from = Math.max(0, words.search(/pixelriver(?:\.mjs|\.cmd)?["']?\s/i));
  return words.slice(from, from + 70);
}

/**
 * The PixelRiver work of this session still running in the background, whose end wakes the turn. Where Claude Code lists
 * its running tasks (hostTasks), the shell commands among them. Else, from the transcript, the PixelRiver
 * commands the main agent started with run_in_background whose task notification has not come (Claude Code's
 * transcript: the launch, the host's backgroundTaskId for it, no <task-notification> naming it and no TaskStop or
 * KillShell of it), started after this session's process last started (heartbeat `processes` under the payload's
 * session id; a payload with none: the host's `processAt`. A launch from before a restart died with the old process
 * and is never notified) and within BACKGROUND_HORIZON_MIN, or a gate launch whose gate record (gate-run.mts) is fresh and this
 * session's (its main agent's, not a helper's). A gate record alone counts for nothing: a gate the owner started in a
 * terminal, or one sent off with `&`, sends no notification. A wait on the owner or a server (OWNER_WAIT_COMMAND) and
 * any other background command (a dev server, a script of the game, a loop) may never end, so it never lets a stop
 * through; only a gate queued behind a wait loop that only sleeps counts, while this session's gate record is live.
 * Never throws.
 */
export function backgroundWork(root: string, payload: Record<string, unknown>, now = new Date()): BackgroundWork[] {
  let since: string | null = null;
  let gateIsMine = false;
  try {
    // this session's own process start: another session started in the game folder since takes nothing away
    since = processStartedAt(root, 'claude', payloadSession(payload));
    gateIsMine = ownGateRun(root, payload, now) !== null;
  } catch {
    // no readable heartbeat
  }
  const tasks = hostTasks(payload);
  if (tasks) return tasks.flatMap((t) => (t.type === 'shell' && t.command !== null && waitedOn(t.command, gateIsMine) !== null ? [{ what: workWords(t.command), since: null }] : []));
  return backgroundCommands(payload, now, { since, gateIsMine });
}

/** This session's live gate run (gate-run.mts), started by its main agent, not a helper; else null. Never throws. */
export function ownGateRun(root: string, payload: Record<string, unknown>, now = new Date()): GateRunRead | null {
  try {
    const session = payloadSession(payload);
    const run = liveGateRun(root, { now: now.getTime() });
    return run && run.agentId === null && session && run.sessionId === session ? run : null;
  } catch {
    return null; // no readable gate record
  }
}

/** The most characters of one command the background note names. */
const NOTE_COMMAND_MAX = 60;
/** What a background PixelRiver command is, for the note: the first that matches, else a command. */
const WORK_KINDS: ReadonlyArray<readonly [RegExp, string]> = [[GATE_COMMAND, 'gate'], [/\splaytest\b/i, 'playtest'], [/\spacket\b/i, 'packet']];

/**
 * The line Claude Code shows the owner when a turn ends while the session's own PixelRiver work runs in the background
 * (backgroundWork), so the turn's end does not look like the end of the work: what runs, and that the agent carries on
 * by itself when it finishes. A gate is named by this session's live gate run (`gate`: gate-run.mts gateRunText, its
 * report path left out), any other command by its kind and command; past the first, only how many more.
 */
export function backgroundNote(work: readonly BackgroundWork[], gate: GateRunRead | null, now = new Date()): string {
  const kinds = work.map((w) => WORK_KINDS.find(([re]) => re.test(w.what))?.[1] ?? 'command');
  const gateAt = kinds.indexOf('gate');
  const first = gate && gateAt >= 0 ? gateRunText({ ...gate, outDir: null }, { now: now.getTime() }) : `${kinds[0]} running (${clampText(work[0].what, NOTE_COMMAND_MAX)})`;
  const more = work.length > 1 ? ` and ${work.length - 1} more` : '';
  return `PixelRiver: ${first}${more} in the background; the agent carries on by itself when ${work.length > 1 ? 'they finish' : 'it finishes'}.`;
}

/**
 * The line Claude Code shows the owner when a turn ends while background helpers are inside their box (the ledger's
 * live runs, backgroundAgents): their names (two at most, then how many more), and that the agent carries on by itself.
 */
export function helpersNote(live: ReadonlyArray<{ name?: unknown }>): string {
  const shown = live.flatMap((a) => (typeof a.name === 'string' && a.name.trim() ? [clampText(a.name.trim(), 40)] : [])).slice(0, 2);
  const rest = live.length - shown.length;
  const who = shown.length ? `${live.length > 1 ? 'helpers' : 'helper'} ${shown.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}` : count(live.length, 'helper');
  return `PixelRiver: ${who} running in the background; the agent carries on by itself when ${live.length > 1 ? 'they finish' : 'it finishes'}.`;
}

/**
 * The live helpers (backgroundAgents) started after this session's host process last started, as backgroundWork reads
 * it: a helper from before a restart died with the old process and never wakes this turn. The ledger keeps no session,
 * so a helper another session started in the game folder since is among them. No readable process start: all of them.
 * The ledger stamps a start to the second, so the process start is read to the second too. Never throws.
 */
function helpersSince<T extends { startedAt?: unknown }>(root: string, payload: Record<string, unknown>, live: readonly T[]): T[] {
  let since: string | null = null;
  try {
    since = processStartedAt(root, 'claude', payloadSession(payload));
  } catch {
    // no readable heartbeat
  }
  const sinceMs = since === null ? NaN : Math.floor(Date.parse(since) / 1000) * 1000;
  if (!Number.isFinite(sinceMs)) return [...live];
  return live.filter((a) => typeof a.startedAt === 'string' && Date.parse(a.startedAt) >= sinceMs);
}

/**
 * The PixelRiver commands started with run_in_background that still run, from the transcript's tail (backgroundWork).
 * `since`: launches before it are gone (the host's process restarted). `gateIsMine`: a live gate of this session's
 * keeps a gate launch waited on past the horizon.
 */
export function backgroundCommands(payload: Record<string, unknown>, now = new Date(), { since = null, gateIsMine = false }: { since?: string | null; gateIsMine?: boolean } = {}): BackgroundWork[] {
  const file = typeof payload?.transcript_path === 'string' ? payload.transcript_path : null;
  if (!file) return [];
  let tail = '';
  let fd = null;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    const len = Math.min(size, BACKGROUND_TAIL);
    const buf = new Uint8Array(len);
    readSync(fd, buf, 0, len, size - len);
    tail = new TextDecoder().decode(buf);
  } catch {
    return [];
  } finally {
    if (fd !== null) closeSync(fd);
  }
  const launches = new Map<string, { command: string; at: string | null }>();
  const taskOf = new Map<string, string>();
  const endedTools = new Set<string>();
  const endedTasks = new Set<string>();
  for (const line of tail.split('\n')) {
    if (line.includes('<task-id>') || line.includes('<tool-use-id>')) {
      for (const m of line.matchAll(/<task-id>([^<\s]{1,80})<\/task-id>/g)) endedTasks.add(m[1]);
      for (const m of line.matchAll(/<tool-use-id>([^<\s]{1,120})<\/tool-use-id>/g)) endedTools.add(m[1]);
    }
    if (!line.includes('run_in_background') && !line.includes('backgroundTaskId') && !line.includes('"TaskStop"') && !line.includes('"KillShell"')) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue; // the first line of the tail is usually cut
    }
    const rec = fieldsOf(parsed);
    if (!rec || rec.isSidechain === true) continue; // a helper's own call: its own notification, not this turn's
    const body = fieldsOf(rec.message)?.content;
    const content: unknown[] = Array.isArray(body) ? body : [];
    const at = typeof rec.timestamp === 'string' && Number.isFinite(Date.parse(rec.timestamp)) ? rec.timestamp : null;
    if (rec.type === 'assistant') {
      for (const block of content) {
        const c = fieldsOf(block);
        if (c?.type !== 'tool_use' || typeof c.id !== 'string') continue;
        const input = fieldsOf(c.input) ?? {};
        if ((c.name === 'Bash' || c.name === 'PowerShell') && input.run_in_background === true && typeof input.command === 'string' && PIXELRIVER_COMMAND.test(input.command)) {
          launches.set(c.id, { command: input.command, at });
        } else if (c.name === 'TaskStop' || c.name === 'KillShell') {
          const id = input.task_id ?? input.shell_id ?? input.id;
          if (typeof id === 'string') endedTasks.add(id);
        }
      }
    } else if (rec.type === 'user') {
      const task = fieldsOf(rec.toolUseResult)?.backgroundTaskId;
      if (typeof task !== 'string') continue;
      for (const block of content) {
        const c = fieldsOf(block);
        if (c?.type === 'tool_result' && typeof c.tool_use_id === 'string') taskOf.set(c.tool_use_id, task);
      }
    }
  }
  const out: BackgroundWork[] = [];
  const sinceMs = since === null ? NaN : Date.parse(since);
  for (const [id, { command, at }] of launches) {
    const task = taskOf.get(id);
    // the host never said it runs in the background (refused, failed to start): nothing runs
    if (!task || endedTasks.has(task) || endedTools.has(id)) continue;
    const rest = waitedOn(command, gateIsMine);
    if (rest === null) continue;
    const atMs = at === null ? NaN : Date.parse(at);
    if (Number.isFinite(atMs) && Number.isFinite(sinceMs) && atMs < sinceMs) continue; // launched before a restart
    if (Number.isFinite(atMs) && now.getTime() - atMs > BACKGROUND_HORIZON_MIN * 60000 && !(gateIsMine && GATE_COMMAND.test(rest))) continue;
    out.push({ what: workWords(command), since: at });
  }
  return out;
}

/**
 * The rows that wait on the owner in this project (turns.mts, loaded only here, once no question or link line lets the
 * stop through; with a live helper, only for its line on Claude Code).
 */
async function ownerRows(root: string, { env = process.env, now = new Date() } = {}) {
  try {
    const { ownerTurns } = await import('../turns.mts');
    return await ownerTurns(root, { env, now });
  } catch {
    return []; // the reader could not load: no row is known to wait
  }
}

/**
 * The one reason a stop is held for the owner's turn, or null: a row has a place in the Home page, and the message
 * did not end with a link line (the caller checked that), so the owner would not know something waits.
 * @param rows the owner's turn (turns.mts ownerTurns)
 */
export function linkReason(rows: readonly Record<string, any>[]) {
  const waiting = (rows ?? []).filter((r) => r.kind !== 'answer');
  if (!waiting.some((r) => r.to)) return null;
  return `the owner has ${count(waiting.length, 'thing')} waiting: end your message with the link line from pixelriver turn`;
}

/** Does another session hold a fresh build lease (this session has an id and is not the holder)? Never throws. */
function drivenElsewhere(root: string, payload: unknown, now: Date) {
  try {
    return otherDriverLine(root, { session: payloadSession(payload), now }) !== null;
  } catch {
    return false;
  }
}

/**
 * Count one more continuation in STOP_BLOCKS_FILE (only those within BLOCK_WINDOW_MIN are kept): false, and the record
 * cleared, when MAX_BLOCKS are already there, so this stop goes through and a later one starts the count again. An
 * unreadable record counts as none; one that cannot be written still blocks (the host's own cap applies).
 */
export function recordBlock(root: string, now = new Date()) {
  const file = path.join(root, STOP_BLOCKS_FILE);
  const since = now.getTime() - BLOCK_WINDOW_MIN * 60000;
  let recent = [];
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8'))?.blocks;
    recent = Array.isArray(kept) ? kept.filter((t) => typeof t === 'string' && Date.parse(t) >= since && Date.parse(t) <= now.getTime()) : [];
  } catch {
    recent = [];
  }
  const full = recent.length >= MAX_BLOCKS;
  if (linkBelowScratch(file)) return !full; // never written through a link
  try {
    ensureScratch(root, { noLinks: true });
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ blocks: full ? [] : [...recent, now.toISOString()] })}\n`);
  } catch {
    // a read-only project: the host's own cap applies
  }
  return !full;
}

/**
 * Is the keep-going hook on for this project: a hands-off build or hooks.keepGoing? `project` is the project as granted on
 * this machine (machine-record.mts grantedProject), as the dispatcher hands it over.
 */
export function keepGoingOn(project: Record<string, unknown> | null | undefined) {
  const hooks = project?.hooks;
  return project?.handsOff === true || (typeof hooks === 'object' && hooks !== null && 'keepGoing' in hooks && hooks.keepGoing === true);
}

/** A helper past its time box: whether the host still runs it (`ended`: it says it does not; `unknown`: nothing says). */
type OverdueAgent = { name: string; notes?: string; agentId?: string; lateMin: number; host: 'ended' | 'unknown' };

/**
 * The background helpers still out. With the host's own list of running tasks (`tasks`, hostTasks) `live` are the helpers
 * and workflows it names, whatever their time box, and a helper started by hand while anything of the host's runs. Without
 * one, the ledger's runs inside their box plus AGENT_GRACE_MIN (the newest run of each name with no doneAt: a reused
 * name's new run, never the old run's doneAt; within AGENT_HORIZON_MIN). `overdue`: the ledger's other open runs past
 * their box.
 */
export function backgroundAgents(root: string, now = new Date(), boxMinutes = 15, tasks: readonly HostTask[] | null = null): { live: Array<{ name: string; startedAt?: string }>; overdue: OverdueAgent[] } {
  const helpers = (tasks ?? []).filter((t) => HELPER_TASKS.has(t.type));
  const unnamed = new Map(helpers.map((t, i) => [normAgentId(t.id) ?? `#${i}`, t]));
  const live: Array<{ name: string; startedAt?: string }> = [];
  const overdue: OverdueAgent[] = [];
  for (const a of readAgentRuns(root)) {
    const start = Date.parse(a.startedAt ?? '');
    if (a.doneAt || a.supersededAt || !Number.isFinite(start) || now.getTime() - start > AGENT_HORIZON_MIN * 60000) continue;
    const id = normAgentId(a.agentId);
    const box = typeof a.box === 'number' && a.box > 0 ? a.box : boxMinutes;
    const late = Math.floor((now.getTime() - start) / 60000 - box);
    const inBox = late <= AGENT_GRACE_MIN;
    const runs = tasks === null ? inBox : id !== null ? unnamed.delete(id) : inBox && tasks.length > 0;
    if (runs) live.push(a);
    else if (!inBox) overdue.push({ name: a.name, ...(a.notes ? { notes: a.notes } : {}), ...(id ? { agentId: id } : {}), lateMin: late, host: tasks !== null && id !== null ? 'ended' : 'unknown' });
  }
  // a helper or workflow the ledger does not hold
  for (const t of unnamed.values()) live.push({ name: t.label ?? t.type });
  return { live, overdue };
}

/**
 * The last assistant message's text and tool calls: the payload's own field (Codex: last_assistant_message), else the
 * tail of the transcript (Claude Code: transcript_path, one JSON object per line).
 */
export function lastAssistant(payload: Record<string, unknown> | null | undefined): { text: string; tools: string[] } | null {
  if (typeof payload?.last_assistant_message === 'string') return { text: payload.last_assistant_message, tools: [] };
  const file = typeof payload?.transcript_path === 'string' ? payload.transcript_path : null;
  if (!file) return null;
  let tail = '';
  let fd = null;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    const len = Math.min(size, TRANSCRIPT_TAIL);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    tail = buf.toString('utf8');
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
  const lines = tail.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    let rec;
    try {
      rec = JSON.parse(lines[i]);
    } catch {
      continue; // the first line of the tail is usually cut
    }
    if (rec?.type !== 'assistant') continue;
    const content = Array.isArray(rec.message?.content) ? rec.message.content : typeof rec.message?.content === 'string' ? [{ type: 'text', text: rec.message.content }] : [];
    const text = content.filter((c: unknown) => field(c, 'type') === 'text' && typeof field(c, 'text') === 'string').map((c: unknown) => field(c, 'text')).join('\n');
    const tools = content.filter((c: unknown) => field(c, 'type') === 'tool_use' && typeof field(c, 'name') === 'string').map((c: unknown) => field(c, 'name'));
    if (text.trim() || tools.length) return { text, tools };
  }
  return null;
}

/** Did the last assistant message ask the user something (a question tool, or a line ending in "?" near its end)? */
export function askedQuestion(payload: Record<string, unknown> | null | undefined) {
  const last = lastAssistant(payload);
  if (!last) return false;
  // a question tool whose result is the answer (owner-words.mts QUESTION_TOOL_RE): the turn ends to wait for it. An
  // asynchronous one is not among them: its turn has no answer to wait for by ending (question-wait.mts)
  if (last.tools.some((t) => QUESTION_TOOL_RE.test(t))) return true;
  const lines = last.text.split('\n').map((l) => l.replace(/[*_`)"'\]\s]+$/, '')).filter((l) => l.trim());
  return lines.slice(-4).some((l) => l.endsWith('?'));
}

/** Does plan.md have a ticked task (any checked box)? */
function planHasTick(root: string, project: StopProject | null) {
  try {
    const text = readFileSync(path.join(wikiRootFor(root, project), 'plan.md'), 'utf8').replace(/\r\n?/g, '\n');
    return checklistItems({ path: 'plan.md', text }, null).some((it) => it.ticked);
  } catch {
    return false;
  }
}

/**
 * The stage the hooks go by: pixelriver/project.json `stage` (trimmed, lower case); unset, `building` once plan.md has a
 * ticked task (a build whose agent never ran `pixelriver project set stage=building`), else '' (no build yet: the interview).
 * Without a root an unset stage stays ''. A stage that is no string reads as 'unknown'.
 */
export function hookStage(root: string | null, project: StopProject | null) {
  const raw = project?.stage;
  if (typeof raw === 'string' && raw.trim()) return raw.trim().toLowerCase();
  if (raw != null && typeof raw !== 'string') return 'unknown';
  return root && planHasTick(root, project) ? 'building' : '';
}

/**
 * Is the project still in the interview: stage `interviewing`, or unset while plan.md has no ticked task (hookStage)?
 * Its design round ends on the read-back.
 */
export function designRound(project: StopProject | null, root: string | null = null) {
  return DESIGN_STAGES.has(hookStage(root, project));
}

/** Does the last assistant message end with a local review page's link line (REVIEW_LINK_LINE)? */
export function endsWithReviewLink(payload: Record<string, unknown> | null | undefined) {
  const last = lastAssistant(payload);
  if (!last) return false;
  const line = last.text.split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? '';
  return REVIEW_LINK_LINE.test(line);
}

/**
 * The plan's work: per milestone (`### M<n>`) its open tasks (unticked, not "n/a:" or "left open:", not under a bulk
 * left-open line); `current` is the first milestone with any.
 */
export function planWork(root: string, project: StopProject | null): { current: { id: string; open: number; next: string } | null; open: number } {
  let text = '';
  try {
    text = readFileSync(path.join(wikiRootFor(root, project), 'plan.md'), 'utf8').replace(/\r\n?/g, '\n');
  } catch {
    return { current: null, open: 0 };
  }
  const page = { path: 'plan.md', text };
  const covered = bulkOpenCover(page, { budgetSet: Boolean(budgetOf(project)) });
  const open = checklistItems(page, null).filter((it) => !it.ticked && !OPEN_OK_RE.test(it.text) && !covered(it.line));
  const inMilestone = open.filter((it) => it.milestone !== null).sort((a, b) => a.milestone! - b.milestone! || a.line - b.line);
  const first = inMilestone[0] ?? open[0] ?? null;
  if (!first) return { current: null, open: 0 };
  const same = open.filter((it) => it.milestone === first.milestone);
  return { current: { id: first.milestone === null ? 'plan.md' : `M${first.milestone}`, open: same.length, next: first.text.split(/\s[—–]\s|\s--?\s/)[0].slice(0, 120) }, open: open.length };
}

/**
 * How every continuation starts. Copilot sends a block's reason back as the next user prompt (and fires
 * userPromptSubmitted for it), so the prompt hook skips a prompt that starts with this: it is PixelRiver's, not the owner's.
 */
export const CONTINUATION_LEAD = 'PixelRiver hands-off build:';

/** When the owner last wrote is named in the continuation while it is at most this many minutes ago: it may be the word to stop. */
const OWNER_RECENT_MIN = 30;

/**
 * What an agent past its time box needs. One the host tracks (an agent id) and has not reported ended may simply still
 * be at work, so it is never called gone; one the host says it no longer runs has its work picked up.
 */
function overdueText(a: OverdueAgent) {
  const notes = `its notes${a.notes ? ` (${a.notes})` : ''}`;
  if (a.host === 'ended') return `Helper ${a.name} no longer runs and never reported: use what ${notes} hold, do only what is missing, then pixelriver agent done ${a.name}.`;
  if (a.agentId) return `Helper ${a.name} is ${a.lateMin} min past its time box with no end reported, so it may still be at work: ${notes} hold what it has so far.`;
  return `Background agent ${a.name}'s box ended ${a.lateMin} min ago with no "pixelriver agent done": once it has stopped, use what ${notes} hold and do only what is missing.`;
}

/**
 * The continuation: how to pause instead when the owner asked for it, the next open task, any overdue agent, and the
 * budget's "now" (while the last critic round waits for its window: when it opens and the work until then). It never
 * says where the owner is: a hook knows only when they last wrote.
 */
function continuation({ root, project, report, overdue, host = 'claude', now: at = new Date() }: { root: string; project: StopProject; report: ReturnType<typeof budgetReport>; overdue: OverdueAgent[]; host?: string; now?: Date }) {
  const wrote = ownerLastWrote(root);
  const ago = wrote === null ? null : at.getTime() - wrote;
  const asked = ago !== null && ago < OWNER_RECENT_MIN * 60_000 ? `The owner last wrote ${agoWords(ago)}: if they asked` : 'If the owner asked';
  const parts = [`${CONTINUATION_LEAD} not done yet, so keep going (a stop now ends the build early). ${asked} to pause or stop, run pixelriver hold "<their words>" and stop instead: every stop then goes through until pixelriver hold --end.`];
  for (const a of overdue.slice(0, 3)) parts.push(overdueText(a));
  const work = planWork(root, project);
  if (work.current) {
    parts.push(`${work.current.id} has ${count(work.current.open, 'open task')} (next: ${work.current.next}); ${work.open} open in plan.md in all.`);
  } else {
    const finishing = project.stage === 'finishing';
    parts.push(`plan.md has no open task and the stage is ${project.stage ?? 'unset'}: ${finishing ? 'Finishing next' : 'stage=finishing first, then Finishing'} (ship checks, the done audit, stage=done, the final note).`);
  }
  const now = report?.set ? report.now : null;
  if (now?.target) parts.push(`Budget now: ${now.id}, by ${fmtClock(now.by)}: ${now.target}.`);
  parts.push(host === 'claude' ? STOP_RULE : STOP_RULE_ELSEWHERE);
  return parts.join(' ').slice(0, REASON_MAX);
}

/**
 * When a stop is right, as this hook reads it, and what it saw: the pre-tool hook's sleep-loop denial (CLAUDE_WAIT_RULE)
 * says the same about waiting.
 */
export const STOP_RULE = 'Stopping is right only to ask the user a question (or hand them a page), when they asked to pause, at stage=done or past the budget, or to wait while background work runs: a helper still at work (the hooks record each one, resumed ones too: pixelriver agent list), or a PixelRiver command you started with run_in_background (a gate, a packet, not a wait on the owner; its task notification wakes you). None runs now, so start the work named above; never register a helper the hooks record under a second name. pixelriver status has the rest.';
/** STOP_RULE on a host that sends no task notification (Codex, Copilot): only a helper inside its box counts. */
export const STOP_RULE_ELSEWHERE = 'Stopping is right only to ask the user a question (or hand them a page), when they asked to pause, at stage=done or past the budget, or while a background agent is inside its time box (pixelriver agent list). None is, so start the work named above. pixelriver status has the rest.';
