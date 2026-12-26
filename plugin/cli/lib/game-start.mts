// What the start of a new game still owes its owner before the build, read from recorded state alone, so a command
// can say it at the moment it matters. A new game is before its build until project.json holds `start.build`, the
// record `pixelriver project set stage=building` writes (commands/project.mts; a later stage too, so none is a way
// around). That command is refused while:
// - the design the read-back reads is not written (the interview's pages still hold their template markers);
// - the look is not settled: the look review is not locked (the owner's pick), and the owner has not waived target
//   images in their own words (`pixelriver project set look=waived --user-approved …`, kept as `start.look`);
// - there is no go-ahead from the owner: their reply to the read-back, quoted with --user-approved, or their press of
//   "Approve and build" on this design in Studio (`round`, interview.mts), which needs no words.
// An owner who ordered the build ("go make me a game about moths": `pixelriver project set build=ordered
// --user-approved …`, kept as `start.order`) owes no pick and no go-ahead: the design is still written and a round they
// sent still answered, while the look goes to them beside the build. The order is no hands-off build (they are around)
// and grants nothing else, no spending above all; `build=null` takes it back, after the start too, and the look and the
// design wait for them again.
// A hands-off build the owner asked for in words (`start.handsOff`, granted on this machine) owes only the answer to a
// round they sent; an unattended run owes nothing and is recorded as such. Neither is refused over pages still to write:
// `pixelriver status` names the pages and the plan before the stage. `pixelriver scaffold <stack>`
// (commands/scaffold.mts), the build's first step, is refused until the start is recorded, and `pixelriver status`
// prints the same as its `start:` line, before the build and after it (the words it started on).
// The skills say all of this in sentences (pixelriver-new-game, The way to the first code); this is what holds when a
// sentence is passed over, on every host, with or without hooks.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readTargets } from './game-targets.mts';
import { isRecord } from './guards.mts';
import { chosenInterviewMode } from './interview-services.mts';
import { grantedProject } from './machine-record.mts';
import { legacyPending, newestReview, readSends, readSummaries, reviewImages } from './play-review.mts';
import { controlOf, orderOf } from './project.mts';
import { CONSTANTS_FILE } from './scaffold.mts';
import { pixelriverHome } from './services/home.mts';
import { unattendedReason } from './unattended.mts';
import { BRIEF_FILE, BRIEF_STUB_MARK, checklistItems, wikiRootFor } from './wiki.mts';

export { orderOf } from './project.mts';

type Env = Record<string, string | undefined>;
type Project = Record<string, unknown> | null | undefined;

/** The stages of a build that has begun. */
const BUILD_STAGES: readonly string[] = Object.freeze(['building', 'finishing', 'done']);
/** The pages the design read-back reads from: an interview that reached its end has written each (no template marker left). */
export const DESIGN_PAGES = Object.freeze(['game.md', 'design/concept.md', 'design/core-loop.md', 'design/scope.md', 'art/direction.md', 'plan.md']);
/** The brief Studio saves when the owner sends it (game-brief.mts). */
export const GAME_BRIEF_FILE = '.pixelriver/game-brief.json';
/** The marker `pixelriver init` leaves where a page is not written yet. */
const UNWRITTEN_MARK = 'TODO(pixelriver)';

/** An entry of project.json `start` (`build`, `order`, `handsOff` or `look`), or null. */
function startRecord(project: Project, key: 'build' | 'order' | 'handsOff' | 'look'): Record<string, unknown> | null {
  const start = isRecord(project?.start) ? project.start : null;
  return start && isRecord(start[key]) ? start[key] : null;
}
const wordsOf = (record: Record<string, unknown> | null) => (record && typeof record.userApproved === 'string' && record.userApproved.trim() ? record.userApproved : null);

/**
 * Is this a new game whose build has not started: made by `pixelriver init --mode new`, with no `start.build` on
 * record? Neither the stage nor a ticked plan task says a build began: `pixelriver init` leaves the stage unset, and a
 * tick is one command. Two things mark a game that was already being built before the start was recorded, and such a
 * game is never held: its stage already says building, finishing or done (the older CLI set it, with no record), or
 * the starter is in place (`src/core/constants.ts`, which only the stack scaffold writes). Neither speaks for a game
 * with an order to build on record: its start is recorded, and an order taken back after the start puts a game with
 * code before its build again. An onboarded game (`mode: existing`) has no interview to close.
 */
export function beforeBuild(root: string, project: Project): boolean {
  if (!project || project.mode !== 'new' || startRecord(project, 'build')) return false;
  if (startRecord(project, 'order')) return true;
  const stage = typeof project.stage === 'string' ? project.stage.trim().toLowerCase() : '';
  return !BUILD_STAGES.includes(stage) && !existsSync(path.join(root, CONSTANTS_FILE));
}

/**
 * Where the look stands before the build:
 * - `locked`: a game lock since the newest round opened and since the owner's newest send (or a lock with no round:
 *   a picture they gave);
 * - `waived`: the owner said to build without target images, and sent nothing since;
 * - `none`: nothing was shown and nothing is locked;
 * - `with-owner`: the newest round is not sent yet;
 * - `unanswered`: the first approved round still owed a summary, including an earlier round before an append.
 * - `answered`: a summary since their newest send, and no lock. `svg`: every item of the round is drawn in code, which
 *   locks only once the game's Chromium is installed, after the scaffold; such a round is also answered by a summary
 *   since it opened when they replied in chat and sent nothing (a picture round answered in chat is locked instead).
 * - `recovery`: an unreadable history or unconfirmed legacy send cannot settle the look (`locked`: the game was locked
 *   since the newest round opened, so no build under way waits for it).
 */
export type Look =
  | { state: 'locked'; lock: number }
  | { state: 'waived'; words: string }
  | { state: 'none' }
  | { state: 'with-owner'; round: number; ended?: true }
  | { state: 'unanswered'; round: number; pending: boolean; newer?: number; replyTo?: string; ended?: boolean }
  | { state: 'recovery'; reason: 'history' | 'legacy' | 'legacy-ended'; locked?: true }
  | { state: 'answered'; round: number; svg: boolean };

/** Is this look (lookState, or one kept with a start) enough for the owner's go-ahead to start the build? */
export const lookSettled = (look: unknown) => isRecord(look) && (look.state === 'locked' || look.state === 'waived' || (look.state === 'answered' && look.svg === true));

/** The locks of the game's whole look (a subject's lock, one character's, is not it), oldest first. */
function gameLocks(root: string) {
  const t = readTargets(root);
  return t.ok ? (t.data?.locks ?? []).filter((l) => l.scope === 'game') : [];
}

export function lookState(root: string, project: Project): Look {
  const waiver = startRecord(project, 'look');
  const waivedAt = waiver && typeof waiver.at === 'string' ? Date.parse(waiver.at) : NaN;
  // the waiver's time has whole seconds: a send in the same second counts as before it
  const waived = (since: number): Look | null => (waiver && !(Math.floor(since / 1000) * 1000 > waivedAt) ? { state: 'waived', words: wordsOf(waiver) ?? '' } : null);
  const locks = gameLocks(root);
  let session: ReturnType<typeof newestReview> = null;
  try {
    session = newestReview(root, { open: true }) ?? newestReview(root);
  } catch {
    session = null;
  }
  const latest = session?.review.rounds?.at(-1);
  if (!session || !latest) {
    const lock = locks.at(-1);
    return lock ? { state: 'locked', lock: lock.n } : waived(-Infinity) ?? { state: 'none' };
  }
  const opened = Date.parse(latest.at);
  // a lock's time has whole seconds: one in the same second counts as after (play-review.mts roundUnsent)
  const lockSince = (ms: number) => locks.filter((l) => Date.parse(l.at) >= Math.floor(ms / 1000) * 1000).at(-1);
  const recovery = (reason: 'history' | 'legacy' | 'legacy-ended'): Look => ({ state: 'recovery', reason, ...(lockSince(opened) ? { locked: true } : {}) });
  let sends: ReturnType<typeof readSends>;
  try {
    sends = readSends(root, session.id);
  } catch {
    return recovery('history');
  }
  if (legacyPending(sends)) return recovery(session.ended ? 'legacy-ended' : 'legacy');
  // Versioned sends carry their round. Preserve the existing time fallback only for delivered old receipts.
  const decisions = new Map<number, { at: number; pending: boolean; replyTo?: string }>();
  for (const s of sends) {
    const at = Date.parse(s.at);
    const round = s.round ?? (s.delivered && at >= opened ? latest.r : null);
    if (round === null) continue;
    if (round > latest.r) return recovery('history');
    decisions.set(round, { at, pending: !s.delivered, ...(s.round ? { replyTo: session.id + '/' + s.k } : {}) });
  }
  const newestSend = decisions.get(latest.r)?.at;
  const lock = lockSince(newestSend ?? opened);
  if (lock) return { state: 'locked', lock: lock.n };
  const waive = waived(Math.max(...sends.map(s => Date.parse(s.at))));
  if (waive) return waive;
  const summaries = readSummaries(root, session.id);
  const answered = (round: number, at: number, replyTo?: string) => summaries.some(s => s.r === round &&
    (s.replyTo !== undefined ? s.replyTo === replyTo : typeof s.at === 'string' && Date.parse(s.at) >= at));
  for (const [round, decision] of decisions) {
    if (answered(round, decision.at, decision.replyTo)) continue;
    if (round !== latest.r && lockSince(decision.at)) continue;
    return { state: 'unanswered', round, pending: decision.pending, ...(round !== latest.r ? { newer: latest.r } : {}),
      ...(decision.replyTo && !session.ended ? { replyTo: decision.replyTo } : {}), ...(session.ended ? { ended: true } : {}) };
  }
  const items = reviewImages(root, session.id).filter((im) => im.round === latest.r);
  const svg = items.length > 0 && items.every((im) => typeof im.source === 'string' && /\.svg$/i.test(im.source));
  if (newestSend !== undefined || (svg && answered(latest.r, opened))) return { state: 'answered', round: latest.r, svg };
  return { state: 'with-owner', round: latest.r, ...(session.ended ? { ended: true } : {}) };
}

/**
 * What the design still lacks for a read-back: the pages of DESIGN_PAGES that are missing or still hold the template's
 * marker, and a plan with no task. Empty when all are written, and when neither an interview nor an ordered build began
 * here: the brief still holds its stub, no page is written and nothing else shows one (`begun`: a look-review round
 * exists, the owner sent a brief in Studio, or they ordered the build). A game someone starts by hand has no read-back to
 * wait for. This tells a
 * design that was never written from one that was; it cannot tell which questions were asked, or a page written from
 * the owner's answers from one the agent made up.
 */
export function designOwed(root: string, project: Project, { begun = false }: { begun?: boolean } = {}): string[] {
  let wiki: string;
  try {
    wiki = wikiRootFor(root, project ?? null);
  } catch {
    return ['pixelriver/project.json paths.wiki (it names no folder inside the project)'];
  }
  const owed: string[] = [];
  for (const page of DESIGN_PAGES) {
    let text: string | null = null;
    try {
      text = readFileSync(path.join(wiki, page), 'utf8');
    } catch {
      text = null;
    }
    if (text === null) owed.push(`${page} (missing)`);
    else if (text.includes(UNWRITTEN_MARK)) owed.push(page);
    else if (page === 'plan.md' && !checklistItems({ path: 'plan.md', text: text.replace(/\r\n?/g, '\n') }, null).length) owed.push('plan.md (no task)');
  }
  if (owed.length < DESIGN_PAGES.length || begun) return owed;
  let brief: string | null = null;
  try {
    brief = readFileSync(path.join(root, BRIEF_FILE), 'utf8');
  } catch {
    brief = null;
  }
  return brief === null || brief.includes(BRIEF_STUB_MARK) ? [] : owed;
}

/**
 * Whose word starts the build: `unattended` (nobody is there: PIXELRIVER_UNATTENDED=1 or CI=true), `hands-off` (the
 * owner asked for it in words, `start.handsOff`, and this machine holds that yes), `hands-off-here` (project.json says
 * hands-off without those words, or this machine has no record of the yes: it grants nothing here), `ordered` (the
 * owner ordered the build in words, `start.order`, and is around), else `owner`.
 */
export type StartBy = 'owner' | 'ordered' | 'hands-off' | 'hands-off-here' | 'unattended';
/**
 * Where a new game's start stands before the build (startState). `brief`: the owner sent a brief in Studio, which holds the
 * frame they picked there. `interview`: nothing here shows that an interview began (no brief in Studio, no picture shown or
 * locked, no design page written), so it is the first step of a start that waits for the owner. `design`: the pages still
 * to write (designOwed); under hands-off and unattended the next step, and no reason to refuse the start (startCheck).
 */
export type StartState = { by: StartBy; look: Look; design: string[]; brief?: true; interview?: 'owed' };
/** The Studio round that stands (interview.mts interview), as far as the start reads it: the interview, or a design review. */
export type StudioRound = { round: string; state: 'pending' | 'sent'; plan: { review?: string }; decision?: 'build' | 'accept' | 'revise'; feedback?: string;
  pressedAt?: string; chatPending?: true; after?: string[]; lapsed?: true };

/** Whose word starts the build here (StartBy). */
function startBy(root: string, project: Project, env: Env): StartBy {
  if (unattendedReason(env)) return 'unattended';
  const granted = project ? grantedProject(root, project, { env }) : null;
  if (controlOf(granted) === 'hands-off' && wordsOf(startRecord(project, 'handsOff'))) return 'hands-off';
  if (controlOf(project) === 'hands-off') return 'hands-off-here';
  return orderOf(project) ? 'ordered' : 'owner';
}

export function startState(root: string, project: Project, { env = process.env }: { env?: Env } = {}): StartState {
  const by = startBy(root, project, env);
  const look = lookState(root, project);
  // a brief sent in Studio or a look-review round is what shows an interview was held (a lock alone may be a picture a
  // person locked by hand)
  const brief = existsSync(path.join(root, GAME_BRIEF_FILE));
  let shown = brief;
  try {
    shown ||= Boolean((newestReview(root, { open: true }) ?? newestReview(root))?.review.rounds?.length);
  } catch {
    // a review that does not read shows none (lookState says so)
  }
  const none = by === 'owner' && !shown && look.state === 'none' && designOwed(root, project, { begun: true }).length === DESIGN_PAGES.length;
  return {
    by, look, design: by === 'hands-off-here' ? [] : designOwed(root, project, { begun: shown || by !== 'owner' }),
    ...(brief ? { brief } : {}), ...(none ? { interview: 'owed' as const } : {}),
  };
}

/** The command that starts the build with the owner's go-ahead. */
export const START_COMMAND = 'pixelriver project set stage=building --user-approved "<their reply, word for word>"';
/** The same after the owner pressed "Approve and build" on the design in Studio and wrote nothing beside it: the round says it. */
export const PRESSED_COMMAND = 'pixelriver project set stage=building';
/**
 * The owner's press of "Approve and build" on a design in Studio, with the reply beside it and what they wrote there since
 * that has its answer (`after`). It starts the build while it `stands`. Not while a message they wrote after it waits for
 * one (`question`), nor once the design changed (`lapsed`) or their order to build was taken back after it (`void`).
 */
export type Press = { round: string; reply: string; after: string[]; state: 'stands' | 'question' | 'lapsed' | 'void' };
/** The press on the round that stands, or null: a sent brief, an open review and an approval that did not name the build are none. */
export function pressOf(project: Project, round: StudioRound | null): Press | null {
  if (round?.state !== 'sent' || !round.plan.review || round.decision !== 'build') return null;
  const order = startRecord(project, 'order');
  // the record has whole seconds: a press in the second of the take-back is older than it
  const back = typeof order?.takenBack === 'string' ? Date.parse(order.takenBack) : NaN;
  const at = Date.parse(round.pressedAt ?? '');
  const before = !Number.isNaN(back) && !(Math.floor(at / 1000) * 1000 > back);
  return { round: round.round, reply: round.feedback?.trim() ?? '', after: round.after ?? [], state: before ? 'void' : round.lapsed ? 'lapsed' : round.chatPending ? 'question' : 'stands' };
}
/** Where the design goes back to the owner from. */
const REVIEW_AGAIN = 'pixelriver guide studio-interview --section "The design review"';
/** What they wrote in Studio after the press, quoted for the agent that answered it. */
const pressAfter = (press: Press) => press.after.map((s) => `"${s.replace(/\s+/g, ' ').trim().slice(0, 200)}"`).join(' and ');
/** The command that goes on from the press as it is. */
const pressFix = (press: Press) => (press.state === 'question' ? `pixelriver home --wait-for ${press.round} --json` : press.state !== 'stands' ? REVIEW_AGAIN : press.reply ? START_COMMAND : PRESSED_COMMAND);
/** Where the press stands and what follows from it, for every text that leads an agent on from it. */
export function pressLine(press: Press): string {
  const pressed = 'the owner pressed "Approve and build" on the design in Studio';
  if (press.state === 'void') return `${pressed}, and their order to build was taken back after it, so that press counts for nothing any more: send them the design again (${pressFix(press)}) and wait for their answer`;
  if (press.state === 'lapsed') return `${pressed}, and the design changed after it (a page or the brief), so that press lapsed: send them the changed design (${pressFix(press)}) and wait for their answer`;
  if (press.state === 'question') return `${pressed} and wrote there since. That waits for your answer, and no build starts before it has one: read it (${pressFix(press)}), answer it (pixelriver home --reply-to <id> --response <file>), and start only where it does not hold the build back`;
  const reply = press.reply ? ` and wrote a reply beside it: read it first (pixelriver home --wait-for ${press.round} --json)` : '';
  const since = press.after.length ? `, and wrote there since: ${pressAfter(press)}` : '';
  return reply || since ? `${pressed}${reply}${since}. Unless what they wrote holds the build back, and before you edit a design page: ${pressFix(press)}`
    : `${pressed}. That is their yes with no words to quote, for the design as it is, so before you edit a page of it: ${PRESSED_COMMAND}`;
}
/** The command that records the owner's order to build, which waits for neither the look nor a go-ahead. */
export const ORDER_COMMAND = 'pixelriver project set build=ordered --user-approved "<their order, word for word>"';
/** Which words are an order, for every refusal that names ORDER_COMMAND. */
const ORDER_WHEN = 'Only if their own words ordered this game built ("go make me a game about moths", "just build it") and they did not ask for the interview (in words or in Studio\'s settings) or to see the look or the design first';
/** The command that records the owner's words to build without target images. */
export const WAIVE_COMMAND = 'pixelriver project set look=waived --user-approved "<their words>"';

/**
 * What the look owes, for the owner (every unsettled state) or under an ordered or hands-off build (only their unanswered
 * round); null when nothing. `brief`: their Studio brief is in (StartState), so the look is the frame it holds.
 */
function lookOwedText(look: Look, by: StartBy, brief = false): string | null {
  const review = 'pixelriver targets review <state>=<file>…';
  const lock = 'pixelriver targets lock <state>=<file>…';
  if (look.state === 'recovery') {
    if (look.reason === 'history') return 'Studio could not verify the review history. Keep the files and restore the complete review from a trusted backup before continuing';
    if (look.reason === 'legacy-ended') return `an earlier send has no saved version and the review ended. Keep the files and ask the owner to confirm their feedback in a new review (${review})`;
    return `an earlier send has no saved version. Ask the owner to check and replace it in Studio. If locked, keep the files and ask again in a new review (${review})`;
  }
  if (look.state === 'unanswered') {
    if (look.ended) return `round ${look.round} ended without an answer. Confirm the owner's decision before locking it (${lock}) or start another review (${review})`;
    const pickup = look.pending
      ? `run pixelriver turn wait --only mark --timeout 1s. Use only the approved result for round ${look.round}. If it is missing, recheck pixelriver status before continuing`
      : `use the approved result for round ${look.round}. If the result was lost, ask the owner to confirm their feedback`;
    const next = look.newer ? `check pixelriver status for the newer round ${look.newer}`
      : `show them new versions with their notes applied and the screens not shown yet (${review}), or lock what they picked (${lock})`;
    const target = look.replyTo ? `--reply-to ${look.replyTo}` : `--round ${look.round}`;
    return `the owner sent round ${look.round} and it needs a summary. First ${pickup}. Answer with pixelriver targets summary <file.md> ${target}, then ${next}`;
  }
  if (by !== 'owner' || lookSettled(look)) return null;
  if (look.state === 'with-owner' && look.ended) return `round ${look.round} ended without a send. Ask the owner what to keep or show a new round (${review})`;
  if (look.state === 'with-owner') return `round ${look.round} of the look review is with the owner and not sent yet: end your message with its link line (pixelriver turn) and wait for their marks, or, when they answered in chat, lock what they picked (${lock}; a frame drawn in code: write the round summary, it locks after the scaffold); the build starts after that`;
  if (look.state === 'answered') return `round ${look.round} of the look review has your summary and no lock: show the owner the new versions or the next screens (${review}) and take their marks, or lock the look they picked (${lock})`;
  if (brief) return `the look is not locked: lock the gameplay frame they picked in Studio as it is, with no second review of it (pixelriver guide game-targets --section "4. The lock"; pixelriver targets lock gameplay=<file>); only when their brief holds none, show them target frames first (${review})`;
  return `no target image was shown and nothing is locked: make mock screenshots of the game and show them (pixelriver-target-art; ${review}; its link line ends your message, and where no page can open the numbered images go in chat), take the owner's picks and notes, make new versions where they ask, then lock (${lock}); a picture they gave as the look is locked the same way; only if they said in their own words to build without target images: ${WAIVE_COMMAND}`;
}

/** The refusal of the build's start while the start owes the owner more than their go-ahead. */
function owedRefusal(parts: string[], by: StartBy, press: Press | null) {
  const list = parts.length === 1 ? parts[0] : parts.map((p, i) => `(${i + 1}) ${p}`).join('; ');
  const then = press ? `Then: ${pressLine(press)}` : by === 'owner' ? `Then, with the owner's yes to the design read-back (read it back only if they have not answered it yet): ${START_COMMAND}. ${ORDER_WHEN}: ${ORDER_COMMAND}; the look then goes to them beside the build` : 'Then: pixelriver project set stage=building';
  return `stage refused: before this game's build starts: ${list}. ${then}`;
}

/** The refusal of a later stage in a new game whose build has not started: the start is `stage=building`, and no other. */
export const START_FIRST_REFUSAL =
  'stage refused: this new game\'s build has not started, so there is nothing to finish yet: start it first (pixelriver project set stage=building; pixelriver status has a start: line with what the start still owes)';

/** The refusal of a stage past the interview with no go-ahead from the owner and no hands-off build. */
export const GO_AHEAD_REFUSAL =
  `stage refused: this game's build has no go-ahead from its owner on record. If they already answered the design read-back with a yes: ${START_COMMAND}. If not: read the design back to them in chat (pixelriver guide design-round, §1: the read-back), ending "Does this match? Yes, or tell me what to change", and wait for their reply: end your turn, and where your host hands you their messages inside a running turn, take no build step until that reply comes. ${ORDER_WHEN}: ${ORDER_COMMAND} first. A build they asked to run without them: pixelriver project set handsOff=true --user-approved "<their words>" first. Never your own words, a default, an acknowledgement or a host's approval prompt`;

/** The refusal when project.json says hands-off without the owner's words on record, or this machine holds no record of that yes. */
export const HANDS_OFF_HERE_REFUSAL =
  'stage refused: pixelriver/project.json says this build is hands-off, but the owner\'s words for it are not on record here (it was set before PixelRiver asked for them, it came with a copied project, or a run could not write the PixelRiver home), so it starts no build. If the owner asked for a build that runs without them: pixelriver project set handsOff=true --user-approved "<their words>" where it can write the PixelRiver home (a sandboxed shell needs its approval for that one command), then set the stage. If they did not: pixelriver project set handsOff=false, then the read-back and their go-ahead';

/** The refusal of the stack scaffold in a new game whose build has not started. */
const NOT_STARTED = 'scaffold refused: this new game\'s build has not started (pixelriver/project.json has no start on record), and the stack scaffold is the build\'s first step.';
const SCAFFOLD_HOLD =
  `${NOT_STARTED} Start the build first, with the owner's go-ahead: ${START_COMMAND} (an order to build on record, a hands-off build they asked for, or an unattended run: pixelriver project set stage=building); it is refused while the start still owes the owner something, and says what. ${ORDER_WHEN}: ${ORDER_COMMAND} first. A person starting a game by hand, with no interview and no target images, says both in their own words: ${WAIVE_COMMAND}, then the stage. The view alone needs no stack: pixelriver scaffold --orientation <o> [--pixel-art]`;

/** The scaffold's refusal and its `fix:` line: the command that starts the build here, or what goes on from the owner's press in Studio. */
export function scaffoldHold(root: string, project: Project, { env = process.env, round = null }: { env?: Env; round?: StudioRound | null } = {}) {
  const by = startBy(root, project, env);
  const press = by === 'owner' ? pressOf(project, round) : null;
  if (press) return { message: `${NOT_STARTED} Start it first: ${pressLine(press)}. The view alone needs no stack: pixelriver scaffold --orientation <o> [--pixel-art]`, fix: pressFix(press) };
  return { message: SCAFFOLD_HOLD, fix: by === 'owner' || by === 'hands-off-here' ? START_COMMAND : 'pixelriver project set stage=building' };
}

/**
 * What a stage set past the interview checks (project.mts setProject, `startCheckOf`): null when `project` (as it was
 * before the command) is no new game before its build; else who starts it (`by`: hands-off-here never does), the
 * refusal for what the start still owes whoever speaks, and the refusal to give when the owner's words are missing.
 * `round`: the Studio round that stands (interview.mts startRound); `press`: the owner's press of "Approve and build" on it.
 */
export function startCheck(root: string, project: Project, { env = process.env, round = null }: { env?: Env; round?: StudioRound | null } = {}): { by: Exclude<StartBy, 'hands-off-here'>; refusal: string | null; goAhead: string; first: string; record: Record<string, unknown>; press?: Press; note?: string } | null {
  if (!beforeBuild(root, project)) return null;
  const s = startState(root, project, { env });
  // kept with the start (start.build): the look as it stood, and the words of an order or a hands-off build, so
  // pixelriver status shows what the build started on whatever changes later
  const record = { look: s.look, ...(s.by === 'hands-off' ? { words: wordsOf(startRecord(project, 'handsOff')) } : s.by === 'ordered' ? { words: orderOf(project) } : {}) };
  const rest = { goAhead: GO_AHEAD_REFUSAL, first: START_FIRST_REFUSAL, record };
  if (s.by === 'unattended') return { by: s.by, refusal: null, ...rest };
  if (s.by === 'hands-off-here') return { by: 'owner', refusal: HANDS_OFF_HERE_REFUSAL, ...rest };
  const look = lookOwedText(s.look, s.by, s.brief);
  const parts = [...(s.design.length && s.by !== 'hands-off' ? [`the design is not written: ${s.design.join(', ')} still ${s.design.length === 1 ? 'holds' : 'hold'} ${UNWRITTEN_MARK} or ${s.design.length === 1 ? 'is' : 'are'} missing (write the pages and the plan: pixelriver guide design-round)`] : []), ...(look ? [look] : [])];
  const press = s.by === 'owner' ? pressOf(project, round) : null;
  // a message of theirs that waits holds the start whatever words are quoted
  const refusal = parts.length ? owedRefusal(parts, s.by, press) : press?.state === 'question' ? `stage refused: ${pressLine(press)}` : null;
  return { by: s.by, refusal, ...rest, ...(press ? { press, goAhead: press.state === 'stands'
    ? `stage refused: the owner pressed "Approve and build" on this design and wrote a reply beside it: "${press.reply}". Where it holds the build back, do not start: do what it says. Else: ${START_COMMAND}`
    : `stage refused: ${pressLine(press)}. The button is no words of theirs to quote` } : {}),
    ...(press?.state === 'stands' && press.after.length ? { note: `they wrote in Studio after that press: ${pressAfter(press)}. Where that holds the build back, stop now: pixelriver hold "<their words>"` } : {}) };
}

/**
 * What `pixelriver status` says of a new game's start: before the build what it owes; after it the record it started
 * on; `unrecorded` for a new game that was being built before starts were recorded (nothing of the owner is on record).
 */
export type StartStatus =
  | ({ state: 'before'; line: string } & StartState)
  | { state: 'started'; line: string; build: Record<string, unknown>; look?: SentLook }
  | { state: 'unrecorded'; line: string };

/** The look the build started on (start.build.look, as startCheck recorded it), in words. */
function lookWords(look: unknown) {
  if (!isRecord(look)) return 'the look as it stood is not on record';
  if (look.state === 'locked') return `look locked (lock ${look.lock})`;
  if (look.state === 'waived') return `no target images, on the owner's words: "${look.words}"`;
  if (look.state === 'answered' && look.svg === true) return `look drawn in code, round ${look.round}: it locks after the scaffold`;
  return 'look not locked';
}

/** A look the owner's own send, or its unreadable record, leaves to the agent. */
export type SentLook = Extract<Look, { state: 'unanswered' | 'recovery' }>;

/**
 * What the owner sent on the look while the build runs, which nobody picked up or answered yet; null when nothing is.
 * Marks no wait handed over are named in every build. One that started on their order went on beside its look, so what it
 * still owes them (a summary, or a record that does not read) is named too, until the game is done; a record that broke
 * after its look was locked holds nothing up.
 */
function sentLook(root: string, project: Project, build: Record<string, unknown>): SentLook | null {
  const look = lookState(root, project);
  if (look.state !== 'unanswered' && look.state !== 'recovery') return null;
  if (look.state === 'unanswered' && look.pending) return look;
  if (look.state === 'recovery' && look.locked) return null;
  return build.by === 'ordered' && project?.stage !== 'done' ? look : null;
}

/** While a look round is out beside an ordered build: whose turn it is, and that the build does not wait. */
const lookWithThem = (round: number) => `the look is still with them: round ${round} of the look review is not sent yet, and the build goes on meanwhile (pixelriver turn wait --only mark collects their marks)`;

/**
 * The look of a build that started on the owner's order, with nothing they sent waiting (sentLook): as it stood when that
 * settled it, else as it stands now (the build waited for none, so a round may still be with them), until the game's look
 * is locked.
 */
function orderedLookWords(root: string, project: Project, kept: unknown) {
  if (lookSettled(kept)) return lookWords(kept);
  const lock = gameLocks(root).at(-1);
  if (lock) return lookWords({ state: 'locked', lock: lock.n });
  const look = lookState(root, project);
  return look.state === 'with-owner' && !look.ended ? lookWithThem(look.round) : lookWords(look);
}

/**
 * The `start` of `pixelriver status` (its `start:` line and --json): before the build what the start still owes with
 * the command for each; once started the record the build started on (the owner's words, their order, a hands-off build
 * with its words, or an unattended run) and the look it started on (on an order: whether the look is still with them), or
 * what they sent on it since that nobody answered (`look`, sentLook), with the commands that answer it. A new game that
 * was being built before starts were recorded says that none is on record. Null for an onboarded game.
 * @param [opts] `round`: the Studio round that stands. While their interview is owed or out, the line names nothing after
 *   it; a design review changes what it says of their go-ahead.
 */
export function startStatus(root: string, project: Project, { env = process.env, round = null }: { env?: Env; round?: StudioRound | null } = {}): StartStatus | null {
  const build = project?.mode === 'new' ? startRecord(project, 'build') : null;
  if (build) {
    const at = typeof build.at === 'string' ? ` (${build.at})` : '';
    const words = typeof build.words === 'string' ? build.words : '';
    const on = wordsOf(build) ? `on the owner's go-ahead: "${wordsOf(build)}"` : build.by === 'ordered' ? `on the owner's order: "${words}"` : build.by === 'hands-off' ? `hands-off, on the owner's words: "${words}"` : 'unattended (nobody was there to ask)';
    const sent = sentLook(root, project, build);
    const look = (sent && lookOwedText(sent, 'ordered')) ?? (build.by === 'ordered' ? orderedLookWords(root, project, build.look) : lookWords(build.look));
    return { state: 'started', build, ...(sent ? { look: sent } : {}), line: `start: the build started ${on}${at}; ${look}` };
  }
  if (project?.mode !== 'new') return null;
  if (!beforeBuild(root, project)) return { state: 'unrecorded', line: 'start: none on record (this game was being built before PixelRiver recorded starts: its stage or its starter says so)' };
  const s = startState(root, project, { env });
  const owed: string[] = [];
  const chosen = s.by === 'owner' ? chosenInterviewMode(pixelriverHome(env)) : null;
  const choice = chosen ? [`they chose in Studio's settings to be interviewed ${chosen === 'studio' ? 'in Studio' : 'in chat'}, which an order to build does not skip`] : [];
  const before = (parts: string[]): StartStatus => ({ state: 'before', ...s, line: `start: the build has not started: ${parts.join('; ')}` });
  // the interview comes before the look and the design: while it is owed or out, nothing after it is named (what they
  // sent on a look is, wherever it stands)
  if (s.by === 'owner' && s.look.state !== 'unanswered' && s.look.state !== 'recovery') {
    if (round?.state === 'pending' && !round.plan.review) return before([`their interview is open in Studio, and all else the start owes comes after what they send (pixelriver home --wait-for ${round.round} --json)`]);
    if (s.interview) return before([`the interview comes first, before any picture or page (${chosen ? interviewCommand(env) : `${interviewCommand(env)}; in chat: pixelriver guide interview-guide --section "Do this"`}), then the look, the design and their go-ahead`,
      ...(chosen ? choice : ['only when their own words ordered this game built, with no interview: pixelriver guide one-shot'])]);
  }
  if (s.design.length) owed.push(`the design is not written (${s.design.join(', ')})`);
  const look = s.by === 'unattended' ? null : lookOwedText(s.look, s.by, s.brief);
  if (look) owed.push(look);
  if (s.by === 'ordered' && s.look.state === 'with-owner' && !s.look.ended) owed.push(lookWithThem(s.look.round));
  const once = s.design.length ? 'once it is, ' : '';
  const press = pressOf(project, round);
  if (s.by === 'unattended') owed.push(`an unattended run: ${once}pixelriver project set stage=building starts it`);
  else if (s.by === 'ordered') owed.push(`the owner ordered it ("${orderOf(project)}"), so no yes is waited for: pixelriver project set stage=building starts it`);
  else if (s.by === 'hands-off') owed.push(`a hands-off build: ${once}pixelriver project set stage=building starts it`);
  else if (s.by === 'hands-off-here') owed.push('pixelriver/project.json says hands-off, and the owner\'s words for it are not on record here (ask them; pixelriver project set handsOff=true --user-approved "<their words>", or handsOff=false)');
  else if (press) owed.push(pressLine(press));
  else owed.push(`the owner's go-ahead is not on record (${goAheadText(round)}; on their yes: ${START_COMMAND})`, ...choice);
  return before(owed);
}

/** The page that opens the interview the way the owner has it: in Studio, or in chat when they chose that in its settings. */
export const interviewCommand = (env: Env) => (chosenInterviewMode(pixelriverHome(env)) === 'agent' ? 'pixelriver guide interview-guide --section "Do this"' : 'pixelriver guide studio-interview');

/** How their go-ahead is got from here: by where the design review in Studio stands, else by reading the design back. */
function goAheadText(round: StudioRound | null) {
  if (!round?.plan.review) return 'read the design back and wait for their reply';
  if (round.state === 'pending') return 'the design is with them in Studio: wait for their reply';
  return round.decision === 'accept' ? 'they approved the design in Studio: ask about the build only when their words there do not' : 'they asked for changes to the design in Studio: make them, send it again and wait for their reply';
}
