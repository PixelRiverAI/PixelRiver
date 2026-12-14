// The bake-offs that are still open, read from their files alone (no service is loaded): the aspects whose current
// bake-off is not decided, and the recipe runs that are candidates there. Home's rows, the Workshop and the recipe
// commands read these on every refresh, so they stay cheap: one `current` pointer and one bakeoff.json per aspect.
//
// A bake-off is undecided while its `current` pointer names a bakeoff.json whose status is neither `decided` nor
// `dropped` and that records no decision (a dropped one was given up with no pick, so nothing waits on it). A run is
// a candidate when a candidate there records `run: { id }` (`pixelriver bakeoff add --run`). A pointer or a file
// that cannot be read, or that is not a bake-off of that aspect, counts as no bake-off.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from './guards.mts';

/** A recipe run's id to the aspect of the undecided bake-off it is a candidate of. */
export type LiveCandidateRuns = Map<string, string>;

/** An aspect, as a bake-off folder is named (the bake-off's slug). */
const ASPECT_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
/** A bake-off folder's name (its start time), as `current` names it. */
const STAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:-\d{1,3})?$/;
/** A recipe run's id. */
const RUN_ID_RE = /^\d{8}t\d{9}z-[0-9a-f]{6}$/;
/** The most aspects read (as the pick rows read them). */
const MAX_ASPECTS = 200;

/** The current bake-off of each aspect that is not decided: its aspect and its candidates as written. */
function undecided(gameDir: string): Array<{ aspect: string; candidates: unknown[] }> {
  const base = path.join(path.resolve(gameDir), '.pixelriver', 'bakeoffs');
  let names: string[];
  try {
    names = readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory() && ASPECT_RE.test(d.name)).map((d) => d.name).sort();
  } catch {
    return [];
  }
  const out: Array<{ aspect: string; candidates: unknown[] }> = [];
  for (const aspect of names.slice(0, MAX_ASPECTS)) {
    let data: unknown;
    try {
      const stamp = readFileSync(path.join(base, aspect, 'current'), 'utf8').trim();
      if (!STAMP_RE.test(stamp)) continue;
      data = JSON.parse(readFileSync(path.join(base, aspect, stamp, 'bakeoff.json'), 'utf8'));
    } catch {
      continue;
    }
    if (!isRecord(data) || data.aspect !== aspect || data.status === 'decided' || data.status === 'dropped' || data.decision !== undefined) continue;
    out.push({ aspect, candidates: Array.isArray(data.candidates) ? data.candidates : [] });
  }
  return out;
}

/** The recipe runs that are candidates of an undecided bake-off, each with that bake-off's aspect. */
export function liveCandidateRuns(gameDir: string): LiveCandidateRuns {
  const out: LiveCandidateRuns = new Map();
  for (const b of undecided(gameDir)) {
    for (const c of b.candidates) {
      const id = isRecord(c) && isRecord(c.run) ? c.run.id : null;
      if (typeof id === 'string' && RUN_ID_RE.test(id) && !out.has(id)) out.set(id, b.aspect);
    }
  }
  return out;
}

/** The aspects whose current bake-off is not decided (with run candidates or not), sorted. */
export function undecidedAspects(gameDir: string): string[] {
  return undecided(gameDir).map((b) => b.aspect);
}
