// The newest `pixelriver perf hitch` report and the newest change to the game's files: what the staleness checks read
// (lint hitch-stale, perf: evidence, milestone close, the audio coverage of named sounds, pixelriver audit ready). Kept
// apart from hitch.mts (the browser run) so the records that only read them load no browser code.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { toPosix } from './paths.mts';

/** The folders and files that make the game (as the done audit's staleness check reads them). */
const GAME_PATHS = Object.freeze(['index.html', 'src', 'public']);
const GAME_SKIP_DIRS = new Set(['node_modules']);
/** The files and folders newestGameChange visits before it stops and says `partial`. */
export const MAX_GAME_ENTRIES = 20000;

/** The newest change to the game's files: the file (project-relative) and its time (ms). */
export type GameChange = { file: string; at: number; partial?: true };

/**
 * The newest change to the game's files (index.html, src/, public/; node_modules and dot entries skipped): `{ file,
 * at }` (ms), or null when there are none. `partial: true` when the walk stopped at MAX_GAME_ENTRIES entries, so a
 * newer file may exist among those it did not reach. `ignore`: files (project-relative) whose change does not count.
 */
export function newestGameChange(root: string, { maxEntries = MAX_GAME_ENTRIES, ignore = null }: { maxEntries?: number; ignore?: ReadonlySet<string> | null } = {}): GameChange | null {
  // in an object: the walk below sets it from a closure
  const found: { best: GameChange | null } = { best: null };
  let seen = 0;
  let partial = false;
  const visit = (abs: string) => {
    if (seen >= maxEntries) {
      partial = true;
      return;
    }
    seen += 1;
    let st;
    try {
      st = statSync(abs);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      let names: string[] = [];
      try {
        names = readdirSync(abs);
      } catch {
        return;
      }
      for (const n of names) if (!n.startsWith('.') && !GAME_SKIP_DIRS.has(n)) visit(path.join(abs, n));
    } else if (!found.best || st.mtimeMs > found.best.at) {
      const file = toPosix(path.relative(root, abs));
      if (!ignore?.has(file)) found.best = { file, at: st.mtimeMs };
    }
  };
  for (const p of GAME_PATHS) if (existsSync(path.join(root, p))) visit(path.join(root, p));
  const best = found.best;
  return best && partial ? { ...best, partial: true } : best;
}

/**
 * The hitch scenarios a report left unplayed (its `skippedHitchScenarios`: a --prod run in a game with hitch scenarios
 * times boot, the title and Play only), or an empty list.
 */
export function skippedHitchScenarios(report: unknown): string[] {
  if (report === null || typeof report !== 'object' || !('skippedHitchScenarios' in report) || !Array.isArray(report.skippedHitchScenarios)) return [];
  return report.skippedHitchScenarios.filter((s): s is string => typeof s === 'string');
}

/** A hitch report as latestHitch reads it. */
export type HitchFound = {
  file: string;
  at: number;
  // the file's JSON as written (its readers check the fields they use)
  report: ReturnType<typeof JSON.parse>;
  // no report played the game's hitch scenarios: the ones this one (the newest) left out
  unplayed?: string[];
  // a newer report left the hitch scenarios out (a --prod run), so this older one that played them is the one read
  skippedNewer?: { file: string; at: number; scenarios: string[] };
};

/**
 * The newest hitch report in .pixelriver/perf/<ts>/hitch.json that played the game's hitch scenarios: `{ file, at (mtime
 * ms), report }`, or null. A newer report that left them out (a --prod run: boot, the title and Play only) never stands
 * for them: the newest one that played them is read, with `skippedNewer` naming the newer one; with none that played
 * them, the newest is read with `unplayed` naming the scenarios no report played (its readers fail it as not covering
 * the game). Null too when the newest report is not readable JSON.
 */
export function latestHitch(root: string): HitchFound | null {
  const dir = path.join(root, '.pixelriver', 'perf');
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return null;
  }
  const found: Array<{ file: string; at: number }> = [];
  for (const n of names) {
    const file = path.join(dir, n, 'hitch.json');
    try {
      found.push({ file, at: statSync(file).mtimeMs });
    } catch {
      continue;
    }
  }
  if (!found.length) return null;
  found.sort((a, b) => b.at - a.at);
  const read = (f: { file: string; at: number }) => {
    try {
      return { file: toPosix(path.relative(root, f.file)), at: f.at, report: JSON.parse(readFileSync(f.file, 'utf8').replace(/^﻿/, '')) };
    } catch {
      return null;
    }
  };
  const newest = read(found[0]);
  if (!newest) return null;
  const skipped = skippedHitchScenarios(newest.report);
  if (!skipped.length) return newest;
  for (const f of found.slice(1)) {
    const older = read(f);
    if (older && !skippedHitchScenarios(older.report).length) return { ...older, skippedNewer: { file: newest.file, at: newest.at, scenarios: skipped } };
  }
  return { ...newest, unplayed: skipped };
}

/** The hitch scenarios as a short list: "a, b, c" (six at most). */
export const scenarioList = (names: readonly string[]) => `${names.slice(0, 6).join(', ')}${names.length > 6 ? ', …' : ''}`;

/**
 * The report latestHitch read, in words: "the newest hitch report (<file>)", or, when a newer --prod run left the hitch
 * scenarios out, "the newest hitch report that played the hitch scenarios (<file>; the newer <file> is a --prod run
 * without them)".
 */
export function hitchName(h: Pick<HitchFound, 'file' | 'skippedNewer'>): string {
  return h.skippedNewer ? `the newest hitch report that played the hitch scenarios (${h.file}; the newer ${h.skippedNewer.file} is a --prod run without them)` : `the newest hitch report (${h.file})`;
}
