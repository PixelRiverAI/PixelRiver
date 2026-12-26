// The GL probe's program log, which measures hitches: every linked program's material type and name, its
// light array sizes, its variant (the defines it was built with) and its fragment size, read from the shader sources the
// page hands WebGL. It reads source, not time, so it works on SwiftShader and with a warm program cache: an effect
// that relinks many lit programs at a new light count (11 point/10 spot -> 10/9) is a freeze of seconds on a desktop GPU
// that a kit-stepped gate passes. Pure functions; shaderInfo, which is also stringified into the page
// (page-watch glProbe), lives in gl-programs.page.mjs as page code and is re-exported here.

import { field } from './guards.mts';
import { shaderInfo } from './gl-programs.page.mjs';
import type { GlProgram, LoadingVisibleFn } from './gl-programs.page.mjs';

export type { GlProgram, LoadingVisibleFn, ShaderInfo, ShaderInfoFn } from './gl-programs.page.mjs';
/** shaderInfo lives in gl-programs.page.mjs (its text ships into the page); this module re-exports it. */
export { shaderInfo };

/** "11 point/10 spot" (+ ", 1 dir, 1 hemi" when any): a light signature in words. */
export function lightsText(l: unknown) {
  if (!Array.isArray(l)) return 'no lights';
  const [p, s, d, h, r] = l;
  const extra = [d ? `${d} dir` : '', h ? `${h} hemi` : '', r ? `${r} rect` : ''].filter(Boolean);
  return `${p} point/${s} spot${extra.length ? `, ${extra.join(', ')}` : ''}`;
}

/** A light signature as a comparable string. */
export const lightsKey = (l: unknown) => (Array.isArray(l) ? l.join('/') : '-');

/** A program as a person reads it: `MeshStandardMaterial "drum-shell" (DOUBLE_SIDED, USE_COLOR)`. */
export function programLabel(p: GlProgram) {
  const name = p.name && p.name !== p.type ? ` "${String(p.name).slice(0, 60)}"` : '';
  return `${p.type || 'program'}${name}${p.flags?.length ? ` (${p.flags.join(', ')})` : ''}`;
}

/** The step kinds that load or rebuild the game's world (a light count may change there; a stage step places a framing's cast). */
export const LOAD_STEP_KINDS = Object.freeze(['boot', 'inject', 'goto', 'reload', 'restore', 'stage']);
/**
 * Kit events that mean a section, level or screen loaded, or play started (a light count may change there). A game
 * may emit `section` at each section load, `screen` on screen changes and `run_start` when Play starts a run; others
 * start play with game_start, match_start, race_start, round_start or hole_start, and change floors with floor,
 * floor_changed, next_level or descend. A game names its own in pixelriver/project.json `perf.loadEvents` (projectLoadEvents).
 */
export const LOAD_EVENT = /^(?:(?:section|level|stage|chapter|area|map|room|scene|screen|load|world|floor|zone|dungeon|biome|realm|sector|planet)(?:[_:-]?(?:load|loaded|loading|start|started|enter|entered|change|changed|begin|ready|clear|cleared|complete|completed|transition))?|(?:game|run|match|race|round|hole|course|track|arena)[_:-]?(?:load|loaded|start|started|begin|ready|enter|entered)|start|new[_-]?game|restart|retry|descend|ascend|warp|teleport|next[_-]?(?:level|stage|floor|room|section|area|hole|round|track|map))$/i;
/**
 * The selectors of a loading screen, read with loadingVisible. `data-loading="false"` is not one, and neither is a
 * bare `<progress>` (a health or XP bar is one too). `data-current` is the toolkit's #ui, which names the screen that is
 * on (ui/menu.ts): a game whose loader is a thing of its own, drawn or marked in no other way, is known by its screen.
 */
export const LOADING_SELECTOR = '[data-loading]:not([data-loading="false"]), #loading, .loading, #loader, .loader, [aria-busy="true"], [data-current="boot"], [data-current="loading"]';
/**
 * In the page: does an element matching `sel` show? Any visible match counts (a hidden #loading earlier in the page
 * does not mask a visible .loader); only the first 8 matches are tested, as the hitch sampler asks in every animation
 * frame. Self-contained: it is stringified into the page (`loadingVisible.toString()`).
 */
export const loadingVisible: LoadingVisibleFn = function loadingVisible(sel) {
  try {
    const list = document.querySelectorAll(sel);
    for (let i = 0; i < list.length && i < 8; i++) {
      const r = list[i].getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const cs = getComputedStyle(list[i]);
      if (cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05) return true;
    }
  } catch (e) {}
  return false;
};
/** Steps that only let the world settle after a load (they keep the load's window open): no input reaches the game. */
const SETTLE_KINDS = new Set(['tick', 'wait', 'until', 'screenshot', 'state', 'expect', 'storage', 'snapshot', 'pause', 'resume', 'dilate', 'blur']);
/** Lit programs relinked at a new light count in one gameplay step that make a gate error. */
export const RELINK_ERROR_AT = 3;

/** Is this kit event a load (LOAD_EVENT, or one the game declares in project.json perf.loadEvents)? */
export function isLoadEvent(name: unknown, loadEvents: unknown[] = []) {
  const n = String(name);
  return LOAD_EVENT.test(n) || loadEvents.includes(n);
}

/**
 * Is this logged step a load: its kind, a load event it fired, the page showing loading after it (`loading`: game.loading,
 * a "loading" scene or screen, or a visible loading screen), or the game's screen changing in it (`screenChanged`: the
 * scene, screen, mode, state or phase in game state, the key pixelriver perf hitch reads)?
 */
export function isLoadStep(st: { kind: string; loading?: unknown; screenChanged?: unknown; events?: unknown[] }, loadEvents: unknown[] = []) {
  return LOAD_STEP_KINDS.includes(st.kind) || st.loading === true || st.screenChanged === true || (st.events ?? []).some((e) => isLoadEvent(e, loadEvents));
}

/** The load events a game declares: pixelriver/project.json `perf.loadEvents` (event names), else []. */
export function projectLoadEvents(project: unknown) {
  const list = field(field(project, 'perf'), 'loadEvents');
  return Array.isArray(list) ? list.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()).slice(0, 50) : [];
}

/**
 * Where each program's variant linked before, by light signature. A program is its key and its code (`src`): two
 * programs that share a key but not their code (an onBeforeCompile variant; a game's unnamed MeshStandardMaterials)
 * are two. Code never linked whose key linked only at other counts is the same material when a light type comes or goes
 * (its code gains or loses a light loop): it reads the key's history. `had(p, sig)`: `{ sigs, last }`, or undefined
 * for a variant never linked.
 */
export function variantHistory() {
  const byId = new Map<string | undefined, VariantLinks>();
  const byKey = new Map<string | undefined, VariantLinks>();
  const idOf = (p: GlProgram) => (p.src ? `${p.key}#${p.src}` : p.key);
  const put = (map: Map<string | undefined, VariantLinks>, k: string | undefined, sig: string) => {
    const h = map.get(k) ?? { sigs: new Set<string>(), last: null };
    h.sigs.add(sig);
    h.last = sig;
    map.set(k, h);
  };
  return {
    had(p: GlProgram, sig: string): VariantLinks | undefined {
      const own = byId.get(idOf(p));
      if (own) return own;
      const k = byKey.get(p.key);
      return k && (!p.src || !k.sigs.has(sig)) ? k : undefined;
    },
    add(p: GlProgram, sig: string) {
      put(byId, idOf(p), sig);
      put(byKey, p.key, sig);
    },
  };
}

const top = (map: Map<string, number>) => [...map.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
const r0 = (n: number) => Math.round(n);

/** The light signatures one program variant linked at (`sigs`), and the last of them. */
export type VariantLinks = { sigs: Set<string>; last: string | null };
/**
 * One step of a run's program log, as kit-driver logPrograms writes it and programFindings reads it (programFindings's
 * doc says what each field means; `late`: an unread step's programs came back to it with the next step; `counted`: its
 * step record has them since).
 */
export type LoggedStep = { i: number | string; kind: string; label: string; events: string[]; programs: GlProgram[]; unread?: boolean; late?: boolean; counted?: boolean; screen?: string; loading?: true };

/**
 * The gate's reading of a run's program log. `steps`: in run order, each `{ i, kind, label, events: string[], programs:
 * Array<shaderInfo + { wait }>, screen?, loading?, unread? }` (i: the step index, -1 the inject, 'boot' what linked
 * before it; `screen` the game's screen key after it, `loading` whether loading showed; `unread`: the page was too busy
 * to report, so its programs came with a later step). A step is part of a load when it is one (isLoadStep: a load kind
 * or event, loading shown, the screen key changing) or only lets the world settle after one (ticks, waits, screenshots,
 * reads: SETTLE_KINDS); the game is playable from the first other step on (input, an action, a watch). `loadEvents`:
 * the game's own load events (project.json perf.loadEvents). Programs are told apart by key and code (variantHistory).
 * In a playable step:
 * - a lit program whose variant was linked before at another light count, now at a count the scene did not draw at
 *   (the light signature of the last lit program before the step), was relinked: RELINK_ERROR_AT or more in one step is
 *   an error (a light added, removed or hidden mid-play rebuilds every lit program in view);
 * - a lit program whose variant was never linked in this run, or only at another light count than the scene's (warmed
 *   at a stale count), is a warning (a first-use compile: an unwarmed variant).
 */
export function programFindings(steps: LoggedStep[] | null | undefined, { loadEvents = [] }: { loadEvents?: unknown[] } = {}): {
  errors: Array<{ i: LoggedStep['i']; label: string; events: string[]; count: number; from: string; to: string; text: string }>;
  warnings: Array<{ i: LoggedStep['i']; label: string; events: string[]; count: number; programs: string[]; text: string }>;
  linked: number; lit: number; compileMs: number;
} {
  const history = variantHistory();
  let scene: string | null = null; // the light signature of the last lit program linked
  const errors = [];
  const warnings = [];
  let settling = true;
  let linked = 0;
  let lit = 0;
  let compileMs = 0;
  let prev: LoggedStep | null = null;
  let screen: string | null = null;
  for (const raw of steps ?? []) {
    // the game's screen changing in a step (title to play, a new level, a screen with a scene of its own) is a load
    const hasScreen = typeof raw.screen === 'string';
    const st = hasScreen && screen !== null && raw.screen !== screen ? { ...raw, screenChanged: true } : raw;
    if (hasScreen) screen = raw.screen as string;
    const progs = Array.isArray(st.programs) ? st.programs : [];
    linked += progs.length;
    lit += progs.filter((p) => p.lit).length;
    compileMs += progs.reduce((n, p) => n + (Number(p.wait) || 0), 0);
    // the step right after a load is part of it too: a game that paints in its own animation frame draws (and
    // compiles) the loaded world one step late
    if (isLoadStep(st, loadEvents) || (prev && isLoadStep(prev, loadEvents))) settling = true;
    else if (!(settling && SETTLE_KINDS.has(st.kind))) settling = false;
    const relinked: Array<{ p: GlProgram; from: string | null; to: string }> = [];
    const fresh: GlProgram[] = [];
    const before: string | null = scene;
    for (const p of progs) {
      const sig = lightsKey(p.lights);
      const had = history.had(p, sig);
      if (!settling && p.lit) {
        if (!had) fresh.push(p);
        else if (had.last !== sig && sig !== before) relinked.push({ p, from: had.last, to: sig });
        else if (had.last !== sig) fresh.push(p);
      }
      history.add(p, sig);
      if (p.lit) scene = sig;
    }
    // a paint a frame late shows a step's change in the next one: name the events of the step before when this has none
    const evs = st.events?.length ? `; events ${[...new Set(st.events)].slice(0, 4).join(', ')}` : prev?.events?.length ? `; after ${[...new Set(prev.events)].slice(0, 4).join(', ')} in step ${prev.i}` : prev?.unread ? `; after step ${prev.i}, whose programs came late: the page was busy past the read` : '';
    const where = `step ${st.i} (${st.label}${evs})`;
    if (relinked.length >= RELINK_ERROR_AT) {
      const pairs = new Map();
      for (const x of relinked) pairs.set(`${x.from}>${x.to}`, (pairs.get(`${x.from}>${x.to}`) ?? 0) + 1);
      const [from, to] = top(pairs).split('>');
      const words = (k: string) => lightsText(k === '-' ? null : k.split('/').map(Number));
      errors.push({
        i: st.i,
        label: st.label,
        events: st.events ?? [],
        count: relinked.length,
        from: words(from),
        to: words(to),
        text: `${where}: ${relinked.length} lit programs relinked for a new light count (${words(from)} -> ${words(to)}): a light was added, removed or hidden mid-play, so every lit program in view compiled again (a freeze on a real GPU: pixelriver perf hitch times it); keep every light in the scene from load on and set its intensity to 0 instead (when this step loads a level or opens a screen with lights of its own, say so: expose it in game state, game.screen or game.loading, or name its event in pixelriver/project.json perf.loadEvents)`,
      });
    }
    if (fresh.length) {
      const names = [...new Set(fresh.map(programLabel))];
      warnings.push({
        i: st.i,
        label: st.label,
        events: st.events ?? [],
        count: fresh.length,
        programs: names,
        text: `${where}: ${fresh.length} lit program${fresh.length === 1 ? '' : 's'} linked for the first time after the game was playable: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}: a first-use compile stall; warm ${fresh.length === 1 ? 'it' : 'them'} at load (renderer.compileAsync with every effect's material in the scene, after the final lights exist)`,
      });
    }
    prev = st;
  }
  return { errors, warnings, linked, lit, compileMs: r0(compileMs) };
}

/** A step's program counts for its report line: `{ programs, lit, compileMs }`, or null when it linked none. */
export function stepPrograms(list: unknown) {
  if (!Array.isArray(list) || !list.length) return null;
  return { programs: list.length, lit: list.filter((p) => p.lit).length, compileMs: r0(list.reduce((n, p) => n + (Number(p.wait) || 0), 0)) };
}

/** The expectation a scenario result carries for the relink gate (failed when the log has an error). */
export const RELINK_EXPECTATION = 'no lit programs relinked for a light-count change mid-play (GL probe)';
