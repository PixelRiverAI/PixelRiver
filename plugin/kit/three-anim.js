// Animation states for a three.js character (copied into the game with the playtest kit, where the copy stays Game
// Code, copyright Pixel River Inc., under the licence the notice file and kit.json beside it name: use and change it
// inside this game, never offer it on its own). It plays the character's <model>.anim.json, its states and transitions:
//   - a state plays one clip, or one band set that pickClip() chooses from by speed; a one-shot (`once`) blends back to
//     its `then` state as its clip ends, or stays on its last frame; its blends in and back each take at most a
//     quarter of its clip, so it holds full weight for at least half of it
//   - the game fires named triggers (fire() says whether the current state took one) and steps it from its fixed step
//     (update(dt, { speed })); the animator blends the clips itself, is the only caller of mixer.update, and state()
//     reports the state, the clip and the counts for the playtest
//   - a bad file, a clip the model lacks or an unknown trigger throws with the exact name: nothing is ever defaulted.
// The core (checkAnimStates, readAnimStates, fireAnim, stepAnim) is pure. createAnimator is duck-typed on the game's
// mixer and its actions (clipAction, update; time, reset, play, stop, setLoop, setEffectiveWeight,
// setEffectiveTimeScale, clampWhenFinished): no import of three, so it runs with any three version.
import { pickClip } from './three-pose.js';

/** The blend time, in seconds, of every change that sets none. */
export const ANIM_FADE = 0.15;
const ID = /^[a-z][a-z0-9-]{0,31}$/;
const LOOP_ONCE = 2200;
const LOOP_REPEAT = 2201;
const DROP = 0.001;
const KEYS = { file: ['schema', 'default', 'fade', 'states', 'transitions'], state: ['clip', 'bands', 'once', 'then'], band: ['clip', 'speed'], transition: ['on', 'from', 'to', 'fade'] };
const FIX = {
  'anim-shape': 'Write the file as one JSON object with "schema": 1, or bring a kit copy that reads its schema.',
  'anim-field-unknown': 'Remove the key or correct its spelling: no other field is read.',
  'anim-field-invalid': 'Give the field a value of its type, inside its limits.',
  'anim-state-shape': 'Give the state exactly one of "clip" and "bands"; "once" only with "clip"; "then" only with "once": true, naming another state.',
  'anim-bands': 'Give the band set exactly one standing clip (speed 0) and at least one moving clip, each clip and each speed once.',
  'anim-state-unknown': 'Name a state the file declares under "states", spelled exactly.',
  'anim-transition-twice': 'Leave one transition per trigger from each state: name the states in "from" ("*" is every state but its "to" and the states that stay).',
  'anim-state-unreachable': 'Add a transition or a "then" that leads to the state from the default one, or remove the state.',
  'anim-clip-shared': 'Give each clip one state.',
  'anim-clip-missing': 'Write the clip names exactly as the model has them, or add the clip to the model.',
  'anim-clip-ambiguous': 'Give each of the model\'s clips its own name.',
  'anim-clip-empty': 'Give the one-shot a clip with motion over time, or make it a state that stays (no "then").',
  'anim-trigger-unknown': 'Fire one of the file\'s triggers (the "on" names of its transitions), or add a transition on this one.',
  'anim-speed': 'Pass update(dt, { speed }): the character\'s ground speed in m/s, a finite number of 0 or more.',
  'anim-dt': 'Pass dt in seconds (the fixed step\'s milliseconds / 1000): a finite number from 0 to 1.',
};

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const clipName = (v) => typeof v === 'string' && v.length >= 1 && v.length <= 128;
const r3 = (v) => Math.round(v * 1000) / 1000;
const problem = (code, where, message) => ({ code, where, message, fix: FIX[code] });
const listed = (names) => (names.length ? names.map((n) => JSON.stringify(n)).join(', ') : 'none');
/** An object keyed by free text (clip names): no prototype, so "__proto__" or "constructor" is a name like any other. */
const bare = () => Object.create(null);

/** An Error whose message lists every problem; it carries the first one's `code` and all of them as `problems`. */
function animError(problems) {
  const lines = problems.map((p) => `${p.code}${p.where ? ` (${p.where})` : ''}: ${p.message} ${p.fix}`);
  return Object.assign(new Error(`Animation states refused:\n${lines.join('\n')}`), { code: problems[0].code, problems });
}
const thrown = (code, where, message) => animError([problem(code, where, message)]);

/** A state that stays: a one-shot with no `then`. */
const stays = (def) => def.once === true && !own(def, 'then');
/** Does transition `t` leave state `id`? "*": every state but its `to` and the states that stay. */
const accepts = (t, id, defs) => (t.from === '*' ? id !== t.to && !stays(defs[id] ?? {}) : Array.isArray(t.from) ? t.from.includes(id) : t.from === id);
/** The clips a state plays. */
const clipsOf = (def) => (def.bands ? def.bands.map((b) => b.clip) : [def.clip]);

/**
 * Every problem of an animation states file, as { code, where, message, fix }. With `clips` (the model's clip names)
 * also each clip the file names that the model lacks or has twice. Empty when the file reads clean.
 */
export function checkAnimStates(value, { clips = null } = {}) {
  if (!isObj(value)) return [problem('anim-shape', '', `An animation states file is one JSON object; this is ${value === null ? 'null' : Array.isArray(value) ? 'a list' : typeof value}.`)];
  if (value.schema !== 1) return [problem('anim-shape', 'schema', `"schema" is ${own(value, 'schema') ? JSON.stringify(value.schema) : 'missing'}; this kit copy reads schema 1.`)];
  const out = [];
  const add = (code, where, message) => out.push(problem(code, where, message));
  const bad = (where, rule) => add('anim-field-invalid', where, `"${where}" ${rule}.`);
  const unknown = (o, keys, base) => {
    for (const k of Object.keys(o)) if (!keys.includes(k)) add('anim-field-unknown', base ? `${base}.${k}` : k, `"${k}" is not a field of ${base || 'the file'}; its fields: ${keys.join(', ')}.`);
  };
  unknown(value, KEYS.file, '');
  if (own(value, 'fade') && !num(value.fade, 0, 1)) bad('fade', 'is a number of seconds from 0 to 1');
  const ids = new Set();
  const defs = bare();
  const n = isObj(value.states) ? Object.keys(value.states).length : 0;
  const statesOk = isObj(value.states) && n >= 1 && n <= 32;
  if (!statesOk) bad('states', `is an object of 1 to 32 states, id to state (this has ${isObj(value.states) ? n : 'none'})`);
  else for (const [id, s] of Object.entries(value.states)) {
    const w = `states.${id}`;
    const before = out.length;
    if (!ID.test(id)) bad(w, 'names no state: an id is a lowercase letter, then up to 31 lowercase letters, digits or dashes');
    else ids.add(id);
    if (!isObj(s)) bad(w, 'is a state: an object with "clip" or "bands"');
    else {
      unknown(s, KEYS.state, w);
      if (own(s, 'clip') && !clipName(s.clip)) bad(`${w}.clip`, 'is a clip name of 1 to 128 characters');
      if (own(s, 'once') && typeof s.once !== 'boolean') bad(`${w}.once`, 'is true or false');
      if (own(s, 'then') && !(typeof s.then === 'string' && ID.test(s.then))) bad(`${w}.then`, 'is a state id');
      if (own(s, 'bands') && !(Array.isArray(s.bands) && s.bands.length >= 2 && s.bands.length <= 8)) bad(`${w}.bands`, 'is a list of 2 to 8 bands, each { clip, speed }');
      else if (own(s, 'bands')) Array.from(s.bands).forEach((b, i) => {
        const bw = `${w}.bands[${i}]`;
        if (!isObj(b)) return bad(bw, 'is a band: { clip, speed }');
        unknown(b, KEYS.band, bw);
        if (!clipName(b.clip)) bad(`${bw}.clip`, 'is a clip name of 1 to 128 characters');
        if (!num(b.speed, 0, 100)) bad(`${bw}.speed`, 'is the clip\'s own ground speed in m/s, from 0 to 100');
      });
    }
    if (out.length === before) {
      if (own(s, 'clip') === own(s, 'bands')) add('anim-state-shape', w, `State "${id}" has ${own(s, 'clip') ? 'both "clip" and "bands"' : 'neither "clip" nor "bands"'}: it plays one clip or one band set.`);
      else if (own(s, 'bands') && s.once === true) add('anim-state-shape', `${w}.once`, `State "${id}" has "once" with "bands": a band set loops.`);
      else if (own(s, 'then') && s.once !== true) add('anim-state-shape', `${w}.then`, `State "${id}" has "then" without "once": true: only a one-shot returns.`);
      else if (s.then === id) add('anim-state-shape', `${w}.then`, `State "${id}" returns to itself: a one-shot plays again when the game fires it again.`);
    }
    if (out.length > before) continue;
    if (s.bands) {
      const standing = s.bands.filter((b) => b.speed === 0).length;
      const moving = s.bands.filter((b) => b.speed > 0).map((b) => b.speed);
      if (standing !== 1) add('anim-bands', `${w}.bands`, `State "${id}" has ${standing} standing bands (speed 0); a band set has exactly one.`);
      if (!moving.length) add('anim-bands', `${w}.bands`, `State "${id}" has no moving band (a speed over 0).`);
      for (const v of new Set(moving.filter((x, i) => moving.indexOf(x) !== i))) add('anim-bands', `${w}.bands`, `State "${id}" has the speed ${v} twice.`);
      const names = clipsOf(s);
      for (const c of new Set(names.filter((x, i) => names.indexOf(x) !== i))) add('anim-bands', `${w}.bands`, `State "${id}" has the clip "${c}" twice.`);
    }
    defs[id] = s;
    if (own(s, 'then') && !own(value.states, s.then)) add('anim-state-unknown', `${w}.then`, `State "${id}" returns to "${s.then}", which is not a state.`);
  }
  if (!own(value, 'default')) bad('default', 'is required: the state a character starts in');
  else if (!(typeof value.default === 'string' && ID.test(value.default))) bad('default', 'is a state id');
  else if (statesOk && !own(value.states, value.default)) add('anim-state-unknown', 'default', `The default "${value.default}" is not a state.`);
  const trans = [];
  if (own(value, 'transitions') && !(Array.isArray(value.transitions) && value.transitions.length <= 128)) bad('transitions', 'is a list of 0 to 128 transitions');
  else Array.from(value.transitions ?? []).forEach((t, i) => {
    const w = `transitions[${i}]`;
    if (!isObj(t)) return bad(w, 'is a transition: { on, from, to }');
    const before = out.length;
    unknown(t, KEYS.transition, w);
    if (!(typeof t.on === 'string' && ID.test(t.on))) bad(`${w}.on`, 'is a trigger name: a lowercase letter, then up to 31 lowercase letters, digits or dashes');
    const from = typeof t.from === 'string' ? [t.from] : Array.isArray(t.from) ? Array.from(t.from) : null;
    if (!(from && from.length && from.every((f) => typeof f === 'string' && (f === '*' ? t.from === '*' : ID.test(f))))) bad(`${w}.from`, 'is "*", a state id or a list of state ids');
    if (!(typeof t.to === 'string' && ID.test(t.to))) bad(`${w}.to`, 'is a state id');
    if (own(t, 'fade') && !num(t.fade, 0, 1)) bad(`${w}.fade`, 'is a number of seconds from 0 to 1');
    // with no states read, every name would be unknown: one cause, said once (above)
    if (statesOk && out.length === before) {
      if (t.from !== '*') from.forEach((f, j) => !ids.has(f) && add('anim-state-unknown', Array.isArray(t.from) ? `${w}.from[${j}]` : `${w}.from`, `Transition ${i} ("${t.on}") leaves "${f}", which is not a state.`));
      if (!ids.has(t.to)) add('anim-state-unknown', `${w}.to`, `Transition ${i} ("${t.on}") goes to "${t.to}", which is not a state.`);
    }
    if (out.length === before) trans.push({ i, on: t.on, from: t.from, to: t.to });
  });
  // the file's graph: every state reachable from the default (judged once every state, the default and every
  // transition read; a band set or the file's fade does not matter to it), one transition per trigger from
  // each state ("*" written out)
  if (out.every((p) => p.code === 'anim-bands' || p.where === 'fade' || (p.code === 'anim-field-unknown' && !/[.[]/.test(p.where)))) {
    const reached = new Set([value.default]);
    for (const todo = [value.default]; todo.length; ) {
      const id = todo.pop();
      for (const to of [...trans.filter((t) => accepts(t, id, defs)).map((t) => t.to), ...(own(defs[id], 'then') ? [defs[id].then] : [])]) {
        if (reached.has(to)) continue;
        reached.add(to);
        todo.push(to);
      }
    }
    for (const id of ids) if (!reached.has(id)) add('anim-state-unreachable', `states.${id}`, `No chain of transitions and "then" leads from the default "${value.default}" to "${id}".`);
  }
  const pairs = new Map();
  for (const on of new Set(trans.map((t) => t.on))) for (const id of ids) {
    const takes = trans.filter((t) => t.on === on && accepts(t, id, defs));
    for (const t of takes.slice(1)) {
      const key = `${takes[0].i},${t.i}`;
      pairs.set(key, { on, a: takes[0].i, b: t.i, from: [...(pairs.get(key)?.from ?? []), id] });
    }
  }
  for (const { on, a, b, from } of pairs.values()) add('anim-transition-twice', `transitions[${b}]`, `Transitions ${a} and ${b} both take "${on}" from ${listed(from)}: a trigger takes one transition from a state.`);
  const owners = new Map();
  for (const [id, def] of Object.entries(defs)) for (const c of new Set(clipsOf(def))) owners.set(c, [...(owners.get(c) ?? []), id]);
  for (const [c, states] of owners) if (states.length > 1) add('anim-clip-shared', `states.${states[1]}`, `The clip "${c}" is in the states ${listed(states)}: a clip belongs to one state.`);
  let missing = 0;
  if (clips) for (const [c, states] of owners) {
    const count = clips.filter((m) => m === c).length;
    const where = `states.${states[0]}`;
    if (count === 0) add('anim-clip-missing', where, `The model has no clip "${c}" (state "${states[0]}")${missing++ ? '' : `; its clips: ${listed(clips)}`}.`);
    else if (count > 1) add('anim-clip-ambiguous', where, `The model has ${count} clips named "${c}" (state "${states[0]}"); one name must be one clip.`);
  }
  return out;
}

/** The objects readAnimStates made: createAnimator reads the file itself (with the model's clips and lengths). */
const READ = new WeakSet();

/**
 * The file as checked, defaults filled in (the file's fade, each transition's fade, `once`), band speeds times `scale`
 * (the size the game draws the model at over the file's own). With `lengths` (each clip's seconds) every one-shot
 * gets its clip's `length`, which caps its blends at a quarter of it, and a one-shot with `then` on a clip of length 0
 * is refused (anim-clip-empty). Throws an Error listing every problem.
 */
export function readAnimStates(value, { clips = null, scale = 1, lengths = null } = {}) {
  const problems = checkAnimStates(value, { clips });
  if (!(typeof scale === 'number' && Number.isFinite(scale) && scale > 0)) problems.push(problem('anim-field-invalid', 'scale', `scale is ${scale}: the size the game draws the model at over the file's own, a number over 0.`));
  if (!problems.length && lengths) {
    for (const [id, s] of Object.entries(value.states)) {
      if (s.once === true && own(s, 'then') && !(lengths.get(s.clip) > 0)) problems.push(problem('anim-clip-empty', `states.${id}`, `The clip "${s.clip}" of the one-shot "${id}" is ${lengths.has(s.clip) ? `${lengths.get(s.clip)} s long` : 'of no known length'}: it cannot play before it returns to "${s.then}".`));
    }
  }
  if (problems.length) throw animError(problems);
  const fade = own(value, 'fade') ? value.fade : ANIM_FADE;
  const states = {};
  for (const [id, s] of Object.entries(value.states)) {
    const length = s.once === true && lengths?.has(s.clip) ? { length: lengths.get(s.clip) } : {};
    states[id] = s.bands ? { bands: s.bands.map((b) => ({ clip: b.clip, speed: b.speed * scale })), once: false } : { clip: s.clip, once: s.once === true, ...(own(s, 'then') ? { then: s.then } : {}), ...length };
  }
  const transitions = (value.transitions ?? []).map((t) => ({ on: t.on, from: Array.isArray(t.from) ? [...t.from] : t.from, to: t.to, fade: own(t, 'fade') ? t.fade : fade }));
  const read = { schema: 1, default: value.default, fade, states, transitions };
  READ.add(read);
  return read;
}

/** The file's triggers: the `on` names of its transitions, in the order they first appear. */
export function animTriggers(states) {
  return [...new Set(states.transitions.map((t) => t.on))];
}

/** A one-shot's longest blend: a quarter of its clip (no cap without a known length). */
const quarter = (def) => (def.once && def.length !== undefined ? def.length / 4 : Infinity);

/** What state `id` plays at `speed`: its clip, rate and foot slide. */
function playOf(states, id, speed, current) {
  const def = states.states[id];
  if (!def.bands) return { clip: def.clip, rate: 1, slide: 0 };
  const p = pickClip(def.bands, speed, { current });
  return { clip: p.clip, rate: p.rate, slide: p.slide };
}

/** The snapshot entering state `to` with blend time `fade` (a one-shot's at most a quarter of its clip). */
function enter(states, snap, to, fade) {
  const play = playOf(states, to, snap.speed, to === snap.state ? snap.clip : null);
  const start = states.states[to].once || to === snap.state || snap.start === play.clip || !own(snap.weights, play.clip);
  return { ...snap, state: to, ...play, fade: Math.min(fade, quarter(states.states[to])), start: start ? play.clip : null, ended: false, entered: { ...snap.entered, [to]: snap.entered[to] + 1 } };
}

/** A character's first snapshot: the default state at full weight, its clip to start, the default entered once. */
export function enterAnim(states) {
  const play = playOf(states, states.default, 0, null);
  const entered = Object.fromEntries(Object.keys(states.states).map((id) => [id, id === states.default ? 1 : 0]));
  const weights = bare();
  weights[play.clip] = 1;
  return { state: states.default, ...play, fade: states.fade, speed: 0, weights, start: play.clip, ended: false, entered };
}

/**
 * Fire a trigger: the one transition on it that leaves the current state is taken at once (`taken`), even in a blend.
 * Not taken (`taken` false, the same snapshot): no transition leaves the current state, or the state it leads to
 * would start its clip again at time 0 while that clip still holds weight (a one-shot still blending out, or a
 * restart before its clip is in full play). A name no transition has throws anim-trigger-unknown.
 */
export function fireAnim(states, snap, trigger) {
  const triggers = animTriggers(states);
  if (!triggers.includes(trigger)) throw thrown('anim-trigger-unknown', 'fire', `No transition has the trigger ${JSON.stringify(trigger)}; the file's triggers: ${listed(triggers)}.`);
  const t = states.transitions.find((x) => x.on === trigger && accepts(x, snap.state, states.states));
  if (!t) return { snap, taken: false };
  const clip = playOf(states, t.to, snap.speed, t.to === snap.state ? snap.clip : null).clip;
  const held = snap.start === clip || own(snap.weights, clip);
  const full = t.to === snap.state && snap.start !== clip && snap.weights[clip] === 1;
  if ((states.states[t.to].once || t.to === snap.state) && held && !full) return { snap, taken: false };
  return { snap: enter(states, snap, t.to, t.fade ?? states.fade), taken: true };
}

/**
 * The weights after one step: the target rises by `rise` (to at most 1), every other clip is scaled by one factor so
 * they sum to 1, and a clip under 0.001 is dropped, the target taking its part.
 */
function blend(weights, target, rise) {
  const w = Math.min(1, (own(weights, target) ? weights[target] : 0) + rise);
  const others = Object.entries(weights).filter(([c]) => c !== target);
  const sum = others.reduce((s, [, v]) => s + v, 0);
  const out = bare();
  let left = 1;
  for (const [c, v] of others) {
    const x = (v * (1 - w)) / sum;
    if (x >= DROP) {
      out[c] = x;
      left -= x;
    }
  }
  out[target] = left;
  return out;
}

/**
 * One step, before the mixer moves: `dt` and `speed` checked (anim-dt, anim-speed), a one-shot's end (`remaining`:
 * the seconds left of its clip; with `then` it returns once remaining <= its blend back, the file's fade or a quarter
 * of the clip, without it `ended` turns true at 0), a band set's clip by speed (pickClip with the current clip), and
 * the blend. dt 0 moves nothing, a fade of 0 included.
 */
export function stepAnim(states, snap, { dt, speed, remaining }) {
  if (!num(dt, 0, 1)) throw thrown('anim-dt', 'update.dt', `dt is ${dt}; update takes seconds, from 0 to 1${dt > 1 ? ' (milliseconds are dt / 1000; a frame over a second is cut into steps by the loop)' : ''}.`);
  if (Object.values(states.states).some((s) => s.bands) && !num(speed, 0, Infinity)) throw thrown('anim-speed', 'update.speed', `speed is ${speed}: this file has a band set, so update needs the ground speed in m/s, 0 or more.`);
  let next = speed === undefined ? snap : { ...snap, speed };
  const def = states.states[next.state];
  const back = Math.min(states.fade, quarter(def));
  if (def.once && own(def, 'then') && remaining <= back) next = enter(states, next, def.then, back);
  else if (def.once && !own(def, 'then') && remaining <= 0) next = { ...next, ended: true };
  const bands = states.states[next.state].bands;
  if (bands) {
    const p = pickClip(bands, next.speed, { current: next.clip });
    // a band change while the state's entry still blends in keeps that entry's blend time; in full play, the file's
    const entering = !own(next.weights, next.clip) || next.weights[next.clip] < 1;
    if (p.clip !== next.clip) next = { ...next, clip: p.clip, fade: entering ? next.fade : states.fade, start: own(next.weights, p.clip) ? null : p.clip };
    next = { ...next, rate: p.rate, slide: p.slide };
  }
  return { ...next, weights: blend(next.weights, next.clip, dt === 0 ? 0 : next.fade > 0 ? dt / next.fade : Infinity) };
}

/** What state() reports: plain JSON, numbers to 3 places; `fading` while any clip but the target has weight. */
export function animReport(snap) {
  const fading = Object.keys(snap.weights).some((c) => c !== snap.clip);
  return { state: snap.state, clip: snap.clip, rate: r3(snap.rate), slide: r3(snap.slide), fading, ended: snap.ended, entered: { ...snap.entered } };
}

/**
 * Drive one character's clips from its states file (as parsed). The game makes the mixer (one per character) and
 * hands it over: from then on the animator is the only caller of mixer.update and of the actions of the file's clips.
 * The default state's clip plays at full weight from the start and after reset(). Throws when the file is refused,
 * names a clip `clips` lacks (the message lists the model's clips) or gives a one-shot that returns a clip of length 0.
 * `scale`: the size the game draws the model at over the file's own (band speeds follow it).
 */
export function createAnimator({ mixer, clips, states, scale = 1 }) {
  if (!(mixer && typeof mixer.clipAction === 'function' && typeof mixer.update === 'function')) throw thrown('anim-field-invalid', 'mixer', 'mixer is the character\'s own AnimationMixer (clipAction and update).');
  if (!(Array.isArray(clips) && clips.every((c) => c && typeof c.name === 'string' && num(c.duration, 0, Infinity)))) throw thrown('anim-field-invalid', 'clips', 'clips is the model\'s list of clips, each with a name and a duration in seconds (gltf.animations).');
  if (READ.has(states)) throw thrown('anim-field-invalid', 'states', 'states is the file as parsed, not readAnimStates\' result: the animator reads it with the model\'s clips, their lengths and scale.');
  const byName = new Map(clips.map((c) => [c.name, c]));
  const st = readAnimStates(states, { clips: clips.map((c) => c.name), scale, lengths: new Map(clips.map((c) => [c.name, c.duration])) });
  const length = (name) => byName.get(name).duration;
  const speedOf = (state, clip) => st.states[state].bands?.find((b) => b.clip === clip)?.speed ?? 0;
  const actions = new Map();
  const action = (name) => {
    if (!actions.has(name)) actions.set(name, mixer.clipAction(byName.get(name)));
    return actions.get(name);
  };
  let snap;
  let playing = new Set();
  /**
   * Start a clip from time `at` with its state's loop: a one-shot plays once and holds its last frame, and so does a
   * clip of length 0 (its one pose; three would give a looping one the time NaN).
   */
  function start(name, once, at) {
    const a = action(name);
    const hold = once || length(name) === 0;
    a.reset();
    a.setLoop(hold ? LOOP_ONCE : LOOP_REPEAT, hold ? 1 : Infinity);
    a.clampWhenFinished = hold;
    if (at > 0) a.time = at;
    a.play();
    playing.add(name);
  }
  /** Step 5: start the clip the step named, stop the dropped ones, set every weight and the target's time scale. */
  function apply(before, next) {
    if (next.start !== null) {
      // a change between two moving bands starts the new clip in step, at the outgoing clip's place in its cycle
      const from = before.clip;
      const inStep = before.state === next.state && from !== next.start && before.start !== from && playing.has(from) && speedOf(next.state, from) > 0 && speedOf(next.state, next.start) > 0 && length(from) > 0 && length(next.start) > 0;
      start(next.start, st.states[next.state].once, inStep ? (action(from).time / length(from)) * length(next.start) : 0);
    }
    for (const c of playing) {
      if (own(next.weights, c)) action(c).setEffectiveWeight(next.weights[c]);
      else {
        action(c).stop();
        playing.delete(c);
      }
    }
    action(next.clip).setEffectiveTimeScale(next.rate);
  }
  /** The default state's clip at full weight at once, every other clip stopped, and the pose applied. */
  function begin() {
    const first = enterAnim(st);
    apply({ ...first, state: '', start: null }, first);
    snap = { ...first, start: null };
    mixer.update(0);
  }
  begin();
  return {
    get mixer() {
      return mixer;
    },
    update(dt, input) {
      const before = snap;
      const def = st.states[before.state];
      const remaining = !def.once ? Infinity : before.start === before.clip ? length(before.clip) : length(before.clip) - action(before.clip).time;
      const next = stepAnim(st, before, { dt, speed: input === undefined || input === null ? undefined : input.speed, remaining });
      apply(before, next);
      mixer.update(dt);
      snap = { ...next, start: null };
    },
    fire(trigger) {
      const r = fireAnim(st, snap, trigger);
      snap = r.snap;
      return r.taken;
    },
    state: () => animReport(snap),
    reset: begin,
  };
}
