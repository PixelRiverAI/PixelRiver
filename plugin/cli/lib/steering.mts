// The owner's steering of the build, as one answer for the project: whether it runs, is about to pause, stands on hold or
// is about to go on, and what they last asked. A direction, a pause and a resume are Play notes (play.mts steeringMode)
// whichever page they were sent from: the Editor's Steer writes them in its window's session, Home where sendSteering
// puts them. They have one order for the project, the newest pause or resume counts, and every wait hands them over
// (turns.mts steerNotes). The pause itself is the agent's record (owner-hold.mts).
import { field } from './guards.mts';
import { holdSince, readHold } from './owner-hold.mts';
import { createSession, latestSession, parseNoteForm, readNote, readSession, sessionIds, writeNote } from './play.mts';
import { isReviewSession } from './play-review.mts';
import { steerNotes } from './turns.mts';
import type { Steer } from './turns.mts';

export type SteeringMode = Steer['mode'];
/** `asked`: a pause the agent has not taken up; `held`: on hold; `resuming`: on hold, and the owner asked to go on; null: the build runs. */
export type SteeringState = 'asked' | 'held' | 'resuming' | null;

const safe = <T, F>(f: () => T, fallback: F): T | F => {
  try {
    return f();
  } catch {
    return fallback;
  }
};

/**
 * The newest play session of the agent's work (no look review, not the Play latest session, which Play latest shows on
 * its own), or null.
 */
export function newestPlay(root: string) {
  for (const id of sessionIds(root)) {
    const s = safe(() => readSession(root, id), null);
    if (s && !isReviewSession(s) && s.latest !== true) return s;
  }
  return null;
}

/** Where the build stands for the owner, since when (a pause that stands), and what they asked last, the newest first. */
export function steeringOf(root: string, now = new Date()): { state: SteeringState; since: string | null; directions: { mode: SteeringMode; status: string; text: string }[] } {
  const all = steerNotes(root, now);
  const asks = all.findLast((s) => s.mode !== 'direction' && !s.settled)?.mode;
  const hold = readHold(root);
  const since = hold && holdSince(root);
  const directions = all.filter((s) => !s.deleted).slice(-3).reverse().flatMap(({ session, n, mode }) => {
    const note = readNote(root, session, n);
    const text = note?.items[0]?.text;
    return note ? [{ mode, status: note.status, text: typeof text === 'string' ? text.slice(0, 240) : '' }] : [];
  });
  return { state: hold ? (asks === 'resume' ? 'resuming' : 'held') : asks === 'pause' ? 'asked' : null, since: since ? new Date(since).toISOString() : null, directions };
}

/** What a pause and a resume say when the owner adds no words. */
const SAID = { pause: 'Pause development at the next safe checkpoint.', resume: 'Resume development from the last safe checkpoint.' };

/**
 * Send the build a direction, a pause or a resume from Home: a note in the agent's newest session, else in Play latest's,
 * or in a new one while the game has none (the first window goes on with it).
 */
export function sendSteering(root: string, { mode, text = '', title = null }: { mode: string | null; text?: string; title?: string | null }, now = new Date()): { ok: true } | { ok: false; error: string } {
  if (mode !== 'pause' && mode !== 'resume' && mode !== 'direction') return { ok: false, error: 'Choose a direction.' };
  const { state } = steeringOf(root, now);
  const paused = state === 'asked' || state === 'held';
  if ((mode === 'pause' && paused) || (mode === 'resume' && !paused)) return { ok: false, error: 'That request changed. Check the latest directions.' };
  const said = text.trim() || (mode === 'direction' ? '' : SAID[mode]);
  if (!said) return { ok: false, error: 'Enter a short direction.' };
  const session = newestPlay(root) ?? latestSession(root) ?? createSession(root, { title, now });
  const build = field(session.build, 'n');
  const note = parseNoteForm(new URLSearchParams({
    name: 'Development · ' + mode[0].toUpperCase() + mode.slice(1),
    items: JSON.stringify([{ text: said, tags: [] }]), context: JSON.stringify({ ...(Number.isSafeInteger(build) ? { build } : {}), steer: mode }),
  }));
  if (!('input' in note) || !note.input) return { ok: false, error: note.error };
  writeNote(root, session.id, note.input, now);
  return { ok: true };
}
