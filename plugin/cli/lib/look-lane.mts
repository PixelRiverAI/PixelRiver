// The Looks lane from the newest look evidence. A game reviewed scene by scene records its
// look in pixelriver/targets/scenes.json (each scene's rounds: lens scores against the scene's own lead), while the critic
// rounds (polish/juice.md ## Critic pass) score the whole game, every dimension (audio, core loop, controls and feel,
// stability too). The lane reads both and says which is newer. A newer scene round below its aim makes Looks open and
// is named; Looks is met only when the last critic round is met as well (a scene round never stands in for the
// dimensions it does not score), so with no critic round Looks is never met. A newer critic round decides as before. A
// scene round's mean is the mean of its lenses against that scene's lead, so the lane names the
// scene and never turns it into a game-wide look score. A scene counts as met when its latest round has every scored
// lens at the Game Targets aim; a pass closed or stopped below it (scene-stopped.mts: the user's call to move on) is
// said, and stays open here: the owner accepting the look is a verdict. Reading only.
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { readTargets } from './game-targets.mts';
import { stopVerdict } from './scene-record.mts';
import { readScenes } from './scene-store.mts';
import type { SceneRound } from './scene-store.mts';
import { field } from './guards.mts';
import { stopDecision } from './scene-stopped.mts';
import type { criticSummary } from './progress.mts';

const isTime = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
/** "2026-11-02 23:55 UTC", as the Works lane prints a time. */
export const utcText = (iso: unknown) => (isTime(iso) ? `${new Date(iso).toISOString().slice(0, 10)} ${new Date(iso).toISOString().slice(11, 16)} UTC` : 'time unknown');

/**
 * When critic round `n` ran: its record's `at` (.pixelriver/critic/r<n>/record.json), else its packet's write time, else
 * null (a round logged by hand with neither).
 * @returns ISO time
 */
export function criticRoundAt(root: string, n: number): string | null {
  const dir = path.join(root, '.pixelriver', 'critic', `r${n}`);
  try {
    const rec = JSON.parse(readFileSync(path.join(dir, 'record.json'), 'utf8').replace(/^\uFEFF/, ''));
    if (isTime(rec?.at)) return new Date(rec.at).toISOString();
  } catch {
    // no record: the packet's time
  }
  try {
    return statSync(path.join(dir, 'packet.json')).mtime.toISOString();
  } catch {
    return null;
  }
}

/**
 * Each scene's latest scored round, newest first: `{ scene, n, mean, at, scored, below, aim, met, why }`. `met`: every
 * scored lens of the latest round at the aim; `why` says so, and whether the pass was closed or stopped by a decision.
 * @param [opts] `decisions:
 *   false` skips the stop-decision read of the wiki, `git: false` only its commit reads (computeLanes: the status line's budget)
 */
export function sceneLooks(root: string, { aim, decisions = true, git = true }: { aim?: { min: number; importance?: number } | null; decisions?: boolean; git?: boolean } = {}) {
  const read = readScenes(root);
  if (!read.ok || !read.data) return [];
  const a = aim !== undefined ? aim : (() => {
    const t = readTargets(root);
    return t.ok && t.data?.aim && typeof t.data.aim.min === 'number' ? t.data.aim : null;
  })();
  const out = [];
  for (const [id, s] of Object.entries(read.data.scenes)) {
    // the filter keeps the rounds whose mean is a number and whose at is a time (a string Date.parse reads)
    const rounds = ((Array.isArray(s.rounds) ? s.rounds : []).filter((r) => typeof r?.mean === 'number' && isTime(r.at)) as Array<SceneRound & { mean: number; at: string }>).sort((x, y) => x.n - y.n);
    const last = rounds.at(-1);
    if (!last) continue;
    const scores = Object.values(last.lenses ?? {}).filter((v) => typeof v === 'number');
    const below = a ? scores.filter((v) => v < a.min).length : null;
    // met by the measured look only: a pass closed or stopped below its aim ended its waves, it did not reach the aim
    // (the owner's acceptance of the look is a verdict, the Owner lane's)
    const met = Boolean(a) && below === 0;
    const stopped = !s.closed && decisions ? safeStop(root, id, s, git) : null;
    const state = !a ? 'no aim set (pixelriver targets aim)' : below ? `${below} of ${scores.length} lenses below the aim ${a.min.toFixed(1)}` : `every scored lens at the aim ${a.min.toFixed(1)}`;
    const ended = s.closed ? `closed ${String(field(s.closed, 'at') ?? '').slice(0, 10)}` : stopped ? `stopped (decision ${stopped.ref})` : null;
    const why = ended ? `${ended}, ${state}` : state;
    out.push({ scene: id, n: last.n, mean: Math.round(last.mean * 100) / 100, at: new Date(last.at).toISOString(), scored: scores.length, below, aim: a, met, why, ended: s.closed ? 'closed' : stopped ? 'stopped' : null });
  }
  return out.sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
}

/** The scene's recorded stop, only once its stop rule is met (scene-stopped.mts); null otherwise or on any error. */
function safeStop(root: string, id: string, scene: Parameters<typeof stopVerdict>[0], git = true) {
  try {
    return stopVerdict(scene, id).met ? stopDecision(root, id, scene, { git }) : null;
  } catch {
    return null;
  }
}

/**
 * The Looks lane: `{ met, text, source }` from the newer of the last critic round and the newest scene round. The
 * critic round's own text (`criticText`, as `pixelriver status` always printed it) is kept when it is the newer or the only
 * evidence; a newer scene round decides through its scenes' states (every scene with a round met: met). When the critic
 * round's time is unknown (no .pixelriver/critic/ record, as in a fresh clone) both decide and neither is called newer.
 */
export function looksLane(root: string, { critic, criticText, criticMet, decisions = true, git = true }: {
    critic: ReturnType<typeof criticSummary> | null; criticText: string | null; criticMet: boolean;
    decisions?: boolean; git?: boolean;
  }) {
  let looks: ReturnType<typeof sceneLooks> = [];
  try {
    looks = sceneLooks(root, { decisions, git });
  } catch {
    looks = [];
  }
  const criticAt = critic ? criticRoundAt(root, critic.round) : null;
  const newest = looks[0] ?? null;
  if (!newest) return critic ? { met: criticMet, text: criticText, source: 'critic' } : { met: false, text: 'no critic round yet', source: null };
  const sceneNewer = !critic || (criticAt !== null && Date.parse(newest.at) > Date.parse(criticAt));
  const others = looks.slice(1);
  const open = looks.filter((x) => !x.met);
  const sceneText = `scene ${newest.scene} r${newest.n} ${newest.mean.toFixed(2)} (${utcText(newest.at)}; the mean of its lenses against its own lead, not a game-wide score): ${newest.why}${others.length ? `; ${others.length} other scene${others.length === 1 ? '' : 's'} with rounds${open.some((x) => x !== newest) ? ` (not met: ${open.filter((x) => x !== newest).map((x) => `${x.scene} r${x.n} ${x.mean.toFixed(2)}${x.ended ? ` (${x.ended})` : ''}`).join(', ')})` : ', all met'}` : ''}`;
  // a scene round scores its scene's look only: Looks needs the last critic round (every dimension) met as well
  if (!critic) return { met: false, text: `${sceneText}; no critic round yet (Looks needs one at the bar)`, source: 'scene' };
  // a critic round with no record here (a fresh clone has no .pixelriver/critic/): neither is taken as newer, so both decide
  if (!criticAt) return { met: criticMet && open.length === 0, text: `${sceneText}; ${criticText} (its time is not recorded in this checkout, so neither is taken as newer)`, source: 'scene' };
  const criticWhen = utcText(criticAt);
  if (sceneNewer) return { met: criticMet && open.length === 0, text: `${sceneText}; newer than ${criticText} (${criticWhen})`, source: 'scene' };
  return { met: criticMet, text: `${criticText} (${criticWhen}); newer than scene ${newest.scene} r${newest.n} ${newest.mean.toFixed(2)} (${utcText(newest.at)})`, source: 'critic' };
}
