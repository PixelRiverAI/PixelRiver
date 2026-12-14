// A character's animation states file (the kit's three-anim.js reads it: <model>.anim.json), drafted from its packed
// clips' roles and measured speeds (`pixelriver model states`), and checked against its model (`pixelriver model check
// --states`). The clips are named by role (pixelriver model pack --names), and a role has a meaning: the standing and
// moving roles are one band set chosen by speed, a death stays, a flinch is taken from any state, and every other clip
// is an action that returns to moving, taken from moving. The kit's own checkAnimStates holds the file in both.
import { checkAnimStates } from '../../kit/three-anim.js';
import type { AnimProblem } from '../../kit/three-anim.js';
import { CliError } from './output.mts';
import type { ClipsData } from './glb-pack.mts';

/** The standing role and the moving roles: one band set, each band at its clip's measured speed. */
export const STANDING_ROLE = 'idle';
export const MOVING_ROLES: readonly string[] = ['walk', 'jog', 'run', 'sprint'];
/** A one-shot that stays, taken from any state. */
export const DEATH_ROLES: readonly string[] = ['die', 'death'];
/** A one-shot that returns, taken from any state with a short blend. */
export const FLINCH_ROLES: readonly string[] = ['hit', 'hurt'];
/** The band state's id. */
export const MOVE_STATE = 'move';
/** The blend of a flinch, in seconds: a hit shows at once. */
export const FLINCH_FADE = 0.08;
/** A band's speed more than this share from its clip's measured speed is anim-band-speed. */
export const BAND_SPEED_TOLERANCE = 0.1;

const refuse = (message: string, code: string, fix: string, extra: Record<string, unknown> = {}) => new CliError(message, 1, { ...extra, error: { code, fix } });

type StateDef = { clip?: string; bands?: Array<{ clip: string; speed: number }>; once?: true; then?: string };
type Transition = { on: string; from: '*' | string; to: string; fade?: number };
/** A drafted states file, in the kit's format (schema 1). */
export type StatesFile = { schema: 1; default: string; states: Record<string, StateDef>; transitions: Transition[] };

/** Why clips with no idle among their roles have nothing to stand on (draftStates refuses them: states-no-idle). */
function noStanding(names: readonly string[]): string {
  const moving = names.filter((n) => MOVING_ROLES.includes(n));
  return moving.length ? `the moving clips (${moving.join(', ')}) have no idle clip to stand on: a band set needs its standing clip` : `no idle and no moving clip (${names.join(', ') || 'none'}): nothing for the actions to return to`;
}

/** Why states cannot be drafted from clips packed under these roles (states-no-idle), or null: known before the clips are made. */
export function standingProblem(names: readonly string[]): string | null {
  return names.includes(STANDING_ROLE) ? null : noStanding(names);
}

/**
 * The states file drafted from a packed model's clips (clips.json, in order) and the model's own clip names. Refusals:
 * states-speed-missing (a moving role with no measured speed), states-no-idle (no idle clip to stand on: moving roles
 * with none, or no idle and no moving clip at all), states-name-taken (a clip that is no role named like the band state),
 * states-refused (what the kit's check finds: its problems listed). `lines`: each state and each trigger made, one line
 * each; `notes`: what the reader should know (idle alone as the default, a role whose clip loops or not against its
 * meaning, a clip of the model the clips file does not list). The roles decide the states; `loops` only informs.
 */
export function draftStates(data: ClipsData, modelClips: readonly string[]): { states: StatesFile; lines: string[]; notes: string[] } {
  const clips = data.clips;
  const names = clips.map((c) => c.name);
  const notes: string[] = [];
  const moving = clips.filter((c) => MOVING_ROLES.includes(c.name));
  const idle = clips.find((c) => c.name === STANDING_ROLE);
  const bands: Array<{ clip: string; speed: number }> = [];
  for (const c of moving) {
    if (c.speed === null) throw refuse(`the clip "${c.name}" is a moving role but has no measured speed in the clips file (it does not move along the ground as measured)`, 'states-speed-missing', 'pack it again with pixelriver model pack --in-place, which measures each clip\'s speed before taking its travel out; or ask the provider for a clip that travels', { clip: c.name });
    bands.push({ clip: c.name, speed: c.speed });
  }
  if (!idle) throw refuse(noStanding(names), 'states-no-idle', 'add an idle clip to the pack (--names idle,...), or write the states file by hand');
  // the roles that play in a loop (standing and moving) and those that play once: a clip measured otherwise is said
  for (const c of clips) {
    const looping = c.name === STANDING_ROLE || MOVING_ROLES.includes(c.name);
    if (looping && !c.loops) notes.push(`"${c.name}" plays in a loop, but its clip does not loop (its last pose is not its first): it jumps at each repeat`);
    if (!looping && c.loops && c.seconds > 0) notes.push(`"${c.name}" plays once, but its clip loops (its last pose is its first): check it is the clip that role wants`);
  }
  const states: Record<string, StateDef> = {};
  const transitions: Transition[] = [];
  const lines: string[] = [];
  let home: string;
  if (bands.length && idle) {
    bands.unshift({ clip: idle.name, speed: 0 });
    states[MOVE_STATE] = { bands };
    home = MOVE_STATE;
    lines.push(`state ${MOVE_STATE}: bands ${bands.map((b) => `${b.clip} ${b.speed} m/s`).join(', ')} (the default)`);
  } else {
    // idle alone: it loops as the default
    home = idle.name;
    states[home] = { clip: idle.name };
    lines.push(`state ${home}: clip ${idle.name}, loops (the default)`);
    notes.push(`no moving clip (${MOVING_ROLES.join(', ')}): the default state is "${home}", looping`);
  }
  for (const c of clips) {
    if (home === MOVE_STATE && c.name === MOVE_STATE) throw refuse(`the clip "${MOVE_STATE}" would be named like the band state`, 'states-name-taken', 'name the clip by its role in pixelriver model pack --names');
    // the home state's own clips: the band set's, or the looping default's
    if (c.name === home || (home === MOVE_STATE && (c.name === STANDING_ROLE || MOVING_ROLES.includes(c.name)))) continue;
    if (DEATH_ROLES.includes(c.name)) {
      states[c.name] = { clip: c.name, once: true };
      transitions.push({ on: c.name, from: '*', to: c.name });
      lines.push(`state ${c.name}: clip ${c.name}, once, stays on its last frame`);
    } else if (FLINCH_ROLES.includes(c.name)) {
      states[c.name] = { clip: c.name, once: true, then: home };
      transitions.push({ on: c.name, from: '*', to: c.name, fade: FLINCH_FADE });
      lines.push(`state ${c.name}: clip ${c.name}, once, then ${home}`);
    } else {
      states[c.name] = { clip: c.name, once: true, then: home };
      transitions.push({ on: c.name, from: home, to: c.name });
      lines.push(`state ${c.name}: clip ${c.name}, once, then ${home}`);
    }
  }
  for (const t of transitions) lines.push(`trigger ${t.on}: ${t.from === '*' ? 'from any state' : `from ${t.from}`} to ${t.to}${t.fade !== undefined ? `, blend ${t.fade} s` : ''}`);
  const left = modelClips.filter((m) => !names.includes(m));
  if (left.length) notes.push(`the model's ${left.map((m) => `"${m}"`).join(', ')} ${left.length === 1 ? 'is' : 'are'} not in the clips file, so no state plays ${left.length === 1 ? 'it' : 'them'}`);
  const file: StatesFile = { schema: 1, default: home, states, transitions };
  const problems = checkAnimStates(file, { clips: modelClips });
  if (problems.length) throw refuse(`the drafted states do not read clean: ${problems.map((p) => `${p.code} (${p.where}): ${p.message}`).join('; ')}`, 'states-refused', 'name the packed clips by their roles, each once (pixelriver model pack --names), or write the states file by hand', { problems });
  return { states: file, lines, notes };
}

/** One finding of the states check. */
export type StatesFinding = { level: 'error' | 'warning' | 'note'; code: string; message: string; measured?: number; limit?: [number, number] };

/**
 * A states file checked against its model (pixelriver model check --states): every problem checkAnimStates finds with
 * the model's clip names is an error; anim-band-speed (a warning) when a moving band's speed is more than
 * BAND_SPEED_TOLERANCE from its clip's speed (`speeds`: from the clips file beside the model, else as measured; null: the
 * clip does not move along the ground; a clip it has no speed for at all is said so); anim-clip-empty (an error) for a
 * one-shot that returns on a clip of no length (`seconds`: the model's clip lengths), which the animator refuses when
 * the game makes it; anim-clip-unused (a note) for a clip of the model no state plays. `value` is the parsed file, or
 * the problem that kept it from being read.
 */
export function statesFindings(value: { json: unknown } | { problem: string }, modelClips: readonly string[], speeds: { from: string; of: ReadonlyMap<string, number | null> } | null, seconds: ReadonlyMap<string, number>): StatesFinding[] {
  if ('problem' in value) return [{ level: 'error', code: 'anim-shape', message: value.problem }];
  const problems: AnimProblem[] = checkAnimStates(value.json, { clips: modelClips });
  const out: StatesFinding[] = problems.map((p) => ({ level: 'error', code: p.code, message: `${p.where ? `${p.where}: ` : ''}${p.message} ${p.fix}` }));
  const json = value.json;
  const statesOf = json && typeof json === 'object' && 'states' in json ? json.states : null;
  const defs: unknown[] = statesOf && typeof statesOf === 'object' ? Object.values(statesOf) : [];
  const played = new Set<string>();
  for (const d of defs) {
    if (!d || typeof d !== 'object') continue;
    if ('clip' in d && typeof d.clip === 'string') {
      played.add(d.clip);
      const returns = 'once' in d && d.once === true && 'then' in d;
      if (returns && seconds.get(d.clip) === 0) out.push({ level: 'error', code: 'anim-clip-empty', message: `the one-shot clip "${d.clip}" has no length (0 s in the model), so the animator refuses a state that returns from it: re-export the clip with its keys, or leave it out of the states` });
    }
    const bands = 'bands' in d && Array.isArray(d.bands) ? d.bands : [];
    for (const b of bands) {
      const clip = b && typeof b === 'object' && 'clip' in b && typeof b.clip === 'string' ? b.clip : null;
      const speed = b && typeof b === 'object' && 'speed' in b && typeof b.speed === 'number' && Number.isFinite(b.speed) ? b.speed : null;
      if (clip === null) continue;
      played.add(clip);
      if (speeds === null || speed === null || speed <= 0 || !modelClips.includes(clip)) continue;
      if (!speeds.of.has(clip)) {
        out.push({ level: 'warning', code: 'anim-band-speed', message: `the band "${clip}" runs at ${speed} m/s, and ${speeds.from} has no speed for that clip`, measured: speed });
        continue;
      }
      const own = speeds.of.get(clip) ?? null;
      if (own === null) {
        out.push({ level: 'warning', code: 'anim-band-speed', message: `the band "${clip}" runs at ${speed} m/s, but the clip does not move along the ground (${speeds.from}): its feet slide at every speed; play a clip that moves there`, measured: speed, limit: [0, 0] });
        continue;
      }
      const limit: [number, number] = [Math.round(own * (1 - BAND_SPEED_TOLERANCE) * 100) / 100, Math.round(own * (1 + BAND_SPEED_TOLERANCE) * 100) / 100];
      if (Math.abs(speed - own) > BAND_SPEED_TOLERANCE * own) out.push({ level: 'warning', code: 'anim-band-speed', message: `the band "${clip}" runs at ${speed} m/s, but the clip moves ${own} m/s (${speeds.from}): more than ${Math.round(BAND_SPEED_TOLERANCE * 100)}% off, so pickClip plays it at the wrong rate; write ${own}`, measured: speed, limit });
    }
  }
  const unused = [...new Set(modelClips)].filter((c) => !played.has(c));
  if (unused.length) out.push({ level: 'note', code: 'anim-clip-unused', message: `no state plays ${unused.map((c) => `"${c}"`).join(', ')}: paid for and left out, or a state is missing` });
  return out;
}
