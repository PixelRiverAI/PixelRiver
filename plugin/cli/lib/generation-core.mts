// Pure game production rules. No file access, process state, transport or provider authority.
export type Quality = 'blockout' | 'crafted' | 'polished';

/** A new reader for each judgment, including retries and later rounds. Hosts own the transport. */
export const FRESH_JUDGE = Object.freeze({
  session: 'fresh', ephemeral: true, fork: false, resume: false, priorVerdicts: false,
  instructions: 'Use a new, isolated session for this judgment, including a retry or recheck. Never resume a judge, fork the builder conversation or pass earlier verdicts, scores or reviewer notes. Judge only the evidence supplied for this task. The host compares results after the independent assessment. If a fresh session is unavailable, report the judgment as unverified.',
});

/** Construct from an allowlist. A worker's tools, history and resume handle cannot carry over. */
export function judgeRequest(instructions: string) {
  return { role: 'reviewer', ephemeral: FRESH_JUDGE.ephemeral, instructions: FRESH_JUDGE.instructions + '\n' + instructions };
}

/** Check the provider's new identity before delivering private evidence. Keep the set local to the host. */
export function claimJudgeSession(used: Set<string>, id: unknown): void {
  if (typeof id !== 'string' || !id.trim() || used.has(id)) throw Error('A fresh judge session is required');
  used.add(id);
}

export function modelInventory(quality: Quality): string {
  return quality === 'blockout' ? 'Prioritize the playable loop. Use code meshes or a quick local Blender batch.'
    : quality === 'crafted' ? 'Rank visible subjects by impact. Model the defining ones and reuse or build the rest locally.'
    : 'Plan distinct models across the cast, objects and environments. Dozens can be appropriate where each improves play or the look.';
}

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** The 13 dimensions of PixelRiver's game-quality rubric (their ids) and the names a critic log may give them, normalized. */
const DIMENSION_ALIASES = Object.freeze({
  coreLoop: ['coreloop', 'loop'],
  controlsFeel: ['controlsfeel', 'controlsandfeel', 'controls', 'feel', 'gamefeel'],
  challengePacing: ['challengepacing', 'challengeandpacing', 'challenge', 'pacing', 'difficulty', 'difficultyandpacing'],
  contentVariety: ['contentvariety', 'contentandvariety', 'variety', 'content'],
  progressionGoals: ['progressiongoals', 'progressionandgoals', 'progression', 'goals'],
  completeness: ['completeness'],
  graphicsArt: ['graphicsart', 'graphicsandart', 'graphics', 'art', 'visuals'],
  effectsJuice: ['effectsjuice', 'effectsandjuice', 'juice', 'effects', 'vfx'],
  audio: ['audio', 'sound', 'soundandmusic', 'audioandmusic'],
  uiUx: ['uiux', 'uiandux', 'ui', 'ux'],
  stabilityPerf: ['stabilityperf', 'stabilityandperformance', 'stabilityperformance', 'stability', 'performance'],
  mobileReadiness: ['mobilereadiness', 'mobile'],
  briefFidelity: ['brieffidelity', 'fidelity', 'brief'],
});
const ALIAS_TO_ID = new Map(Object.entries(DIMENSION_ALIASES).flatMap(([id, aliases]) => aliases.map((a) => [a, id])));

/**
 * One key per critic dimension whatever it is called: a rubric id (`coreLoop`), its display name ("Core loop",
 * "Challenge & pacing", "UI and UX"), in backticks or bold, with a parenthetical ("Audio (unverified by ear)"). Other
 * names (an old "First minute" row) are kept as their letters and digits.
 */
export function canonDim(name: unknown) {
  const s = String(name ?? '').replace(/[`*_]/g, '').replace(/\([^)]*\)/g, ' ').replace(/&/g, ' and ').replace(/\//g, ' and ').trim();
  const key = norm(s);
  if (ALIAS_TO_ID.has(key)) return ALIAS_TO_ID.get(key)!;
  // the parts in another order ("UX/UI", "Performance & stability"): every part names the same dimension
  const parts = s.split(/\band\b/i).map((p) => norm(p)).filter(Boolean);
  const ids = new Set(parts.map((p) => ALIAS_TO_ID.get(p) ?? null));
  return parts.length > 1 && ids.size === 1 && !ids.has(null) ? [...ids][0]! : key;
}

/** The 13 rubric dimensions every last critic round scores. */
export const CRITIC_DIMENSIONS = Object.freeze(Object.keys(DIMENSION_ALIASES));

export function belowBar(score: number | null, bar: number, capped = false): boolean {
  return !capped && (score === null || score < bar);
}

/** The handoff lines every critic ends its scores file with (the brief quotes them; `pixelriver critic record` reads them). */
export const HANDOFF_LINES = Object.freeze([
  'Depth: <the furthest point you reached: level, wave, area or boss, and how it ended>; ending: seen | not seen | not seen (injected)',
  'Top fun issue: <the one thing that most stops it being fun>',
  'Top bug: <the worst bug you hit, with its capture or state value; "none found" when you hit none>',
  'Own run: <the pixelriver playtest script you played from Start with real input (the game\'s bot or held keys), how long it ran and what it reached; the word none, unquoted, when you did not play>',
]);

/** Input includes rotation and visibility events that a game handles. */
const DRIVING_STEPS = ['tick', 'keys', 'act', 'watch', 'click', 'tap', 'drag', 'viewport', 'visibility', 'pad', 'pointer', 'inputs'];
export function drivenAfterSetup(steps: readonly {kind: string}[]): boolean {
  for (let i = steps.length - 1; i >= 0; i--) {
    const kind = steps[i].kind;
    if (['inject', 'stage', 'restore', 'snapshot', 'editor'].includes(kind)) return false;
    if (DRIVING_STEPS.includes(kind)) return true;
  }
  return false;
}

export function openTasks<T extends { closed: boolean }>(tasks: readonly T[]): T[] {
  return tasks.filter(task => !task.closed);
}

export function auditConflict(claim: string | null | undefined, unresolved: number): boolean {
  return unresolved > 0 && claim?.startsWith('pass') === true;
}

// A representative per family is an inspection point, never a purchase limit.
export function assetTrialSlots(kinds: readonly string[]): number[] {
  const seen = new Set<string>();
  const slots: number[] = [];
  kinds.forEach((kind, i) => {
    if (seen.has(kind)) return;
    seen.add(kind);
    slots.push(i + 1);
  });
  return slots;
}

export function mergeDesign(previous: readonly string[], current: readonly string[], limit: number): string[] {
  return [...new Set([...current, ...previous])].slice(0, Math.max(0, limit));
}

function measured(v: unknown): boolean { return typeof v === 'boolean' || Number.isFinite(v); }
function record(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
export function changedSignals(before: unknown, after: unknown): string[] {
  if (!record(before) || !record(after)) return [];
  return Object.keys(before).filter(k =>
    /^[A-Za-z][A-Za-z0-9_.-]{0,39}$/.test(k) &&
    !k.split('.').some(p => p === 'prototype' || Object.hasOwn(Object.prototype, p)) &&
    measured(before[k]) && Object.hasOwn(after, k) && measured(after[k]) && before[k] !== after[k]
  ).slice(0, 8);
}

type Touch = { x: number; y: number; toX?: number; toY?: number; wait?: number; hold?: number };
const pixel = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < max;
// This small sample is for exploratory play only. Never truncate a creator's route.
export function pilotActions(input: unknown): Touch[] {
  if (!Array.isArray(input) || !input.length || input.length > 4) throw Error('Expected one to four exploratory gestures');
  return Array.from(input, (step: unknown) => {
    if (!record(step) || Object.keys(step).some(k => !['x', 'y', 'toX', 'toY', 'wait', 'hold'].includes(k)) ||
        !pixel(step.x, 360) || !pixel(step.y, 800)) throw Error('Invalid phone input');
    const action: Touch = { x: step.x, y: step.y };
    if (step.toX !== undefined || step.toY !== undefined) {
      if (!pixel(step.toX, 360) || !pixel(step.toY, 800)) throw Error('Invalid drag');
      action.toX = step.toX;
      action.toY = step.toY;
    }
    if (step.hold !== undefined) {
      if (!pixel(step.hold, 3001)) throw Error('Invalid hold');
      action.hold = step.hold;
    }
    if (step.wait !== undefined) {
      if (!pixel(step.wait, 1201)) throw Error('Invalid wait');
      action.wait = step.wait;
    }
    return action;
  });
}
