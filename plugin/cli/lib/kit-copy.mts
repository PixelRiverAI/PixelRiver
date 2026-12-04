// The game's own copy of the playtest kit: where `pixelriver kit add` put it (src/playtest, or another folder with
// --dir) and whether it knows the stage() hook a scoped pass's framing script uses. scene show's framing hint, scene
// variants, `pixelriver playtest script` and `pixelriver scenario run` read it before any browser starts, so a staging step never
// runs on a copy older than stage() (definePlaytest({ stage }) throws there while the game loads). Where the copies are
// is kit.mts kitCopyDirs, the one lookup the status Kit: line reads too.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { kitAddCommand, kitCopyDirs } from './kit.mts';
import { CliError } from './output.mts';

/** The game's kit copies, and the `pixelriver kit add` that refreshes one (kit.mts: one lookup, which installedKit uses too). */
export { kitAddCommand, kitCopyDirs };

/** Whether a kit copy's playtest-core.js knows stage(): false for an older copy (or a manifest without the file). */
function copyHasStage(dir: string) {
  try {
    return /DEF_KEYS\s*=\s*\[[^\]]*['"]stage['"]/.test(readFileSync(path.join(dir, 'playtest-core.js'), 'utf8'));
  } catch {
    return false;
  }
}

/**
 * Whether the game's copy of the playtest kit (kitCopyDirs: src/playtest, else a copy elsewhere in the game) knows
 * stage(): true, false (an older copy: it refuses definePlaytest({ stage }) and the game throws while it loads), or
 * null (no copy). With several copies outside src/playtest, true when any of them knows it (never a wrong refusal).
 */
export function kitStage(root: string): { has: boolean | null; dir: string | null } {
  const dirs = kitCopyDirs(root);
  if (!dirs.length) return { has: null, dir: null };
  const has = dirs.map((d) => copyHasStage(path.join(root, ...d.split('/'))));
  const i = has.indexOf(true);
  return i >= 0 ? { has: true, dir: dirs[i] } : { has: false, dir: dirs[0] };
}

/** kitStage's answer alone: true, false or null. */
export const kitHasStage = (root: string) => kitStage(root).has;

/**
 * The up-front refusal for steps that stage a cast ({"stage": {...}}) on a game whose kit copy predates stage(): the
 * page would fail at that step (and a game that passes definePlaytest({ stage }) throws while it loads), so the run
 * stops before any browser starts and names the copy to refresh. `staging`: what stages (a script, the scenarios).
 * Null when nothing stages, the copy knows stage(), or there is no copy (the run says the kit is absent, as before).
 * @param root the game's folder
 */
export function stageKitRefusal(root: string, staging: string[]): CliError | null {
  if (!staging?.length) return null;
  const { has, dir } = kitStage(root);
  if (has !== false) return null;
  const who = `${staging.slice(0, 3).join(', ')}${staging.length > 3 ? ` and ${staging.length - 3} more` : ''}`;
  return new CliError(`${who} ${staging.length === 1 ? 'stages its' : 'stage their'} cast (a stage step), but the game's kit copy predates stage() (its ${dir}/playtest-core.js): the page would fail at that step, so nothing ran`, 1, { error: { code: 'kit-stage', fix: `${kitAddCommand(dir)} (refreshes the kit copy), then run it again` } });
}

/**
 * Whether the game's kit copy knows motion traces (definePlaytest({ motion }), the motion.* calls): true, false (an
 * older copy: its scenarios' motion steps play on with their motion rows unmeasured, and a game that declares motion
 * signals throws while it loads) or null (no copy). Read like kitStage.
 */
export function kitMotion(root: string): { has: boolean | null; dir: string | null } {
  const dirs = kitCopyDirs(root);
  if (!dirs.length) return { has: null, dir: null };
  const knows = (dir: string) => {
    try {
      return /DEF_KEYS\s*=\s*\[[^\]]*['"]motion['"]/.test(readFileSync(path.join(root, ...dir.split('/'), 'playtest-core.js'), 'utf8'));
    } catch {
      return false;
    }
  };
  const i = dirs.findIndex(knows);
  return i >= 0 ? { has: true, dir: dirs[i] } : { has: false, dir: dirs[0] };
}

/** Does a parsed script or scenario stage its cast (a stage step, its setup included)? */
export const stagesCast = (spec: { setup?: { kind?: unknown }[]; steps?: { kind?: unknown }[] } | null | undefined) => [...(spec?.setup ?? []), ...(spec?.steps ?? [])].some((s) => s?.kind === 'stage');
