// What the start of a new game still owes its owner before the build, read from recorded state alone, so a command
// can say it at the moment it matters. A new game is before its build until project.json holds `start.build`, the
// record `pixelriver project set stage=building` writes (commands/project.mts; a later stage too, so none is a way
// around). That command is refused while:
// - the design the read-back reads is not written (the interview's pages still hold their template markers);
// - the look is not settled: the look review is not locked (the owner's pick), and the owner has not waived target
//   images in their own words (`pixelriver project set look=waived --user-approved …`, kept as `start.look`);
// - there is no go-ahead from the owner: their reply to the read-back, quoted with --user-approved.
// A hands-off build the owner asked for in words (`start.handsOff`, granted on this machine) owes only the answer to a
// round they sent; an unattended run owes nothing and is recorded as such. `pixelriver scaffold <stack>`
// (commands/scaffold.mts), the build's first step, is refused until the start is recorded, and `pixelriver status`
// prints the same as its `start:` line, before the build and after it (the words it started on).
// The skills say all of this in sentences (pixelriver-new-game, The interview flow); this is what holds when a
// sentence is passed over, on every host, with or without hooks.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readTargets } from './game-targets.mts';
import { isRecord } from './guards.mts';
import { grantedProject } from './machine-record.mts';
import { newestReview, readSends, readSummaries, reviewImages } from './play-review.mts';
import { controlOf } from './project.mts';
import { CONSTANTS_FILE } from './scaffold.mts';
import { unattendedReason } from './unattended.mts';
import { BRIEF_FILE, BRIEF_STUB_MARK, checklistItems, wikiRootFor } from './wiki.mts';

type Env = Record<string, string | undefined>;
type Project = Record<string, unknown> | null | undefined;

/** The stages of a build that has begun. */
const BUILD_STAGES: readonly string[] = Object.freeze(['building', 'finishing', 'done']);
/** The pages the design read-back reads from: an interview that reached its end has written each (no template marker left). */
export const DESIGN_PAGES = Object.freeze(['game.md', 'design/concept.md', 'design/core-loop.md', 'design/scope.md', 'art/direction.md', 'plan.md']);
/** The marker `pixelriver init` leaves where a page is not written yet. */
const UNWRITTEN_MARK = 'TODO(pixelriver)';

/** An entry of project.json `start` (`build`, `handsOff` or `look`), or null. */
function startRecord(project: Project, key: 'build' | 'handsOff' | 'look'): Record<string, unknown> | null {
  const start = isRecord(project?.start) ? project.start : null;
  return start && isRecord(start[key]) ? start[key] : null;
}
const wordsOf = (record: Record<string, unknown> | null) => (record && typeof record.userApproved === 'string' && record.userApproved.trim() ? record.userApproved : null);

/**
 * Is this a new game whose build has not started: made by `pixelriver init --mode new`, with no `start.build` on
 * record? Neither the stage nor a ticked plan task says a build began: `pixelriver init` leaves the stage unset, and a
 * tick is one command. Two things mark a game that was already being built before the start was recorded, and such a
 * game is never held: its stage already says building, finishing or done (the older CLI set it, with no record), or
 * the starter is in place (`src/core/constants.ts`, which only the stack scaffold writes). An onboarded game
 * (`mode: existing`) has no interview to close.
 */
export function beforeBuild(root: string, project: Project): boolean {
  if (!project || project.mode !== 'new' || startRecord(project, 'build')) return false;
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
 * - `unanswered`: they sent the newest round and no round summary came since (a send after a summary counts);
 * - `answered`: a summary since their newest send, and no lock. `svg`: every item of the round is drawn in code, which
 *   locks only once the game's Chromium is installed, after the scaffold; such a round is also answered by a summary
 *   since it opened when they replied in chat and sent nothing (a picture round answered in chat is locked instead).
 * A review that does not read is `none` or `with-owner`: nothing unreadable settles the look.
 */
export type Look =
  | { state: 'locked'; lock: number }
  | { state: 'waived'; words: string }
  | { state: 'none' }
  | { state: 'with-owner' | 'unanswered'; round: number }
  | { state: 'answered'; round: number; svg: boolean };

/** Is this look enough for the owner's go-ahead to start the build (lookState)? */
export const lookSettled = (look: Look) => look.state === 'locked' || look.state === 'waived' || (look.state === 'answered' && look.svg);

export function lookState(root: string, project: Project): Look {
  const waiver = startRecord(project, 'look');
  const waivedAt = waiver && typeof waiver.at === 'string' ? Date.parse(waiver.at) : NaN;
  // the waiver's time has whole seconds: a send in the same second counts as before it
  const waived = (since: number): Look | null => (waiver && !(Math.floor(since / 1000) * 1000 > waivedAt) ? { state: 'waived', words: wordsOf(waiver) ?? '' } : null);
  const t = readTargets(root);
  const locks = t.ok ? (t.data?.locks ?? []).filter((l) => l.scope === 'game') : [];
  let session: ReturnType<typeof newestReview> = null;
  try {
    session = newestReview(root);
  } catch {
    session = null;
  }
  const latest = session?.review.rounds?.at(-1);
  if (!session || !latest) {
    const lock = locks.at(-1);
    return lock ? { state: 'locked', lock: lock.n } : waived(-Infinity) ?? { state: 'none' };
  }
  const opened = Date.parse(latest.at);
  const sent = readSends(root, session.id).map((s) => Date.parse(s.at)).filter((at) => at >= opened);
  const newestSend = sent.length ? Math.max(...sent) : null;
  // a lock's time has whole seconds: one in the same second counts as after (play-review.mts roundUnsent)
  const since = Math.floor((newestSend ?? opened) / 1000) * 1000;
  const lock = locks.filter((l) => Date.parse(l.at) >= since).at(-1);
  if (lock) return { state: 'locked', lock: lock.n };
  const waive = waived(newestSend ?? -Infinity);
  if (waive) return waive;
  const items = reviewImages(root, session.id).filter((im) => im.round === latest.r);
  const svg = items.length > 0 && items.every((im) => typeof im.source === 'string' && /\.svg$/i.test(im.source));
  const answered = readSummaries(root, session.id).some((s) => s.r === latest.r && typeof s.at === 'string' && Date.parse(s.at) >= (newestSend ?? opened));
  if (newestSend === null) return svg && answered ? { state: 'answered', round: latest.r, svg } : { state: 'with-owner', round: latest.r };
  return answered ? { state: 'answered', round: latest.r, svg } : { state: 'unanswered', round: latest.r };
}

/**
 * What the design still lacks for a read-back: the pages of DESIGN_PAGES that are missing or still hold the template's
 * marker, and a plan with no task. Empty when all are written, and when no interview was held here at all: the brief
 * still holds its stub, no page is written and no look was shown (`shown`: a look-review round exists). A game
 * someone starts by hand has no read-back to wait for. This tells a design that was never written from one that was;
 * it cannot tell which questions were asked, or a page written from the owner's answers from one the agent made up.
 */
export function designOwed(root: string, project: Project, { shown = false }: { shown?: boolean } = {}): string[] {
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
  if (owed.length < DESIGN_PAGES.length || shown) return owed;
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
 * hands-off without those words, or this machine has no record of the yes: it grants nothing here), else `owner`.
 */
export type StartBy = 'owner' | 'hands-off' | 'hands-off-here' | 'unattended';
/** Where a new game's start stands before the build (startState). */
export type StartState = { by: StartBy; look: Look; design: string[] };

export function startState(root: string, project: Project, { env = process.env }: { env?: Env } = {}): StartState {
  const granted = project ? grantedProject(root, project, { env }) : null;
  const by: StartBy = unattendedReason(env)
    ? 'unattended'
    : controlOf(granted) === 'hands-off' && wordsOf(startRecord(project, 'handsOff'))
      ? 'hands-off'
      : controlOf(project) === 'hands-off'
        ? 'hands-off-here'
        : 'owner';
  const look = lookState(root, project);
  // a look-review round is what shows an interview was held (a lock alone may be a picture a person locked by hand)
  let shown = false;
  try {
    shown = Boolean(newestReview(root)?.review.rounds?.length);
  } catch {
    shown = false;
  }
  return { by, look, design: by === 'owner' ? designOwed(root, project, { shown }) : [] };
}

/** The command that starts the build with the owner's go-ahead. */
export const START_COMMAND = 'pixelriver project set stage=building --user-approved "<their reply, word for word>"';
/** The command that records the owner's words to build without target images. */
export const WAIVE_COMMAND = 'pixelriver project set look=waived --user-approved "<their words>"';

/** What the look owes, for the owner (every unsettled state) or under a hands-off build (only their unanswered round); null when nothing. */
function lookOwedText(look: Look, by: StartBy): string | null {
  const review = 'pixelriver targets review <state>=<file>…';
  const lock = 'pixelriver targets lock <state>=<file>…';
  if (look.state === 'unanswered') return `the owner sent round ${look.round} of the look review and it has no answer: read what they marked (pixelriver targets show; the hand-over came from pixelriver targets wait), write the round summary (pixelriver targets summary <file.md> --round ${look.round}), then show them new versions with their notes applied and the screens not shown yet (${review}), or lock what they picked (${lock})`;
  if (by !== 'owner' || lookSettled(look)) return null;
  if (look.state === 'with-owner') return `round ${look.round} of the look review is with the owner and not sent yet: end your message with its link line (pixelriver turn) and wait for their marks, or, when they answered in chat, lock what they picked (${lock}; a frame drawn in code: write the round summary, it locks after the scaffold); the build starts after that`;
  if (look.state === 'answered') return `round ${look.round} of the look review has your summary and no lock: show the owner the new versions or the next screens (${review}) and take their marks, or lock the look they picked (${lock})`;
  return `no target image was shown and nothing is locked: make mock screenshots of the game and show them (pixelriver-target-art; ${review}; its link line ends your message, and where no page can open the numbered images go in chat), take the owner's picks and notes, make new versions where they ask, then lock (${lock}); a picture they gave as the look is locked the same way; only if they said in their own words to build without target images: ${WAIVE_COMMAND}`;
}

/** The refusal of the build's start while the start owes the owner more than their go-ahead. */
function owedRefusal(parts: string[], by: StartBy) {
  const list = parts.length === 1 ? parts[0] : parts.map((p, i) => `(${i + 1}) ${p}`).join('; ');
  const then = by === 'owner' ? `Then, with the owner's yes to the design read-back (read it back only if they have not answered it yet): ${START_COMMAND}` : 'Then: pixelriver project set stage=building';
  return `stage refused: before this game's build starts: ${list}. ${then}`;
}

/** The refusal of a later stage in a new game whose build has not started: the start is `stage=building`, and no other. */
export const START_FIRST_REFUSAL =
  'stage refused: this new game\'s build has not started, so there is nothing to finish yet: start it first (pixelriver project set stage=building; pixelriver status has a start: line with what the start still owes)';

/** The refusal of a stage past the interview with no go-ahead from the owner and no hands-off build. */
export const GO_AHEAD_REFUSAL =
  `stage refused: this game's build has no go-ahead from its owner on record. If they already answered the design read-back with a yes: ${START_COMMAND}. If not: read the design back to them in chat (pixelriver guide design-round, §1: the read-back), ending "Does this match? Yes, or tell me what to change", and wait for their reply: end your turn, and where your host hands you their messages inside a running turn, take no build step until that reply comes. A build they asked to run without them: pixelriver project set handsOff=true --user-approved "<their words>" first. Never your own words, a default, an acknowledgement or a host's approval prompt`;

/** The refusal when project.json says hands-off without the owner's words on record, or this machine holds no record of that yes. */
export const HANDS_OFF_HERE_REFUSAL =
  'stage refused: pixelriver/project.json says this build is hands-off, but the owner\'s words for it are not on record here (it was set before PixelRiver asked for them, it came with a copied project, or a run could not write the PixelRiver home), so it starts no build. If the owner asked for a build that runs without them: pixelriver project set handsOff=true --user-approved "<their words>" where it can write the PixelRiver home (a sandboxed shell needs its approval for that one command), then set the stage. If they did not: pixelriver project set handsOff=false, then the read-back and their go-ahead';

/** The refusal of the stack scaffold in a new game whose build has not started. */
export const SCAFFOLD_HOLD =
  `scaffold refused: this new game's build has not started (pixelriver/project.json has no start on record), and the stack scaffold is the build's first step. Start the build first, with the owner's go-ahead: ${START_COMMAND} (a hands-off build they asked for, or an unattended run: pixelriver project set stage=building); it is refused while the start still owes the owner something, and says what. A person starting a game by hand, with no interview and no target images, says both in their own words: ${WAIVE_COMMAND}, then the stage. The view alone needs no stack: pixelriver scaffold --orientation <o> [--pixel-art]`;

/** The `fix:` line of the scaffold's refusal: the command that starts the build here. */
export const scaffoldFix = (env: Env = process.env) => (unattendedReason(env) ? 'pixelriver project set stage=building' : START_COMMAND);

/**
 * What a stage set past the interview checks (project.mts setProject, `startCheckOf`): null when `project` (as it was
 * before the command) is no new game before its build; else who starts it (`by`: hands-off-here never does), the
 * refusal for what the start still owes whoever speaks, and the refusal to give when the owner's words are missing.
 */
export function startCheck(root: string, project: Project, { env = process.env }: { env?: Env } = {}): { by: 'owner' | 'hands-off' | 'unattended'; refusal: string | null; goAhead: string; first: string; record: Record<string, unknown> } | null {
  if (!beforeBuild(root, project)) return null;
  const s = startState(root, project, { env });
  // kept with the start (start.build): the look as it stood, and the words of a hands-off build, so pixelriver status
  // shows what the build started on whatever changes later
  const record = { look: s.look, ...(s.by === 'hands-off' ? { words: wordsOf(startRecord(project, 'handsOff')) } : {}) };
  const rest = { goAhead: GO_AHEAD_REFUSAL, first: START_FIRST_REFUSAL, record };
  if (s.by === 'unattended') return { by: s.by, refusal: null, ...rest };
  if (s.by === 'hands-off-here') return { by: 'owner', refusal: HANDS_OFF_HERE_REFUSAL, ...rest };
  const look = lookOwedText(s.look, s.by);
  const parts = [...(s.design.length ? [`the design is not written: ${s.design.join(', ')} still ${s.design.length === 1 ? 'holds' : 'hold'} ${UNWRITTEN_MARK} or ${s.design.length === 1 ? 'is' : 'are'} missing (write the pages and the plan: pixelriver guide design-round)`] : []), ...(look ? [look] : [])];
  return { by: s.by, refusal: parts.length ? owedRefusal(parts, s.by) : null, ...rest };
}

/**
 * What `pixelriver status` says of a new game's start: before the build what it owes; after it the record it started
 * on; `unrecorded` for a new game that was being built before starts were recorded (nothing of the owner is on record).
 */
export type StartStatus =
  | ({ state: 'before'; line: string } & StartState)
  | { state: 'started'; line: string; build: Record<string, unknown> }
  | { state: 'unrecorded'; line: string };

/** The look the build started on (start.build.look, as startCheck recorded it), in words. */
function lookWords(look: unknown) {
  if (!isRecord(look)) return 'the look as it stood is not on record';
  if (look.state === 'locked') return `look locked (lock ${look.lock})`;
  if (look.state === 'waived') return `no target images, on the owner's words: "${look.words}"`;
  if (look.state === 'answered' && look.svg === true) return `look drawn in code, round ${look.round}: it locks after the scaffold`;
  return 'look not locked';
}

/**
 * The `start` of `pixelriver status` (its `start:` line and --json): before the build what the start still owes with
 * the command for each; once started the record the build started on (the owner's words, a hands-off build with its
 * words, or an unattended run) and the look it started on. A new game that was being built before starts were
 * recorded says that none is on record. Null for an onboarded game.
 */
export function startStatus(root: string, project: Project, { env = process.env }: { env?: Env } = {}): StartStatus | null {
  const build = project?.mode === 'new' ? startRecord(project, 'build') : null;
  if (build) {
    const at = typeof build.at === 'string' ? ` (${build.at})` : '';
    const on = wordsOf(build) ? `on the owner's go-ahead: "${wordsOf(build)}"` : build.by === 'hands-off' ? `hands-off, on the owner's words: "${typeof build.words === 'string' ? build.words : ''}"` : 'unattended (nobody was there to ask)';
    return { state: 'started', build, line: `start: the build started ${on}${at}; ${lookWords(build.look)}` };
  }
  if (project?.mode !== 'new') return null;
  if (!beforeBuild(root, project)) return { state: 'unrecorded', line: 'start: none on record (this game was being built before PixelRiver recorded starts: its stage or its starter says so)' };
  const s = startState(root, project, { env });
  const owed: string[] = [];
  if (s.design.length) owed.push(`the design is not written (${s.design.join(', ')})`);
  const look = s.by === 'unattended' ? null : lookOwedText(s.look, s.by);
  if (look) owed.push(look);
  if (s.by === 'unattended') owed.push('an unattended run: pixelriver project set stage=building starts it');
  else if (s.by === 'hands-off') owed.push('a hands-off build: pixelriver project set stage=building starts it');
  else if (s.by === 'hands-off-here') owed.push('pixelriver/project.json says hands-off, and the owner\'s words for it are not on record here (ask them; pixelriver project set handsOff=true --user-approved "<their words>", or handsOff=false)');
  else owed.push(`the owner's go-ahead is not on record (read the design back and wait for their reply; on their yes: ${START_COMMAND})`);
  return { state: 'before', ...s, line: `start: the build has not started: ${owed.join('; ')}` };
}
