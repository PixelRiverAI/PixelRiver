// The owner's pause of a build: `.pixelriver/hold.json` `{ words, at }`, written by `pixelriver hold "<their words>"` and
// removed by `pixelriver hold --end` (commands/owner-hold.mts). Only the agent sets it, once it has read that the owner
// asked to pause: no hook matches words for it ("add a pause menu" and "don't stop until it is done" name both). While it
// stands the Stop hook lets every stop through (hooks/stop.mts), a session's start says the build is on hold before
// anything else (hooks/session-start.mts), and beside the owner's next message the agent hears how to end it
// (hooks/prompt-submit.mts), a turn the host starts by itself is told to start nothing new, a session at work hears of it
// after its next step (hooks/post-tool.mts: another session may have set it), the monitor says only what
// the owner sent (commands/watch.mts) and the budget clock stands still (budget.mts withHold; the time is written off at
// the end: project.mts leaveOutHold). When the last one was set and ended stays in `.pixelriver/hold-ended.json`
// `{ set, at }`, so a request from the Play window or Home that it carried out counts as settled (turns.mts steerNotes).
// The folder is git-ignored: a pause belongs to this machine's checkout.
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { isIsoDateTime } from './dates.mts';
import { field, isRecord } from './guards.mts';
import { redactKeyShapes } from './key-shapes.mts';
import { fail } from './output.mts';
import { linkBelowScratch, toPosix } from './paths.mts';
import { ensureScratch, writeJsonAtomic } from './services/ledger.mts';

export const HOLD_FILE = path.join('.pixelriver', 'hold.json');
export const HOLD_ENDED_FILE = path.join('.pixelriver', 'hold-ended.json');
/** The most characters of the owner's words kept. */
export const HOLD_WORDS_MAX = 400;
/** The most characters of them a line quotes. */
const QUOTE_MAX = 140;

/** A pause: the owner's words and when it was set; both null for a record that does not read (the pause still stands). */
export type OwnerHold = { words: string | null; at: string | null };

/** The pause that stands in the game at `root`, or null. A record that is there but does not read is still a pause: only `hold --end` ends one. */
export function readHold(root: string): OwnerHold | null {
  const file = path.join(root, HOLD_FILE);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return existsSync(file) ? { words: null, at: null } : null;
  }
  if (!isRecord(raw)) return { words: null, at: null };
  return { words: typeof raw.words === 'string' && raw.words.trim() ? raw.words : null, at: typeof raw.at === 'string' && isIsoDateTime(raw.at) ? raw.at : null };
}

/**
 * Since when the build stands on hold (ms), or null when it does not: the first of the pauses that followed each other
 * (setHold keeps it), else when this one was set; a record that does not say it stands since it was written.
 */
export function holdSince(root: string): number | null {
  const file = path.join(root, HOLD_FILE);
  let raw: unknown = null;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    // none, or one that does not read
  }
  const since = [field(raw, 'since'), field(raw, 'at')].find((t): t is string => typeof t === 'string' && isIsoDateTime(t));
  return since === undefined ? statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? null : Date.parse(since);
}

/** Refuse a hold file reached through a link: it would carry the write, or the removal, elsewhere. */
function ownFile(root: string, rel = HOLD_FILE): string {
  const file = path.join(root, rel);
  if (linkBelowScratch(file)) fail(`${toPosix(rel)} is a link: remove the link, then run the command again`);
  return file;
}

/** The last pause in the game: when it was set, when it ended and, while it stands (`ended` null), when the one before it did (`before`; ms), or null when none was. */
export function lastHold(root: string): { set: number; ended: number | null; before: number | null } | null {
  const hold = readHold(root);
  const past = endedHold(root);
  if (hold) return { set: hold.at ? Date.parse(hold.at) : holdSince(root) ?? 0, ended: null, before: past?.ended ?? null };
  return past && { ...past, before: null };
}

/** The last pause that ended, or null when none did. */
function endedHold(root: string): { set: number; ended: number } | null {
  try {
    const raw: unknown = JSON.parse(readFileSync(path.join(root, HOLD_ENDED_FILE), 'utf8'));
    const time = (key: string) => { const at = field(raw, key); return typeof at === 'string' && isIsoDateTime(at) ? Date.parse(at) : null; };
    const ended = time('at');
    return ended === null ? null : { set: time('set') ?? ended, ended };
  } catch {
    return null; // none ended yet
  }
}

/** Set the pause (a later one replaces its words, and stands since the first), with anything shaped like a key taken out of the words. */
export function setHold(root: string, words: string, now: Date = new Date()): OwnerHold {
  const file = ownFile(root);
  const kept = redactKeyShapes(words.replace(/\s+/g, ' ').trim()).text.slice(0, HOLD_WORDS_MAX);
  const hold = { words: kept, at: now.toISOString() };
  const since = holdSince(root);
  ensureScratch(root, { noLinks: true });
  writeJsonAtomic(file, { ...hold, since: since === null ? hold.at : new Date(since).toISOString() });
  return hold;
}

/** End the pause; the one that stood, or null when none did. */
export function endHold(root: string, now: Date = new Date()): OwnerHold | null {
  const hold = readHold(root);
  if (!hold) return null;
  writeJsonAtomic(ownFile(root, HOLD_ENDED_FILE), { ...(hold.at ? { set: hold.at } : {}), at: now.toISOString() });
  rmSync(ownFile(root));
  return hold;
}

/** "3 min ago", "2 h ago", "4 days ago". */
export function agoWords(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 1) return 'just now';
  if (min < 120) return `${min} min ago`;
  return min < 48 * 60 ? `${Math.floor(min / 60)} h ago` : `${Math.floor(min / 1440)} days ago`;
}

/** `on hold: the owner asked to pause 12 min ago ("finish what you are working on and pause")`: `pixelriver status`, `pixelriver hold` and the lines below say it. */
export function holdText(hold: OwnerHold, now: Date = new Date()): string {
  const when = hold.at ? ` ${agoWords(now.getTime() - Date.parse(hold.at))}` : '';
  const words = hold.words === null ? `${toPosix(HOLD_FILE)} does not read, so their words are not known` : `"${hold.words.length > QUOTE_MAX ? `${hold.words.slice(0, QUOTE_MAX - 1)}…` : hold.words}"`;
  return `on hold: the owner asked to pause${when} (${words})`;
}

/** What a session's start says of a pause, before anything else. */
export const holdSessionLine = (hold: OwnerHold, now: Date = new Date()) => `PixelRiver build ${holdText(hold, now)}. Start no build work until they ask for it; then run pixelriver hold --end first.`;

/**
 * What the agent hears in a turn the owner did not type: a background task that ended, a monitor's line, another
 * session's message, a slash command (which may be theirs).
 */
export const holdTurnLine = (hold: OwnerHold, now: Date = new Date()) => `PixelRiver: the build is ${holdText(hold, now)}. Take in what this brings. When it belongs to something the owner asked for since the pause, finish that; start nothing else of the build, and stop again. Only words of the owner's in it ask for more: do that one thing, or run pixelriver hold --end first if they want the build to go on.`;

/** What a session at work hears once of a pause: another one may have taken it up, and this one is in the middle of a turn. */
export const holdStepLine = (hold: OwnerHold, now: Date = new Date()) => `PixelRiver: the build is ${holdText(hold, now)}. Unless you are on something they asked for since, bring this step to a safe point and stop; start nothing else of the build.`;

/** A pause or a resume the owner asked for in the Play window or Home (turns.mts Steer). */
type Request = { mode: string; at: number; taken: number | null; session: string; n: number };

/**
 * A request that still stands (turns.mts standingRequest), as the agent hears it beside the owner's next chat message, and
 * from `pixelriver hold` or `hold --end` when it asks the opposite of that: the agent may not have read it yet.
 */
export function requestLine(r: Request, now: Date = new Date()): string {
  const [asked, then] = r.mode === 'pause' ? ['to pause the build', 'pause at the next safe checkpoint (pixelriver hold "<their words>") and stop'] : ['for the build to go on', 'run pixelriver hold --end and go on'];
  return [`The owner asked ${agoWords(now.getTime() - r.at)} ${asked}.`, ...(r.taken === null ? [unreadLine(r)] : []), `Unless they took it back in chat since, ${then}.`, takenBackLine(r)].join(' ');
}

/** Where a request no wait handed over is read: it may say more than to pause or to go on. */
export const unreadLine = (r: Request) => `Read their request with pixelriver play wait --session ${r.session} (it returns at once).`;

/** How the agent answers a pause or a resume they took back in the chat since: until then it stands, as no program reads their words. */
export const takenBackLine = (r: { mode: unknown; session: string; n: number }) => `If they asked in chat after it ${r.mode === 'pause' ? 'for the build to go on' : 'to pause or stay on hold'}, do that and decline this request: pixelriver play reply ${r.n} --session ${r.session} --status wontfix --say "<what you do instead>".`;

/** What the agent hears beside a message the owner types while the build is on hold. */
export const holdPromptLine = (hold: OwnerHold, now: Date = new Date()) => `PixelRiver: the build is ${holdText(hold, now)}. If this message asks for the build to go on, run pixelriver hold --end first. If it asks for one thing, do that and stop again.`;
