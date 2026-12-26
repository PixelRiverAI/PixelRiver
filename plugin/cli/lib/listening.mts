// Who listens for the owner right now. A `pixelriver play wait`, `pixelriver turn wait`, `pixelriver home --wait-for`,
// `pixelriver wiki edits wait` or `pixelriver recipe requests wait` keeps a file in .pixelriver/listening/ while it waits (`<pid>-<random>.json`: { pid,
// command, covers, since }), touches it every LISTEN_BEAT_MS and removes it when it ends. A file not touched for
// LISTEN_STALE_MS belongs to a wait that was killed (a stopped background task, a closed terminal) and counts for
// nothing. `covers` is what the wait hands over: 'all' (`turn wait`), or the kinds it waits on ('play' for `play wait`,
// 'interview' for `home --wait-for`, 'wiki' for `wiki edits wait`, 'requests' for `recipe requests wait`, the kind `turn wait --only` names). Readers: the Play window (whether the agent listens for notes), the interview in Studio (whether it hears a question), the Stop hook (a
// turn does not end while Play or Home is open and nothing listens) and `pixelriver watch` (a note nothing listens
// for). Also here: whether a tab of the game's Home page is open, from
// .pixelriver/home-tab.json, which the Home page touches when a tab asks it anything (markHomeTab), so a reader makes
// no request; whether `pixelriver watch` runs (.pixelriver/watch.json, which it touches: markWatch), so the Play
// window knows a note still reaches a busy agent; and when the owner last wrote in the chat. Small files only; never throws.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { field, isRecord } from './guards.mts';
import { linkBelowScratch } from './paths.mts';
import { ensureScratch } from './services/ledger.mts';

export const LISTEN_DIR = path.join('.pixelriver', 'listening');
/** How often a wait touches its file. */
export const LISTEN_BEAT_MS = 5_000;
/** A file not touched for this long is a wait that is gone. */
export const LISTEN_STALE_MS = 20_000;
/** A gone wait's file older than this is removed by the next wait that starts. */
const LISTEN_PRUNE_MS = 60 * 60_000;
/** The Home page touches this when a tab asks it anything, any part of it (at most every HOME_TAB_BEAT_MS). */
export const HOME_TAB_FILE = path.join('.pixelriver', 'home-tab.json');
const HOME_TAB_BEAT_MS = 30_000;
/** A tab counts as open when it asked Home anything this recently (a hidden tab asks once a minute). */
export const TAB_SEEN_MS = 150_000;
/**
 * The Home page touches this when the owner used a tab of it: a click, a key press or a send (at most every
 * HOME_TAB_BEAT_MS). A tab that opened by itself at a session start (home-open.mts) and was never touched holds no turn.
 */
export const HOME_USED_FILE = path.join('.pixelriver', 'home-used.json');
/** An open tab holds a turn's end only when the owner used Home this recently (hooks/stop.mts listenReason). */
export const HOME_USED_MS = 30 * 60_000;

/** A wait that listens, as its file says: `covers` is 'all' or the kinds of row it hands over. */
export type Listener = { pid: number | null; command: string; covers: 'all' | string[]; since: string | null };

/**
 * Start listening: write this wait's file now; `beat()` (called on every poll) touches it at most every LISTEN_BEAT_MS;
 * `stop()` removes it. A file that cannot be written (a read-only project, a link in the way) only means nobody sees
 * this wait.
 */
export function startListening(root: string, command: string, covers: 'all' | string[], { beatMs = LISTEN_BEAT_MS }: { beatMs?: number } = {}) {
  const dir = path.join(root, LISTEN_DIR);
  const file = path.join(dir, `${process.pid}-${randomBytes(4).toString('hex')}.json`);
  let last = 0;
  let written = false;
  try {
    if (!linkBelowScratch(file)) {
      ensureScratch(root, { noLinks: true });
      mkdirSync(dir, { recursive: true });
      prune(dir);
      writeFileSync(file, `${JSON.stringify({ pid: process.pid, command, covers, since: new Date().toISOString() })}\n`);
      written = true;
      last = Date.now();
    }
  } catch {
    written = false;
  }
  return {
    beat() {
      if (!written || Date.now() - last < beatMs) return;
      last = Date.now();
      try {
        const t = new Date();
        utimesSync(file, t, t);
      } catch {
        written = false; // removed under it: nobody sees this wait from now on
      }
    },
    stop() {
      if (!written) return;
      written = false;
      try {
        rmSync(file, { force: true });
      } catch {
        // left for the next wait's prune
      }
    },
  };
}

/** Remove the files of waits gone for a long time. */
function prune(dir: string) {
  for (const name of safeList(dir)) {
    try {
      if (Date.now() - statSync(path.join(dir, name)).mtimeMs > LISTEN_PRUNE_MS) rmSync(path.join(dir, name), { force: true });
    } catch {
      // gone meanwhile
    }
  }
}

function safeList(dir: string) {
  try {
    return readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
}

/**
 * The waits that listen now: every file touched within LISTEN_STALE_MS. A file being written that does not parse yet
 * counts as a wait that covers everything: a moment's half file is no reason to say nobody listens.
 */
export function listeners(root: string, now = new Date()): Listener[] {
  const dir = path.join(root, LISTEN_DIR);
  const out: Listener[] = [];
  for (const name of safeList(dir)) {
    const file = path.join(dir, name);
    let mtime: number;
    try {
      mtime = statSync(file).mtimeMs;
    } catch {
      continue;
    }
    if (now.getTime() - mtime > LISTEN_STALE_MS) continue;
    let raw: unknown = null;
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      raw = null;
    }
    const rec = isRecord(raw) ? raw : {};
    const covers = rec.covers === 'all' || !Array.isArray(rec.covers) ? 'all' : rec.covers.filter((k): k is string => typeof k === 'string');
    out.push({ pid: typeof rec.pid === 'number' ? rec.pid : null, command: typeof rec.command === 'string' ? rec.command : 'a wait', covers, since: typeof rec.since === 'string' ? rec.since : null });
  }
  return out;
}

/**
 * A tab of the game's Home page asked it something: touch HOME_TAB_FILE, at most every HOME_TAB_BEAT_MS. A file that
 * cannot be written only means a reader thinks no tab is open.
 */
export function markHomeTab(root: string, now = new Date()) {
  const file = path.join(root, HOME_TAB_FILE);
  try {
    if (now.getTime() - statSync(file).mtimeMs < HOME_TAB_BEAT_MS) return;
  } catch {
    // none yet
  }
  try {
    if (linkBelowScratch(file)) return;
    ensureScratch(root, { noLinks: true });
    writeFileSync(file, `${JSON.stringify({ at: now.toISOString() })}\n`);
    utimesSync(file, now, now);
  } catch {
    // a read-only project: nobody learns of the tab
  }
}

/** The owner used a tab of the game's Home page (HOME_USED_FILE), at most every HOME_TAB_BEAT_MS; never throws. */
export function markHomeUsed(root: string, now = new Date()) {
  const file = path.join(root, HOME_USED_FILE);
  try {
    if (now.getTime() - statSync(file).mtimeMs < HOME_TAB_BEAT_MS) return;
  } catch {
    // none yet
  }
  try {
    if (linkBelowScratch(file)) return;
    ensureScratch(root, { noLinks: true });
    writeFileSync(file, `${JSON.stringify({ at: now.toISOString() })}\n`);
    utimesSync(file, now, now);
  } catch {
    // a read-only project: the owner's use is not known, and an open tab holds nothing
  }
}

/** Did the owner use a tab of the game's Home page in the last HOME_USED_MS? */
export function homeUsedRecently(root: string, now = new Date()) {
  try {
    return now.getTime() - statSync(path.join(root, HOME_USED_FILE)).mtimeMs <= HOME_USED_MS;
  } catch {
    return false;
  }
}

/**
 * The one rule for "a tab of Home is open": a tab asked Home anything `ageMs` ago, within TAB_SEEN_MS. The Stop hook and
 * `turn wait` (homeTabOpen, from HOME_TAB_FILE) and the link a command prints (home-link.mts, from the server's own
 * seen time) all judge by it.
 */
export const tabSeen = (ageMs: number | null) => ageMs !== null && Number.isFinite(ageMs) && ageMs <= TAB_SEEN_MS;

/** Is a tab of the game's Home page open: did one ask it anything in the last TAB_SEEN_MS (tabSeen)? */
export function homeTabOpen(root: string, now = new Date()) {
  try {
    return tabSeen(now.getTime() - statSync(path.join(root, HOME_TAB_FILE)).mtimeMs);
  } catch {
    return false;
  }
}

/**
 * The PixelRiver monitor (`pixelriver watch`, which Claude Code starts with each session) touches this every
 * LISTEN_BEAT_MS while it runs: notes nothing listens for still reach the agent through it, at the end of the step it
 * is on, or by waking it when its turn has ended (activity.mts reachOf). Another host runs no watch.
 */
export const WATCH_FILE = path.join('.pixelriver', 'watch.json');

/** A watch runs: touch WATCH_FILE (written when missing). Never throws: a file that cannot be written only means a reader sees no watch. */
export function markWatch(root: string, now = new Date()) {
  const file = path.join(root, WATCH_FILE);
  try {
    if (linkBelowScratch(file)) return;
    try {
      utimesSync(file, now, now);
      return;
    } catch {
      // none yet
    }
    ensureScratch(root, { noLinks: true });
    writeFileSync(file, `${JSON.stringify({ since: now.toISOString() })}\n`);
    utimesSync(file, now, now);
  } catch {
    // a read-only project
  }
}

/** Does a `pixelriver watch` run for this game: was WATCH_FILE touched within LISTEN_STALE_MS? */
export function watchAlive(root: string, now = new Date()) {
  try {
    return now.getTime() - statSync(path.join(root, WATCH_FILE)).mtimeMs <= LISTEN_STALE_MS;
  } catch {
    return false;
  }
}

/**
 * Did a watch that ran at `since` (ms) or later stop: the session that started it closed? False where none ran since (a
 * host with no monitor): nothing is known of that session.
 */
export function watchEnded(root: string, since: number, now: number) {
  try {
    const seen = statSync(path.join(root, WATCH_FILE)).mtimeMs;
    return seen >= since && now - seen > LISTEN_STALE_MS;
  } catch {
    return false;
  }
}

/** Does any wait listening now hand over this kind of row ('play': the Play window's notes; 'all': everything Home holds)? */
export function listensFor(root: string, kind: string, now = new Date()) {
  return listeners(root, now).some((l) => l.covers === 'all' || (kind !== 'all' && l.covers.includes(kind)));
}

/** The Stop hook's listen holds (hooks/stop.mts recordListenHold), and when the owner last wrote in the chat (`ownerAt`). */
export const LISTEN_HOLDS_FILE = path.join('.pixelriver', 'hooks', 'listen-holds.json');

export function readListenHolds(file: string): { holds: string[]; ownerAt: string | null } {
  try {
    const kept: unknown = JSON.parse(readFileSync(file, 'utf8'));
    const holds = field(kept, 'holds');
    const ownerAt = field(kept, 'ownerAt');
    return { holds: Array.isArray(holds) ? holds.filter((t): t is string => typeof t === 'string') : [], ownerAt: typeof ownerAt === 'string' ? ownerAt : null };
  } catch {
    return { holds: [], ownerAt: null };
  }
}

export function writeListenHolds(root: string, file: string, data: { holds: string[]; ownerAt: string | null }) {
  if (linkBelowScratch(file)) return; // never written through a link
  try {
    ensureScratch(root, { noLinks: true });
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ holds: data.holds, ...(data.ownerAt ? { ownerAt: data.ownerAt } : {}) })}\n`);
  } catch {
    // a read-only project: the loop cap applies
  }
}

/**
 * The owner wrote in the chat (a message of theirs: question-wait.mts isOwnerMessage, never a stop reason handed back):
 * the listen holds count again from now. Never throws.
 */
export function noteOwnerWrote(root: string, now = new Date()) {
  const file = path.join(root, LISTEN_HOLDS_FILE);
  writeListenHolds(root, file, { ...readListenHolds(file), ownerAt: now.toISOString() });
}

/** When the owner last wrote in the chat (noteOwnerWrote), in ms, or null when no message of theirs was recorded. */
export function ownerLastWrote(root: string): number | null {
  const at = Date.parse(readListenHolds(path.join(root, LISTEN_HOLDS_FILE)).ownerAt ?? '');
  return Number.isFinite(at) ? at : null;
}
