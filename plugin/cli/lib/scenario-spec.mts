// Playtest scripts and committed scenarios: the step grammar, the scenario spec, path resolution
// and expectation grading. Pure functions (no browser) so the CLI, the runner and the tests agree.
// Unknown fields are rejected (a typo must not silently weaken a check), every refusal names the
// field, and an empty expectation is never a pass.
// Common shorthands are accepted and normalized (act "id", keys ["Enter"], keys.press, an empty keys.down as a
// tick, state "game", screenshot with a sibling settleMs, a scenario file run as a script).
import { parseSizes, SizeError } from './viewports.mts';
import { gradeHoldsExpect, parseHoldsExpect } from './hold-math.mts';
import type { HoldReadout, HoldsExpect } from './hold-math.mts';
import { errorMessage, field, isInt, isRecord } from './guards.mts';
import { LIMITS } from '../../kit/playtest-core.js';
import { count } from './output.mts';

// The kit's own limits: a step the parser accepts is one the kit will run.
const MAX_STEPS = LIMITS.maxSteps;
const MAX_TIME_SCALE = LIMITS.maxTimeScale;
/** The largest {"stage": {...}} spec, in JSON characters (the kit's own limit). */
const MAX_STAGE_JSON = 8000;
/** Wall-clock wait before a screenshot (the game clock stays paused): DOM overlays animate in on wall time. */
const DEFAULT_SETTLE_MS = 250;
/**
 * Longest `wait` step (wall time, ms), and of a `--keys` "wait:ms" (playtest.mts parseKeyToken): a 60-second round and
 * its end screens in one wait, as long as the longest `until`. A script runs a wait as it is; a committed scenario's
 * waits must leave room inside its own cap (SCENARIO_TIMEOUT_MS), which parseScenario holds them to.
 */
export const MAX_WAIT_MS = 120_000;
/**
 * A committed scenario's wall-time cap (kit-driver runScenario ends one past it): its page load and every step
 * together. Its waits must add up to less (parseScenario), as a wait on the paused clock only lets wall time pass.
 */
export const SCENARIO_TIMEOUT_MS = 60_000;
/** An `until` step's default and longest wall-time timeout (ms), and its shortest. */
const UNTIL_TIMEOUT_MS = 30_000;
const MAX_UNTIL_MS = 120_000;
const MIN_UNTIL_MS = 100;
/** Frames a `keys.press` key (or a `keys: ["Enter"]` list) is held: a tap. */
const PRESS_FRAMES = 2;
/** A drag's default length (ms), its longest, and the most pointer moves and via points it takes. */
const DRAG_MS = 250;
const MAX_DRAG_MS = 10_000;
const MAX_DRAG_MOVES = 240;
const MAX_DRAG_VIA = 20;
const FRAME_MS = 1000 / 60;
/**
 * The stub gamepad's buttons in the standard mapping (index = position): A/Cross, B/Circle, X/Square, Y/Triangle,
 * bumpers, triggers, Back/Select, Start/Options, the stick clicks, the d-pad.
 */
export const PAD_BUTTONS = Object.freeze(['a', 'b', 'x', 'y', 'lb', 'rb', 'lt', 'rt', 'select', 'start', 'ls', 'rs', 'up', 'down', 'left', 'right']);
export const STEP_KINDS = ['pause', 'resume', 'tick', 'dilate', 'act', 'inject', 'keys', 'watch', 'until', 'snapshot', 'restore', 'screenshot', 'state', 'expect', 'click', 'tap', 'blur', 'reload', 'wait', 'goto', 'storage', 'viewport', 'drag', 'visibility', 'pad', 'pointer', 'bot', 'stage', 'editor', 'inputs', 'motion'];
/** Steps that need the playtest kit (refused by `playtest script --prod`, which runs the production build without it). */
export const KIT_STEPS = ['pause', 'resume', 'tick', 'dilate', 'act', 'inject', 'watch', 'until', 'snapshot', 'restore', 'state', 'expect', 'bot', 'stage', 'editor', 'inputs', 'motion'];
/**
 * The operations of an `editor` step: what the playtest window's Tweaks tab and Edit mode do, through the same editor API
 * (window.__playtest.editor), so a scenario proves the editor surface acts on play.
 */
export const EDITOR_OPS = Object.freeze(['knob', 'entity', 'create', 'remove', 'item', 'action']);
/** An entity an editor step names: its id, or the nth (from 0) of a type as entities() lists them. */
export type EditorRef = string | number | { type: string; nth: number };
/** What an editor step's `entity` operation may change (the editor's setEntity patch). */
const ENTITY_SET_FIELDS = ['x', 'y', 'w', 'h', 'rotation', 'props'];
const COMPARE_OPS = ['==', '!=', '>=', '<=', '>', '<'];
const SPEC_FIELDS = ['name', 'proves', 'inject', 'seed', 'sizes', 'steps', 'expect', 'hitch'];
// idle: a behaviour script's reason its player rightly gives no input for a while (pixelriver audit ready, audit-ready.mts)
const SCRIPT_FIELDS = ['seed', 'sizes', 'steps', 'name', 'proves', 'inject', 'expect', 'hitch', 'idle'];
/** A scenario's `hitch` field: true, or { events?: [names], repeat?: boolean } (pixelriver perf hitch plays it in real time). */
const HITCH_FIELDS = ['events', 'repeat'];
const EXPECT_FIELDS = ['events', 'objectives', 'counters', 'countersAtMost', 'state', 'holds'];
const STATE_FIELDS = ['path', 'op', 'value', 'path2', 'tolerance'];
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const SHOT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** Bare-string steps. */
const BARE_STEPS = ['pause', 'resume', 'blur', 'reload'];

/**
 * One line per step shape (for `pixelriver playtest --help` and refusals). Kept here so the help, the docs and the
 * parser agree.
 */
export const STEP_SHAPES = Object.freeze([
  '"pause" | "resume"                          clock (resume runs on wall time: scripts only; input steps keep it running)',
  '{"tick": n}                                 exactly n fixed steps (long ticks are split into ~1 s calls)',
  '{"dilate": f}                               time scale 0-10 (scripts only)',
  '{"act": {"id": "bot", "params": {...}}}     a declared action (also {"act": "bot"} or {"act": "bot", "params": {...}})',
  '{"inject": "boss"}                          a declared setup scenario',
  '{"stage": {"player": {...}, "enemies": [...], "only": true}}   the game stage hook places a framing cast (plain JSON,',
  '                                            definePlaytest({ stage }); refused when the game registers none)',
  '{"editor": {"knob": "tuning.player.speed", "value": 600}}   one PixelRiver Editor operation, as the play window does it',
  '                                            (window.__playtest.editor), or: {"entity": "<id>" | {"type": "pickup", "nth"?: 0},',
  '                                            "set": {"x": 300, "y": 200}} | {"create": "pickup", "at": {"x": 300, "y": 200}} |',
  '                                            {"remove": <entity>} | {"item": "collect", "on": <entity>, "params"?: {...}} |',
  '                                            {"action": "<defineEditor action>", "params"?: {...}}; a refusal, a clamped value or a',
  '                                            hook that throws fails the step; a setup like inject: play the outcome after it',
  '{"bot": "novice"} | {"bot": {"id": "novice", "params": {...}}} | {"bot": null}   start a declared bot policy (idle, no input,',
  '                                            is built in; the report records its privileges and proof label), or stop it',
  '{"keys": {"down": ["ArrowRight"], "frames": n}}   hold keys while ticking n frames ({"down": [], "frames": n} = tick n)',
  '{"keys": {"press": ["Enter", "Space"]}}     tap each key in turn (down 2 frames; "frames" sets it); also {"keys": ["Enter"]}',
  '{"watch": {"event"?: "e", "objective"?: "o", "maxFrames"?: n}}   step until it happens (events and objectives only: emit an event where a state begins; one that runs out warns)',
  '{"until": {"objective": "o" | "event": "e" | "state": {...}, "timeoutMs"?: 30000}}   wall time until it holds, the clock',
  '                                            left paused (loads that outrun game frames: GLBs, compileAsync); fails at the timeout',
  '{"snapshot": "name"} | {"restore": "name"}  save / rewind',
  '{"click": "#play"} | {"click": {"selector": "#play"} | {"x": 640, "y": 360}, "frames"?: 1}   real mouse click at the element centre (fails when another element is there), then tick',
  '{"tap": ...}                                same as click with a real touch on phone sizes',
  '{"drag": {"from": [x, y] | "#sel", "to": [x, y] | "#sel", "via"?: [[x, y]], "ms"?: 250, "moves"?: n, "pointer"?: "touch"|"mouse", "frames"?: 1}}',
  '                                            press, up to 60 moves spread over "ms" (one a frame up to 1 s; "moves" for more), rest a frame, release; touch on phone sizes',
  '                                            ("to" and "via" selectors are found after the press: a slot shown on pickup works)',
  '{"viewport": "phone-landscape"} | {"viewport": "844x390"} | {"viewport": "rotate"}   resize the live page (rotate swaps width and height),',
  '                                            settle ("settleMs" 250), tick "frames" (1); later steps and shots run at the new size',
  '                                            (shots then named <name>[-<size>]@WxH)',
  '{"visibility": "hidden"} | {"visibility": "visible"}   the tab hidden or shown (visibilitychange, blur/focus), then the audio state',
  '{"pad": {"press": ["a"]}} | {"pad": {"hold": ["rb"], "stick": [-1, 0], "frames": 30}} | {"pad": "release"} | {"pad": "disconnect"}',
  '                                            a stub standard gamepad (connected on first use: gamepadconnected); set it, wait 2',
  `                                            animation frames with the clock paused, tick "frames" (1); press taps each in turn; hold and`,
  `                                            stick stay set until "release"; buttons: ${PAD_BUTTONS.join(' ')}`,
  '{"pointer": {"down": "#sel" | [x, y], "frames"?: 1}} then later {"pointer": "up"}   press and hold a real pointer (touch on phone',
  '                                            sizes; "pointer": "touch"|"mouse"), steps in between run with it held, "up" releases it',
  '"blur"                                      unfocus the focused element (keys then go to the page, not a button); it waits 2',
  '                                            animation frames first, so a focus the page scheduled (a menu\'s next-frame focus) lands before it',
  '"reload"                                    reload the page, keeping localStorage (the game restarts)',
  `{"wait": ms}                                wall time (up to ${MAX_WAIT_MS}): on a paused clock the game does not advance (the run says so);`,
  `                                            a committed scenario's waits add up to less than its ${SCENARIO_TIMEOUT_MS / 1000} s cap`,
  '{"goto": {"query": {"lang": "fr"}, "path"?: "/"}}   load the page again with query parameters (storage kept)',
  '{"storage": true} | {"storage": "key"}      record localStorage',
  '{"screenshot": "name"} | {"screenshot": {"name": "n", "settleMs": 0-5000}}   PNG (named <name>-<size>.png with sizes)',
  '{"state": true} | {"state": "game.score"} | {"state": {"path": "game.score"}}   record state',
  '{"expect": {...}}                           check here (the arms of a scenario expect)',
  '{"inputs": {"file": "pixelriver/scenarios/inputs/<name>.json", "sha256": "<hex>"}}   replay a recorded run of a playtest note',
  '                                            (pixelriver play export-replay) through the game input adapter, from the start',
  '                                            of the run (first, at frame 0, at the recorded size); it reports, never grades',
  '{"motion": {"start": ["jump-height"], "maxFrames"?: n}} | {"motion": "stop"}   trace the signals and events those',
  '                                            pixelriver/motion.json checks read, sampled after every fixed step from here until',
  '                                            "stop" or the end of the scenario (scenarios only; start it before the input it measures)',
]);

export class SpecError extends Error {}

const fail: (msg: string) => never = (msg) => {
  throw new SpecError(msg);
};
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && !CONTROL.test(v);

function onlyFields(obj: Record<string, unknown>, allowed: readonly string[], at: string) {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) fail(`${at} has unknown field "${k}"; allowed: ${allowed.join(', ')} (unknown fields are rejected so a typo cannot weaken a check)`);
}

function intIn(v: unknown, lo: number, hi: number, at: string): number {
  if (!isInt(v) || v < lo || v > hi) fail(`${at} must be an integer from ${lo} to ${hi} (got ${JSON.stringify(v)})`);
  return v;
}

function name(v: unknown, at: string): string {
  if (!nonEmpty(v)) fail(`${at} must be a non-empty string without control characters`);
  return v;
}

/** A step written with two keys that is a known shorthand: {act, params}, {bot, params}, {screenshot, settleMs} and {click|tap, frames}. */
function twoKeyShorthand(raw: Record<string, unknown>, at: string) {
  const keys = Object.keys(raw);
  if (keys.length !== 2) return null;
  if (keys.includes('act') && keys.includes('params')) {
    if (typeof raw.act !== 'string') fail(`${at}: write an action as {"act": {"id": "bot", "params": {…}}} (or {"act": "bot", "params": {…}})`);
    return { act: { id: raw.act, params: raw.params } };
  }
  if (keys.includes('bot') && keys.includes('params')) {
    if (typeof raw.bot !== 'string') fail(`${at}: write {"bot": {"id": "<bot>", "params": {…}}} (or {"bot": "<bot>", "params": {…}})`);
    return { bot: { id: raw.bot, params: raw.params } };
  }
  if (keys.includes('screenshot') && keys.includes('settleMs')) {
    if (typeof raw.screenshot !== 'string') fail(`${at}: write {"screenshot": {"name": "<name>", "settleMs": n}} (or {"screenshot": "<name>", "settleMs": n})`);
    return { screenshot: { name: raw.screenshot, settleMs: raw.settleMs } };
  }
  for (const kind of ['click', 'tap']) {
    if (keys.includes(kind) && keys.includes('frames')) {
      if (typeof raw[kind] === 'string') return { [kind]: { selector: raw[kind], frames: raw.frames } };
      // a point or selector object with "frames" beside it: frames joins the object ({"tap": {"x", "y"}, "frames": n})
      if (isRecord(raw[kind]) && raw[kind].frames === undefined) return { [kind]: { ...raw[kind], frames: raw.frames } };
      if (isRecord(raw[kind])) fail(`${at}: "frames" is given twice, inside "${kind}" and beside it: keep one`);
      fail(`${at}: write {"${kind}": "#play", "frames": n}, {"${kind}": {"selector": "#play", "frames": n}} or {"${kind}": {"x": 640, "y": 360, "frames": n}}`);
    }
  }
  return null;
}

const keyList = (v: unknown, here: string) => {
  const list = typeof v === 'string' ? [v] : v;
  if (!Array.isArray(list) || !list.length || !list.every((k) => nonEmpty(k))) fail(`${here} must be a key name or a non-empty array of key names (Playwright names: ArrowLeft, Space, KeyW, Enter…)`);
  return [...list];
};

/** Where a click or tap lands: a selector (string or {selector}) or a point ({x, y} in CSS px). */
function pointerStep(kind: string, v: unknown, here: string) {
  const obj = typeof v === 'string' ? { selector: v } : v;
  if (!isRecord(obj)) fail(`${here} must be a CSS selector, { "selector": "#play" } or { "x": 640, "y": 360 }, with an optional "frames" (ticked after the ${kind}, default 1)`);
  onlyFields(obj, ['selector', 'x', 'y', 'frames'], here);
  const hasSel = obj.selector !== undefined;
  const hasPoint = obj.x !== undefined || obj.y !== undefined;
  if (hasSel === hasPoint) fail(`${here} needs exactly one of "selector" or "x"/"y" (${hasSel ? 'both' : 'neither'} given)`);
  const out: { kind: string; selector?: string; x?: unknown; y?: unknown; frames?: number } = { kind };
  if (hasSel) out.selector = name(obj.selector, `${here}.selector`);
  else {
    for (const k of ['x', 'y']) if (typeof obj[k] !== 'number' || !Number.isFinite(obj[k]) || obj[k] < 0 || obj[k] > 10000) fail(`${here}.${k} must be a number of CSS px from 0 to 10000 (got ${JSON.stringify(obj[k])})`);
    out.x = obj.x;
    out.y = obj.y;
  }
  out.frames = obj.frames === undefined ? 1 : intIn(obj.frames, 0, 600, `${here}.frames`);
  return out;
}

/** A drag point: [x, y], a selector, { "selector" } or { "x", "y" } (CSS px). */
function dragPoint(v: unknown, here: string) {
  if (typeof v === 'string') return { selector: name(v, here) };
  const obj = Array.isArray(v) ? (v.length === 2 ? { x: v[0], y: v[1] } : fail(`${here} must be [x, y] (two numbers of CSS px), a CSS selector, { "selector": "#card" } or { "x": 100, "y": 200 }`)) : v;
  if (!isRecord(obj)) fail(`${here} must be [x, y], a CSS selector, { "selector": "#card" } or { "x": 100, "y": 200 }`);
  onlyFields(obj, ['selector', 'x', 'y'], here);
  const hasSel = obj.selector !== undefined;
  if (hasSel === (obj.x !== undefined || obj.y !== undefined)) fail(`${here} needs exactly one of "selector" or "x"/"y"`);
  if (hasSel) return { selector: name(obj.selector, `${here}.selector`) };
  for (const k of ['x', 'y']) if (typeof obj[k] !== 'number' || !Number.isFinite(obj[k]) || obj[k] < 0 || obj[k] > 10000) fail(`${here}.${k} must be a number of CSS px from 0 to 10000 (got ${JSON.stringify(obj[k])})`);
  return { x: obj.x, y: obj.y };
}

/** {"drag": {from, to, via?, ms?, moves? (or steps), pointer?, frames?}}: a pointer drag, up to 60 moves over `ms` by default. */
function dragStep(v: unknown, here: string) {
  if (!isRecord(v)) fail(`${here} must be { "from": [x, y] | "#selector", "to": [x, y] | "#selector", "via"?: [[x, y], …], "ms"?: ${DRAG_MS}, "moves"?: n, "pointer"?: "touch" | "mouse", "frames"?: 1 }`);
  onlyFields(v, ['from', 'to', 'via', 'ms', 'moves', 'steps', 'pointer', 'frames'], here);
  for (const k of ['from', 'to']) if (v[k] === undefined) fail(`${here}.${k} is required ([x, y] in CSS px or a CSS selector)`);
  if (v.moves !== undefined && v.steps !== undefined) fail(`${here} takes "moves" or "steps", not both (they are the same: the pointer moves between from and to)`);
  const out: { kind: string; from: Record<string, unknown>; to: Record<string, unknown>; via: Array<Record<string, unknown>>; ms?: number; moves?: number; pointer?: unknown; frames?: number } = { kind: 'drag', from: dragPoint(v.from, `${here}.from`), to: dragPoint(v.to, `${here}.to`), via: [] };
  if (v.via !== undefined) {
    if (!Array.isArray(v.via)) fail(`${here}.via must be an array of points ([x, y] or selectors) the drag passes through`);
    if (v.via.length > MAX_DRAG_VIA) fail(`${here}.via takes at most ${MAX_DRAG_VIA} points`);
    out.via = v.via.map((p, i) => dragPoint(p, `${here}.via[${i}]`));
  }
  out.ms = v.ms === undefined ? DRAG_MS : intIn(v.ms, 0, MAX_DRAG_MS, `${here}.ms`);
  const moves = v.moves ?? v.steps;
  out.moves = moves === undefined ? Math.max(2, Math.min(60, Math.round(out.ms / FRAME_MS))) : intIn(moves, 1, MAX_DRAG_MOVES, `${here}.${v.moves !== undefined ? 'moves' : 'steps'}`);
  if (v.pointer !== undefined) {
    if (v.pointer !== 'touch' && v.pointer !== 'mouse') fail(`${here}.pointer must be "touch" or "mouse" (default: touch on phone sizes, mouse on desktop)`);
    out.pointer = v.pointer;
  }
  out.frames = v.frames === undefined ? 1 : intIn(v.frames, 0, 600, `${here}.frames`);
  return out;
}

/** {"viewport": "<one size>" | "rotate" | {size, settleMs?, frames?}}: resize the live page. */
function viewportStep(v: unknown, here: string) {
  const obj = typeof v === 'string' ? { size: v } : v;
  if (!isRecord(obj)) fail(`${here} must be a size ("phone-landscape", "844x390"), "rotate" (swap width and height) or { "size": "…", "settleMs"?: 0-5000, "frames"?: 0-600 }`);
  onlyFields(obj, ['size', 'settleMs', 'frames'], here);
  if (obj.size === undefined) fail(`${here}.size is required: a size such as "phone-landscape" or "844x390", or "rotate"`);
  if (typeof obj.size !== 'string') fail(`${here}.size must be a size name, WxH or "rotate"`);
  const out: { kind: string; rotate?: boolean; size?: { id: string; width: number; height: number }; settleMs?: number; frames?: number } = { kind: 'viewport' };
  if (obj.size.trim().toLowerCase() === 'rotate') out.rotate = true;
  else {
    let list;
    try {
      list = parseSizes(obj.size);
    } catch (err) {
      if (err instanceof SizeError) fail(`${here}: ${err.message}`);
      throw err;
    }
    if (list.length !== 1) fail(`${here} names one size (got ${list.length}: ${list.map((s) => s.id).join(', ')}): a run at several sizes is "sizes" or --sizes`);
    out.size = { id: list[0].id, width: list[0].width, height: list[0].height };
  }
  out.settleMs = obj.settleMs === undefined ? DEFAULT_SETTLE_MS : intIn(obj.settleMs, 0, 5000, `${here}.settleMs`);
  out.frames = obj.frames === undefined ? 1 : intIn(obj.frames, 0, 600, `${here}.frames`);
  return out;
}

/** {"visibility": "hidden" | "visible" | {state, settleMs?}}: the tab hidden or shown. */
function visibilityStep(v: unknown, here: string) {
  const obj = typeof v === 'string' ? { state: v } : v;
  if (!isRecord(obj)) fail(`${here} must be "hidden" or "visible" (or { "state": "hidden", "settleMs"?: 0-5000 })`);
  onlyFields(obj, ['state', 'settleMs'], here);
  if (obj.state !== 'hidden' && obj.state !== 'visible') fail(`${here} must be "hidden" or "visible" (got ${JSON.stringify(obj.state)})`);
  return { kind: 'visibility', state: obj.state, settleMs: obj.settleMs === undefined ? DEFAULT_SETTLE_MS : intIn(obj.settleMs, 0, 5000, `${here}.settleMs`) };
}

const padNames = (v: unknown, here: string) => {
  const list = typeof v === 'string' ? [v] : v;
  if (!Array.isArray(list) || !list.length) fail(`${here} must be a button name or a non-empty array of them (${PAD_BUTTONS.join(' ')})`);
  return list.map((b, i) => {
    const n = typeof b === 'string' ? b.trim().toLowerCase() : '';
    if (!PAD_BUTTONS.includes(n)) fail(`${here}[${i}] is ${JSON.stringify(b)}: a pad button is one of ${PAD_BUTTONS.join(' ')} (standard mapping 0-15)`);
    return n;
  });
};

/**
 * {"pad": {press | hold/stick | release, frames?} | "release" | "disconnect"}: the stub standard gamepad. `press` taps
 * each button in turn; `hold` and `stick` ([x, y], -1..1, the left stick) stay set until a `release`.
 */
function padStep(v: unknown, here: string) {
  if (v === 'release' || v === 'disconnect') return { kind: 'pad', action: v, frames: 1 };
  if (!isRecord(v)) fail(`${here} must be {"press": ["a"]}, {"hold": ["rb"], "stick": [-1, 0], "frames": 30}, "release" or "disconnect"`);
  onlyFields(v, ['press', 'hold', 'stick', 'frames', 'release'], here);
  const frames = v.frames === undefined ? 1 : intIn(v.frames, 0, MAX_STEPS, `${here}.frames`);
  const modes = [v.press !== undefined, v.hold !== undefined || v.stick !== undefined, v.release !== undefined].filter(Boolean).length;
  if (modes !== 1) fail(`${here} takes one of "press" (tap each button in turn), "hold"/"stick" (kept until a release) or "release"`);
  if (v.release !== undefined) {
    if (v.release !== true) fail(`${here}.release takes true (or write {"pad": "release"})`);
    return { kind: 'pad', action: 'release', frames };
  }
  if (v.press !== undefined) return { kind: 'pad', action: 'press', press: padNames(v.press, `${here}.press`), frames };
  const out: { kind: string; action: string; hold: string[]; frames: number; stick?: number[] } = { kind: 'pad', action: 'hold', hold: v.hold === undefined ? [] : padNames(v.hold, `${here}.hold`), frames };
  if (v.stick !== undefined) {
    if (!Array.isArray(v.stick) || v.stick.length !== 2 || !v.stick.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= -1 && n <= 1)) fail(`${here}.stick must be [x, y] with each from -1 to 1 (the left stick: x right, y down)`);
    out.stick = [...v.stick];
  }
  return out;
}

/** {"pointer": {"down": "#sel" | [x, y] | {selector} | {x, y}, "frames"?, "pointer"?} | "up" | {"up": true, "frames"?}}: press and hold. */
function pointerHoldStep(v: unknown, here: string) {
  if (v === 'up') return { kind: 'pointer', action: 'up', frames: 1 };
  if (!isRecord(v)) fail(`${here} must be {"down": "#sel" | [x, y], "frames"?: 1, "pointer"?: "touch"|"mouse"} or "up"`);
  onlyFields(v, ['down', 'up', 'frames', 'pointer'], here);
  const frames = v.frames === undefined ? 1 : intIn(v.frames, 0, 600, `${here}.frames`);
  if ((v.down === undefined) === (v.up === undefined)) fail(`${here} takes "down" (press and keep holding) or "up" (release), not ${v.down === undefined ? 'neither' : 'both'}`);
  if (v.up !== undefined) {
    if (v.up !== true) fail(`${here}.up takes true (or write {"pointer": "up"})`);
    if (v.pointer !== undefined) fail(`${here}: "pointer" belongs on the down step`);
    return { kind: 'pointer', action: 'up', frames };
  }
  const at = dragPoint(v.down, `${here}.down`);
  const out: { kind: string; action: string; frames: number; pointer?: unknown } & Record<string, unknown> = { kind: 'pointer', action: 'down', ...at, frames };
  if (v.pointer !== undefined) {
    if (v.pointer !== 'touch' && v.pointer !== 'mouse') fail(`${here}.pointer must be "touch" or "mouse" (default: touch on phone sizes, mouse on desktop)`);
    out.pointer = v.pointer;
  }
  return out;
}

const RESERVED_QUERY = /^playtest/i;

function gotoStep(v: unknown, here: string) {
  if (!isRecord(v)) fail(`${here} must be { "query": { "<param>": "<value>" } | "a=1&b=2", "path"?: "/" }`);
  onlyFields(v, ['query', 'path'], here);
  if (v.query === undefined && v.path === undefined) fail(`${here} needs a "query" or a "path"`);
  const query: Record<string, string> = {};
  if (v.query !== undefined) {
    if (typeof v.query === 'string') for (const [k, val] of new URLSearchParams(v.query.replace(/^\?/, ''))) query[k] = val;
    else if (isRecord(v.query)) {
      for (const [k, val] of Object.entries(v.query)) {
        if (!['string', 'number', 'boolean'].includes(typeof val)) fail(`${here}.query["${k}"] must be a string, number or boolean`);
        query[k] = String(val);
      }
    } else fail(`${here}.query must be an object of parameters or a query string`);
    for (const k of Object.keys(query)) {
      if (!k || CONTROL.test(k)) fail(`${here}.query has an empty or invalid parameter name`);
      if (RESERVED_QUERY.test(k)) fail(`${here}.query["${k}"]: parameters starting with "playtest" are the kit's own (seed, pause) and are set by the runner`);
    }
  }
  const out: { kind: string; query: Record<string, string>; path?: string } = { kind: 'goto', query };
  if (v.path !== undefined) {
    if (typeof v.path !== 'string' || !v.path.startsWith('/') || v.path.startsWith('//') || CONTROL.test(v.path) || /[?#]/.test(v.path)) fail(`${here}.path must be a path on the same server starting with "/" (no "//", "?" or "#"), e.g. "/levels/2"`);
    out.path = v.path;
  }
  return out;
}

/** An entity reference of an editor step: an id (string or number), or { "type": "<type>", "nth"?: n } (the first by default). */
function editorRef(v: unknown, at: string): EditorRef {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') return name(v, at);
  if (!isRecord(v)) fail(`${at} must be an entity id or { "type": "<entity type>", "nth"?: <n from 0> } (the first one of that type by default)`);
  onlyFields(v, ['type', 'nth'], at);
  return { type: name(v.type, `${at}.type`), nth: v.nth === undefined ? 0 : intIn(v.nth, 0, 9999, `${at}.nth`) };
}

/**
 * An `editor` step: one editor operation, as the playtest window does it (exactly one of EDITOR_OPS):
 * {"knob": "<set.path>", "value": …}, {"entity": <ref>, "set": { x?, y?, w?, h?, rotation?, props? }},
 * {"create": "<type>", "at": { x, y }}, {"remove": <ref>}, {"item": "<item id>", "on": <ref>, "params"?: {…}},
 * {"action": "<editor action>", "params"?: {…}}. A refusal (an unknown knob, a value out of its limits, an item that is
 * not legal) fails the step.
 */
function editorStep(v: unknown, here: string) {
  const shapes = '{"knob": "tuning.player.speed", "value": 600}, {"entity": {"type": "pickup"}, "set": {"x": 300, "y": 200}}, {"create": "pickup", "at": {"x": 300, "y": 200}}, {"remove": <entity>}, {"item": "collect", "on": {"type": "pickup"}}, {"action": "<editor action>"}';
  if (!isRecord(v)) fail(`${here} must be one editor operation: ${shapes}`);
  const ops = Object.keys(v).filter((k) => EDITOR_OPS.includes(k));
  if (ops.length !== 1) fail(`${here} needs exactly one of ${EDITOR_OPS.join(', ')} (got ${ops.length ? ops.join(', ') : 'none'}): ${shapes}`);
  const op = ops[0];
  const params = (at: string) => {
    if (v.params !== undefined && !isRecord(v.params)) fail(`${at}.params must be an object`);
    return v.params ?? {};
  };
  switch (op) {
    case 'knob':
      onlyFields(v, ['knob', 'value'], here);
      if (!Object.hasOwn(v, 'value')) fail(`${here} needs the "value" to set, e.g. {"knob": "tuning.player.speed", "value": 600}`);
      return { kind: 'editor', op, knob: name(v.knob, `${here}.knob`), value: v.value };
    case 'entity': {
      onlyFields(v, ['entity', 'set'], here);
      const set = v.set;
      if (!isRecord(set) || !Object.keys(set).length) fail(`${here}.set must be the changes, e.g. {"x": 300, "y": 200} (x, y, w, h, rotation and props)`);
      // the editor ignores a key it does not know, so a typo ("X") would change nothing and pass
      onlyFields(set, ENTITY_SET_FIELDS, `${here}.set`);
      for (const k of ENTITY_SET_FIELDS) {
        if (k === 'props' || set[k] === undefined) continue;
        if (typeof set[k] !== 'number' || !Number.isFinite(set[k])) fail(`${here}.set.${k} must be a number in world units${k === 'rotation' ? ' (radians)' : ''} (got ${JSON.stringify(set[k])})`);
      }
      if (set.props !== undefined && (!isRecord(set.props) || !Object.keys(set.props).length)) fail(`${here}.set.props must be the type's props to change, { "<prop path>": value }`);
      return { kind: 'editor', op, entity: editorRef(v.entity, `${here}.entity`), set };
    }
    case 'create': {
      onlyFields(v, ['create', 'at'], here);
      const at = v.at;
      if (!isRecord(at) || typeof at.x !== 'number' || typeof at.y !== 'number' || !Number.isFinite(at.x) || !Number.isFinite(at.y)) fail(`${here}.at must be the place in world units, { "x": n, "y": n }`);
      onlyFields(at, ['x', 'y'], `${here}.at`);
      return { kind: 'editor', op, type: name(v.create, `${here}.create`), at: { x: at.x, y: at.y } };
    }
    case 'remove':
      onlyFields(v, ['remove'], here);
      return { kind: 'editor', op, entity: editorRef(v.remove, `${here}.remove`) };
    case 'item':
      onlyFields(v, ['item', 'on', 'params'], here);
      return { kind: 'editor', op, item: name(v.item, `${here}.item`), entity: editorRef(v.on, `${here}.on`), params: params(here) };
    default:
      onlyFields(v, ['action', 'params'], here);
      return { kind: 'editor', op, id: name(v.action, `${here}.action`), params: params(here) };
  }
}

/**
 * One step: exactly one key (or a bare string: "pause", "resume", "blur", "reload"), plus the two-key shorthands
 * (twoKeyShorthand).
 */
export function parseStep(raw: unknown, at = 'step'): { kind: string } & Record<string, any> {
  if (typeof raw === 'string' && BARE_STEPS.includes(raw)) return { kind: raw };
  if (typeof raw === 'string' && /^(wait|tick|click|tap|screenshot|drag|viewport|visibility|pad|pointer)\b/.test(raw)) fail(`${at}: "${raw}" needs a value: write {"${raw.split(/\W/)[0]}": …} (step shapes: pixelriver playtest --help)`);
  if (!isRecord(raw)) fail(`${at} must be an object with exactly one of: ${STEP_KINDS.join(', ')} (or the bare string ${BARE_STEPS.map((s) => `"${s}"`).join(', ')})`);
  const short = twoKeyShorthand(raw, at);
  if (short) raw = short;
  // a record either way: isRecord above, or twoKeyShorthand's object
  const keys = Object.keys(raw as Record<string, unknown>);
  if (keys.length !== 1 || !STEP_KINDS.includes(keys[0])) {
    const hint = keys.includes('act') ? ' (an action is {"act": {"id": "bot", "params": {…}}})' : keys.includes('keys') ? ' (keys is {"keys": {"down": [...], "frames": n}} or {"keys": {"press": [...]}})' : '';
    fail(`${at} must have exactly one of: ${STEP_KINDS.join(', ')} (got ${keys.length ? keys.join(', ') : 'none'})${hint}`);
  }
  const kind = keys[0];
  const v = (raw as Record<string, unknown>)[kind];
  const here = `${at}.${kind}`;
  switch (kind) {
    case 'pause':
    case 'resume':
    case 'blur':
    case 'reload':
      if (v !== true && !(isRecord(v) && Object.keys(v).length === 0)) fail(`${here} takes true (or write the bare string "${kind}")`);
      return { kind };
    case 'tick':
      return { kind, n: intIn(v, 1, MAX_STEPS, here) };
    case 'wait': {
      const ms = isRecord(v) ? (onlyFields(v, ['ms'], here), v.ms) : v;
      return { kind, ms: intIn(ms, 0, MAX_WAIT_MS, here) };
    }
    case 'dilate':
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > MAX_TIME_SCALE) fail(`${here} must be a number from 0 to ${MAX_TIME_SCALE} (got ${JSON.stringify(v)})`);
      return { kind, factor: v };
    case 'act': {
      const obj = typeof v === 'string' ? { id: v } : v;
      if (!isRecord(obj)) fail(`${here} must be { "id": "<action>", "params": { … } } (or the action id as a string), e.g. {"act": {"id": "bot", "params": {"on": true}}}`);
      onlyFields(obj, ['id', 'params'], here);
      const id = name(obj.id, `${here}.id`);
      if (obj.params !== undefined && !isRecord(obj.params)) fail(`${here}.params must be an object`);
      return { kind, id, params: obj.params ?? {} };
    }
    case 'inject':
    case 'snapshot':
    case 'restore':
      return { kind, name: name(v, here) };
    case 'stage': {
      // a framing's cast, as plain JSON for the game's stage hook (the kit refuses a game that registers none)
      if (!isRecord(v)) fail(`${here} must be an object for the game's stage hook, e.g. {"stage": {"player": {"x": 52.5}, "enemies": [{"id": "shield-1", "x": 60.2}], "only": true}}`);
      const text = JSON.stringify(v);
      if (text.length > MAX_STAGE_JSON) fail(`${here} is ${text.length} characters of JSON: at most ${MAX_STAGE_JSON} (a cast, not a level)`);
      return { kind, spec: JSON.parse(text) };
    }
    case 'editor':
      return editorStep(v, here);
    case 'bot': {
      // null stops the running bot; a bot id (or {id, params}) starts one, stopping the one before
      if (v === null) return { kind, id: null };
      const obj = typeof v === 'string' ? { id: v } : v;
      if (!isRecord(obj) || (typeof v === 'string' && !nonEmpty(v))) fail(`${here} must be a bot id, { "id": "<bot>", "params"?: { … } } or null (stop the running bot), e.g. {"bot": "novice"}`);
      onlyFields(obj, ['id', 'params'], here);
      const id = name(obj.id, `${here}.id`);
      if (obj.params !== undefined && !isRecord(obj.params)) fail(`${here}.params must be an object`);
      return { kind, id, params: obj.params ?? {} };
    }
    case 'screenshot': {
      // settleMs: wall time to wait first (the game clock stays paused) so DOM/CSS transitions finish.
      const obj = typeof v === 'string' ? { name: v } : v;
      if (!isRecord(obj)) fail(`${here} must be a name or { "name": "<name>", "settleMs"?: 0-5000 }`);
      onlyFields(obj, ['name', 'settleMs'], here);
      if (typeof obj.name !== 'string' || !SHOT_NAME.test(obj.name)) fail(`${here} name must be file-safe (letters, digits, . _ -; up to 64), e.g. "boss-phase-2"`);
      return { kind, name: obj.name, settleMs: obj.settleMs === undefined ? DEFAULT_SETTLE_MS : intIn(obj.settleMs, 0, 5000, `${here}.settleMs`) };
    }
    case 'keys': {
      // ["Enter"] or "Enter": a tap of each key in turn.
      if (Array.isArray(v) || typeof v === 'string') return { kind, press: keyList(v, here), frames: PRESS_FRAMES };
      if (!isRecord(v)) fail(`${here} must be { "down": ["ArrowRight", …], "frames": n } or { "press": ["Enter"] }`);
      onlyFields(v, ['down', 'frames', 'press'], here);
      if (v.press !== undefined) {
        if (v.down !== undefined) fail(`${here} takes "down" (held together) or "press" (tapped in turn), not both`);
        return { kind, press: keyList(v.press, `${here}.press`), frames: v.frames === undefined ? PRESS_FRAMES : intIn(v.frames, 1, MAX_STEPS, `${here}.frames`) };
      }
      if (Array.isArray(v.down) && v.down.length === 0) {
        // An empty hold is a wait in game time.
        if (v.frames === undefined) fail(`${here}.down is empty: to wait, write {"tick": n} (or give "frames")`);
        return { kind: 'tick', n: intIn(v.frames, 1, MAX_STEPS, `${here}.frames`) };
      }
      if (!Array.isArray(v.down) || !v.down.every((k) => nonEmpty(k))) fail(`${here}.down must be a non-empty array of key names (Playwright names: ArrowLeft, Space, KeyW, Enter…)`);
      return { kind, down: [...v.down], frames: intIn(v.frames, 1, MAX_STEPS, `${here}.frames`) };
    }
    case 'click':
    case 'tap':
      return pointerStep(kind, v, here);
    case 'goto':
      return gotoStep(v, here);
    case 'drag':
      return dragStep(v, here);
    case 'viewport':
      return viewportStep(v, here);
    case 'visibility':
      return visibilityStep(v, here);
    case 'pad':
      return padStep(v, here);
    case 'pointer':
      return pointerHoldStep(v, here);
    case 'inputs': {
      // a recorded run's input fixture (play-replay.mts export): project-relative, with the content hash it was made with
      if (!isRecord(v)) fail(`${here} must be { "file": "pixelriver/scenarios/inputs/<name>.json", "sha256": "<64 hex>" }`);
      onlyFields(v, ['file', 'sha256'], here);
      if (typeof v.file !== 'string' || !/^[\w.-]+(\/[\w.-]+)*\.json$/.test(v.file) || v.file.split('/').includes('..')) fail(`${here}.file must be a project-relative .json path (forward slashes, no ..)`);
      if (typeof v.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(v.sha256)) fail(`${here}.sha256 must be the file's sha256 (64 lowercase hex)`);
      return { kind, file: v.file, sha256: v.sha256 };
    }
    case 'storage': {
      if (v === true) return { kind };
      const key = isRecord(v) ? (onlyFields(v, ['key'], here), v.key) : v;
      return { kind, key: name(key, here) };
    }
    case 'watch': {
      if (!isRecord(v)) fail(`${here} must be { "event"?: "<name>", "objective"?: "<id>", "maxFrames"?: n }`);
      // watch steps game frames until an event fires or an objective is done: it cannot test a state value
      if (v.state !== undefined) fail(`${here} cannot wait on "state": watch steps game frames until an event or an objective (allowed: event, objective, maxFrames). Emit an event where that state begins (window.__playtest.emit("<name>")) or declare an objective for it, and watch that; {"until": {"state": {…}}} reads state on wall time with the clock left paused (for loads, not for game frames)`);
      onlyFields(v, ['event', 'objective', 'maxFrames'], here);
      if (v.event === undefined && v.objective === undefined) fail(`${here} needs an event or an objective to wait for`);
      const out: { kind: string; event?: string; objective?: string; maxFrames?: number } = { kind };
      if (v.event !== undefined) out.event = name(v.event, `${here}.event`);
      if (v.objective !== undefined) out.objective = name(v.objective, `${here}.objective`);
      out.maxFrames = v.maxFrames === undefined ? 600 : intIn(v.maxFrames, 1, MAX_STEPS, `${here}.maxFrames`);
      return out;
    }
    case 'until': {
      if (!isRecord(v)) fail(`${here} must be { "objective": "<id>" | "event": "<name>" | "state": { "path", "op", "value" }, "timeoutMs"?: n }`);
      onlyFields(v, ['objective', 'event', 'state', 'timeoutMs'], here);
      const arms = ['objective', 'event', 'state'].filter((k) => v[k] !== undefined);
      if (arms.length !== 1) fail(`${here} needs exactly one of "objective", "event" or "state" to wait for (got ${arms.length ? arms.join(', ') : 'none'})`);
      const out: { kind: string; timeoutMs: number; objective?: string; event?: string; state?: StatePredicate } = { kind, timeoutMs: v.timeoutMs === undefined ? UNTIL_TIMEOUT_MS : intIn(v.timeoutMs, MIN_UNTIL_MS, MAX_UNTIL_MS, `${here}.timeoutMs`) };
      if (v.objective !== undefined) out.objective = name(v.objective, `${here}.objective`);
      if (v.event !== undefined) out.event = name(v.event, `${here}.event`);
      if (v.state !== undefined) out.state = parseStatePredicate(v.state, `${here}.state`);
      return out;
    }
    case 'state': {
      if (v === true || (isRecord(v) && Object.keys(v).length === 0)) return { kind };
      if (typeof v === 'string') return { kind, path: name(v, here) };
      if (!isRecord(v)) fail(`${here} takes true, a path ("game.score") or { "path": "game.score" }`);
      onlyFields(v, ['path'], here);
      return { kind, path: name(v.path, `${here}.path`) };
    }
    case 'expect':
      return { kind, expect: parseExpect(v, here) };
    case 'motion':
      return motionStepOf(v, here);
    default:
      return fail(`${at}: unsupported step`);
  }
}

/** A parsed step (parseStep). */
export type ParsedStep = ReturnType<typeof parseStep>;

/** A motion check's id, as pixelriver/motion.json names it. */
const MOTION_CHECK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/**
 * A motion step: {"motion": {"start": ["<check>", …], "maxFrames"?: n}} starts the run's trace of what those checks
 * read; {"motion": "stop"} stops it (the scenario's end stops it too).
 */
function motionStepOf(v: unknown, here: string) {
  if (v === 'stop') return { kind: 'motion', op: 'stop' };
  if (!isRecord(v)) fail(`${here} must be {"start": ["<check>", …], "maxFrames"?: n} or "stop" (the checks are pixelriver/motion.json's)`);
  onlyFields(v, ['start', 'maxFrames'], here);
  const ids = v.start;
  if (!Array.isArray(ids) || !ids.length || ids.length > 64) fail(`${here}.start must be a list of 1 to 64 check ids from pixelriver/motion.json, e.g. ["jump-height"]`);
  const checks: string[] = [];
  for (const [i, id] of ids.entries()) {
    if (typeof id !== 'string' || !MOTION_CHECK_ID.test(id)) fail(`${here}.start[${i}] must be a check id (letters, digits, . _ -; got ${JSON.stringify(id)})`);
    if (checks.includes(id)) fail(`${here}.start names "${id}" twice`);
    checks.push(id);
  }
  return { kind: 'motion', op: 'start', checks, ...(v.maxFrames === undefined ? {} : { maxFrames: intIn(v.maxFrames, 1, LIMITS.maxSteps, `${here}.maxFrames`) }) };
}

/** Run `fn`, keeping its SpecError's message in `errors` (undefined then), so one file's every error is reported at once. */
function gather<T>(errors: string[], fn: () => T): T | undefined {
  try {
    return fn();
  } catch (err) {
    if (!(err instanceof SpecError)) throw err;
    errors.push(err.message);
    return undefined;
  }
}

/** Fail with every gathered error: one as it is, several numbered in one message. */
function failAll(errors: string[]) {
  if (errors.length === 1) fail(errors[0]);
  if (errors.length > 1) fail(`${errors.length} problems: ${errors.map((e, i) => `(${i + 1}) ${e}`).join('; ')}`);
}

function parseSteps(raw: unknown, at = 'steps') {
  if (!Array.isArray(raw)) fail(`${at} must be an array of steps`);
  const errors: string[] = [];
  const raws: unknown[] = raw;
  const steps = raws.map((s, i) => gather(errors, () => parseStep(s, `${at}[${i}]`)));
  failAll(errors);
  // no error: every step parsed
  return steps.filter((x): x is ParsedStep => x !== undefined);
}

/** A parsed state predicate: `value` or `path2` (one of them), and an optional `tolerance`. */
export type StatePredicate = { path: string; op: string; value?: unknown; path2?: string; tolerance?: number };

function parseStatePredicate(x: unknown, at: string): StatePredicate {
  if (!isRecord(x)) fail(`${at} must be { "path": "<dot path>", "op": "<${COMPARE_OPS.join('|')}>", "value" | "path2": … }`);
  onlyFields(x, STATE_FIELDS, at);
  const path = name(x.path, `${at}.path`);
  if (typeof x.op !== 'string' || !COMPARE_OPS.includes(x.op)) fail(`${at}.op must be one of ${COMPARE_OPS.join(' ')} (got ${JSON.stringify(x.op)})`);
  const hasValue = Object.hasOwn(x, 'value');
  const hasPath2 = Object.hasOwn(x, 'path2');
  if (hasValue === hasPath2) fail(`${at} needs exactly one of "value" or "path2" (${hasValue ? 'both' : 'neither'} given)`);
  const out: StatePredicate = { path, op: x.op };
  if (hasValue) {
    const v = x.value;
    const ordering = !['==', '!='].includes(x.op);
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) fail(`${at}.value must be finite`);
    } else if (ordering) {
      fail(`${at}: ${x.op} compares numbers; "value" must be a number (use == or != for strings, booleans and null)`);
    } else if (!(typeof v === 'string' || typeof v === 'boolean' || v === null)) {
      fail(`${at}.value must be a number, string, boolean or null`);
    }
    out.value = v;
  } else {
    out.path2 = name(x.path2, `${at}.path2`);
  }
  if (x.tolerance !== undefined) {
    if (typeof x.tolerance !== 'number' || !Number.isFinite(x.tolerance) || x.tolerance < 0) fail(`${at}.tolerance must be a number >= 0 (slack toward passing, in the value's units)`);
    out.tolerance = x.tolerance;
  }
  return out;
}

/**
 * A state predicate written as one line of text (command-line flags such as `pixelriver sweep --win`): "game.endKind == win",
 * "game.score>=1000", 'game.mode != "endless"'. The value is a number, true, false or null when it reads as one, else a
 * string (quotes optional). Same rules as an expect state predicate.
 */
export function parsePredicateText(text: unknown, at = 'predicate'): StatePredicate {
  const t = String(text ?? '').trim();
  const m = /^([^\s=!<>]+)\s*(==|!=|>=|<=|>|<)\s*(.+)$/.exec(t);
  if (!m) fail(`${at} must read "<path> <op> <value>" with op one of ${COMPARE_OPS.join(' ')}, e.g. "game.endKind == win" or "game.score >= 1000" (got ${JSON.stringify(t)})`);
  const raw = m[3].trim();
  let value: string | number | boolean | null = raw;
  if (/^(['"]).*\1$/.test(raw)) value = raw.slice(1, -1);
  else if (/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(raw) && Number.isFinite(Number(raw))) value = Number(raw);
  else if (raw === 'true' || raw === 'false') value = raw === 'true';
  else if (raw === 'null') value = null;
  return parseStatePredicate({ path: m[1], op: m[2], value }, at);
}

/**
 * Grade one state predicate against a state document: `{ ok, observed }` (see parsePredicateText), with
 * `missing: true` when a path it names is not in the state (the predicate could not be read, not a wrong value).
 */
export function gradePredicate(state: unknown, p: StatePredicate) {
  const r = gradeState(state, p);
  return { ok: r.ok, observed: r.observed, ...(r.missing ? { missing: true } : {}) };
}

/** A parsed expectation (parseExpect). */
export type Expect = {
  events?: Array<{ name: string; data?: Record<string, unknown> }>;
  objectives?: string[];
  counters?: Record<string, number>;
  countersAtMost?: Record<string, number>;
  state?: StatePredicate[];
  holds?: HoldsExpect;
};
/** The closed expectation vocabulary; at least one arm must assert something. */
function parseExpect(x: unknown, at = 'expect') {
  if (!isRecord(x)) fail(`${at} must be an object with any of: ${EXPECT_FIELDS.join(', ')}`);
  onlyFields(x, EXPECT_FIELDS, at);
  const out: Expect = {};
  if (x.events !== undefined) {
    if (!Array.isArray(x.events)) fail(`${at}.events must be an array of { "name": "<event>", "data"?: { … } }`);
    out.events = x.events.map((e, i) => {
      const here = `${at}.events[${i}]`;
      if (!isRecord(e)) fail(`${here} must be { "name": "<event>", "data"?: { … } }`);
      onlyFields(e, ['name', 'data'], here);
      const ev: { name: string; data?: Record<string, unknown> } = { name: name(e.name, `${here}.name`) };
      if (e.data !== undefined) {
        if (!isRecord(e.data)) fail(`${here}.data must be an object (matched as a subset of the event's data)`);
        ev.data = e.data;
      }
      return ev;
    });
  }
  if (x.objectives !== undefined) {
    if (!Array.isArray(x.objectives) || !x.objectives.every((o) => nonEmpty(o))) fail(`${at}.objectives must be an array of objective ids`);
    out.objectives = [...x.objectives];
  }
  if (x.counters !== undefined) {
    if (!isRecord(x.counters)) fail(`${at}.counters must be { "<counter>": <minimum> }`);
    for (const [k, v] of Object.entries(x.counters)) {
      if (!isInt(v) || v < 1) fail(`${at}.counters["${k}"] must be an integer >= 1: counters are minimums and 0 asserts nothing (use countersAtMost to assert a counter stays low, e.g. {"death": 0})`);
    }
    // the loop above: every value an integer >= 1
    out.counters = { ...x.counters } as Record<string, number>;
  }
  if (x.countersAtMost !== undefined) {
    if (!isRecord(x.countersAtMost)) fail(`${at}.countersAtMost must be { "<counter>": <maximum> }`);
    for (const [k, v] of Object.entries(x.countersAtMost)) {
      if (!isInt(v) || v < 0) fail(`${at}.countersAtMost["${k}"] must be an integer >= 0`);
    }
    // the loop above: every value an integer >= 0
    out.countersAtMost = { ...x.countersAtMost } as Record<string, number>;
  }
  if (x.state !== undefined) {
    if (!Array.isArray(x.state)) fail(`${at}.state must be an array of predicates`);
    out.state = x.state.map((p, i) => parseStatePredicate(p, `${at}.state[${i}]`));
  }
  if (x.holds !== undefined) out.holds = parseHoldsExpect(x.holds, `${at}.holds`, fail);
  const arms = (out.events?.length ?? 0) + (out.objectives?.length ?? 0) + (out.state?.length ?? 0) +
    Object.keys(out.counters ?? {}).length + Object.keys(out.countersAtMost ?? {}).length + (out.holds ? 1 : 0);
  if (!arms) fail(`${at} must assert at least one thing (events, objectives, counters, countersAtMost, state or holds): an empty expectation would always pass`);
  return out;
}

function parseSeed(v: unknown, at: string) {
  return intIn(v, 0, 0xffffffff, at);
}

/**
 * "sizes": "all", "auto", "desktop,phone-portrait" or ["desktop", "390x844"] → viewport ids (validated). `auto` stays
 * `auto`: the runner expands it from pixelriver/project.json orientation (viewports.mts defaultSizes).
 */
function parseSizesField(v: unknown, at: string) {
  if (typeof v !== 'string' && !Array.isArray(v)) fail(`${at} must be "all", "auto", a comma-separated list or an array of sizes (desktop, phone-portrait, phone-landscape, small, desktop-browser or WxH)`);
  const items = Array.isArray(v) ? v : v.split(',');
  try {
    parseSizes(items);
    const out: string[] = [];
    for (const raw of items) {
      const ids = String(raw).trim().toLowerCase() === 'auto' ? ['auto'] : String(raw).trim() ? parseSizes([raw]).map((s) => s.id) : [];
      for (const id of ids) if (!out.includes(id)) out.push(id);
    }
    return out;
  } catch (err) {
    if (err instanceof SizeError) fail(`${at}: ${err.message}`);
    throw err;
  }
}

/** A parsed scenario (parseScenario): what its checks prove of a committed spec. */
export type ScenarioSpec = ReturnType<typeof parseScenario>;

/** A committed scenario spec (pixelriver/scenarios/*.json). */
export function parseScenario(raw: unknown, at = 'scenario') {
  if (!isRecord(raw)) fail(`${at} must be a JSON object`);
  onlyFields(raw, SPEC_FIELDS, at);
  if (!nonEmpty(raw.name) || raw.name !== raw.name.trim() || raw.name.length > 100) fail(`${at}.name must be a non-empty string (no surrounding spaces, up to 100 characters)`);
  const spec: { name: string; proves?: string; inject?: string; seed?: number; sizes?: string[]; hitch?: ReturnType<typeof parseHitch> } = { name: raw.name };
  // every problem of the file at once (a fix round per error otherwise)
  const errors: string[] = [];
  if (raw.proves !== undefined) gather(errors, () => (spec.proves = name(raw.proves, `${at}.proves`)));
  if (raw.inject !== undefined) gather(errors, () => (spec.inject = name(raw.inject, `${at}.inject`)));
  if (raw.seed !== undefined) gather(errors, () => (spec.seed = parseSeed(raw.seed, `${at}.seed`)));
  if (raw.sizes !== undefined) gather(errors, () => (spec.sizes = parseSizesField(raw.sizes, `${at}.sizes`)));
  if (raw.steps !== undefined && !Array.isArray(raw.steps)) errors.push(`${at}.steps must be an array of steps`);
  const raws: unknown[] = Array.isArray(raw.steps) ? raw.steps : [];
  const steps = raws.map((s, i) => gather(errors, () => parseStep(s, `${at}.steps[${i}]`)));
  steps.forEach((s, i) => {
    if (s && WALL_TIME_STEPS.includes(s.kind)) {
      errors.push(`${at}.steps[${i}]: "${s.kind}" runs the game on wall time, so a committed scenario would not replay exactly; use tick or watch (scripts may use ${WALL_TIME_STEPS.join(' and ')})`);
    }
  });
  // its waits come out of its own cap, the load and every other step included: waits that fill it can only time out
  const waited = steps.reduce((n, s) => n + (s?.kind === 'wait' && typeof s.ms === 'number' ? s.ms : 0), 0);
  if (waited >= SCENARIO_TIMEOUT_MS) {
    errors.push(`${at}.steps: its waits add up to ${waited} ms, and a scenario runs for at most ${SCENARIO_TIMEOUT_MS} ms with its load and every step, so it would time out: wait less (a wait on the paused clock only lets wall time pass; tick or watch advance the game). A playtest script may wait up to ${MAX_WAIT_MS} ms`);
  }
  const required = `${at}.expect is required: a scenario that expects nothing proves nothing`;
  if (raw.expect === undefined) errors.push(required);
  const expect = raw.expect === undefined ? undefined : gather(errors, () => parseExpect(raw.expect, `${at}.expect`));
  if (raw.hitch !== undefined) gather(errors, () => (spec.hitch = parseHitch(raw.hitch, `${at}.hitch`)));
  failAll(errors);
  // no error: every step parsed, and the expectation with them
  if (expect === undefined) return fail(required);
  return { ...spec, steps: steps.filter((x): x is ParsedStep => x !== undefined), expect };
}

/**
 * A scenario's `hitch` field: `pixelriver perf hitch` plays the scenario in real time on the GPU twice (first use, then
 * repeat) and times its events. true times every event; { "events": ["explosion", "barrier_break"] } only those;
 * "repeat": false plays it once.
 */
function parseHitch(v: unknown, at = 'hitch'): { events: string[] | null; repeat: boolean } {
  if (v === true) return { events: null, repeat: true };
  if (!isRecord(v)) fail(`${at} must be true or { "events"?: ["<event>", …], "repeat"?: true|false } (pixelriver perf hitch plays the scenario in real time and times those events)`);
  onlyFields(v, HITCH_FIELDS, at);
  let events: string[] | null = null;
  if (v.events !== undefined) {
    if (!Array.isArray(v.events) || !v.events.length || !v.events.every((e) => nonEmpty(e))) fail(`${at}.events must be a non-empty array of event names`);
    events = [...new Set(v.events)];
  }
  if (v.repeat !== undefined && typeof v.repeat !== 'boolean') fail(`${at}.repeat must be true or false`);
  return { events, repeat: v.repeat !== false };
}

/** Steps that advance the game on wall time: fine in scripts, refused in committed scenarios. */
export const WALL_TIME_STEPS = ['resume', 'dilate'];
/** Steps that advance the simulation or feed it real input (a rotation or a tab switch is input the game handles). */
const DRIVING_STEPS = ['tick', 'keys', 'act', 'watch', 'click', 'tap', 'drag', 'viewport', 'visibility', 'pad', 'pointer', 'inputs'];

/**
 * A scenario that proves something must reach its outcome through play: after its last setup
 * (`inject`, `restore`, `snapshot`) at least one step has to drive the simulation.
 * @returns warnings (empty when fine)
 */
export function scenarioWarnings(spec: { name: string; proves?: string; steps: ParsedStep[] }): string[] {
  const out: string[] = [];
  // the name prefixes the scenario's screenshot files, and `--name a,b` splits on commas
  if (fileSafeName(spec.name) !== spec.name) out.push(`its name "${spec.name}" has characters a file name cannot hold on every system (only letters, digits, spaces, . _ and -, not first a dot): its screenshots are saved as "${fileSafeName(spec.name)}-…"; rename it`);
  if (spec.name.includes(',')) out.push(`its name "${spec.name}" has a comma, so --name a,b cannot select it: rename it`);
  if (!spec.proves) return out;
  let lastSetup = -1;
  spec.steps.forEach((s, i) => {
    // an editor step sets the stage too (a knob, a thing moved or added): the outcome must still come through play
    if (['inject', 'stage', 'restore', 'snapshot', 'editor'].includes(s.kind)) lastSetup = i;
  });
  const driving = spec.steps.slice(lastSetup + 1).some((s) => DRIVING_STEPS.includes(s.kind));
  if (!driving) out.push(`"${spec.name}" proves "${spec.proves}" but no step after its setup drives the game (tick, keys, act, watch, click, tap, drag, viewport, visibility, pad or pointer): inject and act only set the starting point; reach the outcome through play`);
  return out;
}

/**
 * A scenario name as a file-name prefix that works on every system: each character other than a letter, digit, space,
 * `.`, `_` or `-` (a path separator, `:`, `?`, `*` …) becomes `_`, and so does a leading dot; a safe name is unchanged.
 */
export function fileSafeName(n: string) {
  return String(n).replace(/[^\p{L}\p{N}_ .-]/gu, '_').replace(/^\./, '_');
}

/** A parsed playtest script (parseScript): its steps, and the seed, sizes, name, proves and idle reason it gives. */
export type ParsedScript = { steps: ParsedStep[]; seed?: number; sizes?: string[]; name?: string; proves?: string; idle?: string };

/**
 * A playtest script: an array of steps, or { seed?, sizes?, steps }. A scenario file is a script too: its `name` and
 * `proves` are kept as labels, a top-level `inject` runs first and a top-level `expect` is checked last.
 */
export function parseScript(raw: unknown, at = 'script'): ParsedScript {
  if (Array.isArray(raw)) return { steps: parseSteps(raw, `${at}`) };
  if (!isRecord(raw)) fail(`${at} must be an array of steps or { "seed"?: n, "sizes"?: "all", "steps": [ … ] } (a scenario file works too)`);
  onlyFields(raw, SCRIPT_FIELDS, at);
  if (raw.steps === undefined && raw.inject === undefined && raw.expect === undefined) fail(`${at}.steps is required`);
  const steps = raw.steps === undefined ? [] : parseSteps(raw.steps, `${at}.steps`);
  if (raw.inject !== undefined) steps.unshift({ kind: 'inject', name: name(raw.inject, `${at}.inject`) });
  if (raw.expect !== undefined) steps.push({ kind: 'expect', expect: parseExpect(raw.expect, `${at}.expect`) });
  const out: ParsedScript = { steps };
  if (raw.seed !== undefined) out.seed = parseSeed(raw.seed, `${at}.seed`);
  if (raw.sizes !== undefined) out.sizes = parseSizesField(raw.sizes, `${at}.sizes`);
  if (raw.name !== undefined) out.name = name(raw.name, `${at}.name`);
  if (raw.proves !== undefined) out.proves = name(raw.proves, `${at}.proves`);
  if (raw.idle !== undefined) out.idle = name(raw.idle, `${at}.idle`);
  return out;
}

/** JSON text → value, BOM-tolerant, with a readable error. */
export function parseJsonText(text: unknown, label: string) {
  try {
    return JSON.parse(String(text).replace(/^\uFEFF/, ''));
  } catch (err) {
    throw new SpecError(`${label} is not valid JSON: ${errorMessage(err)}`);
  }
}

// --- paths and grading -----------------------------------------------------------------------------

/**
 * Resolve a dot path in the state() document. A numeric segment indexes an array; `#id` selects
 * the array element whose `id` equals it (entities, objectives). `missing` marks a path that names nothing in the
 * document (an absent field, id or index), as opposed to a path that is written wrongly.
 */
export function resolvePath(root: unknown, path: unknown): { ok: true; value: any } | { ok: false; observed: string; missing?: true } {
  let cur = root;
  const walked: string[] = [];
  for (const seg of String(path).split('.')) {
    const here = [...walked, seg].join('.');
    if (cur === null || cur === undefined) return { ok: false, missing: true, observed: `absent: nothing at "${walked.join('.') || '(root)'}"` };
    if (seg.startsWith('#')) {
      const id = seg.slice(1);
      if (!Array.isArray(cur)) return { ok: false, observed: `"${here}": #id selects from an array and "${walked.join('.') || '(root)'}" is not one` };
      const hit = cur.find((e) => isRecord(e) && String(e.id) === id);
      if (hit === undefined) {
        const ids = cur.filter(isRecord).map((e) => String(e.id)).slice(0, 10);
        return { ok: false, missing: true, observed: `no element with id "${id}" in "${walked.join('.')}"${ids.length ? ` (present: ${ids.join(', ')})` : ' (empty)'}` };
      }
      cur = hit;
    } else if (Array.isArray(cur)) {
      // a plain decimal index only: an empty segment (a doubled or trailing dot), "01", "0x1" or "1e0" is refused
      if (!/^(?:0|[1-9]\d*)$/.test(seg)) return { ok: false, observed: `"${here}": "${seg}" is not an array index (a whole number such as 0, or #id)` };
      const i = Number(seg);
      if (i >= cur.length) return { ok: false, missing: true, observed: `"${here}": index out of range (length ${cur.length})` };
      cur = cur[i];
    } else if (isRecord(cur)) {
      if (!Object.hasOwn(cur, seg)) return { ok: false, missing: true, observed: `absent: no "${here}"${Object.keys(cur).length ? ` (fields: ${Object.keys(cur).slice(0, 12).join(', ')})` : ''}` };
      cur = cur[seg];
    } else {
      return { ok: false, missing: true, observed: `"${here}": ${JSON.stringify(cur)} has no fields` };
    }
    walked.push(seg);
  }
  return { ok: true, value: cur };
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => deepEqual(field(a, k), field(b, k)));
}

function subset(expected: Record<string, unknown>, actual: unknown) {
  return isRecord(actual) && Object.entries(expected).every(([k, v]) => deepEqual(v, actual[k]));
}

function compareNumbers(a: number, op: string, b: number, tol = 0) {
  switch (op) {
    case '>=': return a >= b - tol;
    case '>': return a > b - tol;
    case '<=': return a <= b + tol;
    case '<': return a < b + tol;
    case '==': return Math.abs(a - b) <= tol;
    case '!=': return Math.abs(a - b) > tol;
    default: return false;
  }
}

const show = (v: unknown) => (v === undefined ? 'undefined' : JSON.stringify(v));

/** One graded state predicate; `missing` marks a path the state does not have. */
type GradeResult = { expectation: string; ok: boolean; observed: string; missing?: boolean };

function gradeState(state: unknown, p: StatePredicate): GradeResult {
  const right = p.path2 !== undefined ? p.path2 : show(p.value);
  const expectation = `state ${p.path} ${p.op} ${right}${p.tolerance ? ` (±${p.tolerance})` : ''}`;
  const left = resolvePath(state, p.path);
  if (!left.ok) return { expectation, ok: false, observed: `${p.path}: ${left.observed}`, ...(left.missing ? { missing: true } : {}) };
  let rv: unknown = p.value;
  let observed = `${p.path} = ${show(left.value)}`;
  if (p.path2 !== undefined) {
    const r = resolvePath(state, p.path2);
    if (!r.ok) return { expectation, ok: false, observed: `${p.path2}: ${r.observed}`, ...(r.missing ? { missing: true } : {}) };
    rv = r.value;
    observed += `, ${p.path2} = ${show(rv)}`;
  }
  const a = left.value;
  if (typeof a === 'number' && typeof rv === 'number') {
    const exact = p.op === '==' || p.op === '!=';
    if (exact && p.tolerance === undefined && (!Number.isInteger(a) || !Number.isInteger(rv))) {
      return { expectation, ok: false, observed: `${observed}: ${p.op} on a non-integer needs "tolerance" (exact float equality is a flake); or use an ordering such as >=` };
    }
    return { expectation, ok: compareNumbers(a, p.op, rv, p.tolerance ?? 0), observed };
  }
  if (p.op === '==' || p.op === '!=') {
    const eq = deepEqual(a, rv);
    return { expectation, ok: p.op === '==' ? eq : !eq, observed };
  }
  return { expectation, ok: false, observed: `${observed}: ${p.op} needs numbers on both sides` };
}

/**
 * Grade an expectation against one state() reading and the event list.
 * @param expect parsed expectation
 */
export function gradeExpect(expect: Expect, { state, events = [], dropped = 0, holds = null }: { state: any; events: Array<{ name: string; frame: number; data?: any }>; dropped?: number; holds?: HoldReadout | Array<HoldReadout | null> | null }): Array<{ expectation: string; ok: boolean; observed: string }> {
  const out: GradeResult[] = [];
  for (const e of expect.events ?? []) {
    const label = `event ${e.name}${e.data ? ` ${JSON.stringify(e.data)}` : ''}`;
    const same = events.filter((ev) => ev.name === e.name);
    const hit = same.find((ev) => !e.data || subset(e.data, ev.data));
    if (hit) out.push({ expectation: label, ok: true, observed: `fired at frame ${hit.frame}` });
    else if (same.length) out.push({ expectation: label, ok: false, observed: `"${e.name}" fired ${same.length}x but no data matched (last: ${JSON.stringify(same.at(-1)!.data ?? {})})` });
    else {
      const names = [...new Set(events.map((ev) => ev.name))].slice(0, 10);
      out.push({ expectation: label, ok: false, observed: `not fired (${count(events.length, 'event')}${names.length ? `: ${names.join(', ')}` : ''}${dropped ? `; ${count(dropped, 'older event')} ${dropped === 1 ? 'was' : 'were'} evicted from the ${LIMITS.events}-entry ring` : ''})` });
    }
  }
  for (const id of expect.objectives ?? []) {
    const o = (state?.objectives ?? []).find((x: { id?: unknown }) => x.id === id);
    if (!o) {
      const ids = (state?.objectives ?? []).map((x: { id?: unknown }) => x.id);
      out.push({ expectation: `objective ${id} done`, ok: false, observed: `objective "${id}" is not declared${ids.length ? ` (declared: ${ids.join(', ')})` : ' (the game declares none)'}` });
    } else out.push({ expectation: `objective ${id} done`, ok: o.done === true, observed: `done: ${o.done}` });
  }
  const counters = state?.counters ?? {};
  for (const [k, min] of Object.entries(expect.counters ?? {})) {
    const v = counters[k] ?? 0;
    out.push({ expectation: `counter ${k} >= ${min}`, ok: v >= min, observed: Object.hasOwn(counters, k) ? `${k} = ${v}` : `counter "${k}" never counted (0)` });
  }
  for (const [k, max] of Object.entries(expect.countersAtMost ?? {})) {
    const v = counters[k] ?? 0;
    out.push({ expectation: `counter ${k} <= ${max}`, ok: v <= max, observed: Object.hasOwn(counters, k) ? `${k} = ${v}` : `counter "${k}" never counted (0)` });
  }
  for (const p of expect.state ?? []) out.push(gradeState(state, p));
  if (expect.holds) out.push(...gradeHoldsExpect(expect.holds, { state, probe: holds }));
  return out;
}

/** An editor step's operation in words: "knob tuning.player.speed = 600", "item collect on pickup #0". */
function describeEditor(s: ParsedStep) {
  const ref = (r: EditorRef) => (typeof r === 'object' ? `${r.type} #${r.nth}` : String(r));
  switch (s.op) {
    case 'knob': return `knob ${s.knob} = ${JSON.stringify(s.value)}`;
    case 'entity': return `entity ${ref(s.entity)} ${JSON.stringify(s.set)}`;
    case 'create': return `create ${s.type} at (${s.at.x}, ${s.at.y})`;
    case 'remove': return `remove ${ref(s.entity)}`;
    case 'item': return `item ${s.item} on ${ref(s.entity)}`;
    default: return `action ${s.id}`;
  }
}

/** Short human label for a step (reports). */
export function describeStep(s: ParsedStep) {
  switch (s.kind) {
    case 'tick': return `tick ${s.n}`;
    case 'dilate': return `dilate ${s.factor}`;
    case 'act': return `act ${s.id}${Object.keys(s.params).length ? ` ${JSON.stringify(s.params)}` : ''}`;
    case 'bot': return s.id === null ? 'bot stop' : `bot ${s.id}${Object.keys(s.params ?? {}).length ? ` ${JSON.stringify(s.params)}` : ''}`;
    case 'inject':
    case 'snapshot':
    case 'restore':
    case 'screenshot': return `${s.kind} ${s.name}`;
    case 'stage': return `stage ${Object.keys(s.spec ?? {}).join(', ') || '{}'}`;
    case 'editor': return `editor ${describeEditor(s)}`;
    case 'keys': return s.press ? `press ${s.press.join(', ')}${s.frames !== PRESS_FRAMES ? ` (${s.frames} frames each)` : ''}` : `keys ${s.down.join('+')} for ${count(s.frames, 'frame')}`;
    case 'watch': return `watch ${[s.event && `event ${s.event}`, s.objective && `objective ${s.objective}`].filter(Boolean).join(' or ')} (≤ ${s.maxFrames} frames)`;
    case 'until': return `until ${s.objective ? `objective ${s.objective}` : s.event ? `event ${s.event}` : `${s.state.path} ${s.state.op} ${s.state.path2 ?? JSON.stringify(s.state.value)}`} (≤ ${Math.round(s.timeoutMs / 100) / 10} s wall time)`;
    case 'state': return s.path ? `state ${s.path}` : 'state';
    case 'expect': return 'expect';
    case 'motion': return s.op === 'stop' ? 'motion stop' : `motion start ${s.checks.join(', ')}`;
    case 'click':
    case 'tap': return `${s.kind} ${s.selector !== undefined ? s.selector : `(${s.x}, ${s.y})`}${s.frames !== 1 ? ` then ${count(s.frames, 'frame')}` : ''}`;
    case 'wait': return `wait ${s.ms} ms`;
    case 'goto': return `goto ${s.path ?? ''}${Object.keys(s.query ?? {}).length ? `?${new URLSearchParams(s.query).toString()}` : ''}`;
    case 'storage': return s.key ? `storage ${s.key}` : 'storage';
    case 'inputs': return `inputs ${s.file}`;
    case 'drag': {
      const at = (p: Record<string, unknown>) => (p.selector !== undefined ? p.selector : `(${p.x}, ${p.y})`);
      return `drag ${at(s.from)} -> ${at(s.to)}${s.via?.length ? ` via ${count(s.via.length, 'point')}` : ''} in ${s.ms} ms${s.pointer ? ` (${s.pointer})` : ''}${s.frames !== 1 ? ` then ${count(s.frames, 'frame')}` : ''}`;
    }
    case 'viewport': return s.rotate ? 'viewport rotate' : `viewport ${s.size.id === `${s.size.width}x${s.size.height}` ? s.size.id : `${s.size.id} ${s.size.width}x${s.size.height}`}`;
    case 'visibility': return `visibility ${s.state}`;
    case 'pad': {
      const then = s.frames !== 1 ? ` then ${count(s.frames, 'frame')}` : '';
      if (s.action === 'press') return `pad press ${s.press.join(', ')}${then}`;
      if (s.action === 'hold') return `pad hold ${[s.hold.length ? s.hold.join('+') : null, s.stick ? `stick (${s.stick.join(', ')})` : null].filter(Boolean).join(' + ')}${then}`;
      return `pad ${s.action}${then}`;
    }
    case 'pointer': {
      const then = s.frames !== 1 ? ` then ${count(s.frames, 'frame')}` : '';
      if (s.action === 'up') return `pointer up${then}`;
      return `pointer down ${s.selector !== undefined ? s.selector : `(${s.x}, ${s.y})`}${s.pointer ? ` (${s.pointer})` : ''}${then}`;
    }
    default: return s.kind;
  }
}
