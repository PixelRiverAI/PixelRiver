// Live editor: the engine-agnostic core behind window.__playtest.editor (the playtest window's Edit
// mode). Plain browser ESM, zero dependencies, no build step; copied into the game with the rest of
// the kit, where the copy stays Game Code, copyright Pixel River Inc., under the licence the notice file and kit.json
// beside it name: use and change it inside this game, never offer it on its own. It never spells the tool's name.
//
// The game declares what can be edited, one piece at a time, and the window shows only that:
//   - knob sets (defineKnobs): live values the game reads where it uses them;
//   - entity types with props and transforms, an entities provider, and a view that maps the
//     gameplay plane (2D world units) to the screen, through a 3D camera when the game is 3D;
//   - readouts, custom value types, custom controls the game draws, panels, save targets, and the
//     sinks where changes land (a JSON file, the agent, a game handler, the clipboard).
// The window reads describe() and drives the rest through plain calls. Custom controls and the view
// touch DOM objects, so the window (same origin) calls them directly.
//
// Development builds install it inside index.js's env gate. It also ships in a production build when the game calls a
// shipping function (shipEditor, openMenu, setKnob...): index.js then starts a production core from what the game
// declared. So it stays neutral game code: no page-surface names, no development-only strings, and no top-level side
// effects (a production build that ships no editor UI drops it).

export const EDITOR_VERSION = 1;

/** Built-in value types; any other type name must be a declared custom value type. */
export const VALUE_TYPES = ['number', 'int', 'boolean', 'color', 'text', 'select', 'vector2', 'vector3', 'range', 'angle', 'curve', 'gradient', 'asset'];

export const EDITOR_LIMITS = {
  /** Knobs across all sets. */
  knobs: 2000,
  /** Entities one list() may return before the rest are ignored. */
  entities: 5000,
  /** Characters in a text value. */
  text: 4000,
  /** Stops in a gradient. */
  gradientStops: 16,
  /** Bytes of JSON a save target or a commit may hand to a sink. */
  saveBytes: 2 * 1024 * 1024,
};

const SPEC_KEYS = ['value', 'type', 'label', 'hint', 'min', 'max', 'step', 'unit', 'options', 'kind', 'onChange', 'sinks', 'source', 'control', 'multiline', 'readOnly', 'whilePaused', 'show', 'ship', 'when'];
const SET_META = ['$label', '$hint', '$sinks', '$collapsed', '$whilePaused', '$show', '$ship', '$when'];
const SINK_KINDS = ['file', 'agent', 'event', 'copy', 'player'];
const TRANSFORM_KEYS = ['x', 'y', 'w', 'h', 'rotation'];
const RESERVED_PROPS = ['id', 'type', 'label', 'props', ...TRANSFORM_KEYS];
const EDITOR_KEYS = ['name', 'view', 'camera', 'types', 'entities', 'readouts', 'valueTypes', 'controls', 'panels', 'saves', 'sinks', 'handlers', 'actions', 'refresh', 'theme', 'launcher', 'devKeys', 'storageKey', 'storage', 'tweaksAt', 'safeArea', 'objectMenu'];
/** Declared by one declaration at most. */
const SINGLES = ['view', 'camera', 'entities', 'sinks', 'refresh', 'theme', 'launcher', 'devKeys', 'storageKey', 'storage', 'tweaksAt', 'safeArea', 'objectMenu'];
/** Where an object's menu shows: over the game, in the window's side panel, both, or by the size of the game view. */
const OBJECT_MENU_PLACES = ['auto', 'game', 'panel', 'both'];
/** The fields of an action item of a type's object menu, and how many actions a menu shows (six) before it folds the rest. */
const ITEM_KEYS = ['id', 'label', 'hint', 'group', 'danger', 'params', 'legal', 'whilePaused', 'apply'];
const ITEM_ACTIONS_SHOWN = 6;
/** What an item says when its legal() gave false or threw. */
const NOT_POSSIBLE = 'Not possible right now';
const PANEL_KEYS = ['title', 'source', 'show', 'ship', 'when', 'at', 'open', 'pause', 'icon', 'render', 'reset', 'onClose'];
const PANEL_AT = ['center', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right', 'pointer'];
const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const THEME_KEYS = ['accent', 'accentText', 'bg', 'fg', 'muted', 'danger', 'font', 'radius', 'scale'];
const COLOR_RE = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;
const ASSET_KINDS = ['texture', 'audio', 'model', 'any'];

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * A placement as { panel, game }, each true, false or 'fallback' ("only when the other surface is not available").
 * Shorthands: 'panel' (the default), 'game', 'both', 'hidden'. Throws a TypeError for anything else.
 * @returns {{ panel: boolean | 'fallback', game: boolean | 'fallback' }}
 */
export function normShow(show, where = 'show') {
  if (show === undefined || show === null || show === 'panel') return { panel: true, game: false };
  if (show === 'game') return { panel: false, game: true };
  if (show === 'both') return { panel: true, game: true };
  if (show === 'hidden') return { panel: false, game: false };
  const ok = (v) => v === true || v === false || v === 'fallback';
  if (isPlainObject(show) && Object.keys(show).every((k) => k === 'panel' || k === 'game') && ok(show.panel ?? false) && ok(show.game ?? false)) {
    if (show.panel === 'fallback' && show.game === 'fallback') throw new TypeError(`${where}: panel and game cannot both be 'fallback'`);
    return { panel: show.panel ?? false, game: show.game ?? false };
  }
  throw new TypeError(`${where} must be 'panel', 'game', 'both', 'hidden' or { panel, game } with true, false or 'fallback'`);
}

/**
 * Where a placement shows, given the surfaces available now ({ panel, game }).
 * @returns {{ panel: boolean, game: boolean }}
 */
export function placeOn(norm, avail) {
  const one = (on, other) => Boolean(avail[on]) && (norm[on] === true || (norm[on] === 'fallback' && !avail[other]));
  return { panel: one('panel', 'game'), game: one('game', 'panel') };
}

function errorMessage(err) {
  if (err instanceof Error) return err.message;
  try {
    return typeof err === 'string' ? err : JSON.stringify(err);
  } catch {
    return String(err);
  }
}

function cloneJson(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function sameJson(a, b) {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

function refuse(error, extra = {}) {
  return { ok: false, error, ...extra };
}

const num = (v) => typeof v === 'number' && Number.isFinite(v);

function clamp(v, min, max) {
  let out = v;
  if (num(min) && out < min) out = min;
  if (num(max) && out > max) out = max;
  return out;
}

/**
 * Where a file sink may write, as the kit sees it (the window's server adds its own rules): a
 * relative path with forward slashes, inside a folder, ending in .json, no hidden, `.` or `..`
 * segments, not under node_modules, dist or build, and not a package or compiler config file.
 * @param {unknown} p
 * @returns {string | null} what is wrong, or null
 */
export function checkFilePath(p) {
  if (typeof p !== 'string' || !p) return 'a file sink needs a path, e.g. src/data/tuning.json';
  if (p.length > 200) return 'the path is longer than 200 characters';
  if (p.includes('\\')) return `use forward slashes in '${p}'`;
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return `'${p}' must be relative to the project folder`;
  if (/[:*?"<>|]/.test(p)) return `'${p}' has a character a file name cannot have (: * ? " < > |)`;
  const parts = p.split('/');
  if (parts.length < 2) return `'${p}' must sit inside a folder (e.g. src/data/${p})`;
  if (parts.some((s) => !s || s === '.' || s === '..' || s.startsWith('.'))) return `'${p}' may not have empty, '.', '..' or hidden segments`;
  if (parts.some((s) => /~\d/.test(s))) return `'${p}' has a segment like a Windows short name (~1): write the folder's full name`;
  if (!/\.json$/i.test(p)) return `'${p}' must end in .json`;
  const lower = parts.map((x) => x.toLowerCase());
  if (lower.includes('node_modules') || ['dist', 'build'].includes(lower[0])) return `'${p}' may not be under node_modules, dist or build`;
  const base = parts[parts.length - 1].toLowerCase();
  if (base === 'package.json' || base === 'package-lock.json' || /^[jt]sconfig.*\.json$/.test(base)) return `'${p}' is a package or compiler config file`;
  return null;
}

/**
 * Validate a list of sinks. Throws a TypeError naming `where`.
 * @param {unknown} sinks
 * @param {string} where
 */
function checkSinks(sinks, where) {
  if (sinks === undefined) return undefined;
  if (!Array.isArray(sinks) || !sinks.length) throw new TypeError(`${where}: sinks must be a non-empty array of { to: 'file' | 'agent' | 'event' | 'copy' | 'player', ... }`);
  return sinks.map((s) => {
    if (!isPlainObject(s) || !SINK_KINDS.includes(s.to)) throw new TypeError(`${where}: each sink needs to: ${SINK_KINDS.map((k) => `'${k}'`).join(' | ')} (got ${JSON.stringify(s)})`);
    if (s.to === 'file') {
      const bad = checkFilePath(s.path);
      if (bad) throw new TypeError(`${where}: ${bad}`);
      return { to: 'file', path: s.path };
    }
    if (s.to === 'event') {
      if (typeof s.name !== 'string' || !s.name) throw new TypeError(`${where}: an event sink needs name (a handler in defineEditor({ handlers }))`);
      return { to: 'event', name: s.name };
    }
    if (s.to === 'agent') return { to: 'agent', ...(typeof s.note === 'string' && s.note ? { note: s.note.slice(0, 500) } : {}) };
    // the player's own storage (a shipped save target: a level a player built); production, or ?player=1
    if (s.to === 'player') return { to: 'player' };
    return { to: 'copy' };
  });
}

// --- value types ---------------------------------------------------------------------------------

function isGradient(v) {
  return Array.isArray(v) && v.length > 0 && v.every((s) => isPlainObject(s) && num(s.at) && typeof s.color === 'string');
}

/** The type a bare value or a spec without `type` implies, or null. */
function inferType(spec) {
  const v = spec.value;
  if (spec.options !== undefined) return 'select';
  if (typeof v === 'number') return 'number';
  if (typeof v === 'boolean') return 'boolean';
  if (typeof v === 'string') return COLOR_RE.test(v) ? 'color' : 'text';
  if (Array.isArray(v)) {
    if (v.length === 2 && v.every(num) && v[0] <= v[1]) return 'range';
    if (v.length === 4 && v.every(num) && v[0] >= 0 && v[0] <= 1 && v[2] >= 0 && v[2] <= 1) return 'curve';
    if (isGradient(v)) return 'gradient';
    return null;
  }
  if (isPlainObject(v)) {
    if (num(v.x) && num(v.y) && num(v.z) && Object.keys(v).length === 3) return 'vector3';
    if (num(v.x) && num(v.y) && Object.keys(v).length === 2) return 'vector2';
  }
  return null;
}

/** Options as [{ label, value }]: from an array of values or a { label: value } map. */
function normalizeOptions(options, where) {
  if (Array.isArray(options)) {
    if (!options.length) throw new TypeError(`${where}: options is empty`);
    return options.map((o) => (isPlainObject(o) && 'value' in o ? { label: String(o.label ?? o.value), value: cloneJson(o.value) } : { label: String(o), value: cloneJson(o) }));
  }
  if (isPlainObject(options)) {
    const entries = Object.entries(options);
    if (!entries.length) throw new TypeError(`${where}: options is empty`);
    return entries.map(([label, value]) => ({ label, value: cloneJson(value) }));
  }
  throw new TypeError(`${where}: options must be an array of values or a { label: value } map`);
}

// --- the core ------------------------------------------------------------------------------------

export class EditorCore {
  /**
   * @param {{ emit?: (name: string, data?: unknown) => void, actions?: () => any[], log?: (msg: string) => void }} [host]
   *   what the editor borrows from the playtest core: events and the declared actions
   */
  constructor(host = {}) {
    this.host = host;
    this.log = typeof host.log === 'function' ? host.log : (msg) => globalThis.console?.warn?.(msg);
    this.rev = 0;
    /** @type {Map<string, any>} knob sets by name */
    this.sets = new Map();
    /** Edited values of sets that were removed, by set name then path: re-entering a mode keeps its tuning. */
    this.parked = new Map();
    /** @type {Map<string, any>} editor declarations by name */
    this.decls = new Map();
    this.merged = this.merge();
    /** Inside batch(): changes wait for one refresh and paint at the end. */
    this.quiet = 0;
    this.pendingAfter = false;
    /** refresh() errors already logged (each message once, not on every pointer move). */
    this.refreshErrors = new Set();
    /** A production build (the shipping runtime): only shipped items are placed, and only in the game. */
    this.production = Boolean(host.production);
    /** The playtest window is showing this game (it calls attachWindow): the side panel is a surface. */
    this.windowPresent = false;
    /** Bumped by every successful change, from any surface (the window re-reads values when it moves). */
    this.valueRev = 0;
    this.whenErrors = new Set();
    this.whenSig = undefined;
    this.whenTimer = null;
    /** Warnings about a type's items already logged (each message once). */
    this.itemWarnings = new Set();
  }

  bump() {
    this.rev += 1;
    this.merged = this.merge();
    // the set of conditions changed: the next check takes a new baseline
    this.whenSig = undefined;
  }

  // --- value types -------------------------------------------------------------------------------

  /** A custom value type by name, or undefined. */
  valueType(name) {
    return Object.hasOwn(this.merged.valueTypes, name) ? this.merged.valueTypes[name] : undefined;
  }

  /**
   * Coerce a value to a spec's type: returns { value } or { error }.
   * @param {any} spec a normalized spec ({ type, min, max, options, ... })
   * @param {unknown} raw
   * @param {number} [depth]
   */
  coerce(spec, raw, depth = 0) {
    const t = spec.type;
    const bad = (why) => ({ error: `${spec.label ?? spec.path ?? 'value'}: ${why} (got ${JSON.stringify(raw)?.slice(0, 80)})` });
    switch (t) {
      case 'number':
      case 'angle': {
        const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
        if (!num(n)) return bad('needs a finite number');
        return { value: clamp(n, spec.min, spec.max) };
      }
      case 'int': {
        const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
        if (!num(n)) return bad('needs a whole number');
        return { value: clamp(Math.round(n), spec.min, spec.max) };
      }
      case 'boolean':
        if (typeof raw === 'boolean') return { value: raw };
        if (raw === 'true' || raw === 'false') return { value: raw === 'true' };
        return bad('needs true or false');
      case 'color':
        if (typeof raw !== 'string' || !COLOR_RE.test(raw)) return bad('needs a colour like #33aaff or #33aaff80');
        return { value: raw.toLowerCase() };
      case 'text':
        if (typeof raw !== 'string' && !num(raw)) return bad('needs text');
        return { value: String(raw).slice(0, EDITOR_LIMITS.text) };
      case 'asset':
        if (typeof raw !== 'string') return bad('needs a file path');
        return { value: raw.slice(0, 500) };
      case 'select': {
        const hit = spec.options.find((o) => sameJson(o.value, raw));
        if (!hit) return bad(`must be one of ${spec.options.map((o) => JSON.stringify(o.value)).join(', ')}`);
        return { value: cloneJson(hit.value) };
      }
      case 'vector2':
      case 'vector3': {
        const keys = t === 'vector2' ? ['x', 'y'] : ['x', 'y', 'z'];
        if (!isPlainObject(raw) || !keys.every((k) => num(raw[k]))) return bad(`needs { ${keys.join(', ')} } numbers`);
        return { value: Object.fromEntries(keys.map((k) => [k, clamp(raw[k], spec.min, spec.max)])) };
      }
      case 'range': {
        if (!Array.isArray(raw) || raw.length !== 2 || !raw.every(num)) return bad('needs [low, high]');
        const [a, b] = raw.map((v) => clamp(v, spec.min, spec.max));
        return { value: a <= b ? [a, b] : [b, a] };
      }
      case 'curve': {
        if (!Array.isArray(raw) || raw.length !== 4 || !raw.every(num)) return bad('needs [x1, y1, x2, y2] (a cubic-bezier)');
        return { value: [clamp(raw[0], 0, 1), raw[1], clamp(raw[2], 0, 1), raw[3]] };
      }
      case 'gradient': {
        if (!isGradient(raw) || raw.length > EDITOR_LIMITS.gradientStops) return bad(`needs 1-${EDITOR_LIMITS.gradientStops} stops [{ at: 0..1, color }]`);
        if (raw.some((s) => !COLOR_RE.test(s.color))) return bad('every stop needs a colour like #33aaff');
        return { value: raw.map((s) => ({ at: clamp(s.at, 0, 1), color: s.color.toLowerCase() })).sort((a, b) => a.at - b.at) };
      }
      default: {
        const vt = this.valueType(t);
        if (!vt) {
          // Declared before its value type: keep plain JSON until the type arrives.
          try {
            return { value: cloneJson(raw) };
          } catch {
            return bad('needs plain JSON data');
          }
        }
        if (depth > 6) return bad('custom value types nest too deeply');
        if (vt.fields) {
          if (!isPlainObject(raw)) return bad(`needs a ${t} object`);
          const out = {};
          for (const f of vt.fields) {
            const got = Object.hasOwn(raw, f.key) ? this.coerce(f, raw[f.key], depth + 1) : { value: cloneJson(f.default) };
            if (got.error) return got;
            out[f.key] = got.value;
          }
          if (vt.validate) return this.runValidate(vt, out, bad);
          return { value: out };
        }
        let value;
        try {
          value = cloneJson(raw);
        } catch {
          return bad('needs plain JSON data');
        }
        if (vt.validate) return this.runValidate(vt, value, bad);
        return { value };
      }
    }
  }

  runValidate(vt, value, bad) {
    try {
      const out = vt.validate(value);
      return { value: cloneJson(out === undefined ? value : out) };
    } catch (err) {
      return bad(errorMessage(err));
    }
  }

  /**
   * Normalize one spec (a bare value or { value, type?, ... }) at `path`. Throws a TypeError.
   * @param {unknown} raw
   * @param {string} path
   * @param {{ allowFns?: boolean }} [opts]
   */
  normalizeSpec(raw, path, opts = {}) {
    const spec = isPlainObject(raw) && Object.hasOwn(raw, 'value') ? raw : { value: raw };
    const unknown = Object.keys(spec).filter((k) => !SPEC_KEYS.includes(k));
    if (unknown.length) throw new TypeError(`'${path}': unknown field(s) ${unknown.join(', ')}; allowed: ${SPEC_KEYS.join(', ')}`);
    const type = spec.type ?? inferType(spec);
    if (!type) throw new TypeError(`'${path}': cannot tell the type of ${JSON.stringify(spec.value)?.slice(0, 60)}; add type (${VALUE_TYPES.join(', ')} or a custom value type)`);
    if (typeof type !== 'string') throw new TypeError(`'${path}': type must be a string`);
    if (spec.onChange !== undefined && typeof spec.onChange !== 'function') throw new TypeError(`'${path}': onChange must be a function`);
    if (spec.onChange && opts.allowFns === false) throw new TypeError(`'${path}': onChange belongs on knobs; entity props change through entities.set`);
    for (const k of ['min', 'max', 'step']) if (spec[k] !== undefined && !num(spec[k])) throw new TypeError(`'${path}': ${k} must be a number`);
    if (num(spec.min) && num(spec.max) && spec.min > spec.max) throw new TypeError(`'${path}': min is above max`);
    if (spec.kind !== undefined && !ASSET_KINDS.includes(spec.kind)) throw new TypeError(`'${path}': kind must be one of ${ASSET_KINDS.join(', ')}`);
    if (spec.whilePaused !== undefined && typeof spec.whilePaused !== 'boolean') throw new TypeError(`'${path}': whilePaused must be true or false`);
    if ((spec.show !== undefined || spec.ship !== undefined || spec.when !== undefined) && opts.allowFns === false) throw new TypeError(`'${path}': show, ship and when belong on knobs (an entity prop follows its type)`);
    if (spec.ship !== undefined && typeof spec.ship !== 'boolean') throw new TypeError(`'${path}': ship must be true or false`);
    if (spec.when !== undefined && typeof spec.when !== 'function') throw new TypeError(`'${path}': when must be a function returning true or false`);
    const show = spec.show !== undefined ? normShow(spec.show, `'${path}': show`) : undefined;
    if (spec.control !== undefined && (typeof spec.control !== 'string' || !spec.control)) throw new TypeError(`'${path}': control must name a control from defineEditor({ controls })`);
    const out = {
      path,
      key: path.split('.').pop(),
      type,
      label: typeof spec.label === 'string' ? spec.label : knobName(path.split('.').pop(), spec.unit),
      ...(typeof spec.hint === 'string' ? { hint: spec.hint } : {}),
      ...(num(spec.min) ? { min: spec.min } : {}),
      ...(num(spec.max) ? { max: spec.max } : {}),
      ...(num(spec.step) ? { step: spec.step } : {}),
      ...(typeof spec.unit === 'string' ? { unit: spec.unit } : {}),
      ...(spec.options !== undefined ? { options: normalizeOptions(spec.options, `'${path}'`) } : {}),
      ...(spec.kind ? { kind: spec.kind } : {}),
      ...(spec.control ? { control: spec.control } : {}),
      ...(spec.multiline ? { multiline: true } : {}),
      ...(spec.readOnly ? { readOnly: true } : {}),
      ...(typeof spec.whilePaused === 'boolean' ? { whilePaused: spec.whilePaused } : {}),
      ...(show ? { show } : {}),
      ...(typeof spec.ship === 'boolean' ? { ship: spec.ship } : {}),
      ...(spec.when ? { when: spec.when } : {}),
      ...(typeof spec.source === 'string' ? { source: spec.source } : {}),
      ...(spec.sinks !== undefined ? { sinks: checkSinks(spec.sinks, `'${path}'`) } : {}),
      onChange: spec.onChange ?? null,
    };
    if (type === 'select' && !out.options) throw new TypeError(`'${path}': a select needs options`);
    const got = this.coerce(out, spec.value);
    if (got.error) throw new TypeError(`'${path}': the default does not fit its type: ${got.error}`);
    out.default = got.value;
    return out;
  }

  /**
   * Walk a schema: every leaf becomes a spec at its dotted path. Groups may carry $label, $hint,
   * $sinks and $collapsed.
   * @returns {{ specs: any[], groups: any[] }}
   */
  walkSchema(schema, prefix, opts = {}) {
    if (!isPlainObject(schema)) throw new TypeError(`${prefix || 'the schema'} must be an object of knobs and groups`);
    const specs = [];
    const groups = [];
    const visit = (node, at, inherited) => {
      const meta = {};
      for (const [k, v] of Object.entries(node)) {
        if (k.startsWith('$')) {
          if (!SET_META.includes(k)) throw new TypeError(`'${at || 'root'}': unknown group field ${k}; allowed: ${SET_META.join(', ')}`);
          meta[k] = v;
        }
      }
      const sinks = meta.$sinks !== undefined ? checkSinks(meta.$sinks, `'${at || 'root'}' $sinks`) : inherited.sinks;
      if (meta.$whilePaused !== undefined && typeof meta.$whilePaused !== 'boolean') throw new TypeError(`'${at || 'root'}': $whilePaused must be true or false`);
      const whilePaused = meta.$whilePaused !== undefined ? meta.$whilePaused : inherited.whilePaused;
      const where = `'${at || 'root'}'`;
      if (meta.$ship !== undefined && typeof meta.$ship !== 'boolean') throw new TypeError(`${where}: $ship must be true or false`);
      if (meta.$when !== undefined && typeof meta.$when !== 'function') throw new TypeError(`${where}: $when must be a function returning true or false`);
      if ((meta.$show !== undefined || meta.$ship !== undefined || meta.$when !== undefined) && opts.allowFns === false) throw new TypeError(`${where}: $show, $ship and $when belong on knob groups`);
      const show = meta.$show !== undefined ? normShow(meta.$show, `${where} $show`) : inherited.show;
      const ship = meta.$ship !== undefined ? meta.$ship : inherited.ship;
      const whens = meta.$when ? [...(inherited.whens ?? []), meta.$when] : inherited.whens;
      if (at) groups.push({ path: at, label: typeof meta.$label === 'string' ? meta.$label : humanize(at.split('.').pop()), ...(typeof meta.$hint === 'string' ? { hint: meta.$hint } : {}), ...(meta.$collapsed ? { collapsed: true } : {}) });
      for (const [k, v] of Object.entries(node)) {
        if (k.startsWith('$')) continue;
        if (!k || k.includes('.')) throw new TypeError(`'${at}': key '${k}' may not be empty or contain a dot`);
        const p = at ? `${at}.${k}` : k;
        if (isPlainObject(v) && !Object.hasOwn(v, 'value')) visit(v, p, { sinks, whilePaused, show, ship, whens });
        else {
          const spec = this.normalizeSpec(v, p, opts);
          if (!spec.sinks && sinks) spec.inheritedSinks = sinks;
          if (spec.whilePaused === undefined && whilePaused !== undefined) spec.inheritedWhilePaused = whilePaused;
          if (spec.show === undefined && show) spec.inheritedShow = show;
          if (spec.ship === undefined && ship !== undefined) spec.inheritedShip = ship;
          if (whens?.length) spec.inheritedWhens = whens;
          specs.push(spec);
        }
      }
    };
    visit(schema, prefix, {});
    return { specs, groups };
  }

  // --- knobs -------------------------------------------------------------------------------------

  /**
   * Declare (or replace) a knob set and return its live values object. Re-declaring a name replaces
   * that set and keeps values edited in the window whose default did not change in code.
   * @param {object} schema
   * @param {{ name?: string, label?: string, hint?: string, sinks?: any[], source?: string, saved?: object, whilePaused?: boolean }} [opts]
   *   `saved`: what a file sink wrote ({ [set name]: values }); its values start the set. `whilePaused`: for every
   *   knob that does not say
   */
  defineKnobs(schema, opts = {}) {
    if (!isPlainObject(opts)) throw new TypeError('defineKnobs(schema, opts): opts must be an object');
    const allowedOpts = ['name', 'label', 'sinks', 'source', 'saved', 'hint', 'whilePaused', 'show', 'ship', 'when', 'values'];
    const unknownOpts = Object.keys(opts).filter((k) => !allowedOpts.includes(k));
    if (unknownOpts.length) throw new TypeError(`defineKnobs(): unknown option(s) ${unknownOpts.join(', ')}; allowed: ${allowedOpts.join(', ')}`);
    if (opts.whilePaused !== undefined && typeof opts.whilePaused !== 'boolean') throw new TypeError('defineKnobs(): whilePaused must be true or false');
    if (opts.ship !== undefined && typeof opts.ship !== 'boolean') throw new TypeError('defineKnobs(): ship must be true or false');
    if (opts.when !== undefined && typeof opts.when !== 'function') throw new TypeError('defineKnobs(): when must be a function returning true or false');
    if (opts.values !== undefined && !isPlainObject(opts.values)) throw new TypeError('defineKnobs(): values must be the live values object to adopt');
    const setShow = opts.show !== undefined ? normShow(opts.show, 'defineKnobs(): show') : undefined;
    const name = opts.name ?? 'tuning';
    if (typeof name !== 'string' || !/^[A-Za-z_][\w-]*$/.test(name)) throw new TypeError(`defineKnobs(): name must be an identifier like 'tuning' or 'lab' (got ${JSON.stringify(name)})`);
    const sinks = checkSinks(opts.sinks, `knob set '${name}'`);
    const { specs, groups } = this.walkSchema(schema, '', { allowFns: true });
    // a custom value type may be declared right after its knobs: warn only if it is still missing a moment later
    const pending = specs.filter((spec) => !VALUE_TYPES.includes(spec.type) && !this.valueType(spec.type));
    if (pending.length) {
      Promise.resolve().then(() => {
        for (const spec of pending) if (!this.valueType(spec.type) && this.sets.get(name)?.byPath.get(spec.path) === spec && (!this.production || (spec.ship ?? spec.inheritedShip ?? opts.ship))) this.log(`[playtest] knob '${name}.${spec.path}' uses the value type '${spec.type}', which is not declared: declare it with defineEditor({ valueTypes })`);
      });
    }
    const total = specs.length + [...this.sets.values()].filter((s) => s.name !== name).reduce((n, s) => n + s.specs.length, 0);
    if (total > EDITOR_LIMITS.knobs) throw new TypeError(`defineKnobs(): more than ${EDITOR_LIMITS.knobs} knobs in all`);
    const prev = this.sets.get(name);
    const keep = new Map();
    for (const s of prev?.specs ?? []) keep.set(s.path, { value: s.value, base: s.base, default: s.default, type: s.type });
    for (const [p, v] of this.parked.get(name) ?? []) if (!keep.has(p)) keep.set(p, v);
    this.parked.delete(name);
    // One live object per set name: modules holding the old one keep reading live values (the shipping runtime hands
    // in the object a production build already returned to the game).
    const values = prev?.values ?? opts.values ?? {};
    for (const k of Object.keys(values)) delete values[k];
    for (const spec of specs) {
      let start = spec.default;
      const override = isPlainObject(opts.saved) && isPlainObject(opts.saved[name]) ? getPath(opts.saved[name], spec.path) : undefined;
      if (override !== undefined) {
        const got = this.coerce(spec, override);
        if (got.error) this.log(`[playtest] knob '${name}.${spec.path}': the saved value was ignored: ${got.error}`);
        else start = got.value;
      }
      const kept = keep.get(spec.path);
      const same = kept && kept.type === spec.type && sameJson(kept.default, spec.default);
      // a kept value still goes through the spec as declared now (new limits or options)
      const fitKept = (v) => {
        const got = this.coerce(spec, v);
        return got.error ? start : got.value;
      };
      spec.base = cloneJson(same ? fitKept(kept.base) : start);
      spec.value = cloneJson(same ? fitKept(kept.value) : start);
      setPath(values, spec.path, cloneJson(spec.value));
    }
    this.sets.set(name, {
      name,
      label: typeof opts.label === 'string' ? opts.label : humanize(name),
      ...(typeof opts.hint === 'string' ? { hint: opts.hint } : {}),
      ...(typeof opts.source === 'string' ? { source: opts.source } : {}),
      ...(typeof opts.whilePaused === 'boolean' ? { whilePaused: opts.whilePaused } : {}),
      ...(setShow ? { show: setShow } : {}),
      ...(typeof opts.ship === 'boolean' ? { ship: opts.ship } : {}),
      ...(opts.when ? { when: opts.when } : {}),
      sinks,
      specs,
      groups,
      byPath: new Map(specs.map((s) => [s.path, s])),
      values,
    });
    this.bump();
    this.checkWhen();
    return values;
  }

  /** Drop a knob set (a mode the game left; default 'tuning'). Its values (edited or applied) come back if the set is declared again. */
  removeKnobs(name = 'tuning') {
    const set = this.sets.get(name);
    if (!set) return false;
    this.parked.set(name, new Map(set.specs.map((s) => [s.path, { value: s.value, base: s.base, default: s.default, type: s.type }])));
    this.sets.delete(name);
    this.bump();
    this.checkWhen();
    return true;
  }

  /**
   * After a change while the game is paused: the game's refresh() re-applies values without advancing time, then one
   * paint shows them. Returns what happened, for the window ({ refreshed, painted, error? }). Inside batch() it waits.
   */
  afterChange() {
    if (this.quiet) {
      this.pendingAfter = true;
      return { refreshed: false, painted: false };
    }
    if (!this.host.paused?.()) return { refreshed: false, painted: false };
    let refreshed = false;
    let error;
    if (this.merged.refresh) {
      try {
        this.merged.refresh();
        refreshed = true;
      } catch (err) {
        error = `refresh() threw: ${errorMessage(err)}`;
        if (!this.refreshErrors.has(error)) {
          this.refreshErrors.add(error);
          this.log(`[playtest] the editor's ${error}`);
        }
      }
    }
    let painted = false;
    try {
      painted = Boolean(this.host.paint?.());
    } catch {
      painted = false;
    }
    return { refreshed, painted, ...(error ? { error } : {}) };
  }

  /** afterChange() as a result field: { refreshError } when the game's refresh() threw. Counts the change. */
  after() {
    this.valueRev += 1;
    // a condition may read what just changed
    this.checkWhen();
    const r = this.afterChange();
    return r.error ? { refreshError: r.error } : {};
  }

  /** Run several changes with one refresh and paint at the end (Reset all, a preset, undo of a remove). */
  batch(fn) {
    this.quiet += 1;
    let out;
    try {
      out = fn();
    } finally {
      // also when fn threw: what it changed before still shows
      this.quiet -= 1;
      if (!this.quiet && this.pendingAfter) {
        this.pendingAfter = false;
        const r = this.afterChange();
        if (r.error && out && typeof out === 'object' && !Array.isArray(out)) out = { ...out, refreshError: r.error };
      }
    }
    return out;
  }

  /** "set.path" → [set, spec], or null. */
  findKnob(id) {
    if (typeof id !== 'string') return null;
    const dot = id.indexOf('.');
    if (dot < 0) return null;
    const set = this.sets.get(id.slice(0, dot));
    const spec = set?.byPath.get(id.slice(dot + 1));
    return spec ? [set, spec] : null;
  }

  // --- placement and live conditions ----------------------------------------------------------

  /** The surfaces available now: the side panel needs the window (never in production); the game is always there. */
  surfaces() {
    return { panel: this.windowPresent && !this.production, game: true };
  }

  /** The playtest window is showing this game (or no longer is). */
  attachWindow(present = true) {
    this.windowPresent = Boolean(present);
    this.rev += 1;
    return this.surfaces();
  }

  /** Every condition holds. A throw counts as false, logged once per message. */
  whenOk(fns) {
    for (const fn of fns) {
      if (!fn) continue;
      try {
        if (!fn()) return false;
      } catch (err) {
        const msg = `[playtest] a when() condition threw: ${errorMessage(err)}`;
        if (!this.whenErrors.has(msg)) {
          this.whenErrors.add(msg);
          this.log(msg);
        }
        return false;
      }
    }
    return true;
  }

  /** Where one item is now: { show, ship, active, placed }. */
  placement(show, ship, whens = []) {
    const norm = show ?? { panel: true, game: false };
    const active = this.whenOk(whens);
    let placed;
    if (!active) placed = { panel: false, game: false };
    else if (this.production) placed = ship && (norm.panel || norm.game) ? { panel: false, game: true } : { panel: false, game: false };
    else placed = placeOn(norm, this.surfaces());
    return { show: { ...norm }, ship: Boolean(ship), active, placed };
  }

  knobPlacement(set, spec, shippedByPanel = false) {
    const ship = Boolean(spec.ship ?? spec.inheritedShip ?? set.ship ?? false) || shippedByPanel;
    return this.placement(spec.show ?? spec.inheritedShow ?? set.show, ship, [set.when, ...(spec.inheritedWhens ?? []), spec.when]);
  }

  /** A panel's document ({ title?, items }), or null when its source fails. */
  panelDoc(panel) {
    try {
      const raw = typeof panel.source === 'function' ? panel.source() : panel.source;
      const doc = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return isPlainObject(doc) ? doc : null;
    } catch {
      return null;
    }
  }

  /** Knob id → the ids of the panels that list it (a knob item, or a custom control's bind). */
  listings() {
    const out = new Map();
    for (const [id, panel] of Object.entries(this.merged.panels)) {
      const add = (k) => {
        if (typeof k !== 'string') return;
        if (!out.has(k)) out.set(k, []);
        if (!out.get(k).includes(id)) out.get(k).push(id);
      };
      const visit = (items) => {
        if (!Array.isArray(items)) return;
        for (const it of items) {
          if (!isPlainObject(it)) continue;
          if (typeof it.knob === 'string') add(it.knob);
          if (typeof it.custom === 'string') add(it.bind);
          visit(it.items);
          visit(it.row);
          if (Array.isArray(it.tabs)) for (const t of it.tabs) if (isPlainObject(t)) visit(t.items);
        }
      };
      visit(this.panelDoc(panel)?.items);
    }
    return out;
  }

  /** What every condition says now, in one string. */
  whenSignature() {
    const bits = [];
    for (const set of this.sets.values()) {
      for (const spec of set.specs) if (set.when || spec.when || spec.inheritedWhens) bits.push(this.whenOk([set.when, ...(spec.inheritedWhens ?? []), spec.when]) ? 1 : 0);
    }
    for (const kind of ['panels', 'types', 'readouts', 'actions']) for (const v of Object.values(this.merged[kind])) if (v.when) bits.push(this.whenOk([v.when]) ? 1 : 0);
    return bits.join('');
  }

  /**
   * Re-check every when(): bumps rev when one flipped (the window and the in-game UI redraw on it). Runs after each
   * change and, while any condition exists, every 250 ms.
   */
  checkWhen() {
    const sig = this.whenSignature();
    const flipped = this.whenSig !== undefined && sig !== this.whenSig;
    this.whenSig = sig;
    if (flipped) this.rev += 1;
    if (sig && !this.whenTimer && this.host.whenTimer !== false && typeof globalThis.setInterval === 'function') {
      this.whenTimer = globalThis.setInterval(() => this.checkWhen(), 250);
      this.whenTimer?.unref?.();
    } else if (!sig && this.whenTimer) {
      globalThis.clearInterval(this.whenTimer);
      this.whenTimer = null;
    }
    return flipped;
  }

  /** Stop the condition timer (tests, a page tearing down). */
  dispose() {
    if (this.whenTimer) globalThis.clearInterval(this.whenTimer);
    this.whenTimer = null;
  }

  /** Does a change to this knob show while the game is paused? Declared, inherited, else yes with onChange or a refresh hook. */
  knobWhilePaused(set, spec) {
    return spec.whilePaused ?? spec.inheritedWhilePaused ?? set.whilePaused ?? Boolean(spec.onChange || this.merged.refresh);
  }

  knobSinks(set, spec) {
    return spec.sinks ?? spec.inheritedSinks ?? set.sinks ?? this.merged.sinks ?? [{ to: 'agent' }];
  }

  describeSpec(spec, extra = {}) {
    const out = { path: spec.path, key: spec.key, type: spec.type, label: spec.label };
    for (const k of ['hint', 'min', 'max', 'step', 'unit', 'kind', 'control', 'multiline', 'readOnly', 'source']) if (spec[k] !== undefined) out[k] = spec[k];
    if (spec.options) out.options = cloneJson(spec.options);
    out.default = cloneJson(spec.default);
    return { ...out, ...extra };
  }

  knobs() {
    const out = {};
    for (const set of this.sets.values()) for (const s of set.specs) out[`${set.name}.${s.path}`] = cloneJson(s.value);
    return out;
  }

  /**
   * Set one knob ("set.path"): coerced to its type, written into the live object, then onChange.
   */
  setKnob(id, raw) {
    const hit = this.findKnob(id);
    if (!hit) return refuse(`unknown knob '${id}'. Knobs are named "set.path", e.g. ${JSON.stringify(Object.keys(this.knobs()).slice(0, 3))}`);
    const [set, spec] = hit;
    if (spec.readOnly) return refuse(`knob '${id}' is read-only`);
    const got = this.coerce(spec, raw);
    if (got.error) return refuse(got.error);
    const prev = spec.value;
    spec.value = got.value;
    setPath(set.values, spec.path, cloneJson(got.value));
    let warning;
    if (spec.onChange) {
      try {
        spec.onChange(cloneJson(got.value), cloneJson(prev));
      } catch (err) {
        warning = `onChange threw: ${errorMessage(err)}`;
      }
    }
    const after = this.after();
    // the shipping runtime stores shipped knobs for the player
    try {
      this.host.onKnob?.(id, cloneJson(got.value));
    } catch (err) {
      this.log(`[playtest] saving '${id}' failed: ${errorMessage(err)}`);
    }
    return { ok: true, id, value: cloneJson(got.value), prev: cloneJson(prev), whilePaused: this.knobWhilePaused(set, spec), ...(warning ? { warning } : {}), ...after };
  }

  /**
   * Put knobs back: to their value when the page loaded (`to: 'base'`, the default) or their code
   * default (`to: 'default'`). No ids: every knob.
   */
  resetKnobs(ids, to = 'base') {
    return this.batch(() => this.resetKnobsNow(ids, to));
  }

  resetKnobsNow(ids, to) {
    const list = Array.isArray(ids) && ids.length ? ids : Object.keys(this.knobs());
    const reset = [];
    const errors = [];
    for (const id of list) {
      const hit = this.findKnob(id);
      if (!hit) {
        errors.push(`unknown knob '${id}'`);
        continue;
      }
      const target = to === 'default' ? hit[1].default : hit[1].base;
      if (sameJson(hit[1].value, target)) continue;
      const r = this.setKnob(id, target);
      if (r.ok) reset.push(id);
      else errors.push(r.error);
    }
    return { ok: errors.length === 0, reset, ...(errors.length ? { errors } : {}) };
  }

  /**
   * The knobs changed since the page loaded, one line each, in the window's "Live edits" note format (for the in-game
   * Copy button when there is no window).
   */
  changesText() {
    const show = (v) => JSON.stringify(v);
    const lines = [];
    for (const set of this.sets.values()) {
      for (const s of set.specs) {
        if (sameJson(s.value, s.base)) continue;
        const at = s.source ?? set.source;
        lines.push(`knob ${set.name}.${s.path} "${s.label}": ${show(s.base)} -> ${show(s.value)} (code default ${show(s.default)}${at ? `, defined at ${at}` : ''})`);
      }
    }
    return lines.join('\n');
  }

  /** After a commit landed: the current values become the new base (they live in a file now). */
  markCommitted(ids) {
    let n = 0;
    for (const id of Array.isArray(ids) ? ids : []) {
      const hit = this.findKnob(id);
      if (hit) {
        hit[1].base = cloneJson(hit[1].value);
        n += 1;
      }
    }
    return { ok: true, committed: n };
  }

  /** The values of every knob that shares a file sink with `path`: what that file should hold. */
  fileValues(path) {
    const out = {};
    for (const set of this.sets.values()) {
      for (const s of set.specs) {
        if (!this.knobSinks(set, s).some((k) => k.to === 'file' && k.path === path)) continue;
        setPath(out, `${set.name}.${s.path}`, cloneJson(s.value));
      }
    }
    return out;
  }

  // --- editor declarations -----------------------------------------------------------------------

  /**
   * Declare editor pieces. Declarations merge by name; re-declaring a name replaces it, and
   * removeEditor(name) drops it. Keys (types, readouts, ...) must be unique across declarations.
   */
  define(def) {
    if (!isPlainObject(def)) throw new TypeError('defineEditor() needs an object');
    const unknown = Object.keys(def).filter((k) => !EDITOR_KEYS.includes(k));
    if (unknown.length) throw new TypeError(`defineEditor(): unknown field(s) ${unknown.join(', ')}; allowed: ${EDITOR_KEYS.join(', ')}`);
    const name = def.name ?? 'main';
    if (typeof name !== 'string' || !/^[A-Za-z_][\w-]*$/.test(name)) throw new TypeError(`defineEditor(): name must be an identifier like 'main' or 'lab' (got ${JSON.stringify(name)})`);
    const decl = { name };
    if (def.view !== undefined) decl.view = checkView(def.view);
    if (def.camera !== undefined) {
      const c = def.camera;
      if (!isPlainObject(c) || (c.lookAround !== undefined && typeof c.lookAround !== 'function') ||
        (c.orbit !== undefined && typeof c.orbit !== 'boolean') || (c.orbit && !c.lookAround) ||
        (c.fly !== undefined && typeof c.fly !== 'boolean') || (c.fly && !c.orbit) ||
        (c.player !== undefined && (!Array.isArray(c.player) || !c.player.every((id) => typeof id === 'string' && id.includes('.')))) ||
        (!c.lookAround && !c.player?.length)) throw new TypeError('defineEditor({ camera }) needs lookAround(pose) or player: [knob ids]. Orbit needs lookAround.');
      decl.camera = { lookAround: c.lookAround, orbit: Boolean(c.orbit), fly: Boolean(c.fly), player: [...new Set(c.player)] };
    }
    if (def.entities !== undefined) decl.entities = checkEntities(def.entities);
    if (def.types !== undefined) decl.types = this.checkTypes(def.types);
    if (def.readouts !== undefined) decl.readouts = checkReadouts(def.readouts);
    if (def.controls !== undefined) decl.controls = checkControls(def.controls);
    if (def.panels !== undefined) decl.panels = checkPanels(def.panels);
    if (def.saves !== undefined) decl.saves = checkSaves(def.saves);
    if (def.sinks !== undefined) decl.sinks = checkSinks(def.sinks, 'defineEditor({ sinks })');
    if (def.handlers !== undefined) {
      if (!isPlainObject(def.handlers) || Object.values(def.handlers).some((f) => typeof f !== 'function')) throw new TypeError('defineEditor({ handlers }) must be an object of { name: (payload) => void }');
      decl.handlers = { ...def.handlers };
    }
    if (def.valueTypes !== undefined) decl.valueTypes = this.checkValueTypes(def.valueTypes);
    if (def.actions !== undefined) decl.actions = checkActions(def.actions, this.hostActionIds());
    if (def.theme !== undefined) decl.theme = checkTheme(def.theme);
    if (def.launcher !== undefined) {
      if (!isPlainObject(def.launcher) || !CORNERS.includes(def.launcher.at)) throw new TypeError(`defineEditor({ launcher }): launcher.at must be one of ${CORNERS.join(', ')}`);
      if (def.launcher.ship !== undefined && typeof def.launcher.ship !== 'boolean') throw new TypeError('defineEditor({ launcher }): ship must be true or false (the launcher is development-only unless it ships)');
      decl.launcher = { at: def.launcher.at, ...(def.launcher.ship ? { ship: true } : {}) };
    }
    if (def.devKeys !== undefined) {
      if (typeof def.devKeys !== 'boolean') throw new TypeError('defineEditor({ devKeys }) must be true or false (F10 menus and F8 Edit mode in development builds)');
      decl.devKeys = def.devKeys;
    }
    if (def.tweaksAt !== undefined) {
      if (!PANEL_AT.includes(def.tweaksAt) || def.tweaksAt === 'pointer') throw new TypeError(`defineEditor({ tweaksAt }) must be one of ${PANEL_AT.filter((a) => a !== 'pointer').join(', ')}`);
      decl.tweaksAt = def.tweaksAt;
    }
    if (def.safeArea !== undefined) decl.safeArea = checkSafeArea(def.safeArea);
    if (def.objectMenu !== undefined) {
      if (!OBJECT_MENU_PLACES.includes(def.objectMenu)) throw new TypeError(`defineEditor({ objectMenu }) must be one of ${OBJECT_MENU_PLACES.join(', ')}`);
      decl.objectMenu = def.objectMenu;
    }
    if (def.storage !== undefined) {
      if (!isPlainObject(def.storage) || typeof def.storage.load !== 'function' || typeof def.storage.save !== 'function') throw new TypeError('defineEditor({ storage }) must be { load(key), save(key, value) } (either may return a Promise): it replaces browser storage for player settings and saves');
      decl.storage = { load: def.storage.load, save: def.storage.save };
    }
    if (def.storageKey !== undefined) {
      if (typeof def.storageKey !== 'string' || !/^[\w.:-]{1,80}$/.test(def.storageKey)) throw new TypeError('defineEditor({ storageKey }) must be a short name like "pong" (letters, digits, . : - _)');
      decl.storageKey = def.storageKey;
    }
    if (def.refresh !== undefined) {
      if (typeof def.refresh !== 'function') throw new TypeError('defineEditor({ refresh }) must be a function: re-apply knob and entity values to what the player sees, without advancing time');
      decl.refresh = def.refresh;
    }
    // Collisions with other declarations.
    for (const [other, d] of this.decls) {
      if (other === name) continue;
      for (const single of SINGLES) if (decl[single] !== undefined && d[single] !== undefined) throw new Error(`defineEditor(): '${name}' and '${other}' both declare ${single}; only one declaration may (remove the other first)`);
      for (const keyed of ['types', 'readouts', 'controls', 'panels', 'saves', 'handlers', 'valueTypes', 'actions']) {
        for (const k of Object.keys(decl[keyed] ?? {})) if (d[keyed] && Object.hasOwn(d[keyed], k)) throw new Error(`defineEditor(): ${keyed} '${k}' is declared by both '${name}' and '${other}'`);
      }
    }
    this.decls.set(name, decl);
    this.bump();
    if (decl.valueTypes) this.recheckKnobs(Object.keys(decl.valueTypes));
    this.checkWhen();
    return name;
  }

  /** Knobs typed with these custom value types, coerced again now that the types are known. */
  recheckKnobs(typeNames) {
    for (const set of this.sets.values()) {
      for (const spec of set.specs) {
        if (!typeNames.includes(spec.type)) continue;
        const def = this.coerce(spec, spec.default);
        if (def.error) this.log(`[playtest] knob '${set.name}.${spec.path}': ${def.error}`);
        else spec.default = def.value;
        // a base or current value the type refuses falls back to the default, as a saved value that no longer fits does
        for (const k of ['base', 'value']) {
          const got = this.coerce(spec, spec[k]);
          if (!got.error) spec[k] = got.value;
          else {
            this.log(`[playtest] knob '${set.name}.${spec.path}': ${got.error}${def.error ? '' : '; using the default'}`);
            if (!def.error) spec[k] = cloneJson(def.value);
          }
        }
        setPath(set.values, spec.path, cloneJson(spec.value));
      }
    }
  }

  removeEditor(name = 'main') {
    const had = this.decls.delete(name);
    if (had) {
      this.bump();
      this.checkWhen();
    }
    return had;
  }

  merge() {
    const m = { view: null, camera: null, entities: null, sinks: null, refresh: null, theme: null, launcher: null, devKeys: true, storageKey: null, storage: null, tweaksAt: null, safeArea: null, objectMenu: null, types: {}, readouts: {}, controls: {}, panels: {}, saves: {}, handlers: {}, valueTypes: {}, actions: {} };
    for (const d of this.decls?.values() ?? []) {
      for (const single of SINGLES) if (d[single] !== undefined) m[single] = d[single];
      for (const keyed of ['types', 'readouts', 'controls', 'panels', 'saves', 'handlers', 'valueTypes', 'actions']) Object.assign(m[keyed], d[keyed] ?? {});
    }
    return m;
  }

  checkValueTypes(defs) {
    if (!isPlainObject(defs)) throw new TypeError('defineEditor({ valueTypes }) must be an object of { TypeName: { fields } | { control, default } }');
    const out = {};
    for (const [name, vt] of Object.entries(defs)) {
      if (VALUE_TYPES.includes(name)) throw new TypeError(`valueTypes: '${name}' is a built-in type`);
      if (!isPlainObject(vt)) throw new TypeError(`valueTypes.${name} must be an object`);
      const unknown = Object.keys(vt).filter((k) => !['label', 'hint', 'fields', 'control', 'default', 'validate'].includes(k));
      if (unknown.length) throw new TypeError(`valueTypes.${name}: unknown field(s) ${unknown.join(', ')}; allowed: label, hint, fields, control, default, validate`);
      if (!vt.fields && !vt.control) throw new TypeError(`valueTypes.${name} needs fields (a struct of value specs) or control (a custom control's name)`);
      if (vt.validate !== undefined && typeof vt.validate !== 'function') throw new TypeError(`valueTypes.${name}: validate must be a function`);
      const entry = { name, label: typeof vt.label === 'string' ? vt.label : name, ...(typeof vt.hint === 'string' ? { hint: vt.hint } : {}), ...(vt.control ? { control: String(vt.control) } : {}), ...(vt.validate ? { validate: vt.validate } : {}) };
      if (vt.fields) {
        const { specs } = this.walkSchema(vt.fields, '', { allowFns: false });
        entry.fields = specs;
        entry.default = Object.fromEntries(specs.map((s) => [s.key, cloneJson(s.default)]));
        if (specs.some((s) => s.path.includes('.'))) throw new TypeError(`valueTypes.${name}: fields are flat (use a nested custom type for structure)`);
      } else {
        try {
          entry.default = cloneJson(vt.default ?? null);
        } catch {
          throw new TypeError(`valueTypes.${name}: default must be plain JSON data`);
        }
      }
      out[name] = entry;
    }
    return out;
  }

  checkTypes(types) {
    if (!isPlainObject(types)) throw new TypeError('defineEditor({ types }) must be an object of { typeName: { label?, props?, transform?, ... } }');
    const out = {};
    for (const [type, t] of Object.entries(types)) {
      if (!isPlainObject(t)) throw new TypeError(`types.${type} must be an object`);
      const allowed = ['label', 'hint', 'color', 'icon', 'props', 'transform', 'create', 'remove', 'duplicate', 'save', 'sinks', 'palette', 'shape', 'show', 'ship', 'when', 'menu', 'items'];
      const unknown = Object.keys(t).filter((k) => !allowed.includes(k));
      if (unknown.length) throw new TypeError(`types.${type}: unknown field(s) ${unknown.join(', ')}; allowed: ${allowed.join(', ')}`);
      for (const fn of ['create', 'remove', 'duplicate']) if (t[fn] !== undefined && t[fn] !== false && typeof t[fn] !== 'function') throw new TypeError(`types.${type}.${fn} must be a function, or false (this type never can)`);
      if (t.shape !== undefined && !['box', 'circle'].includes(t.shape)) throw new TypeError(`types.${type}.shape must be 'box' or 'circle'`);
      if (t.color !== undefined && !(typeof t.color === 'string' && COLOR_RE.test(t.color))) throw new TypeError(`types.${type}.color must be like #33aaff`);
      const props = t.props === undefined ? [] : this.walkSchema(t.props, '', { allowFns: false }).specs;
      for (const p of props) if (RESERVED_PROPS.includes(p.path.split('.')[0])) throw new TypeError(`types.${type}: prop '${p.path}' clashes with an entity field (${RESERVED_PROPS.join(', ')})`);
      out[type] = {
        type,
        label: typeof t.label === 'string' ? t.label : humanize(type),
        ...(typeof t.hint === 'string' ? { hint: t.hint } : {}),
        ...(t.color ? { color: t.color.toLowerCase() } : {}),
        ...(typeof t.icon === 'string' ? { icon: t.icon.slice(0, 4) } : {}),
        props,
        transform: checkTransform(t.transform, type),
        create: t.create ?? null,
        remove: t.remove ?? null,
        duplicate: t.duplicate ?? null,
        shape: t.shape ?? 'box',
        ...(typeof t.save === 'string' ? { save: t.save } : {}),
        ...(t.sinks !== undefined ? { sinks: checkSinks(t.sinks, `types.${type}`) } : {}),
        palette: t.palette !== false,
        ...placementKeys(t, `types.${type}`),
        ...(t.menu !== undefined ? { menu: checkName(t.menu, `types.${type}.menu`) } : {}),
        ...(t.items !== undefined ? { items: this.checkItems(t.items, type, props) } : {}),
      };
    }
    return out;
  }

  /**
   * A type's object menu rows, checked: each is an action ({ id, label, apply, ... }) or one of the type's props to set
   * right there ({ prop, label? }). Throws a TypeError naming `types.<type>.items[i]`. More actions than a menu shows
   * are kept (the menu folds the rest) and logged once.
   */
  checkItems(items, type, props) {
    const at = `types.${type}.items`;
    if (!Array.isArray(items)) throw new TypeError(`${at} must be an array of { id, label, apply(id, params), ... } and { prop } rows`);
    const ids = new Set();
    const out = items.map((it, i) => {
      const where = `${at}[${i}]`;
      if (!isPlainObject(it)) throw new TypeError(`${where} must be an object: an action { id, label, apply(id, params) } or a value row { prop }`);
      if (Object.hasOwn(it, 'prop')) {
        const unknown = Object.keys(it).filter((k) => k !== 'prop' && k !== 'label');
        if (unknown.length) throw new TypeError(`${where}: a value row takes prop and label only (got ${unknown.join(', ')})`);
        if (typeof it.prop !== 'string' || !props.some((s) => s.path === it.prop)) throw new TypeError(`${where}: prop must name a prop of this type${props.length ? ` (${props.map((s) => s.path).join(', ')})` : ' (it declares none)'}, got ${JSON.stringify(it.prop)}`);
        if (it.label !== undefined && typeof it.label !== 'string') throw new TypeError(`${where}: label must be a string`);
        return { prop: it.prop, ...(it.label ? { label: it.label } : {}) };
      }
      const unknown = Object.keys(it).filter((k) => !ITEM_KEYS.includes(k));
      if (unknown.length) throw new TypeError(`${where}: unknown field(s) ${unknown.join(', ')}; allowed: ${ITEM_KEYS.join(', ')}, or { prop, label? } for a value row`);
      if (typeof it.id !== 'string' || !/^[A-Za-z][\w-]*$/.test(it.id)) throw new TypeError(`${where}: id must start with a letter and hold letters, digits, - and _ (got ${JSON.stringify(it.id)})`);
      if (ids.has(it.id)) throw new TypeError(`${where}: id '${it.id}' is used twice in this type`);
      ids.add(it.id);
      if (typeof it.label !== 'string' || !it.label.trim()) throw new TypeError(`${where}: label must be a verb the owner would say ("Ripen", "Open")`);
      if (typeof it.apply !== 'function') throw new TypeError(`${where}: apply must be a function (id, params)`);
      for (const k of ['hint', 'group']) if (it[k] !== undefined && typeof it[k] !== 'string') throw new TypeError(`${where}: ${k} must be a string`);
      for (const k of ['danger', 'whilePaused']) if (it[k] !== undefined && typeof it[k] !== 'boolean') throw new TypeError(`${where}: ${k} must be true or false`);
      if (it.params !== undefined && !(isPlainObject(it.params) && Object.values(it.params).every((v) => typeof v === 'string'))) throw new TypeError(`${where}: params must be an object { name: "what to type" }`);
      if (it.legal !== undefined && typeof it.legal !== 'function') throw new TypeError(`${where}: legal must be a function (id) returning true, false or the reason`);
      return {
        id: it.id,
        label: it.label,
        ...(it.hint ? { hint: it.hint } : {}),
        ...(it.group ? { group: it.group } : {}),
        ...(it.danger ? { danger: true } : {}),
        ...(it.params ? { params: { ...it.params } } : {}),
        ...(it.whilePaused === false ? { whilePaused: false } : {}),
        ...(it.legal ? { legal: it.legal } : {}),
        apply: it.apply,
      };
    });
    if (ids.size > ITEM_ACTIONS_SHOWN) {
      const msg = `[playtest] ${at}: ${ids.size} actions; the menu shows six and folds the rest`;
      if (!this.itemWarnings.has(msg)) {
        this.itemWarnings.add(msg);
        this.log(msg);
      }
    }
    return out;
  }

  // --- entities ----------------------------------------------------------------------------------

  rawList() {
    const p = this.merged.entities;
    if (!p) return [];
    let list;
    try {
      list = p.list();
    } catch (err) {
      this.log(`[playtest] editor entities.list() threw: ${errorMessage(err)}`);
      return [];
    }
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const e of list.slice(0, EDITOR_LIMITS.entities)) {
      if (!isPlainObject(e) || (typeof e.id !== 'string' && !num(e.id)) || typeof e.type !== 'string' || !num(e.x) || !num(e.y)) continue;
      out.push({
        id: String(e.id),
        raw: e.id,
        type: e.type,
        label: typeof e.label === 'string' ? e.label : undefined,
        x: e.x,
        y: e.y,
        w: num(e.w) ? Math.abs(e.w) : 0,
        h: num(e.h) ? Math.abs(e.h) : 0,
        rotation: num(e.rotation) ? e.rotation : 0,
        ...(e.locked ? { locked: true } : {}),
      });
    }
    return out;
  }

  entities() {
    return this.rawList().map(({ raw, ...e }) => ({ ...e, label: e.label ?? `${this.merged.types[e.type]?.label ?? e.type} ${e.id}` }));
  }

  findEntity(id) {
    const key = String(id);
    return this.rawList().find((e) => e.id === key) ?? null;
  }

  /** One entity with its props as { path: value } (the type's prop specs fill what get() leaves out). */
  entity(id) {
    const found = this.findEntity(id);
    if (!found) return null;
    const { raw, ...e } = found;
    const t = this.merged.types[e.type];
    const props = {};
    if (t?.props.length) {
      let got = {};
      if (this.merged.entities.get) {
        try {
          got = this.merged.entities.get(raw) ?? {};
        } catch (err) {
          return { ...e, label: e.label ?? `${t.label} ${e.id}`, props, error: `entities.get threw: ${errorMessage(err)}` };
        }
      }
      for (const s of t.props) {
        const v = getPath(got, s.path);
        props[s.path] = cloneJson(v === undefined ? s.default : v);
      }
    }
    return { ...e, label: e.label ?? `${t?.label ?? e.type} ${e.id}`, props };
  }

  /**
   * Change an entity: transform keys (x, y, w, h, rotation) and props ({ path: value }). The game's
   * entities.set(id, patch) gets the transform keys and the props as a nested object.
   */
  setEntity(id, patch) {
    const e = this.findEntity(id);
    if (!e) return refuse(`no entity '${id}'`);
    if (!isPlainObject(patch)) return refuse('setEntity(id, patch) needs { x?, y?, w?, h?, rotation?, props? }');
    const p = this.merged.entities;
    if (!p.set) return refuse('this game declares no entities.set(id, patch): its entities are read-only');
    const t = this.merged.types[e.type];
    const out = {};
    for (const k of TRANSFORM_KEYS) {
      if (patch[k] === undefined) continue;
      if (!num(patch[k])) return refuse(`${k} must be a finite number`);
      out[k] = k === 'w' || k === 'h' ? Math.min(t?.transform.maxSize ?? Infinity, Math.max(t?.transform.minSize ?? 0, Math.abs(patch[k]))) : patch[k];
    }
    const rr = t?.transform.rotateRange;
    if (rr && out.rotation !== undefined) out.rotation = clamp(out.rotation, (rr[0] * Math.PI) / 180, (rr[1] * Math.PI) / 180);
    const b = t?.transform.bounds;
    if (b && out.x !== undefined) out.x = clamp(out.x, b.x0, b.x1);
    if (b && out.y !== undefined) out.y = clamp(out.y, b.y0, b.y1);
    if (patch.props !== undefined) {
      if (!isPlainObject(patch.props)) return refuse('props must be { path: value }');
      for (const [path, raw] of Object.entries(patch.props)) {
        const spec = t?.props.find((s) => s.path === path);
        if (!spec) return refuse(`type '${e.type}' has no prop '${path}'${t?.props.length ? `; props: ${t.props.map((s) => s.path).join(', ')}` : ''}`);
        if (spec.readOnly) return refuse(`prop '${path}' is read-only`);
        const got = this.coerce(spec, raw);
        if (got.error) return refuse(got.error);
        setPath(out, path, got.value);
      }
    }
    try {
      p.set(e.raw, out);
    } catch (err) {
      return refuse(`entities.set threw: ${errorMessage(err)}`);
    }
    const after = this.after();
    return { ok: true, entity: this.entity(e.id), ...after };
  }

  /** Make a new entity of `type` at a world point; returns its id. */
  create(type, at) {
    const t = this.merged.types[type];
    const fn = t?.create === false ? null : t?.create ? (pt) => t.create(pt) : this.merged.entities?.create ? (pt) => this.merged.entities.create(type, pt) : null;
    if (!fn) return refuse(t?.create === false ? `type '${type}' cannot be created (types.${type}.create is false)` : `type '${type}' cannot be created (no types.${type}.create or entities.create)`);
    const pt = isPlainObject(at) && num(at.x) && num(at.y) ? { x: at.x, y: at.y } : { x: 0, y: 0 };
    let id;
    try {
      id = fn(pt);
    } catch (err) {
      return refuse(`create threw: ${errorMessage(err)}`);
    }
    if (id === undefined || id === null) return refuse('create must return the new entity id');
    const after = this.after();
    return { ok: true, id: String(id), entity: this.entity(id), ...after };
  }

  remove(id) {
    const e = this.findEntity(id);
    if (!e) return refuse(`no entity '${id}'`);
    const t = this.merged.types[e.type];
    const fn = t?.remove === false ? null : t?.remove ?? this.merged.entities?.remove;
    if (!fn) return refuse(t?.remove === false ? `type '${e.type}' cannot be removed (types.${e.type}.remove is false)` : `type '${e.type}' cannot be removed (no types.${e.type}.remove or entities.remove)`);
    const record = this.entity(e.id);
    try {
      if (t?.remove) t.remove(e.raw);
      else this.merged.entities.remove(e.raw);
    } catch (err) {
      return refuse(`remove threw: ${errorMessage(err)}`);
    }
    const after = this.after();
    return { ok: true, record, ...after };
  }

  duplicate(id) {
    const e = this.findEntity(id);
    if (!e) return refuse(`no entity '${id}'`);
    const t = this.merged.types[e.type];
    if (t?.duplicate === false) return refuse(`type '${e.type}' cannot be duplicated (types.${e.type}.duplicate is false)`);
    const fn = t?.duplicate ?? this.merged.entities?.duplicate;
    if (fn) {
      let nid;
      try {
        nid = t?.duplicate ? t.duplicate(e.raw) : this.merged.entities.duplicate(e.raw);
      } catch (err) {
        return refuse(`duplicate threw: ${errorMessage(err)}`);
      }
      if (nid === undefined || nid === null) return refuse('duplicate must return the new entity id');
      const after = this.after();
      return { ok: true, id: String(nid), entity: this.entity(nid), ...after };
    }
    // No duplicate hook: create one of the same type beside it and copy the record over.
    const record = this.entity(e.id);
    const off = Math.max(e.w, e.h, 1) * 0.25;
    return this.recreate({ ...record, x: record.x + off, y: record.y + off });
  }

  /** Create an entity from a record (undo of a remove, or a duplicate without a hook). */
  recreate(record) {
    if (!isPlainObject(record) || typeof record.type !== 'string') return refuse('recreate(record) needs an entity record');
    // one refresh once the entity is whole, not one on the half-made entity and another after its values
    return this.batch(() => this.recreateNow(record));
  }

  recreateNow(record) {
    const made = this.create(record.type, { x: record.x, y: record.y });
    if (!made.ok) return made;
    const patch = {};
    for (const k of ['w', 'h', 'rotation']) if (num(record[k]) && (k === 'rotation' || record[k] > 0)) patch[k] = record[k];
    const t = this.merged.types[record.type];
    const props = isPlainObject(record.props) ? Object.fromEntries(Object.entries(record.props).filter(([path]) => !t?.props.find((s) => s.path === path)?.readOnly)) : {};
    if (Object.keys(props).length) patch.props = props;
    if (this.merged.entities?.set && Object.keys(patch).length) {
      const r = this.setEntity(made.id, patch);
      if (!r.ok) return { ...made, warning: r.error };
      return { ok: true, id: made.id, entity: r.entity };
    }
    return made;
  }

  // --- the view: gameplay plane <-> screen ------------------------------------------------------

  canvas() {
    const v = this.merged.view;
    const doc = globalThis.document;
    let c = v?.canvas;
    try {
      if (typeof c === 'function') c = c();
      if (typeof c === 'string') c = doc?.querySelector(c);
    } catch {
      c = null;
    }
    if (c && typeof c.getBoundingClientRect === 'function') return c;
    const all = [...(doc?.querySelectorAll?.('canvas') ?? [])];
    let best = null;
    let area = -1;
    for (const el of all) {
      const r = el.getBoundingClientRect();
      if (r.width * r.height > area) {
        area = r.width * r.height;
        best = el;
      }
    }
    return best;
  }

  rect() {
    const c = this.canvas();
    if (c) return c.getBoundingClientRect();
    const w = globalThis.innerWidth ?? 0;
    const h = globalThis.innerHeight ?? 0;
    return { left: 0, top: 0, width: w, height: h };
  }

  /** World point → viewport pixels of the game page, or null (no view, or behind the camera). */
  toScreen(p) {
    const v = this.merged.view;
    if (!v || !isPlainObject(p) || !num(p.x) || !num(p.y)) return null;
    try {
      if (v.kind === 'custom') return finitePoint(v.toScreen({ x: p.x, y: p.y }));
      const r = this.rect();
      if (v.kind === '2d') {
        const f = fit2d(v, r);
        return { x: f.ox + (p.x - f.x0) * f.sx, y: f.oy + (v.yUp ? f.y0 + f.h - p.y : p.y - f.y0) * f.sy };
      }
      const cam = v.camera();
      const m = viewProjection(cam);
      if (!m) return null;
      const P = planePoint(v, p);
      const clip = apply4(m, [P[0], P[1], P[2], 1]);
      if (clip[3] <= 1e-9) return null;
      return { x: r.left + ((clip[0] / clip[3] + 1) / 2) * r.width, y: r.top + ((1 - clip[1] / clip[3]) / 2) * r.height };
    } catch {
      return null;
    }
  }

  /** Viewport pixels of the game page → world point on the gameplay plane, or null. */
  toWorld(s) {
    const v = this.merged.view;
    if (!v || !isPlainObject(s) || !num(s.x) || !num(s.y)) return null;
    try {
      if (v.kind === 'custom') return finitePoint(v.toWorld({ x: s.x, y: s.y }));
      const r = this.rect();
      if (!r.width || !r.height) return null;
      if (v.kind === '2d') {
        const f = fit2d(v, r);
        const wx = f.x0 + (s.x - f.ox) / f.sx;
        const sy = (s.y - f.oy) / f.sy;
        return { x: wx, y: v.yUp ? f.y0 + f.h - sy : f.y0 + sy };
      }
      const m = viewProjection(v.camera());
      const inv = m && invert4(m);
      if (!inv) return null;
      const nx = ((s.x - r.left) / r.width) * 2 - 1;
      const ny = 1 - ((s.y - r.top) / r.height) * 2;
      // Two points on the pick ray, both inside the depth range of either NDC convention.
      const a = unproject(inv, nx, ny, 0.2);
      const b = unproject(inv, nx, ny, 0.8);
      if (!a || !b) return null;
      const { origin, ax, ay } = planeBasis(v);
      const n = cross(ax, ay);
      const dir = sub(b, a);
      const denom = dot(n, dir);
      if (Math.abs(denom) < 1e-12) return null;
      const t = dot(n, sub(origin, a)) / denom;
      const hit = add(a, scale3(dir, t));
      const d = sub(hit, origin);
      // Solve d = u*ax + w*ay (axes need not be unit or orthogonal).
      const aa = dot(ax, ax);
      const ab = dot(ax, ay);
      const bb = dot(ay, ay);
      const det = aa * bb - ab * ab;
      if (Math.abs(det) < 1e-12) return null;
      const da = dot(d, ax);
      const db = dot(d, ay);
      const behind = apply4(m, [hit[0], hit[1], hit[2], 1]);
      if (behind[3] <= 1e-9) return null;
      return { x: (da * bb - db * ab) / det, y: (db * aa - da * ab) / det };
    } catch {
      return null;
    }
  }

  /** Every entity's box on screen in one pass (the window's overlay draws them each frame). */
  outlines() {
    const out = [];
    for (const e of this.rawList()) {
      const o = this.boxOnScreen(e);
      if (o) out.push({ ...o, type: e.type, ...(e.label ? { label: e.label } : {}), ...(e.locked ? { locked: true } : {}) });
    }
    return out;
  }

  boxOnScreen(e) {
    const c = Math.cos(e.rotation);
    const s = Math.sin(e.rotation);
    const hw = e.w / 2;
    const hh = e.h / 2;
    const world = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([lx, ly]) => ({ x: e.x + lx * c - ly * s, y: e.y + lx * s + ly * c }));
    const corners = world.map((p) => this.toScreen(p));
    const center = this.toScreen({ x: e.x, y: e.y });
    if (!center || corners.some((p) => !p)) return null;
    const out = { id: e.id, corners, center, world: { x: e.x, y: e.y, w: e.w, h: e.h, rotation: e.rotation } };
    if (this.merged.types[e.type]?.shape === 'circle') {
      const ring = [];
      for (let i = 0; i < 32; i += 1) {
        const a = (i / 32) * Math.PI * 2;
        const lx = Math.cos(a) * hw;
        const ly = Math.sin(a) * hh;
        const pt = this.toScreen({ x: e.x + lx * c - ly * s, y: e.y + lx * s + ly * c });
        if (!pt) return out;
        ring.push(pt);
      }
      out.ring = ring;
    }
    return out;
  }

  /** The four corners (screen) and centre of an entity's box, for the window's overlay. */
  outline(id) {
    const e = this.findEntity(id);
    if (!e) return null;
    return this.boxOnScreen(e);
  }

  /**
   * The topmost entity at a screen point: the game's entities.pick(world) when declared, else the
   * last listed entity whose rotated box holds the point (thin boxes get `tolerancePx` of slack).
   * Only a click asks for all hits. Pointer movement can still stop at the top one.
   */
  pick(screen, opts = {}) {
    const w = this.toWorld(screen);
    if (!w) return opts.all ? { id: null, ids: [] } : { id: null };
    const p = this.merged.entities;
    const tolPx = num(opts.tolerancePx) ? opts.tolerancePx : 4;
    const side = this.toWorld({ x: screen.x + tolPx, y: screen.y });
    const tol = side ? Math.hypot(side.x - w.x, side.y - w.y) : 0;
    if (p?.pick) {
      try {
        const hit = p.pick({ x: w.x, y: w.y }, { tolerance: tol, all: Boolean(opts.all) });
        const ids = [...new Set((Array.isArray(hit) ? hit : [hit]).filter((v) => typeof v === 'string' || num(v)).map(String))];
        return { id: ids[0] ?? null, world: w, ...(opts.all ? { ids } : {}) };
      } catch (err) {
        return refuse(`entities.pick threw: ${errorMessage(err)}`);
      }
    }
    const list = this.rawList();
    const ids = [];
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const e = list[i];
      const dx = w.x - e.x;
      const dy = w.y - e.y;
      const c = Math.cos(-e.rotation);
      const s = Math.sin(-e.rotation);
      const lx = dx * c - dy * s;
      const ly = dx * s + dy * c;
      const rx = e.w / 2 + tol;
      const ry = e.h / 2 + tol;
      const hit = this.merged.types[e.type]?.shape === 'circle' ? (lx / rx) ** 2 + (ly / ry) ** 2 <= 1 : Math.abs(lx) <= rx && Math.abs(ly) <= ry;
      if (hit) {
        if (!opts.all) return { id: e.id, world: w };
        ids.push(e.id);
      }
    }
    return { id: ids[0] ?? null, world: w, ...(opts.all ? { ids } : {}) };
  }

  // --- readouts, controls, saves, handlers -------------------------------------------------------

  readouts() {
    const out = {};
    for (const [name, r] of Object.entries(this.merged.readouts)) {
      try {
        const v = r.get();
        out[name] = num(v) || typeof v === 'string' || typeof v === 'boolean' || v === null ? v : cloneJson(v);
      } catch (err) {
        out[name] = { error: errorMessage(err) };
      }
    }
    return out;
  }

  /**
   * Draw a game-made control into a window element. `ctx` comes from the window: { value, set(v),
   * spec, theme }. The game's render(el, ctx) may return a cleanup function or { update(value),
   * destroy() }; this always returns { update(value), destroy() }.
   */
  renderControl(name, el, ctx = {}) {
    const c = Object.hasOwn(this.merged.controls, name) ? this.merged.controls[name] : null;
    if (!c) return refuse(`unknown control '${name}'. Controls: ${Object.keys(this.merged.controls).join(', ') || 'none'}`);
    const doc = el?.ownerDocument ?? globalThis.document;
    const h = (tag, attrs, ...children) => {
      const node = doc.createElement(tag);
      for (const [k, v] of Object.entries(attrs ?? {})) {
        if (k === 'style' && isPlainObject(v)) Object.assign(node.style, v);
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
        else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? '' : String(v));
      }
      for (const ch of children.flat()) if (ch !== undefined && ch !== null && ch !== false) node.append(typeof ch === 'string' || typeof ch === 'number' ? doc.createTextNode(String(ch)) : ch);
      return node;
    };
    let handle;
    try {
      handle = c.render(el, { ...ctx, document: doc, h });
    } catch (err) {
      return refuse(`control '${name}' threw while drawing: ${errorMessage(err)}`);
    }
    const update = isPlainObject(handle) && typeof handle.update === 'function' ? handle.update.bind(handle) : null;
    const destroy = typeof handle === 'function' ? handle : isPlainObject(handle) && typeof handle.destroy === 'function' ? handle.destroy.bind(handle) : null;
    return {
      ok: true,
      canUpdate: Boolean(update),
      update: (value) => {
        if (!update) return false;
        try {
          update(value);
          return true;
        } catch {
          return false;
        }
      },
      destroy: () => {
        try {
          destroy?.();
        } catch {
          // the window is removing the element anyway
        }
      },
    };
  }

  saveData(id) {
    const s = Object.hasOwn(this.merged.saves, id) ? this.merged.saves[id] : null;
    if (!s) return refuse(`unknown save target '${id}'. Saves: ${Object.keys(this.merged.saves).join(', ') || 'none'}`);
    let data;
    try {
      data = cloneJson(s.data());
    } catch (err) {
      return refuse(`save '${id}': data() failed: ${errorMessage(err)}`);
    }
    const size = JSON.stringify(data ?? null).length;
    if (size > EDITOR_LIMITS.saveBytes) return refuse(`save '${id}': ${size} bytes is over the ${EDITOR_LIMITS.saveBytes}-byte limit`);
    return { ok: true, data, sinks: cloneJson(s.sinks ?? this.merged.sinks ?? [{ to: 'agent' }]) };
  }

  /** An event sink: hand the payload to the game's handler, then emit editor_commit. */
  handle(name, payload) {
    const fn = Object.hasOwn(this.merged.handlers, name) ? this.merged.handlers[name] : null;
    if (!fn) return refuse(`no handler '${name}' (defineEditor({ handlers: { ${name}(payload) {} } }))`);
    try {
      fn(cloneJson(payload));
    } catch (err) {
      return refuse(`handler '${name}' threw: ${errorMessage(err)}`);
    }
    try {
      this.host.emit?.('editor_commit', { handler: name });
    } catch {
      // events are best effort here
    }
    return { ok: true };
  }

  hostActionIds() {
    try {
      return new Set((this.host.actions?.() ?? []).map((a) => a.id));
    } catch {
      return new Set();
    }
  }

  /** Run an action declared with defineEditor({ actions }) (the window's buttons; definePlaytest actions go through act()). */
  act(id, params = {}) {
    const a = typeof id === 'string' && Object.hasOwn(this.merged.actions, id) ? this.merged.actions[id] : null;
    if (!a) return refuse(`unknown editor action '${id}'. Editor actions: ${Object.keys(this.merged.actions).join(', ') || 'none'}`);
    if (params !== undefined && params !== null && !isPlainObject(params)) return refuse(`action '${id}': params must be an object`);
    try {
      if (a.legal && !a.legal()) return refuse(`action '${id}' is not possible right now`);
      a.apply(params ?? {});
    } catch (err) {
      return refuse(`action '${id}' threw: ${errorMessage(err)}`);
    }
    // an action changed the game outside play: counted like an edit (an input recording ends at it)
    this.valueRev += 1;
    return { ok: true };
  }

  /** Is this action (a defineEditor or a definePlaytest one) possible right now? A throw or an unknown id is false. */
  actionLegal(id) {
    return this.actionsLegal([id])[id] === true;
  }

  /**
   * { id: possible right now } for these actions (defineEditor or definePlaytest ones). The playtest
   * actions are listed once for the whole call, and only when an id is not an editor action.
   */
  actionsLegal(ids) {
    const out = {};
    let listed = null;
    for (const id of Array.isArray(ids) ? ids : []) {
      if (typeof id !== 'string') continue;
      try {
        if (Object.hasOwn(this.merged.actions, id)) {
          const a = this.merged.actions[id];
          out[id] = a.legal ? Boolean(a.legal()) : true;
        } else {
          listed ??= this.host.actions?.() ?? [];
          out[id] = Boolean(listed.find((x) => x.id === id)?.legal);
        }
      } catch {
        out[id] = false;
      }
    }
    return out;
  }

  // --- object menu items -------------------------------------------------------------------------

  /** An action item of an entity's type by id, or null (value rows are not actions). */
  findItem(type, item) {
    return this.merged.types[type]?.items?.find((it) => it.apply && it.id === item) ?? null;
  }

  /** Is an action item possible for this entity right now? true, or the reason. A throw counts as no, logged once per message. */
  itemLegal(type, it, raw) {
    if (!it.legal) return true;
    let v;
    try {
      v = it.legal(raw);
    } catch (err) {
      const msg = `[playtest] types.${type}.items '${it.id}': legal() threw: ${errorMessage(err)}`;
      if (!this.itemWarnings.has(msg)) {
        this.itemWarnings.add(msg);
        this.log(msg);
      }
      return NOT_POSSIBLE;
    }
    if (typeof v === 'string') return v.trim() || NOT_POSSIBLE;
    return v ? true : NOT_POSSIBLE;
  }

  /** { item id: true, or why not } for an entity's action items; null when there is no such entity. */
  itemsLegal(id) {
    const e = this.findEntity(id);
    if (!e) return null;
    const out = {};
    for (const it of this.merged.types[e.type]?.items ?? []) if (it.apply) out[it.id] = this.itemLegal(e.type, it, e.raw);
    return out;
  }

  /**
   * Run an action item of an entity's type on it: legal(), then apply() with one refresh and one paint while paused.
   * Reports the entity as it was and as it is (null when the item removed it), and the entities that came and went
   * with it. Emits `editor_item`.
   */
  runItem(id, item, params = {}) {
    const e = this.findEntity(id);
    if (!e) return refuse(`no entity '${id}'`);
    const it = typeof item === 'string' ? this.findItem(e.type, item) : null;
    if (!it) {
      const ids = (this.merged.types[e.type]?.items ?? []).filter((x) => x.apply).map((x) => x.id);
      return refuse(`type '${e.type}' has no item '${item}'${ids.length ? `; items: ${ids.join(', ')}` : ''}`);
    }
    if (params !== undefined && params !== null && !isPlainObject(params)) return refuse(`item '${it.id}': params must be an object`);
    const before = this.entity(e.id);
    const listed = this.entities();
    const why = this.itemLegal(e.type, it, e.raw);
    if (why !== true) return refuse(why);
    let threw = null;
    const after = this.batch(() => {
      try {
        it.apply(e.raw, params ?? {});
      } catch (err) {
        threw = errorMessage(err);
      }
      // what it changed before it threw still shows
      return this.after();
    });
    if (threw !== null) return refuse(`item '${it.id}' threw: ${threw}`);
    const now = this.entities();
    const had = new Set(listed.map((x) => x.id));
    const has = new Set(now.map((x) => x.id));
    const result = {
      ok: true,
      item: it.id,
      before,
      entity: this.entity(e.id),
      added: now.filter((x) => !had.has(x.id)).map((x) => this.entity(x.id)).filter(Boolean),
      removed: listed.filter((x) => x.id !== e.id && !has.has(x.id)),
      whilePaused: it.whilePaused !== false,
      ...after,
    };
    try {
      this.host.emit?.('editor_item', { type: e.type, id: e.id, item: it.id, params: cloneJson(params ?? {}) });
    } catch {
      // events are best effort here
    }
    return result;
  }

  // --- describe ----------------------------------------------------------------------------------

  /** Everything the window needs to build its panels, as plain JSON. */
  describe() {
    const m = this.merged;
    const p = m.entities;
    const listed = this.listings();
    const shippedPanels = new Set(Object.entries(m.panels).filter(([, panel]) => panel.ship).map(([id]) => id));
    const shippedByPanel = (id) => (listed.get(id) ?? []).some((pid) => shippedPanels.has(pid));
    let actions = [];
    try {
      actions = this.host.actions?.() ?? [];
    } catch {
      actions = [];
    }
    for (const [id, a] of Object.entries(m.actions)) {
      let legal = true;
      try {
        legal = a.legal ? Boolean(a.legal()) : true;
      } catch {
        legal = false;
      }
      actions.push({ id, ...(a.params ? { params: cloneJson(a.params) } : {}), legal, ...(a.label ? { label: a.label } : {}), ...(a.group ? { group: a.group } : {}), ...(a.hint ? { hint: a.hint } : {}), editor: true, ...this.placement(a.show, a.ship, [a.when]) });
    }
    return {
      version: EDITOR_VERSION,
      rev: this.rev,
      knobSets: [...this.sets.values()].map((set) => ({
        name: set.name,
        label: set.label,
        ...(set.hint ? { hint: set.hint } : {}),
        ...(set.source ? { source: set.source } : {}),
        groups: cloneJson(set.groups),
        knobs: set.specs.map((s) => {
          const id = `${set.name}.${s.path}`;
          return this.describeSpec(s, { id, value: cloneJson(s.value), base: cloneJson(s.base), sinks: cloneJson(this.knobSinks(set, s)), ...(!s.source && set.source ? { source: set.source } : {}), whilePaused: this.knobWhilePaused(set, s), ...(s.onChange ? { onChange: true } : {}), ...this.knobPlacement(set, s, shippedByPanel(id)), listedIn: [...(listed.get(id) ?? [])] });
        }),
      })),
      entities: p ? { list: true, get: Boolean(p.get), set: Boolean(p.set), create: Boolean(p.create), remove: Boolean(p.remove), duplicate: Boolean(p.duplicate), pick: Boolean(p.pick) } : null,
      refresh: Boolean(m.refresh),
      declarations: [...this.decls.keys()],
      surfaces: this.surfaces(),
      production: this.production,
      theme: m.theme ? { ...m.theme } : null,
      launcher: m.launcher ? { ...m.launcher } : null,
      devKeys: m.devKeys !== false,
      storageKey: m.storageKey,
      tweaksAt: m.tweaksAt,
      safeArea: m.safeArea ? { ...m.safeArea } : null,
      objectMenu: m.objectMenu,
      ...(m.camera ? { camera: { lookAround: Boolean(m.camera.lookAround), orbit: m.camera.orbit, ...(m.camera.fly ? { fly: true } : {}), player: [...m.camera.player] } } : {}),
      types: Object.values(m.types).map((t) => ({
        type: t.type,
        label: t.label,
        ...(t.hint ? { hint: t.hint } : {}),
        ...(t.color ? { color: t.color } : {}),
        ...(t.icon ? { icon: t.icon } : {}),
        props: t.props.map((s) => this.describeSpec(s)),
        transform: { ...t.transform },
        create: t.create !== false && Boolean(t.create || p?.create),
        remove: t.remove !== false && Boolean(t.remove || p?.remove),
        duplicate: t.duplicate !== false && t.create !== false && Boolean(t.duplicate || p?.duplicate || ((t.create || p?.create) && p?.set)),
        palette: t.palette && t.create !== false && Boolean(t.create || p?.create),
        shape: t.shape,
        ...(t.save ? { save: t.save } : {}),
        sinks: cloneJson(t.sinks ?? (t.save && m.saves[t.save] ? m.saves[t.save].sinks : null) ?? m.sinks ?? [{ to: 'agent' }]),
        ...(t.menu ? { menu: t.menu } : {}),
        ...(t.items?.length ? { items: t.items.map(({ apply, legal, ...it }) => (it.params ? { ...it, params: { ...it.params } } : it)) } : {}),
        ...this.placement(t.show, t.ship, [t.when]),
      })),
      view: m.view ? { kind: m.view.kind, ...(m.view.kind === '3d-plane' ? { plane: m.view.plane } : {}), ...(m.view.kind === '2d' ? { world: { ...m.view.world }, yUp: Boolean(m.view.yUp) } : {}) } : null,
      readouts: Object.entries(m.readouts).map(([name, r]) => ({ name, label: r.label, ...(r.unit ? { unit: r.unit } : {}), ...(r.graph ? { graph: true } : {}), ...(num(r.min) ? { min: r.min } : {}), ...(num(r.max) ? { max: r.max } : {}), ...(r.hint ? { hint: r.hint } : {}), ...this.placement(r.show, r.ship, [r.when]) })),
      valueTypes: Object.values(m.valueTypes).map((vt) => ({ name: vt.name, label: vt.label, ...(vt.hint ? { hint: vt.hint } : {}), ...(vt.control ? { control: vt.control } : {}), ...(vt.fields ? { fields: vt.fields.map((s) => this.describeSpec(s)) } : {}), default: cloneJson(vt.default) })),
      controls: Object.entries(m.controls).map(([name, c]) => ({ name, ...(num(c.height) ? { height: c.height } : {}), ...(c.label ? { label: c.label } : {}) })),
      panels: Object.entries(m.panels).map(([id, panel]) => {
        const where = { ...this.placement(panel.show, panel.ship, [panel.when]), ...(panel.at ? { at: panel.at } : {}), ...(panel.open ? { open: { ...panel.open } } : {}), ...(panel.pause ? { pause: true } : {}), ...(panel.icon ? { icon: panel.icon } : {}), ...(panel.render ? { render: true } : {}), ...(panel.reset === false ? { reset: false } : {}) };
        try {
          const raw = typeof panel.source === 'function' ? panel.source() : panel.source;
          return { id, title: panel.title, source: typeof raw === 'string' ? raw : JSON.stringify(raw), ...where };
        } catch (err) {
          return { id, title: panel.title, source: '', error: errorMessage(err), ...where };
        }
      }),
      saves: Object.entries(m.saves).map(([id, s]) => ({ id, label: s.label, ...(s.hint ? { hint: s.hint } : {}), sinks: cloneJson(s.sinks ?? m.sinks ?? [{ to: 'agent' }]) })),
      handlers: Object.keys(m.handlers),
      sinks: cloneJson(m.sinks ?? [{ to: 'agent' }]),
      actions,
    };
  }

  // --- the window.__playtest.editor surface ------------------------------------------------------

  api() {
    return {
      version: EDITOR_VERSION,
      rev: () => this.rev,
      describe: () => this.describe(),
      // Exploration has no sink, history entry, or value revision. Releasing the
      // camera is always allowed, including when the game just resumed.
      lookAround: (pose) => {
        const camera = this.merged.camera;
        if (!camera?.lookAround) return { ok: false, error: 'No level camera' };
        if (pose !== null && !this.host.paused?.()) return { ok: false, error: 'Pause to explore the level' };
        if (pose !== null && (!isPlainObject(pose) || ![pose.x, pose.y, pose.zoom, pose.yaw, pose.pitch].every(num) ||
          (pose.lift !== undefined && (!camera.fly || !num(pose.lift))) ||
          pose.zoom <= 0 || (!camera.orbit && (pose.yaw || pose.pitch)))) return { ok: false, error: 'Invalid camera pose' };
        try {
          camera.lookAround(pose === null ? null : { x: pose.x, y: pose.y, zoom: pose.zoom, yaw: pose.yaw, pitch: pose.pitch, ...(camera.fly ? { lift: pose.lift ?? 0 } : {}) });
          const { error } = this.afterChange();
          return error ? { ok: false, error } : { ok: true };
        } catch (err) {
          return { ok: false, error: errorMessage(err) };
        }
      },
      knobs: () => this.knobs(),
      setKnob: (id, value) => this.setKnob(id, value),
      resetKnobs: (ids, to) => this.resetKnobs(ids, to),
      batch: (fn) => this.batch(fn),
      attachWindow: (present) => this.attachWindow(present),
      /** Is the game paused? (cheap: the window polls it; state() clones the whole game) */
      paused: () => Boolean(this.host.paused?.()),
      surfaces: () => this.surfaces(),
      valueRev: () => this.valueRev,
      checkWhen: () => this.checkWhen(),
      markCommitted: (ids) => this.markCommitted(ids),
      fileValues: (path) => this.fileValues(path),
      entities: () => this.entities(),
      entity: (id) => this.entity(id),
      setEntity: (id, patch) => this.setEntity(id, patch),
      create: (type, at) => this.create(type, at),
      remove: (id) => this.remove(id),
      duplicate: (id) => this.duplicate(id),
      recreate: (record) => this.recreate(record),
      pick: (screen, opts) => this.pick(screen, opts ?? {}),
      outline: (id) => this.outline(id),
      outlines: () => this.outlines(),
      toScreen: (p) => this.toScreen(p),
      toWorld: (s) => this.toWorld(s),
      readouts: () => this.readouts(),
      act: (id, params) => this.act(id, params ?? {}),
      /** Is this action possible right now? (cheap: the window polls it for its buttons; describe() builds every panel) */
      actionLegal: (id) => this.actionLegal(id),
      /** { id: possible right now } for several actions, with the playtest actions listed once. */
      actionsLegal: (ids) => this.actionsLegal(ids),
      /** For an entity's action items: true, or why not (cheap: the window polls it while a menu is open). */
      itemsLegal: (id) => this.itemsLegal(id),
      runItem: (id, item, params) => this.runItem(id, item, params ?? {}),
      renderControl: (name, el, ctx) => this.renderControl(name, el, ctx),
      saveData: (id) => this.saveData(id),
      handle: (name, payload) => this.handle(name, payload),
      defineKnobs: (schema, opts) => this.defineKnobs(schema, opts ?? {}),
      removeKnobs: (name) => this.removeKnobs(name ?? 'tuning'),
      defineEditor: (def) => this.define(def),
      removeEditor: (name) => this.removeEditor(name),
    };
  }
}

// --- declaration checks --------------------------------------------------------------------------

function humanize(key) {
  const s = String(key).replace(/[_-]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : String(key);
}

/** A knob's name from its key, without a last unit word the control shows beside the value ("lowerMs" with unit ms: "Lower"). */
function knobName(key, unit) {
  const words = humanize(key).split(' ');
  const plain = (s) => String(s ?? '').toLowerCase().replace(/²/g, '2').replace(/[^a-z0-9]/g, '');
  const shown = plain(unit);
  for (let k = 1; shown && k < words.length; k++) if (plain(words.slice(-k).join('')) === shown) return words.slice(0, -k).join(' ');
  return words.join(' ');
}

function getPath(obj, path) {
  let cur = obj;
  for (const k of path.split('.')) {
    if (!isPlainObject(cur) || !Object.hasOwn(cur, k)) return undefined;
    cur = cur[k];
  }
  return cur;
}

function setPath(obj, path, value) {
  const keys = path.split('.');
  let cur = obj;
  for (const k of keys.slice(0, -1)) {
    if (!isPlainObject(cur[k])) cur[k] = {};
    cur = cur[k];
  }
  cur[keys[keys.length - 1]] = value;
}

function checkView(v) {
  if (!isPlainObject(v)) throw new TypeError("defineEditor({ view }) must be { kind: '2d' | '3d-plane' | 'custom', ... }");
  if (v.kind === '2d') {
    const w = v.world;
    if (!isPlainObject(w) || !num(w.width) || !num(w.height) || w.width <= 0 || w.height <= 0) throw new TypeError("view '2d' needs world: { width, height } (the world units the canvas shows)");
    if (v.fit !== undefined && !['contain', 'stretch'].includes(v.fit)) throw new TypeError("view '2d': fit must be 'contain' (the world keeps its shape, centred: the default) or 'stretch' (the world fills the canvas box)");
    return { kind: '2d', world: { width: w.width, height: w.height, x: num(w.x) ? w.x : 0, y: num(w.y) ? w.y : 0 }, yUp: Boolean(v.yUp), fit: v.fit ?? 'contain', canvas: v.canvas ?? null };
  }
  if (v.kind === '3d-plane') {
    if (typeof v.camera !== 'function') throw new TypeError("view '3d-plane' needs camera: () => camera (anything with projectionMatrix.elements and matrixWorldInverse.elements, like a three.js camera)");
    const plane = v.plane ?? 'xz';
    if (!['xz', 'xy'].includes(plane)) throw new TypeError("view '3d-plane': plane must be 'xz' (ground) or 'xy' (wall)");
    const vec = (a, what) => {
      if (a === undefined) return undefined;
      if (!Array.isArray(a) || a.length !== 3 || !a.every(num)) throw new TypeError(`view '3d-plane': ${what} must be [x, y, z]`);
      return [...a];
    };
    const axes = v.axes === undefined ? undefined : { x: vec(v.axes.x, 'axes.x'), y: vec(v.axes.y, 'axes.y') };
    return { kind: '3d-plane', camera: v.camera, plane, offset: num(v.offset) ? v.offset : 0, origin: vec(v.origin, 'origin'), axes, canvas: v.canvas ?? null };
  }
  if (v.kind === 'custom') {
    if (typeof v.toScreen !== 'function' || typeof v.toWorld !== 'function') throw new TypeError("view 'custom' needs toScreen(world) and toWorld(screen), both in viewport pixels");
    return { kind: 'custom', toScreen: v.toScreen, toWorld: v.toWorld, canvas: v.canvas ?? null };
  }
  throw new TypeError(`view.kind must be '2d', '3d-plane' or 'custom' (got ${JSON.stringify(v.kind)})`);
}

function checkEntities(p) {
  if (!isPlainObject(p) || typeof p.list !== 'function') throw new TypeError('defineEditor({ entities }) needs list() returning [{ id, type, x, y, w, h, rotation? }] in world units');
  for (const fn of ['get', 'set', 'create', 'remove', 'duplicate', 'pick']) if (p[fn] !== undefined && typeof p[fn] !== 'function') throw new TypeError(`entities.${fn} must be a function`);
  const unknown = Object.keys(p).filter((k) => !['list', 'get', 'set', 'create', 'remove', 'duplicate', 'pick'].includes(k));
  if (unknown.length) throw new TypeError(`entities: unknown field(s) ${unknown.join(', ')}; allowed: list, get, set, create, remove, duplicate, pick`);
  return { ...p };
}

function checkTransform(t, type) {
  if (t === undefined || t === false) return { move: false, rotate: false, resize: false };
  if (t === true) return { move: true, rotate: true, resize: true };
  if (!isPlainObject(t)) throw new TypeError(`types.${type}.transform must be true or { move?, rotate?, resize?, snap?, rotateSnap?, minSize? }`);
  const axis = (v, what) => {
    if (v === undefined || v === false) return false;
    if (v === true || v === 'x' || v === 'y' || (what === 'resize' && v === 'uniform')) return v;
    throw new TypeError(`types.${type}.transform.${what} must be true, false, 'x' or 'y'${what === 'resize' ? " or 'uniform'" : ''}`);
  };
  const out = { move: axis(t.move, 'move'), rotate: Boolean(t.rotate), resize: axis(t.resize, 'resize') };
  for (const k of ['snap', 'rotateSnap', 'minSize', 'maxSize']) {
    if (t[k] === undefined) continue;
    if (!num(t[k]) || t[k] < 0) throw new TypeError(`types.${type}.transform.${k} must be a number of at least 0`);
    out[k] = t[k];
  }
  if (num(out.minSize) && num(out.maxSize) && out.minSize > out.maxSize) throw new TypeError(`types.${type}.transform: minSize is above maxSize`);
  if (t.rotateRange !== undefined) {
    const r = t.rotateRange;
    if (!Array.isArray(r) || r.length !== 2 || !r.every(num) || r[0] > r[1]) throw new TypeError(`types.${type}.transform.rotateRange must be [lowest, highest] in degrees`);
    out.rotateRange = [r[0], r[1]];
  }
  if (t.bounds !== undefined) {
    const b = t.bounds;
    if (!isPlainObject(b) || !['x0', 'y0', 'x1', 'y1'].every((k) => num(b[k]))) throw new TypeError(`types.${type}.transform.bounds must be { x0, y0, x1, y1 } in world units`);
    out.bounds = { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 };
  }
  return out;
}

function checkActions(a, hostIds) {
  if (!isPlainObject(a)) throw new TypeError('defineEditor({ actions }) must be an object of { id: { apply(params), label?, group?, hint?, params?, legal?() } }');
  const out = {};
  for (const [id, v] of Object.entries(a)) {
    if (!isPlainObject(v) || typeof v.apply !== 'function') throw new TypeError(`actions.${id} needs apply(params)`);
    if (v.legal !== undefined && typeof v.legal !== 'function') throw new TypeError(`actions.${id}: legal must be a function`);
    if (v.params !== undefined && !isPlainObject(v.params)) throw new TypeError(`actions.${id}: params must be an object { name: "description" }`);
    for (const k of ['label', 'group', 'hint']) if (v[k] !== undefined && typeof v[k] !== 'string') throw new TypeError(`actions.${id}: ${k} must be a string`);
    if (hostIds.has(id)) throw new Error(`defineEditor(): action '${id}' is already declared with definePlaytest`);
    out[id] = { apply: v.apply, legal: v.legal, params: v.params, label: v.label, group: v.group, hint: v.hint, ...placementKeys(v, `actions.${id}`) };
  }
  return out;
}

function checkReadouts(r) {
  if (!isPlainObject(r)) throw new TypeError('defineEditor({ readouts }) must be an object of { name: () => value | { get, label?, unit?, graph?, min?, max? } }');
  const out = {};
  for (const [name, v] of Object.entries(r)) {
    const spec = typeof v === 'function' ? { get: v } : v;
    if (!isPlainObject(spec) || typeof spec.get !== 'function') throw new TypeError(`readouts.${name} needs get()`);
    out[name] = { get: spec.get, label: typeof spec.label === 'string' ? spec.label : humanize(name), unit: typeof spec.unit === 'string' ? spec.unit : undefined, graph: Boolean(spec.graph), min: spec.min, max: spec.max, hint: typeof spec.hint === 'string' ? spec.hint : undefined, ...placementKeys(spec, `readouts.${name}`) };
  }
  return out;
}

function checkControls(c) {
  if (!isPlainObject(c)) throw new TypeError('defineEditor({ controls }) must be an object of { name: { render(el, ctx), height?, label? } }');
  const out = {};
  for (const [name, v] of Object.entries(c)) {
    const spec = typeof v === 'function' ? { render: v } : v;
    if (!isPlainObject(spec) || typeof spec.render !== 'function') throw new TypeError(`controls.${name} needs render(el, { value, set, spec, theme, document, h })`);
    out[name] = { render: spec.render, height: spec.height, label: typeof spec.label === 'string' ? spec.label : undefined };
  }
  return out;
}

function checkPanels(p) {
  if (!isPlainObject(p)) throw new TypeError('defineEditor({ panels }) must be an object of { id: { title?, source } } (source: a panel { items: [...] }, its JSON text, or a function returning either)');
  const out = {};
  for (const [id, v] of Object.entries(p)) {
    const spec = typeof v === 'string' || typeof v === 'function' || (isPlainObject(v) && Array.isArray(v.items)) ? { source: v } : v;
    const src = spec?.source;
    if (!isPlainObject(spec) || !(typeof src === 'string' || typeof src === 'function' || isPlainObject(src))) throw new TypeError(`panels.${id} needs source: a panel { items: [...] }, its JSON text, or a function returning either`);
    const unknown = Object.keys(spec).filter((k) => !PANEL_KEYS.includes(k));
    if (unknown.length) throw new TypeError(`panels.${id}: unknown field(s) ${unknown.join(', ')}; allowed: ${PANEL_KEYS.join(', ')}`);
    if (spec.at !== undefined && !PANEL_AT.includes(spec.at)) throw new TypeError(`panels.${id}: at must be one of ${PANEL_AT.join(', ')}`);
    if (spec.open !== undefined && !(isPlainObject(spec.open) && Object.keys(spec.open).every((k) => k === 'key' || k === 'pad') && (spec.open.key === undefined || typeof spec.open.key === 'string') && (spec.open.pad === undefined || typeof spec.open.pad === 'string' || Number.isInteger(spec.open.pad)))) throw new TypeError(`panels.${id}: open is { key?: 'KeyO', pad?: 'start' or a button index }`);
    if (spec.pause !== undefined && typeof spec.pause !== 'boolean') throw new TypeError(`panels.${id}: pause must be true or false`);
    if (spec.render !== undefined && typeof spec.render !== 'function') throw new TypeError(`panels.${id}: render must be a function (el, ctx) that draws the whole menu`);
    if (spec.onClose !== undefined && typeof spec.onClose !== 'function') throw new TypeError(`panels.${id}: onClose must be a function (runs when the in-game menu closes)`);
    if (spec.reset !== undefined && typeof spec.reset !== 'boolean') throw new TypeError(`panels.${id}: reset must be true or false (false: no Reset to defaults in a shipped menu)`);
    out[id] = {
      title: typeof spec.title === 'string' ? spec.title : isPlainObject(src) && typeof src.title === 'string' ? src.title : humanize(id),
      source: src,
      ...placementKeys(spec, `panels.${id}`),
      ...(spec.at ? { at: spec.at } : {}),
      ...(spec.open ? { open: { ...spec.open } } : {}),
      ...(spec.pause ? { pause: true } : {}),
      ...(typeof spec.icon === 'string' ? { icon: spec.icon.slice(0, 24) } : {}),
      ...(spec.render ? { render: spec.render } : {}),
      ...(spec.reset === false ? { reset: false } : {}),
      ...(spec.onClose ? { onClose: spec.onClose } : {}),
    };
  }
  return out;
}

/** show / ship / when on a type, action, readout or panel: checked, show normalized. */
function placementKeys(v, where) {
  const out = {};
  if (v.show !== undefined) out.show = normShow(v.show, `${where}: show`);
  if (v.ship !== undefined) {
    if (typeof v.ship !== 'boolean') throw new TypeError(`${where}: ship must be true or false`);
    out.ship = v.ship;
  }
  if (v.when !== undefined) {
    if (typeof v.when !== 'function') throw new TypeError(`${where}: when must be a function returning true or false`);
    out.when = v.when;
  }
  return out;
}

function checkName(v, where) {
  if (typeof v !== 'string' || !v) throw new TypeError(`${where} must name a panel`);
  return v;
}

function checkTheme(t) {
  if (!isPlainObject(t)) throw new TypeError(`defineEditor({ theme }) must be an object of ${THEME_KEYS.join(', ')}`);
  const out = {};
  for (const [k, v] of Object.entries(t)) {
    if (!THEME_KEYS.includes(k)) throw new TypeError(`defineEditor({ theme }): unknown key '${k}'; allowed: ${THEME_KEYS.join(', ')}`);
    if (k === 'radius' || k === 'scale') {
      if (!num(v) || v < 0 || (k === 'scale' && (v < 0.5 || v > 3))) throw new TypeError(`defineEditor({ theme }): ${k} must be a number${k === 'scale' ? ' from 0.5 to 3' : ''}`);
    } else if (typeof v !== 'string' || v.length > 200) throw new TypeError(`defineEditor({ theme }): ${k} must be a CSS colour or font string`);
    out[k] = v;
  }
  return out;
}

/** The bands a game keeps for itself (its HUD, a caption), in px from the top and the bottom of the page. */
function checkSafeArea(a) {
  if (!isPlainObject(a)) throw new TypeError('defineEditor({ safeArea }) must be an object of top, bottom (px)');
  const out = {};
  for (const [k, v] of Object.entries(a)) {
    if (k !== 'top' && k !== 'bottom') throw new TypeError(`defineEditor({ safeArea }): unknown key '${k}'; allowed: top, bottom`);
    if (!num(v) || v < 0) throw new TypeError(`defineEditor({ safeArea }): ${k} must be a number of px, 0 or more`);
    out[k] = v;
  }
  return out;
}

function checkSaves(s) {
  if (!isPlainObject(s)) throw new TypeError('defineEditor({ saves }) must be an object of { id: { data(), sinks?, label? } }');
  const out = {};
  for (const [id, v] of Object.entries(s)) {
    if (!isPlainObject(v) || typeof v.data !== 'function') throw new TypeError(`saves.${id} needs data() returning plain JSON`);
    out[id] = { data: v.data, label: typeof v.label === 'string' ? v.label : humanize(id), hint: typeof v.hint === 'string' ? v.hint : undefined, sinks: checkSinks(v.sinks, `saves.${id}`) };
  }
  return out;
}

// --- 2D and 3D math ------------------------------------------------------------------------------

function finitePoint(p) {
  return isPlainObject(p) && num(p.x) && num(p.y) ? { x: p.x, y: p.y } : null;
}

function fit2d(v, r) {
  const { width: w, height: h, x: x0, y: y0 } = v.world;
  if (v.fit === 'stretch') return { sx: r.width / w || 1, sy: r.height / h || 1, ox: r.left, oy: r.top, x0, y0, w, h };
  const scale = Math.min(r.width / w, r.height / h) || 1;
  return { sx: scale, sy: scale, ox: r.left + (r.width - w * scale) / 2, oy: r.top + (r.height - h * scale) / 2, x0, y0, w, h };
}

function planeBasis(v) {
  const xz = v.plane === 'xz';
  return {
    origin: v.origin ?? (xz ? [0, v.offset, 0] : [0, 0, v.offset]),
    ax: v.axes?.x ?? [1, 0, 0],
    ay: v.axes?.y ?? (xz ? [0, 0, 1] : [0, 1, 0]),
  };
}

function planePoint(v, p) {
  const { origin, ax, ay } = planeBasis(v);
  return add(origin, add(scale3(ax, p.x), scale3(ay, p.y)));
}

/** projection × view, column-major like three.js; null when the camera is not usable. */
function viewProjection(cam) {
  const P = cam?.projectionMatrix?.elements;
  const V = cam?.matrixWorldInverse?.elements;
  if (!P || !V || P.length !== 16 || V.length !== 16) return null;
  return mul4(P, V);
}

function mul4(a, b) {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) {
    let s = 0;
    for (let k = 0; k < 4; k += 1) s += a[k * 4 + r] * b[c * 4 + k];
    out[c * 4 + r] = s;
  }
  return out;
}

function apply4(m, v) {
  return [0, 1, 2, 3].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * v[3]);
}

function invert4(m) {
  const inv = new Array(16);
  inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
  inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
  inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
  inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
  inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
  inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
  inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
  inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
  inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
  inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
  inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
  inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
  inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
  inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
  inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
  inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
  const det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
  if (!det || !Number.isFinite(det)) return null;
  return inv.map((x) => x / det);
}

function unproject(inv, x, y, z) {
  const p = apply4(inv, [x, y, z, 1]);
  if (Math.abs(p[3]) < 1e-12) return null;
  return [p[0] / p[3], p[1] / p[3], p[2] / p[3]];
}

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * Create the editor for a playtest core and publish it as window.__playtest.editor.
 * @param {{ emit: Function, actions: Function }} core the playtest core
 * @param {any} [target] the window (default globalThis)
 */
export function installEditor(core, target = globalThis) {
  const editor = new EditorCore({ emit: (n, d) => core.emit(n, d), actions: () => core.actions(), log: core.log, paused: () => core.clock.mode === 'paused', paint: () => core.paint() });
  core.editor = editor;
  if (target.__playtest) target.__playtest.editor = editor.api();
  return editor;
}
