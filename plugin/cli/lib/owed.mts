// What the full gate owes (.pixelriver/gate/owed.json): the scenarios that are not green on the current inputs (the
// ones `pixelriver scenario run --changed` would run, the smoke set aside), how long they take, since when something
// has been owed, and how many quick commits (`scenario run --quick --commit`) went in meanwhile. Every scenario run
// rewrites it at its end, from the runs record (scenarios.mts); nothing owed removes the file. It is due (start the owed
// run in the background) at OWED_DUE_COMMITS quick commits or OWED_DUE_MS since the first owed change.
//
// The status line reads it on every draw, so this module imports only Node built-ins (and services/fsutil.mts, which
// imports nothing else) and readOwed is one small read.
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from './services/fsutil.mts';

export const OWED_FILE = path.join('.pixelriver', 'gate', 'owed.json');
/** Quick commits that make the owed run due. */
export const OWED_DUE_COMMITS = 5;
/** Time since the first owed change that makes the owed run due. */
export const OWED_DUE_MS = 15 * 60_000;
/** The command that pays what is owed. */
export const OWED_COMMAND = 'pixelriver scenario run --changed';

/**
 * names: the owed scenarios; count: how many; estimateSec: the owed run's estimate (null with no timing); since: when
 * something first became owed (kept while anything is); quickCommits: quick commits since then; at: the last write.
 */
export type Owed = { names: string[]; count: number; estimateSec: number | null; since: string; quickCommits: number; at: string };

const isFields = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The owed record, or null when there is none or it cannot be read as one. */
export function readOwed(root: string): Owed | null {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path.join(root, OWED_FILE), 'utf8'));
  } catch {
    return null;
  }
  if (!isFields(raw)) return null;
  const { names, count, estimateSec, since, quickCommits, at } = raw;
  if (!Array.isArray(names) || !names.every((n) => typeof n === 'string')) return null;
  if (typeof count !== 'number' || typeof since !== 'string' || typeof at !== 'string') return null;
  if (typeof quickCommits !== 'number' || !Number.isInteger(quickCommits) || quickCommits < 0) return null;
  if (estimateSec !== null && (typeof estimateSec !== 'number' || !Number.isFinite(estimateSec))) return null;
  return { names, count, estimateSec, since, quickCommits, at };
}

/**
 * Write what is owed now: `names` (none removes the file and gives null), the owed run's estimate, and whether this
 * write is a quick commit's (it adds one to quickCommits). `since` and the count of quick commits carry over from the
 * record there while something stays owed. Best effort: a failed write still gives the record.
 */
export function writeOwed(root: string, { names, estimateSec, quickCommit, now }: { names: string[]; estimateSec: number | null; quickCommit: boolean; now: Date }): Owed | null {
  const file = path.join(root, OWED_FILE);
  if (!names.length) {
    try {
      rmSync(file, { force: true });
    } catch {
      // a record left behind is rewritten by the next run
    }
    return null;
  }
  const was = readOwed(root);
  const owed: Owed = {
    names,
    count: names.length,
    estimateSec,
    since: was?.since ?? now.toISOString(),
    quickCommits: (was?.quickCommits ?? 0) + (quickCommit ? 1 : 0),
    at: now.toISOString(),
  };
  try {
    // the house atomic write: its rename retries a Windows lock, and a failed one removes its temp file
    writeJsonAtomic(file, owed, {});
  } catch {
    // remembering what is owed is best effort: the next run works it out again from the runs record
  }
  return owed;
}

/** Whether the owed run is due: OWED_DUE_COMMITS quick commits, or OWED_DUE_MS since the first owed change. */
export function owedDue(o: Owed, now: Date): boolean {
  if (o.quickCommits >= OWED_DUE_COMMITS) return true;
  const since = Date.parse(o.since);
  return Number.isFinite(since) && now.getTime() - since >= OWED_DUE_MS;
}

const two = (n: number) => String(n).padStart(2, '0');
/** "~45 s" up to 90 s, "~6 min" past it. */
const approx = (sec: number) => (sec >= 90 ? `~${Math.round(sec / 60)} min` : `~${Math.max(1, Math.round(sec))} s`);

/** "owed: 60 (~6 min)", "owed: 3" with no estimate, "owed: 0" for no record. */
export function owedCount(o: Owed | null): string {
  return o ? `owed: ${o.count}${o.estimateSec !== null ? ` (${approx(o.estimateSec)})` : ''}` : 'owed: 0';
}

/**
 * "owed: 60 scenarios (~6 min) since 14:05 · 3 quick commits" (local time; the date too when it is another day than
 * `now`); `short` (the status line): owedCount's "owed: 60 (~6 min)", with ", due" when owedDue.
 */
export function owedText(o: Owed, now: Date, { short = false }: { short?: boolean } = {}): string {
  if (short) return `${owedCount(o)}${owedDue(o, now) ? ', due' : ''}`;
  const est = o.estimateSec !== null ? ` (${approx(o.estimateSec)})` : '';
  const d = new Date(o.since);
  const day = (x: Date) => `${x.getFullYear()}-${two(x.getMonth() + 1)}-${two(x.getDate())}`;
  const clock = Number.isFinite(d.getTime()) ? `${day(d) === day(now) ? '' : `${day(d)} `}${two(d.getHours())}:${two(d.getMinutes())}` : o.since;
  const commits = o.quickCommits ? ` · ${o.quickCommits} quick commit${o.quickCommits === 1 ? '' : 's'}` : '';
  return `owed: ${o.count} scenario${o.count === 1 ? '' : 's'}${est} since ${clock}${commits}`;
}
