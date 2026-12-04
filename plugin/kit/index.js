// The game-facing half of the playtest kit, and the canvas / three.js / hand-rolled binding.
// Game code imports from here, never from playtest-core.js:
//
//   import { startLoop, random, now, emit, definePlaytest } from './playtest/index.js';
//   startLoop({ update: (dtMs) => game.update(dtMs), render: () => game.draw() });
//
// SHIPS IN PRODUCTION, SO IT IS NEUTRAL: nothing outside the gated branch in kit() may name the
// kit's page surface. The kit needs Vite (import.meta.env): in a dev build (import.meta.env.DEV),
// or in a `vite build --mode playtest` build opened with ?playtest=1, the core is installed as
// window.__playtest and owns the clock. In a production build the gate folds to false, the core is
// tree-shaken away, startLoop() runs a plain fixed-step loop, random() is Math.random,
// definePlaytest() / emit() do nothing, defineEditor() is recorded (below) and defineKnobs() returns
// the plain values. Without import.meta.env (no bundler) the kit never installs.
//
// SHIPPED EDITOR UI: a production build only records what defineKnobs / defineEditor were given (references, nothing
// more). shipEditor(), openMenu(), toggleMenu(), startEditing(), setKnob(), runSave(), loadPlayer() and resetPlayer()
// start a production editor core and the in-game UI with what was recorded, and lay the player's stored settings over
// the shipped knobs. Only those calls pull the editor into a production bundle: a game that ships no editor UI builds
// as small as before. inputTaken() and isMenuOpen() never start it.

import { installPlaytest } from './playtest-core.js';
import { EditorCore, installEditor } from './editor-core.js';
import { createUi } from './editor-ui.js';

/** undefined: not resolved yet; null: off (production). */
let core;
/** Game time in ms while the kit is off (it advances only when the game steps). */
let gameMs = 0;
let started = false;
/** Production: what the game declared, by set and declaration name, so a shipping call can replay it. */
const declared = { sets: new Map(), defs: new Map() };
/** Production: { core, ui } once a shipping call ran. */
let shipped = null;
/** Production: hooks the shipping runtime installs (null keeps the editor out of bundles that ship nothing). */
let shipHooks = null;
/** Production: an in-game menu with pause: true holds the game's updates (rendering goes on). */
let shipPaused = false;

function urlParam(name) {
  try {
    const m = new RegExp(`[?&]${name}=([^&#]*)`).exec(String(globalThis.location?.search ?? ''));
    return m ? decodeURIComponent(m[1]) : null;
  } catch {
    return null;
  }
}

function kit() {
  if (core !== undefined) return core;
  core = null;
  if (import.meta.env ? import.meta.env.DEV || (import.meta.env.MODE === 'playtest' && urlParam('playtest') === '1') : false) {
    const seed = urlParam('playtest-seed');
    core = installPlaytest({
      seed: seed !== null && /^\d{1,10}$/.test(seed) ? Number(seed) : Math.floor(Math.random() * 4294967296),
      startPaused: urlParam('playtest-paused') === '1',
      // the playtest window records the game's input from the fresh run on (the game's input adapter starts it)
      record: urlParam('playtest-record') === '1',
    });
    installEditor(core);
    // the in-game half: menus over the game, the tweak menu, Edit mode (development builds; shipping is below)
    if (globalThis.document) {
      const c = core;
      c.editor.ui = createUi(c.editor, { act: (id, params) => c.act(id, params), paused: () => c.clock.mode === 'paused', setPaused: (on) => (on ? c.pause() : c.resume()), onReset: (ids) => resetPlayer(ids), runSave: (id) => runSave(id) });
    }
  }
  return core;
}

/** The in-game UI if there is one, without starting anything (production without a shipping call: null). */
function liveUi() {
  const k = kit();
  return k ? (k.editor.ui ?? null) : (shipped?.ui ?? null);
}

/** The in-game UI, starting the shipping runtime in a production build. */
function gameUi() {
  ensureShipped();
  return liveUi();
}

/**
 * Open an in-game menu: a panel placed in the game (show: 'game' or 'both'), or 'tweaks' (the in-game items no menu
 * lists). `place`: a point ({ x, y }) for a 'pointer' menu, `at` to put it elsewhere ('top-left'...), `focus: false` to
 * leave the keys with the game (a floating menu opened from a HUD button). Returns false when there is no such menu here.
 * @param {string} id
 * @param {{ x?: number, y?: number, at?: string, focus?: boolean }} [place]
 */
export function openMenu(id, place) {
  const ui = gameUi();
  return ui ? ui.open(id, place) : false;
}

/** Close an in-game menu, or every one. */
export function closeMenu(id) {
  const ui = liveUi();
  return ui ? ui.close(id) : false;
}

export function toggleMenu(id, place) {
  const ui = gameUi();
  return ui ? ui.toggle(id, place) : false;
}

export function isMenuOpen(id) {
  const ui = liveUi();
  return ui ? ui.isOpen(id) : false;
}

/**
 * Edit mode in the game: the shared move / rotate / scale gizmos, a palette, undo and the object menu, over the game.
 * `types`: the entity types it may edit (default: every type placed in the game; a shipped type may be named for a
 * player-facing builder). `bar`: where the kit's bar sits ({ at }), false for none, or { render(el, ctx) } to draw it;
 * `onDone`: runs when Edit mode ends. False when nothing can be edited here.
 * @param {{ types?: string[], tools?: string[], bar?: false | { at?: string, render?: Function }, onDone?: () => void }} [opts]
 */
export function startEditing(opts) {
  const ui = gameUi();
  return ui ? ui.startEditing(opts ?? {}) : false;
}

export function stopEditing() {
  const ui = liveUi();
  return ui ? ui.stopEditing() : false;
}

export function isEditing() {
  const ui = liveUi();
  return ui ? ui.isEditing() : false;
}

/**
 * Edit mode for a game that draws its own bar (startEditing({ bar: false }) or bar.render): the state, and the tool,
 * undo, redo and palette functions. editState() is null when not editing.
 */
export function editState() {
  const ui = liveUi();
  return ui ? ui.editState() : null;
}

export function setEditTool(tool) {
  const ui = liveUi();
  return ui ? ui.setEditTool(tool) : false;
}

export function undoEdit() {
  const ui = liveUi();
  return ui ? ui.undoEdit() : false;
}

export function redoEdit() {
  const ui = liveUi();
  return ui ? ui.redoEdit() : false;
}

/** The palette: the next click places one of this type (null stops). */
export function placeType(type) {
  const ui = liveUi();
  return ui ? ui.placeType(type) : false;
}

/**
 * True while an in-game menu or Edit mode has the keys and the pad: skip the game's own input then (a gamepad cannot
 * be taken from the game, so read it only while this is false).
 */
export function inputTaken() {
  const ui = liveUi();
  return ui ? ui.taken() : false;
}

/** Gameplay randomness in [0, 1): seeded and replayable under the kit, Math.random in production. */
export function random() {
  const k = kit();
  return k ? k.random() : Math.random();
}

/** Game time in ms: advances only with game steps (pauses, tick and dilate included). Use it for timers and hit-stop. */
export function now() {
  const k = kit();
  return k ? k.clock.simTimeMs : gameMs;
}

/** Record a game event (pickup, hit, boss_phase, victory…) for scenarios and watch(). */
export function emit(name, data) {
  const k = kit();
  if (k) k.emit(name, data);
}

/** Declare actions, objectives, setup scenarios and state hooks. Additive; duplicate ids throw. */
export function definePlaytest(def) {
  const k = kit();
  if (k) k.define(def);
}

/**
 * A bot's input function made human (seeded reaction delay in game time, dropped inputs, aim error): wrap it once and
 * call the wrapper from the bot. Production: `fn` itself (bots never run there).
 * @param {(...args: any[]) => void} fn
 * @param {{ reactionMs?: number, dropRate?: number, aimJitter?: number, seed?: number }} [opts]
 */
export function humanize(fn, opts) {
  const k = kit();
  return k ? k.humanize(fn, opts) : fn;
}

function isGroup(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) && !Object.hasOwn(v, 'value');
}

const HEX = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;
const fin = (n) => typeof n === 'number' && Number.isFinite(n);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Production: `raw` coerced to a knob's spec the way the editor core coerces it (inferred type, limits, whole numbers,
 * range order, a declared struct type's fields), or undefined when it does not fit.
 */
function fit(spec, raw, types) {
  const d = spec.value;
  const t = spec.type ?? (spec.options !== undefined ? 'select' : typeof d === 'number' ? 'number' : typeof d === 'boolean' ? 'boolean' : typeof d === 'string' ? (HEX.test(d) ? 'color' : 'text') : Array.isArray(d) ? (d.length === 2 && d.every(fin) ? 'range' : d.length === 4 && d.every(fin) ? 'curve' : 'gradient') : isObj(d) && 'z' in d ? 'vector3' : 'vector2');
  const lim = (n) => Math.min(fin(spec.max) ? spec.max : Infinity, Math.max(fin(spec.min) ? spec.min : -Infinity, n));
  const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  const arr = (len) => Array.isArray(raw) && raw.length === len && raw.every(fin);
  if (t === 'number' || t === 'angle' || t === 'int') return fin(n) ? lim(t === 'int' ? Math.round(n) : n) : undefined;
  if (t === 'boolean') return typeof raw === 'boolean' ? raw : raw === 'true' || raw === 'false' ? raw === 'true' : undefined;
  if (t === 'color') return typeof raw === 'string' && HEX.test(raw) ? raw.toLowerCase() : undefined;
  if (t === 'text') return typeof raw === 'string' || fin(raw) ? String(raw).slice(0, 4000) : undefined;
  if (t === 'asset') return typeof raw === 'string' ? raw.slice(0, 500) : undefined;
  if (t === 'select') {
    const opts = Array.isArray(spec.options) ? spec.options.map((o) => (isObj(o) && 'value' in o ? o.value : o)) : Object.values(spec.options ?? {});
    return opts.find((o) => JSON.stringify(o) === JSON.stringify(raw));
  }
  if (t === 'vector2' || t === 'vector3') {
    const keys = t === 'vector2' ? ['x', 'y'] : ['x', 'y', 'z'];
    return isObj(raw) && keys.every((k) => fin(raw[k])) ? Object.fromEntries(keys.map((k) => [k, lim(raw[k])])) : undefined;
  }
  if (t === 'range') return arr(2) ? raw.map(lim).sort((a, b) => a - b) : undefined;
  if (t === 'curve') return arr(4) ? raw.map((v, i) => (i % 2 ? v : Math.min(1, Math.max(0, v)))) : undefined;
  if (t === 'gradient') {
    const ok = Array.isArray(raw) && raw.length > 0 && raw.length <= 16 && raw.every((s) => isObj(s) && fin(s.at) && HEX.test(s.color));
    return ok ? raw.map((s) => ({ at: Math.min(1, Math.max(0, s.at)), color: s.color.toLowerCase() })).sort((a, b) => a.at - b.at) : undefined;
  }
  // a custom value type: a struct's fields one by one (a missing field takes its default); otherwise plain JSON
  const vt = types[t];
  let out = raw;
  if (vt?.fields) {
    if (!isObj(raw)) return undefined;
    out = {};
    for (const [k, f] of Object.entries(vt.fields)) {
      if (k.startsWith('$')) continue;
      const fs = isObj(f) && Object.hasOwn(f, 'value') ? f : { value: f };
      out[k] = fit(fs, Object.hasOwn(raw, k) ? raw[k] : fs.value, types);
      if (out[k] === undefined) return undefined;
    }
  }
  try {
    const v = vt?.validate ? vt.validate(out) : undefined;
    return v === undefined ? out : v;
  } catch {
    return undefined;
  }
}

/** Production: a knob's value (a saved one when it still fits, else the default), coerced to its spec. */
function savedOr(v, s, types) {
  const spec = isObj(v) ? v : { value: v };
  const def = fit(spec, spec.value, types) ?? spec.value;
  const got = s === undefined ? undefined : fit(spec, s, types);
  return got === undefined ? def : got;
}

/** Production: the value types declared so far (a declaration inside if (EDITOR_BUILD) never reaches production). */
function valueTypes() {
  return Object.assign({}, ...[...declared.defs.values()].map((d) => d.valueTypes));
}

/** Production: the plain values of a knob schema, with what a file sink saved for this set laid over them. */
function plainKnobs(schema, saved, types) {
  const out = {};
  for (const [k, v] of Object.entries(schema ?? {})) {
    if (k.startsWith('$')) continue;
    const s = isObj(saved) ? saved[k] : undefined;
    out[k] = isGroup(v) ? plainKnobs(v, s, types) : savedOr(v, s, types);
  }
  return out;
}

/** Production: knobs of these value types, coerced again now that the types are declared (as the editor core does). */
function refit(schema, values, names, types) {
  for (const [k, v] of Object.entries(schema ?? {})) {
    if (k.startsWith('$') || !isObj(values)) continue;
    if (isGroup(v)) refit(v, values[k], names, types);
    else if (names.includes(v?.type)) values[k] = savedOr(v, values[k], types);
  }
}

/**
 * Declare live-tunable values and read them where they are used (`T.paddle.speed`). Each leaf is a
 * value or a spec { value, type?, label?, min?, max?, step?, options?, sinks?, ... }; plain objects
 * are groups. Under the kit the window's Tune panel edits the returned object in place; in
 * production it is the plain values. Re-declaring a `name` replaces that set (default 'tuning').
 * `saved` is what a file sink wrote ({ [set name]: values }), laid over the defaults.
 */
export function defineKnobs(schema, opts) {
  const k = kit();
  if (k) {
    const values = k.editor.defineKnobs(schema, opts ?? {});
    k.editor.playerSet?.(opts?.name ?? 'tuning');
    return values;
  }
  const name = opts?.name ?? 'tuning';
  if (shipHooks) return shipHooks.defineKnobs(schema, opts ?? {});
  const saved = opts?.saved !== null && typeof opts?.saved === 'object' ? opts.saved[name] : undefined;
  // one live object per set name, as in development: a module holding the first one keeps reading live values
  const values = declared.sets.get(name)?.opts.values ?? {};
  for (const key of Object.keys(values)) delete values[key];
  Object.assign(values, plainKnobs(schema, saved, valueTypes()));
  declared.sets.set(name, { schema, opts: { ...(opts ?? {}), values } });
  return values;
}

/** Drop a knob set (a mode the game left); its edits come back if it is declared again. */
export function removeKnobs(name = 'tuning') {
  const k = kit();
  if (k) k.editor.removeKnobs(name);
  declared.sets.delete(name);
  if (shipHooks) shipHooks.removeKnobs(name);
}

/**
 * True in builds that run the live editor (Vite dev, or a playtest-mode build); a constant false in production, so
 * `if (EDITOR_BUILD) defineEditor({ ... })` lets the bundler drop the declaration objects too.
 */
export const EDITOR_BUILD = import.meta.env ? Boolean(import.meta.env.DEV || import.meta.env.MODE === 'playtest') : false;

/**
 * Declare what the live editor can do: view, entity types and entities, readouts, value types,
 * controls, panels, saves, sinks and handlers. Declarations merge by `name` (default 'main');
 * re-declaring a name replaces it.
 */
export function defineEditor(def) {
  const k = kit();
  if (k) {
    // only a method the shipping runtime installs: these functions stay out of bundles that ship nothing
    if (k.editor.playerDefine) k.editor.playerDefine(def);
    else k.editor.define(def);
    return;
  }
  // production: kept for a shipping call (a declaration inside if (EDITOR_BUILD) never ships)
  if (isObj(def)) declared.defs.set(typeof def.name === 'string' ? def.name : 'main', def);
  if (shipHooks) return void shipHooks.define(def);
  const names = isObj(def?.valueTypes) ? Object.keys(def.valueTypes) : [];
  if (names.length) for (const { schema, opts } of declared.sets.values()) refit(schema, opts.values, names, valueTypes());
}

/** Drop an editor declaration by name (a mode the game left). */
export function removeEditor(name) {
  const k = kit();
  if (k) k.editor.removeEditor(name);
  declared.defs.delete(name ?? 'main');
  if (shipHooks) shipHooks.removeEditor(name);
}

// --- shipped editor UI: player settings, saves, the production runtime ----------------------------

const warned = new Set();
function warnOnce(msg) {
  if (warned.has(msg)) return;
  warned.add(msg);
  globalThis.console?.warn?.(msg);
}

/** Player settings and saves are read and written in production, and in development with ?player=1. */
function playerMode() {
  return kit() ? urlParam('player') === '1' : true;
}

function getPlain(obj, p) {
  let cur = obj;
  for (const k of p.split('.')) {
    if (cur === null || typeof cur !== 'object' || !Object.hasOwn(cur, k)) return undefined;
    cur = cur[k];
  }
  return cur;
}

function setPlain(obj, p, value) {
  const keys = p.split('.');
  let cur = obj;
  for (const k of keys.slice(0, -1)) cur = cur[k] !== null && typeof cur[k] === 'object' ? cur[k] : (cur[k] = {});
  cur[keys[keys.length - 1]] = value;
}

/** Browser storage, or the game's own storage hook (defineEditor({ storage })), under storageKey (or the page path). */
function playerStore(core) {
  const custom = core.merged.storage;
  const prefix = core.merged.storageKey || String(globalThis.location?.pathname ?? '/');
  const local = () => {
    try {
      return globalThis.localStorage ?? null;
    } catch {
      return null;
    }
  };
  // a game's storage may hand back the JSON text of an object or array: read it. Any other string is a save
  // whose data() is a string (even one that reads as JSON, such as '123'), kept as it is
  const unwrap = (v) => {
    if (typeof v !== 'string') return v;
    try {
      const parsed = JSON.parse(v);
      return parsed !== null && typeof parsed === 'object' ? parsed : v;
    } catch {
      return v;
    }
  };
  return {
    key: (kind, name) => `${prefix}:${kind}:${name}`,
    load(key) {
      if (custom) {
        const v = custom.load(key);
        return v && typeof v.then === 'function' ? v.then(unwrap) : unwrap(v);
      }
      const raw = local()?.getItem(key) ?? null;
      return raw === null ? null : JSON.parse(raw);
    },
    save(key, value) {
      if (custom) return custom.save(key, value);
      const st = local();
      if (!st) return undefined;
      if (value === null) st.removeItem(key);
      else st.setItem(key, JSON.stringify(value));
      return undefined;
    },
  };
}

/** The shipped knobs of a set ({ id, path, value, default }). */
function shippedKnobs(core, set) {
  return (core.describe().knobSets.find((x) => x.name === set)?.knobs ?? []).filter((k) => k.ship);
}

/**
 * Lay the player's stored values over a set's shipped knobs (at once when storage answers at once). `only`: just these
 * knob ids (knobs a later declaration started shipping).
 */
function applyPlayer(core, set, only = null) {
  const store = playerStore(core);
  const use = (saved, changed = new Set()) => {
    if (saved === null || saved === undefined) return;
    let obj = saved;
    if (typeof obj === 'string') {
      try {
        obj = JSON.parse(obj);
      } catch {
        warnOnce(`[settings] the stored settings for '${set}' could not be read; the defaults are used`);
        return;
      }
    }
    if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
      warnOnce(`[settings] the stored settings for '${set}' are not an object; the defaults are used`);
      return;
    }
    core.applyingPlayer = true;
    try {
      for (const k of shippedKnobs(core, set)) {
        if ((only && !only.has(k.id)) || changed.has(k.id)) continue;
        const v = getPlain(obj, k.path);
        if (v === undefined) continue;
        const r = core.setKnob(k.id, v);
        if (!r.ok) warnOnce(`[settings] a stored value for '${k.id}' was ignored: ${r.error}`);
      }
    } finally {
      core.applyingPlayer = false;
    }
  };
  let got;
  try {
    got = store.load(store.key('knobs', set));
  } catch (err) {
    warnOnce(`[settings] player settings could not be loaded (${err?.message ?? err}); the defaults are used`);
    return;
  }
  if (got && typeof got.then === 'function') {
    core.playerLoading ??= new Map();
    const loading = { changed: new Set(), dirty: false };
    core.playerLoading.set(set, loading);
    const settle = (saved) => {
      if (core.playerLoading.get(set) === loading) core.playerLoading.delete(set);
      // what the player changed meanwhile stays; then everything is saved together
      if (saved !== undefined) use(saved, loading.changed);
      if (loading.dirty) savePlayer(core, set);
    };
    got.then(settle, (err) => {
      warnOnce(`[settings] player settings could not be loaded (${err?.message ?? err}); the defaults are used`);
      settle(undefined);
    });
  } else use(got);
}

/** Ids of every shipped knob now. */
function shippedIds(core) {
  return new Set(core.describe().knobSets.flatMap((x) => x.knobs).filter((k) => k.ship).map((k) => k.id));
}

/** A declaration made more knobs shipped (a Settings panel declared later): their stored values apply. */
function applyNewlyShipped(core, before) {
  const fresh = [...shippedIds(core)].filter((id) => !before.has(id));
  for (const set of new Set(fresh.map((id) => id.slice(0, id.indexOf('.'))))) applyPlayer(core, set, new Set(fresh));
}

/**
 * Store a set's shipped knobs that differ from what the game shipped (the code default with `saved` laid over it), so a
 * later release's tuning still reaches the player for everything they never changed. Nothing left: the key is removed.
 */
function savePlayer(core, set, list) {
  const loading = core.playerLoading?.get(set);
  if (loading) {
    // storage has not answered yet: save once it has, merged with what it held
    loading.dirty = true;
    return;
  }
  const store = playerStore(core);
  const out = {};
  let n = 0;
  for (const k of list ?? shippedKnobs(core, set)) {
    if (JSON.stringify(k.value) === JSON.stringify(k.base)) continue;
    setPlain(out, k.path, k.value);
    n += 1;
  }
  try {
    const r = store.save(store.key('knobs', set), n ? out : null);
    if (r && typeof r.catch === 'function') r.catch((err) => warnOnce(`[settings] player settings could not be saved (${err?.message ?? err})`));
  } catch (err) {
    warnOnce(`[settings] player settings could not be saved (${err?.message ?? err})`);
  }
}

/** Store shipped knobs as they change, and apply stored values to every set (now and declared later). */
function attachPlayer(core) {
  core.host.onKnob = (id) => {
    if (core.applyingPlayer) return;
    const set = id.slice(0, id.indexOf('.'));
    core.playerLoading?.get(set)?.changed.add(id);
    // one describe per change: the same list decides and is saved
    const list = shippedKnobs(core, set);
    if (list.some((k) => k.id === id)) savePlayer(core, set, list);
  };
  core.playerSet = (set) => applyPlayer(core, set);
  core.playerDefine = (def) => {
    const before = shippedIds(core);
    core.define(def);
    applyNewlyShipped(core, before);
  };
  for (const set of core.sets.keys()) applyPlayer(core, set);
}

/**
 * The editor core shipped UI runs on: the development one (with ?player=1, it stores player settings too), or a
 * production one built from what the game declared. Null without a page.
 */
function ensureShipped() {
  const k = kit();
  if (k) {
    if (playerMode() && !k.editor.playerSet) attachPlayer(k.editor);
    return k.editor;
  }
  if (shipped) return shipped.core;
  const core = new EditorCore({ production: true, log: (m) => warnOnce(String(m).replace('[playtest]', '[settings]')), paused: () => shipPaused, paint: () => false });
  for (const def of declared.defs.values()) {
    try {
      core.define(def);
    } catch (err) {
      warnOnce(`[settings] ${err?.message ?? err}`);
    }
  }
  for (const { schema, opts } of declared.sets.values()) {
    try {
      core.defineKnobs(schema, opts);
    } catch (err) {
      warnOnce(`[settings] ${err?.message ?? err}`);
    }
  }
  shipped = { core, ui: null };
  attachPlayer(core);
  shipHooks = {
    defineKnobs(schema, opts) {
      const name = opts.name ?? 'tuning';
      const values = core.defineKnobs(schema, opts);
      declared.sets.set(name, { schema, opts: { ...opts, values } });
      core.playerSet(name);
      return values;
    },
    removeKnobs: (name) => core.removeKnobs(name),
    define: (def) => core.playerDefine(def),
    removeEditor: (name) => core.removeEditor(name),
  };
  if (globalThis.document) shipped.ui = createUi(core, { production: true, paused: () => shipPaused, setPaused: (on) => { shipPaused = Boolean(on); }, onReset: (ids) => resetPlayer(ids), runSave: (id) => runSave(id) });
  return core;
}

/**
 * True while a pausing in-game menu or Edit mode holds the game. startLoop games pause by themselves; a game that runs its
 * own loop (Phaser in production) skips its updates while this is true. Never starts anything.
 */
export function editorPaused() {
  const ui = liveUi();
  return ui ? ui.pausing() : false;
}

/**
 * Start the shipped editor UI now (call it once at startup in a game that ships in-game menus, settings or a builder):
 * player settings are laid over the shipped knobs before the game reads them.
 */
export function shipEditor() {
  return Boolean(ensureShipped());
}

/**
 * Set a knob from game code (its own menu): it lands like an edit from a menu. In production a shipped knob is stored
 * for the player.
 */
export function setKnob(id, value) {
  const core = ensureShipped();
  return core ? core.setKnob(id, value) : { ok: false, error: 'no editor in this build' };
}

/**
 * Put shipped knobs back to what the game shipped for the player (ids, or every shipped knob) and forget what was stored.
 * In development (without ?player=1) it puts them back to how the build loaded them.
 */
export function resetPlayer(ids) {
  const core = ensureShipped();
  if (!core) return false;
  const all = core.describe().knobSets.flatMap((x) => x.knobs).filter((k) => k.ship).map((k) => k.id);
  const list = Array.isArray(ids) && ids.length ? ids.filter((id) => all.includes(id)) : all;
  // an empty list would mean every knob to resetKnobs
  if (!list.length) return true;
  if (!playerMode()) {
    core.resetKnobs(list, 'base');
    return true;
  }
  // back to what the game shipped (the code default with saved laid over it)
  core.applyingPlayer = true;
  try {
    core.resetKnobs(list, 'base');
  } finally {
    core.applyingPlayer = false;
  }
  for (const set of new Set(list.map((id) => id.slice(0, id.indexOf('.'))))) savePlayer(core, set);
  return true;
}

/**
 * Run a save target's player sink ({ to: 'player' }): its data() goes to the player's storage. Production, or
 * development with ?player=1; otherwise nothing is written (in the window, Save now writes file and agent sinks).
 * @returns {Promise<{ ok: boolean, wrote: string[], error?: string }>}
 */
export async function runSave(id) {
  const core = ensureShipped();
  if (!core) return { ok: false, wrote: [], error: 'no editor in this build' };
  const target = Object.hasOwn(core.merged.saves, id) ? core.merged.saves[id] : null;
  if (!target) return { ok: false, wrote: [], error: `unknown save '${id}'` };
  const sinks = target.sinks ?? core.merged.sinks ?? [];
  if (!playerMode() || !sinks.some((x) => x.to === 'player')) return { ok: true, wrote: [] };
  let data;
  try {
    data = JSON.parse(JSON.stringify(target.data()));
  } catch (err) {
    return { ok: false, wrote: [], error: `save '${id}': data() failed (${err?.message ?? err})` };
  }
  const store = playerStore(core);
  try {
    await store.save(store.key('save', id), data);
  } catch (err) {
    return { ok: false, wrote: [], error: `save '${id}' could not be stored (${err?.message ?? err})` };
  }
  return { ok: true, wrote: ['player'] };
}

/** What a player save sink stored for a save target, or null (and null outside production without ?player=1). */
export async function loadPlayer(id) {
  const core = ensureShipped();
  if (!core || !playerMode()) return null;
  const store = playerStore(core);
  try {
    return (await store.load(store.key('save', id))) ?? null;
  } catch (err) {
    warnOnce(`[settings] save '${id}' could not be loaded (${err?.message ?? err})`);
    return null;
  }
}

/** Call setReady(false) before starting the loop if the game boots asynchronously, then setReady(true). */
export function setReady(ready) {
  const k = kit();
  if (k) k.setReady(ready);
}

/** For bindings: the kit's clock ({ mode, frame, simTimeMs, … }), or null when the kit is off. */
export function kitClock() {
  const k = kit();
  return k ? k.clock : null;
}

/** For bindings: advance the production game clock (the kit is off). */
export function addGameTime(dtMs) {
  gameMs += dtMs;
}

function scheduler() {
  const raf = globalThis.requestAnimationFrame;
  if (typeof raf === 'function') return (cb) => raf.call(globalThis, cb);
  return (cb) => setTimeout(() => cb(globalThis.performance?.now?.() ?? Date.now()), 16);
}

function clockNow(t) {
  return Number.isFinite(t) ? t : (globalThis.performance?.now?.() ?? Date.now());
}

/**
 * For bindings: hand the clock to the kit. Returns false (and does nothing) when the kit is off.
 * `advance(dtMs, simTimeMs, frame)` gets the step length and the clock after the step.
 * @param {{ advance: (dtMs: number, simTimeMs: number, frame: number) => void, render?: () => void, ready?: () => boolean, beforeFrame?: () => void, fixedDtMs?: number }} binding
 */
export function attachBinding(binding) {
  const k = kit();
  if (!k) return false;
  if (started) throw new Error('The game loop was already started; start it once.');
  started = true;
  if (Number(binding.fixedDtMs) > 0) k.clock.fixedDtMs = Number(binding.fixedDtMs);
  k.attach(binding);
  const schedule = scheduler();
  let last = null;
  const frame = (t) => {
    schedule(frame); // re-arm first: one bad frame must never stop the loop
    const at = clockNow(t);
    const dt = last === null ? 0 : at - last;
    last = at;
    if (binding.beforeFrame) binding.beforeFrame();
    k.frame(dt);
  };
  schedule(frame);
  return true;
}

/**
 * Run the game: `update(dtMs)` once per fixed step (default 1000/60 ms), `render()` once per
 * animation frame. Under the kit the clock can be paused, ticked, dilated and watched.
 * @param {{ update: (dtMs: number) => void, render: () => void, fixedDtMs?: number }} loop
 */
export function startLoop(loop) {
  const { update, render } = loop ?? {};
  const fixedDtMs = Number(loop?.fixedDtMs) > 0 ? Number(loop.fixedDtMs) : 1000 / 60;
  if (typeof update !== 'function' || typeof render !== 'function') throw new TypeError('startLoop({ update(dtMs), render() }) needs both functions');
  if (attachBinding({ advance: (dtMs) => update(dtMs), render, fixedDtMs })) return;
  if (started) throw new Error('The game loop was already started; start it once.');
  started = true;
  // Production: the same fixed-step loop without the kit (at most 250 ms of wall time per frame).
  const schedule = scheduler();
  let last = null;
  let owed = 0;
  const frame = (t) => {
    schedule(frame);
    const at = clockNow(t);
    owed += last === null ? 0 : Math.min(Math.max(0, at - last), 250);
    last = at;
    if (shipPaused) owed = 0;
    while (owed + 1e-6 >= fixedDtMs) {
      owed = Math.max(0, owed - fixedDtMs);
      gameMs += fixedDtMs;
      update(fixedDtMs);
    }
    render();
  };
  schedule(frame);
}
