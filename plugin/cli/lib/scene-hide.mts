// Hide and measure: `pixelriver scene variants <scene> --hide "<name or path>[,...]"` and `--bisect <region>` for three.js
// games. Finding what blanks a frame on the GPU by hand means rewriting the game's served source to reach
// its scene and bisecting the scene graph; the three probe already holds the scene the game draws
// (window.__pixelriverThree, from three's __THREE_DEVTOOLS__ hook), so hiding an object and measuring again is one command.
// The scene's recipe runs to its shot in one page load, the clock paused and the seed fixed (kit-driver runScript's
// `at` hook, as `scene variants --knob`). There each --hide is one variant: the named objects (an object's name, or a
// path of names from the scene down, "World/Backdrop/plane", a `#n` for an unnamed child) are hidden, the frame is
// repainted and shot, and they are shown again; the shots are scored per region against the lead like knob variants
// (scene-variants.mts rankVariants: the base shot twice for the noise, a hide that changes nothing is "no visible
// change at this framing"). --bisect <region> (a named region, or "frame": the mean over the named regions) finds the
// object that blanks that region or does not belong there: it hides halves of the scene's top-level drawables, follows
// the half whose hiding brings the region closer to the lead (a half that only changes it draws it, and is searched
// after, as a group can hold the blocker behind what it draws), and goes down into the object found; a child replaces it
// only when it keeps over half of its gain (a crate a black quad holds, 10 points of the quad's 61, is
// not named over the quad). When no hide brings it closer it says so, with the object that changes it most (following
// the bigger change would name the level, which draws the frame, over a black quad); objects whose hiding brings
// it closer only together are named as objects that blank it together, also when the halving split them (each half
// then changed nothing: the objects of a level that changed nothing are hidden together with those of the levels it is
// in, then shown back by halves, at every level and any count; after every level, those of all levels together, the
// same way; the quiet groups are opened last; so 12 objects, copies under one root group, a copy at the top level and one
// in a group that draws the region, or one in each of two groups, never read as "nothing blanks it"), and a find is never dropped for a smaller
// one (a pair found is not dropped for a lamp a point closer). It says nothing blanks the region only when
// every check ran: a run out of shots (--shots, MAX_BISECT_SHOTS by default) names what it did not check and the --shots
// that goes on. Only what draws is bisected (meshes, sprites, points, lines and the groups that hold them): lights and
// cameras change a lit region more than the object drawing it does in a dark scene, so hiding the lights is one separate
// check, said on its own line; what a camera or a light holds (a fade quad on the camera) is bisected in its place.
// A page with no three.js scene (a 2D game: Phaser, canvas) is refused with a clear line before any shot. A run takes
// its turn at the game's browser (browser-run.mts takeBrowserTurn), as a --knob run does: it waits while the scenario
// gate or another browser run of the game runs, then records itself from the build until its browser closes.
import { targetArtDir } from './game-targets.mts';
import { errorMessage, field } from './guards.mts';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { editingHelpers, helpersEditing } from './editing-helpers.mts';
import { checkKitTarget, resolveKitTarget, runScript, runStep, servesFiles, startLimit } from './kit-driver.mts';
import { CliError, count as countOf } from './output.mts';
import { toPosix } from './paths.mts';
import { probeRenderer } from './page-watch.mts';
import { launchWebgl } from './playtest.mts';
import { decodePng } from './png.mts';
import { PLAYWRIGHT_INSTALL_STEPS, resolvePlaywright } from './resolve-playwright.mts';
import { measureScene, sceneTarget } from './scene-store.mts';
import { PIXEL_NOISE, evalIn, failedBeforeShot, failedBeforeText, pageRepaint, rankVariants, readRecipe, rendererHead, reportText, runFolder, scoreCapture, writeVariantSheet } from './scene-variants.mts';
import { stageKitRefusal } from './kit-copy.mts';
import { editingText } from './tracks.mts';
import { takeBrowserTurn } from './browser-run.mts';
import type { BrowserWaitSeams } from './browser-run.mts';
import { GATE_RUN_ENV } from './gate-run.mts';
import type { Scene } from './scene-store.mts';
import type { Page } from 'playwright';
import { pageHide, pageKitCall } from './scene-hide.page.mjs';
import type { HideReply, SceneObj } from './scene-hide.page.mjs';

/** What `measure` says of a hide: the change of the region, and when it changed, how much closer to the lead it came. */
type Measured = { changed: boolean; delta: { share: number; mean: number }; gain?: number; closer?: boolean; closeness?: number[] };
/** What one hide tried: its `measure` as the bisect keeps it. */
type Tried = { changed: boolean; closer: boolean; gain: number; mean: number; closeness: number[] | null };
/** Objects that bring the region closer only together. */
type Group = { hid: string[]; objects: number; closeness: number[] | null; trail: string[]; partial?: boolean };
/** A find of one object, with the children it was found over. */
type ObjFind = { o: SceneObj; m: Tried; trail: string[]; kids: SceneObj[]; closeness: number[] | null; kidsCut?: boolean; group?: Group; partial?: boolean };
/** A find of a group of objects. */
type GroupFind = { o?: undefined; group: Group; closeness: number[] | null };
type Find = ObjFind | GroupFind;
/** An object that only changed the region, to be searched after its level's quiet objects. */
type Deferred = { o: SceneObj; kids: SceneObj[]; chain: string[]; whole: Tried | null };
/** One level of the search: a list of siblings. */
type Level = { list: SceneObj[]; trail: string[]; whole: Tried | null; owner: SceneObj | null; quiet: SceneObj[]; groups: string[][]; cutting: number; deferred: Deferred[]; lists: Deferred[][]; narrowed: boolean; splitDone: boolean; showing: boolean; cut: boolean };
/** A quiet group still to open. */
type Opening = { o: SceneObj; trail: string[]; level: Level; around?: SceneObj[] };
/** A run's report as `done` writes it: the files of its shots, steps and base are made relative to the game. */
type HideReport = { ok: boolean; steps?: Array<{ file?: string | null }>; base?: { file?: string | null }; variants?: Array<{ file?: string | null }>; [field: string]: unknown };
/** The shot a hide run records. */
type HideShot = { name: string; role: string; file?: unknown; variant?: { name: string; knobs: { hide: string } }; error?: string; set?: { hide: string }; warnings?: string[] };
/** One bisect step, as bisect.json lists it. */
type BisectStep = { shot: number; hid: string[]; objects: number; changed: boolean; closer: boolean; closeness?: number[]; share: number; mean: number; file: string };
/** What the shots of a hide or bisect run do on the live page (the recipe stopped at its shot, the clock paused). */
export type HideLive = {
  /** Run page code (a function whose text ships) with one argument; refused after its time limit, saying `what` it was doing. */
  evalIn<R, Arg>(fn: Parameters<typeof evalIn<R, Arg>>[1], arg: Arg, what: string): Promise<R>;
  /** The kit's screenshot step under `name`: the file it wrote. */
  shot(name: string): Promise<string>;
  /** One tick of the kit's clock. */
  tick(): Promise<void>;
};
/** What a drive hands the run at the recipe's shot: the live page, the shot's file, the steps run so far. */
export type HideAt = { live: HideLive; file: string; steps: Parameters<typeof failedBeforeShot>[0] };
/** What a drive answers: the recipe's run as runScript reports it, what the renderer read gave, the build served, its notes. */
export type HideDriven = { run: Pick<Awaited<ReturnType<typeof runScript>>, 'stoppedAt' | 'atResult' | 'error' | 'steps'> | null; renderer: Parameters<typeof rendererHead>[0]; build: string; notes: string[] };
/**
 * How a run reaches its shot: run the recipe's steps and call `onShot` at the shot named `shot`. A run's own drive
 * opens a browser (browserDrive); a test gives one that holds the scene in Node.
 */
export type HideDrive = ((o: { outDir: string; seed: number; steps: Parameters<typeof runScript>[2]['steps']; shot: string; onShot: (at: HideAt) => unknown }) => Promise<HideDriven>) & {
  /** A browser drive's turn at the game's browser (browser-run.mts takeBrowserTurn): resolves to its release. */
  turn?: () => Promise<() => void>;
};

/** Hides per run, objects per --hide, the shots a bisect takes by default, and the most `--shots` allows. */
const MAX_HIDES = 12;
const MAX_HIDE_NAMES = 16;
const MAX_BISECT_SHOTS = 48;
export const MAX_SHOTS = 400;
/**
 * A bisect find that closes this share of the region's distance to the lead (100 minus its closeness) ends the search;
 * past a smaller one (an object that brings it a point closer) it looks on, for split copies or a bigger cause.
 */
const ENOUGH_SHARE = 0.25;
/**
 * A find among an object's children replaces the object only when its gain in closeness is over this share of the
 * object's own (it keeps most of what hiding the object did); else the object is the find and the child is named after
 * it ("also"): a black blocker is not dropped for a crate it holds that brings the region a few points closer.
 */
const CHILD_SHARE = 0.5;
/**
 * Showing back the objects whose hiding changed nothing (split copies over what they cover): a part of at most this many
 * objects is shown back one object at a time; a bigger part is shown back whole, then by halves.
 */
const SMALL_PART = 3;
/** Objects named in a sentence; a bigger group is counted, its first few named (bisect.json lists every member). */
const MAX_LISTED = 6;
const memberList = (hid: string[]) => (hid.length > MAX_LISTED ? `${hid.length} objects (${hid.slice(0, 3).join(', ')} and ${hid.length - 3} more)` : hid.length > 2 ? `${hid.slice(0, -1).join(', ')} and ${hid.at(-1)}` : hid.join(' and '));
/** A region changed when this share of its pixels moved past PIXEL_NOISE (beyond what the base moves on its own). */
const REGION_CHANGED_SHARE = 0.02;
const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });

/** `--hide "a,b"` specs: names or paths, each trimmed, at most MAX_HIDE_NAMES per variant. */
export function parseHide(spec: unknown) {
  const names = String(spec ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!names.length) throw fail('--hide takes the name or path of a three.js object (several: a,b), e.g. --hide "Backdrop/plane-12"', 'hide-spec');
  if (names.length > MAX_HIDE_NAMES) throw fail(`--hide names ${names.length} objects: at most ${MAX_HIDE_NAMES} in one variant`, 'hide-spec');
  return names;
}

// ------------------------------------------------------------------------------------------------ measuring

/** The rect of a region in the capture's pixels ({ x, y, width, height }), from measureScene; the whole frame for "frame". */
function regionRect(root: string, id: string, scene: Parameters<typeof measureScene>[2], file: string, region: string) {
  const img = decodePng(readFileSync(file));
  if (region === 'frame') return { x: 0, y: 0, width: img.width, height: img.height };
  const m = measureScene(root, id, scene, file, { only: [region] });
  const r = m.regions[0];
  if (!r || r.empty) throw fail(`region ${region} of ${id} lies outside the capture`, 'hide-region');
  return r.captureRect;
}

/** How much of a rect changed between two frames: the share of pixels past PIXEL_NOISE and their mean change. */
export function rectChange(a: ReturnType<typeof decodePng>, b: ReturnType<typeof decodePng>, rect: { x: number; y: number; width: number; height: number }) {
  let changed = 0;
  let sum = 0;
  let n = 0;
  const x1 = Math.min(a.width, rect.x + rect.width);
  const y1 = Math.min(a.height, rect.y + rect.height);
  for (let y = Math.max(0, rect.y); y < y1; y++) {
    for (let x = Math.max(0, rect.x); x < x1; x++) {
      const o = (y * a.width + x) * 4;
      const d = Math.max(Math.abs(a.data[o] - b.data[o]), Math.abs(a.data[o + 1] - b.data[o + 1]), Math.abs(a.data[o + 2] - b.data[o + 2]));
      n++;
      sum += d;
      if (d > PIXEL_NOISE) changed++;
    }
  }
  return { share: n ? changed / n : 0, mean: n ? sum / n : 0 };
}

/** Did hiding change the region, beyond the base's own noise there? */
export const regionChanged = (delta: { share: number; mean: number }, noise: { share: number; mean: number }) => delta.share >= Math.max(REGION_CHANGED_SHARE, noise.share * 2) && delta.mean > noise.mean * 2 + 2;

// ------------------------------------------------------------------------------------------------ the shots

/** How many frames the page drew so far (the three probe counts each render burst). */
const pageBursts = () => (window.__pixelriverThree ? window.__pixelriverThree.burst : null);

/**
 * The shooter of a hide or bisect run. A hidden object shows only when the game draws again: invalidate() is enough
 * for most games, but a game that redraws only when its own state changed (or an older kit with no invalidate) draws
 * nothing, so the first shot checks the probe's frame count. If nothing was drawn, every shot from then on (a new base
 * included) is the saved state (kit snapshot, when the game has one) plus one tick: the same game time for each.
 * `base(file)` is told when a new base was shot.
 */
async function shooter(live: HideLive, { base, notes }: { base: (file: string) => void; notes: string[] }) {
  let mode: 'paint' | 'tick' | null = null;
  let snap = false;
  const kit = (m: 'snapshot' | 'restore', a: unknown[]) => live.evalIn(pageKitCall, { m, a }, m);
  const take = live.shot;
  const tick = async () => {
    if (snap) await kit('restore', ['pixelriver-hide']);
    await live.tick();
    await live.evalIn(pageRepaint, null, 'repainting');
  };
  const decide = async () => {
    const before = await live.evalIn(pageBursts, null, 'counting frames');
    await live.evalIn(pageRepaint, null, 'repainting');
    const after = await live.evalIn(pageBursts, null, 'counting frames');
    if (before === null || after !== before) return 'paint';
    const s = await kit('snapshot', ['pixelriver-hide']).catch(() => null);
    snap = Boolean(s) && field(s, 'ok') !== false;
    notes.push(`the game drew no frame on a repaint request (it redraws on its own changes only): every shot, a new base included, is ${snap ? 'the saved state plus one' : 'one more'} tick (${snap ? 'the same game time each' : 'no snapshot hook: game time moves one tick per shot, which the noise includes'})`);
    return 'tick';
  };
  const shoot = async (name: string, { hideFirst = null, paired = false }: { hideFirst?: (() => Promise<unknown>) | null; paired?: boolean } = {}) => {
    if (mode === null) {
      // decided on the base (nothing hidden yet), so a tick base is shot before the first hide
      mode = await decide();
      if (mode === 'tick') {
        await tick();
        base(await take(`${name.split('-')[0]}-base`));
      }
    }
    // with game time moving one tick per shot (no snapshot), a hide is compared with a base shot one tick before it
    const pair = paired && mode === 'tick' && !snap ? await (async () => {
      await tick();
      return take(`${name}-pair`);
    })() : null;
    if (hideFirst) await hideFirst();
    if (mode === 'tick') await tick();
    else await live.evalIn(pageRepaint, null, 'repainting');
    const file = await take(name);
    return paired ? { file, pair } : file;
  };
  // how the shots ran so far: 'paused' (a repaint), 'snapshot' (the saved state plus one tick) or 'tick' (game time
  // moves one tick per shot)
  shoot.clock = () => (mode === 'tick' ? (snap ? 'snapshot' : 'tick') : 'paused');
  return shoot;
}

/**
 * The `at` hook for --hide: the base again (noise), then each hide (hide, repaint, shoot, show), then the base after.
 * Shapes its result like shootVariants (roles base, repeat, variant, after) so rankVariants scores it. Never throws.
 */
async function shootHides({ live, file }: HideAt, { variants }: { variants: Array<{ name: string; hide: string[] }> }) {
  const shots: HideShot[] = [{ name: 'base', role: 'base', file }];
  const notes: string[] = [];
  const info = await live.evalIn(pageHide, { op: 'info' }, 'reading the scene');
  if (!info.three) return { refused: 'no-three', observed: info.observed ?? null, shots, notes };
  const shoot = await shooter(live, { base: (f) => (shots[0] = { name: 'base', role: 'base', file: f }), notes });
  try {
    shots.push({ name: 'base again', role: 'repeat', file: await shoot('hide-base-again') });
    for (const v of variants) {
      let r = null as HideReply | null;
      const f = await shoot(`hide-${v.name}`, {
        hideFirst: async () => {
          r = await live.evalIn(pageHide, { op: 'hide', names: v.hide }, `hiding ${v.name}`);
        },
      });
      // hideFirst ran inside shoot before its shot (shooter's shoot), so r holds the page's answer
      if (r!.missing?.length && !r!.hidden?.length) {
        shots.push({ name: v.name, role: 'variant', variant: { name: v.name, knobs: { hide: v.hide.join(',') } }, error: `no object named ${r!.missing.join(', ')}` });
        await live.evalIn(pageHide, { op: 'show' }, 'showing');
        continue;
      }
      // op hide answers hidden whenever the page has a three.js scene, which info checked above (scene-hide.page.mjs pageHide)
      shots.push({ name: v.name, role: 'variant', variant: { name: v.name, knobs: { hide: v.hide.join(',') } }, file: f, set: { hide: r!.hidden!.map((x) => x.path).join(', ') }, ...(r!.missing?.length ? { warnings: [`not found: ${r!.missing.join(', ')}`] } : {}) });
      await live.evalIn(pageHide, { op: 'show' }, 'showing');
    }
    shots.push({ name: 'base after', role: 'after', file: await shoot('hide-base-after') });
  } catch (err) {
    return { failed: String(errorMessage(err) ?? err).split('\n')[0], shots, notes, info, clock: shoot.clock() };
  }
  return { shots, knobs: [], notes, info, clock: shoot.clock() };
}

/**
 * The `at` hook for --bisect: halves of the scene's drawables hidden in turn, searched for what brings the region closer
 * to the lead when hidden (a black square, a stray plane: what blanks it or does not belong there). A half that brings it
 * closer is followed first (the biggest gain first); a half that only changes it (it draws the region: hiding it moves
 * the region further from the lead) is searched after, since a group can hold the blocker behind what it draws; a half
 * that does not change it at all is quiet. An object found goes down into its children; a child replaces it only when
 * it keeps over CHILD_SHARE of its gain (else the child is named after it, "also"). Objects that bring it closer only
 * together (two copies of one blocker, or overlapping blockers) are a group: a half whose hiding brings it closer while
 * nothing inside it explains over half of that gain (a group's own shot counts for all its children when they are all it
 * holds and it draws nothing itself), or, when the halving split them, the quiet objects of one level (outside a group
 * found there) hidden together with those of the levels it is in. When that brings it no closer (what the copies cover
 * hid with them), they are shown back by halves (each part shown with the rest hidden, down to one object at a time), at
 * every level, any count; after the levels, the quiet objects of all of them are hidden together and shown back the same
 * way (copies in two groups that each draw the region); the groups among them are opened last (their children shown
 * back the same way, every other quiet object hidden). The members are then cut down by leaving halves out while what is
 * left keeps over half of the gain (passes repeat while one drops a member), a member that is a group of its own opened
 * to the copy inside. Finds are compared by
 * their gain in closeness: the search ends at a find that closes ENOUGH_SHARE of the region's distance to the lead, looks
 * on past a smaller one, and reports the biggest, naming the best find of the other kind as `also`. At most `maxShots`
 * hides: past that the biggest find so far, or the deepest object the search was in when that brings it closer more, and
 * `unchecked`: what it had not checked yet, said with every find, so a run out of shots never claims that nothing blanks
 * the region. A camera or a light is never hidden (the lights get a check of their own): what it holds is bisected.
 * `measure(file, { against })` → `{ changed, delta, gain, closer, closeness }` (closeness [with it, hidden]).
 */
async function shootBisect({ live }: HideAt, { measure, setBase = () => {}, maxShots = MAX_BISECT_SHOTS }: { measure: (file: string, opts?: { noise?: boolean; against?: string | null }) => Measured; setBase?: (file: string) => void; maxShots?: number }) {
  const steps: BisectStep[] = [];
  let shotN = 0;
  const info = await live.evalIn(pageHide, { op: 'info' }, 'reading the scene');
  if (!info.three) return { refused: 'no-three', observed: info.observed ?? null, steps };
  const notes: string[] = [];
  const shoot = await shooter(live, { base: (f) => setBase(f), notes });
  const SPENT = new Error('shot budget');
  // each set hidden once: what it did, by its objects' ids (a group's leave-one-out reuses the halves already shot)
  const tried = new Map<string, Tried>();
  const keyOf = (objs: SceneObj[]) => objs.map((o) => o.id).sort((x, y) => x - y).join(',');
  const byId = (list: SceneObj[]) => [...list].sort((x, y) => x.id - y.id);
  const names = (list: string[]) => (list.length > 3 ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more` : list.length === 3 ? `${list[0]}, ${list[1]} and ${list[2]}` : list.join(' and '));
  // what is left to check, said when the shots run out: the levels being searched (outermost first) and the quiet groups
  // still to open
  const levels: Level[] = [];
  const allLevels: Level[] = [];
  const opens: Opening[] = [];
  let openNow: Opening | null = null;
  let unchecked = null as string[] | null;
  // the check across levels: null (not reached), 'hiding', 'showing', 'cutting' (leaving members out) or 'done'
  let crossState: string | null = null;
  // the member of a group found being opened to the copy inside (its path), while its children are left out
  let opening: string | null = null;
  const quietOf = (L: Level) => {
    const seen = new Set();
    return byId(L.quiet.filter((o) => !seen.has(o.id) && seen.add(o.id)));
  };
  // a level's objects whose hiding changed nothing, outside the groups found there: a weak group (two props a point
  // closer together) does not stop the check of the rest
  const unitsOf = (L: Level) => quietOf(L).filter((o) => !L.groups.some((hid) => hid.some((h) => h === o.path || h.startsWith(`${o.path}/`))));
  const allUnits = () => byId(allLevels.flatMap(unitsOf));
  const pending = () => {
    const out = [];
    for (const L of levels) {
      const whose = L.owner ? `${L.owner.path}'s` : "the top level's";
      const q = unitsOf(L).length;
      if (!L.narrowed) out.push(`the rest of the halving of ${whose} ${L.list.length} objects, and split copies among them`);
      else if (!L.splitDone && !L.cutting && q) out.push(`split copies among ${whose} ${q} object${q === 1 ? '' : 's'} whose hiding changed nothing (${L.showing ? 'shown back in part' : 'not hidden together yet'})`);
      const d = L.lists.flatMap((x) => x.map((e) => e.o.path));
      if (d.length) out.push(`inside ${names(d)}, which ${d.length === 1 ? 'draws' : 'draw'} it`);
    }
    // the check across levels is still to come when a level has quiet objects and there is (or will be) a second level
    const later = allLevels.length > 1 || levels.some((L) => L.lists.some((x) => x.length));
    const crossLeft = crossState === 'hiding' || crossState === 'showing' || (crossState === null && later && allLevels.some((L) => unitsOf(L).length));
    if (crossLeft) out.push(crossState === 'showing' ? `split copies across levels: the ${allUnits().length} objects of every level whose hiding changed nothing, shown back in part` : "split copies across levels: every level's objects whose hiding changed nothing, hidden together");
    const o = [...(openNow ? [openNow.o.path] : []), ...opens.map((x) => x.o.path)];
    if (o.length) out.push(`inside ${names(o)}, whose hiding changed nothing (copies over what they cover there)`);
    if (opening) out.push(`which of ${opening}'s children blank it (the group found names ${opening} whole)`);
    return out;
  };
  const tryHide = async (objs: SceneObj[], label: string): Promise<Tried> => {
    if (tried.has(keyOf(objs))) return tried.get(keyOf(objs))!;
    if (shotN >= maxShots) {
      unchecked ??= pending();
      throw SPENT;
    }
    shotN += 1;
    // paired: shoot answers { file, pair } (shooter's shoot)
    const r = (await shoot(`bisect-${String(shotN).padStart(2, '0')}`, { paired: true, hideFirst: () => live.evalIn(pageHide, { op: 'hide', ids: objs.map((o) => o.id) }, `hiding ${label}`) })) as Exclude<Awaited<ReturnType<typeof shoot>>, string>;
    await live.evalIn(pageHide, { op: 'show' }, 'showing');
    const m = measure(r.file, { against: r.pair });
    const changed = Boolean(m.changed);
    const closeness = changed && Array.isArray(m.closeness) ? m.closeness.map((v) => Math.round(v * 10) / 10) : null;
    steps.push({ shot: shotN, hid: objs.map((o) => o.path), objects: objs.reduce((s, o) => s + o.objects, 0), changed, closer: changed && Boolean(m.closer), ...(closeness ? { closeness } : {}), share: Math.round(m.delta.share * 1000) / 1000, mean: Math.round(m.delta.mean * 10) / 10, file: r.file });
    const out = { changed, closer: changed && Boolean(m.closer), gain: changed ? m.gain ?? 0 : 0, mean: changed ? m.delta.mean : 0, closeness };
    tried.set(keyOf(objs), out);
    return out;
  };
  const brief = (o: SceneObj, m: { closeness: number[] | null }) => ({ path: o.path, name: o.name, type: o.type, objects: o.objects, closeness: m.closeness });
  // only what draws is bisected; the lights get one check of their own (a dark scene changes most with them), and a
  // camera or a light is never hidden itself: what it holds is bisected in its place (a fade quad on the camera, a flare
  // on a light). `lit`: a light is left showing when the list is hidden
  const expand = async (list: SceneObj[]): Promise<{ kids: SceneObj[]; lit: boolean }> => {
    const kids = [];
    let lit = false;
    for (const o of list) {
      if (o.light) lit = true;
      if (!o.draws) continue;
      if (!o.light && !o.camera) {
        kids.push(o);
        continue;
      }
      // op children answers the children of an id the page's own listing gave (scene-hide.page.mjs pageHide)
      const inner = await expand((await live.evalIn(pageHide, { op: 'children', id: o.id }, 'listing children')).children!);
      kids.push(...inner.kids);
      lit ||= inner.lit;
    }
    return { kids, lit };
  };
  // an object's children that draw; `exact` when hiding them all is hiding the object (no light left showing: hiding the
  // object hides its lights too)
  const childrenOf = async (o: SceneObj) => {
    // op children answers the children of an id the page's own listing gave (scene-hide.page.mjs pageHide)
    const { kids, lit } = await expand((await live.evalIn(pageHide, { op: 'children', id: o.id }, 'listing children')).children!);
    return { kids, exact: !lit };
  };
  const label = (list: SceneObj[]) => (list.length === 1 ? list[0].path : `${list.length} objects`);
  let lights: { hid: string[]; changed: boolean; mean: number; holds?: string[] } | null = null;
  let best = null as Pick<ObjFind, 'o' | 'm' | 'trail' | 'kids'> | null; // the deepest object so far whose hiding brings it closer (what a search out of shots falls back on)
  let biggest = null as { path: string; name: string | null; type: string; objects: number; closeness: number[] | null; mean: number } | null; // the single object whose hiding changes it most (it draws the region)
  let changedAny = false;
  // the finds, each with the closeness [with it, hidden] its hiding gave: objects ({ o, m, trail, kids, group? }) and
  // groups ({ group }: objects that bring it closer only together); compared by gain
  const finds: Find[] = [];
  const gainOf = (c: { closeness?: number[] | null } | null | undefined) => (c?.closeness ? c.closeness[1] - c.closeness[0] : 0);
  const better = <T extends Find>(x: T | null, y: T | null): T | null => (!y ? x : !x || gainOf(y) > gainOf(x) ? y : x);
  // a closer shot always has its closeness: tryHide keeps measure's, which runHide's measure gives with every change
  const short = (c: { closer?: boolean; closeness: number[] | null } | null | undefined) => !c?.closer || gainOf(c) < ENOUGH_SHARE * (100 - c.closeness![0]);
  let enough = false; // a find closes ENOUGH_SHARE of the distance to the lead: the search stops looking
  let cut = false; // checks left undone because of it
  const keep = <T extends Find>(c: T): T => {
    finds.push(c);
    if (!short({ ...c, closer: true })) enough = true;
    return c;
  };
  // a level: a list of siblings (the scene's top level, or an object's children); `whole`: the shot of the object that
  // holds them when hiding them all is hiding it
  const newLevel = (list: SceneObj[], trail: string[], whole: Tried | null = null, owner: SceneObj | null = null) => {
    const L: Level = { list, trail, whole, owner, quiet: [], groups: [], cutting: 0, deferred: [], lists: [], narrowed: false, splitDone: false, showing: false, cut: false };
    L.lists.push(L.deferred);
    return L;
  };
  try {
    // not paired: shoot answers the file (shooter's shoot)
    const again = (await shoot('bisect-base-again')) as string;
    measure(again, { noise: true });
    // op children with no id answers the scene's own children (scene-hide.page.mjs pageHide)
    const top = (await live.evalIn(pageHide, { op: 'children' }, 'listing the scene')).children!;
    const lightObjs = top.filter((o) => o.light);
    const pool = (await expand(top)).kids;
    if (lightObjs.length) {
      const m = await tryHide(lightObjs, 'the lights');
      // what the lights hold hides with them; it is bisected on its own
      const holds = pool.filter((o) => lightObjs.some((l) => o.path.startsWith(`${l.path}/`))).map((o) => o.path);
      lights = { hid: lightObjs.map((o) => o.path), changed: m.changed, mean: Math.round(m.mean * 10) / 10, ...(holds.length ? { holds } : {}) };
    }
    if (!pool.length) return { info, notes, steps, clock: shoot.clock(), found: null, lights, why: 'the scene has no visible top-level object that draws (a mesh, sprite, points or line)' };
    // objects that bring it closer only together: halves of them are left out while what is left keeps over half of the
    // biggest gain seen (a halving can leave an object that draws nothing there beside one copy, or one that brings it a
    // point closer on its own; a half that cannot go is halved again), so only the objects that blank it are named
    const together = async (list: SceneObj[], whole: Tried, trail: string[], level: Level): Promise<Find | null> => {
      let ref = gainOf(whole);
      let g = list;
      let closeness = whole.closeness;
      const group = (partial: boolean) => keep({ group: { hid: g.map((x) => x.path), objects: g.reduce((s, x) => s + x.objects, 0), closeness, trail, ...(partial ? { partial } : {}) }, closeness });
      const drop = async (chunk: SceneObj[]): Promise<void> => {
        const c = chunk.filter((x) => g.includes(x));
        if (!c.length) return;
        const rest = g.filter((x) => !c.includes(x));
        if (rest.length) {
          const m = await tryHide(rest, label(rest));
          if (m.closer && gainOf(m) > ref / 2) {
            g = rest;
            closeness = m.closeness;
            ref = Math.max(ref, gainOf(m));
            return;
          }
        }
        if (c.length > 1) await halves(c);
      };
      const halves = async (c: SceneObj[]): Promise<void> => {
        if (c.length < 2) return;
        const h = Math.ceil(c.length / 2);
        await drop(c.slice(0, h));
        await drop(c.slice(h));
      };
      // the group as it stood before a member was opened: every member needed, at that grain
      let settled: { g: SceneObj[]; closeness: number[] | null } | null = null;
      level.cutting += 1;
      try {
        await halves(list);
        // a member kept while the gain was small (one another member made it count for, or the noise) is left out again
        // once the gain grew: passes repeat while one drops a member (copies nested in a
        // level otherwise come out with members they do not need; a set tried before costs no shot)
        for (let n = list.length; g.length > 1 && g.length < n; ) {
          n = g.length;
          await halves(g);
        }
        // a member that is a group of its own (it draws nothing itself and leaves no light showing: hiding all its
        // children is hiding it) is opened, and its children are left out the same way: the copy inside is named, not the
        // group that holds it ("ga/blocker-a and gb")
        const open = g.filter((x) => x.objects > 1 && !x.self);
        while (open.length && g.length > 1) {
          const x = open.shift()!;
          if (!g.includes(x)) continue;
          const { kids, exact } = await childrenOf(x);
          if (!exact || !kids.length) continue;
          settled = { g, closeness };
          opening = x.path;
          g = byId([...g.filter((y) => y !== x), ...kids]);
          await halves(kids);
          opening = null;
          open.push(...kids.filter((k) => g.includes(k) && k.objects > 1 && !k.self));
        }
      } catch (err) {
        if (err === SPENT && opening) {
          // out of shots while opening a member: the group as it stood (each member needed), the opening not checked
          // opening is set only after settled (the while loop above)
          ({ g, closeness } = settled!);
          opening = null;
          group(false);
        } else if (err === SPENT && g.length > 1) group(true); // out of shots while leaving members out: what is left still brings it closer, maybe with more than it needs
        throw err;
      } finally {
        level.cutting -= 1;
      }
      // down to one object after all: it brings it closer alone, and is followed like any other
      // a one-object g is always a set tryHide shot and kept in tried: drop keeps a rest only after its shot, and the list
      // itself is whole's shot (an opened member only grows g)
      if (g.length === 1) return single(g[0], tried.get(keyOf(g))!, trail, level);
      level.groups.push(g.map((x) => x.path));
      return group(false);
    };
    // one object hidden alone, with what that did (m): followed down while its hiding brings it closer. `defer`: where
    // an object that only changes the region goes, to be searched after the quiet objects of its level are checked
    const single = async (o: SceneObj, m: Tried, trail: string[], level: Level, defer: Deferred[] = level.deferred): Promise<Find | null> => {
      const chain = [...trail, o.path];
      if (m.changed) changedAny = true;
      if (m.changed && (!biggest || m.mean > biggest.mean)) biggest = { ...brief(o, m), mean: m.mean };
      if (!m.changed) {
        level.quiet.push(o);
        return null;
      }
      const { kids, exact } = await childrenOf(o);
      // a group that draws nothing itself: hiding all its children is hiding it, so its own shot stands for that set
      const whole = exact && !o.self ? m : null;
      // it draws the region (hiding it moves it away from the lead): a group can still hold the blocker behind that, and
      // is searched once the level's split copies are checked (a level of hundreds of objects would use every shot first)
      if (!m.closer) {
        if (kids.length) defer.push({ o, kids, chain, whole });
        return null;
      }
      best = { o, m, trail: chain, kids };
      if (!kids.length) return keep({ o, m, trail: chain, kids, closeness: m.closeness });
      const kl = newLevel(kids, chain, whole, o);
      const deeper = await search(kl);
      // a child replaces it only when it keeps most of its gain; else it is the find, and the child is named after it
      const most = (c: Find) => gainOf(c) > CHILD_SHARE * gainOf(m);
      if (deeper?.o && most(deeper)) return deeper;
      return keep({ o, m, trail: chain, kids, closeness: m.closeness, kidsCut: kl.cut, ...(deeper && !deeper.o && most(deeper) ? { group: deeper.group } : {}) });
    };
    // never "hide everything" first: a black blocker over a black clear colour looks the same with everything hidden
    // `whole`: what hiding all of `list` at once did (null for a list never hidden whole)
    // `defer`: where the objects that only change the region go (the level's list, or the closer list this one is in)
    const narrow = async (list: SceneObj[], trail: string[], whole: Tried | null, level: Level, defer: Deferred[] = level.deferred): Promise<Find | null> => {
      if (list.length === 1) return single(list[0], await tryHide(list, list[0].path), trail, level, defer);
      const half = list.slice(0, Math.ceil(list.length / 2));
      const rest = list.slice(half.length);
      const a = await tryHide(half, label(half));
      const b = await tryHide(rest, label(rest));
      if (a.changed || b.changed) changedAny = true;
      for (const [g, m] of [[half, a], [rest, b]] satisfies Array<[SceneObj[], Tried]>) if (!m.changed) level.quiet.push(...g);
      const order = ([[half, a], [rest, b]] satisfies Array<[SceneObj[], Tried]>).filter(([, m]) => m.changed).sort(([, x], [, y]) => Number(y.closer) - Number(x.closer) || y.gain - x.gain || y.mean - x.mean);
      let here = null;
      let skipped = false;
      // a list whose hiding brings it closer searches what it draws before it is called a group
      const local = whole?.closer ? [] : defer;
      if (local !== defer) level.lists.push(local);
      for (const [g, m] of order) {
        if (enough) {
          skipped = cut = level.cut = true;
          break;
        }
        here = better(here, g.length === 1 ? await single(g[0], m, trail, level, local) : await narrow(g, trail, m, level, local));
      }
      if (local !== defer) here = better(here, await deferred(local, level));
      // hiding all of them brought it closer and nothing inside explains over half of that: they blank it together
      // (a pair found inside names them: no shot is spent leaving out the rest of this one)
      if (skipped || enough || !whole?.closer || gainOf(here) > gainOf(whole) / 2) return here;
      return better(here, await together(list, whole, trail, level));
    };
    // the objects that only change the region, searched in turn (their children) until a find closes enough of the distance
    const deferred = async (list: Deferred[], level: Level): Promise<Find | null> => {
      let here = null;
      while (list.length) {
        if (enough) {
          cut = level.cut = true;
          break;
        }
        const d = list.shift()!;
        here = better(here, await search(newLevel(d.kids, d.chain, d.whole, d.o)));
      }
      return here;
    };
    // show back parts of `units` (all of them, and `around`, hidden at once brought it no closer: what split copies cover
    // hid with them): each part shown with the rest hidden, a part of more than SMALL_PART objects whole and then by
    // halves, a smaller one object by object. The first set whose hiding brings it closer is cut down to what blanks it
    const showBack = async (units: SceneObj[], around: SceneObj[], trail: string[], level: Level, onHit: () => unknown = () => {}): Promise<Find | null> => {
      const shown = async (part: SceneObj[]) => {
        const hid = byId([...around, ...units.filter((x) => !part.includes(x))]);
        if (!hid.length) return null;
        const m = await tryHide(hid, `all but ${label(part)}`);
        return m.closer ? { hid, m } : null;
      };
      const visit = async (part: SceneObj[]): Promise<{ hid: SceneObj[]; m: Tried } | null> => {
        if (part.length <= SMALL_PART) {
          for (const o of part) {
            const r = await shown([o]);
            if (r) return r;
          }
          return null;
        }
        if (part.length < units.length) {
          const r = await shown(part);
          if (r) return r;
        }
        const h = Math.ceil(part.length / 2);
        return (await visit(part.slice(0, h))) ?? visit(part.slice(h));
      };
      const hit = await visit(units);
      if (!hit) return null;
      // found: what is left is cutting the set down (a run out of shots then says so, not that this check is undone)
      onHit();
      return together(hit.hid, hit.m, trail, level);
    };
    // two copies of one blocker split into different halves: hidden alone, each half changes nothing (the other copy still
    // covers the region). The objects of a level whose hiding changed nothing (outside a group found there) are hidden
    // together once, with those of the levels it is in (one copy at the top level, one inside the level that draws the
    // region); all of a group's children alone are its own shot. When that brings it no closer they are
    // shown back by halves, the rest hidden, and the groups among them are opened last. The objects that do it are then
    // named by leaving out what they do not need
    const splitCheck = async (L: Level): Promise<Find | null> => {
      const units = unitsOf(L);
      if (!units.length) return null;
      const around = byId(levels.filter((x) => x !== L).flatMap(unitsOf));
      const hid = byId([...units, ...around]);
      const all = units.length >= L.list.length && !around.length;
      const m = all && L.whole ? L.whole : await tryHide(hid, all ? 'everything' : `${hid.length} objects whose hiding changed nothing`);
      // the quiet groups are opened last unless a find closes enough by then: a find here that brings it only part of the
      // way does not stop that (a level hidden whole with the top-level copy, 0 -> 13, would keep
      // the copy inside the level from ever being named)
      for (const o of quietOf(L)) if (o.objects > 1) opens.push({ o, trail: L.trail, level: L });
      if (m.closer) return hid.length > 1 ? together(hid, m, L.trail, L) : null;
      L.showing = true;
      return showBack(units, around, L.trail, L);
    };
    // after every level, the copies in different levels (one in each of two groups that draw the region, or one where
    // what it covers is in the other's level): the quiet objects of all levels hidden together, then shown back by halves
    const cross = async (): Promise<Find | null> => {
      const U = allUnits();
      if (allLevels.filter((L) => unitsOf(L).length).length < 2) {
        crossState = 'done';
        return null;
      }
      const top = allLevels[0];
      crossState = 'hiding';
      const m = await tryHide(U, `${U.length} objects whose hiding changed nothing, of every level`);
      let f = null;
      if (m.closer) {
        crossState = 'cutting';
        f = await together(U, m, [], top);
      } else {
        crossState = 'showing';
        f = await showBack(U, [], [], top, () => (crossState = 'cutting'));
      }
      crossState = 'done';
      return f;
    };
    // a level: narrowed, then its quiet objects checked together, then what the objects that only change it hold
    const search = async (L: Level): Promise<Find | null> => {
      levels.push(L);
      allLevels.push(L);
      try {
        let here = await narrow(L.list, L.trail, L.whole, L);
        L.narrowed = true;
        // past a find that closes enough, the split copies of its quiet objects are not checked (no claim is made about them)
        if (!enough) here = better(here, await splitCheck(L));
        L.splitDone = true;
        return better(here, await deferred(L.deferred, L));
      } finally {
        levels.splice(levels.indexOf(L), 1);
      }
    };
    // last, the groups whose hiding changed nothing: copies inside one group over what they cover there are shown back
    // with every other quiet object hidden (of its level and the others), and a group among them is opened in turn
    const openAll = async (): Promise<Find | null> => {
      let here = null;
      while (opens.length && !enough) {
        openNow = opens.shift()!;
        const { o, trail, level } = openNow;
        // every other quiet object hidden, the members of a weak group found among them too (a copy among them)
        const around = openNow.around ?? byId(allLevels.flatMap(quietOf)).filter((x) => x.id !== o.id);
        const { kids } = await childrenOf(o);
        const chain = [...trail, o.path];
        const f = kids.length ? await showBack(kids, around, chain, level, () => (openNow = null)) : null;
        if (f) here = better(here, f);
        else for (const k of kids) if (k.objects > 1) opens.push({ o: k, around: [...around, ...kids.filter((x) => x !== k)], trail: chain, level });
        openNow = null;
      }
      return here;
    };
    let hit: Find | null = null;
    let spent = false;
    try {
      hit = await search(newLevel(pool, []));
      if (!enough) hit = better(hit, await cross());
      hit = better(hit, await openAll());
    } catch (err) {
      if (err !== SPENT) throw err;
      spent = true;
      // the biggest find so far, or the deepest object the search was in (as far as it went) when that brings it closer more;
      // a group found among an object's children is said with that object (out of shots, "props/crate and
      // props/lamp together" is not named as if no object brought it closer, over props itself)
      const held = new Set(finds.filter((c) => c.o && c.group).map((c) => c.group));
      const done = finds.filter((c) => c.o || !held.has(c.group)).reduce<Find | null>(better, null);
      hit = better(done, best && !finds.some((c) => c.o === best!.o) ? { ...best, closeness: best.m.closeness, partial: true } : null);
    }
    const out = { info, notes, steps, clock: shoot.clock(), lights, biggest: biggest ? { path: biggest.path, name: biggest.name, type: biggest.type, objects: biggest.objects, closeness: biggest.closeness } : null, shots: shotN, spent, budget: maxShots, ...(spent ? { unchecked: unchecked ?? [] } : {}) };
    const list = memberList;
    const cl = (c: number[] | null | undefined) => (c ? ` (closeness ${c[0]} -> ${c[1]})` : '');
    const blank = 'several objects together blank it (one object added twice, or blockers that overlap)';
    const groupOut = (g: Group) => ({ group: { hid: g.hid, objects: g.objects, closeness: g.closeness }, together: g.hid });
    const spentText = `the search used its ${maxShots} shots`;
    const more = maxShots >= MAX_SHOTS ? `${MAX_SHOTS} shots is the most: bisect a smaller region` : `to go on: --shots ${Math.min(MAX_SHOTS, maxShots * 2)}`;
    // a run out of shots says what it did not check, with every kind of find
    const left = spent && unchecked?.length ? `; not checked: ${unchecked.join('; ')}` : '';
    // a group carried by an object find is named with that object
    const carried = new Set(finds.filter((c) => c.o && c.group).map((c) => c.group));
    if (hit?.o) {
      const p = hit.o.path;
      const below = (c: Find) => (c.o ? c.o.path.startsWith(`${p}/`) : c.group.hid.every((h) => h.startsWith(`${p}/`)));
      // the other finds: groups (elsewhere, or under it bringing it closer less) and the children it was kept over
      const others = finds.filter((c) => c !== hit && (c.o ? c.o !== hit.o && below(c) : !carried.has(c.group)));
      const rival = others.reduce<Find | null>(better, null);
      const also = rival ? { also: rival.o ? brief(rival.o, rival.m) : { hid: rival.group.hid, objects: rival.group.objects, closeness: rival.group.closeness } } : {};
      // the best of them under it (it brings it closer less: the object was kept over it)
      const kid = others.filter(below).reduce<Find | null>(better, null);
      const kidText = (k: Find) => (k.o ? `${k.o.path} alone brings it closer, less${cl(k.closeness)}` : `hiding ${list(k.group.hid)} together brings it closer, less${cl(k.closeness)}`);
      const none = hit.kidsCut ? `none of ${p}'s children it tried alone brings it closer` : `none of ${p}'s children alone brings it closer`;
      if (hit.partial) {
        // the shots ran out inside it: only the children it hid are said to be tried (never "none of fx's
        // children alone" with fx/planted-blocker never hidden)
        const hidKids = hit.kids.filter((k) => steps.some((s) => s.hid.some((h) => h === k.path || h.startsWith(`${k.path}/`))));
        const own = kid
          ? `of ${p}'s children, ${kidText(kid)}: ${p} itself, as far as the search went`
          : !hit.kids.length
            ? null
            : hidKids.length
              ? `none of ${p}'s children it tried alone brings it closer (${hidKids.length} of ${hit.kids.length} hidden): ${p} itself, or something inside it, as far as the search went`
              : `${p}'s children were not hidden yet: ${p} itself, or something inside it, as far as the search went`;
        return { ...out, ...also, found: brief(hit.o, hit.m), trail: hit.trail, why: `${spentText}; ${own ?? 'it was the deepest object found by then'}${left}; ${more}`, together: hit.kids.length ? hit.kids.map((k) => k.path) : null };
      }
      const after = spent ? `; ${spentText} before it was through${left}; ${more}` : '';
      if (hit.group) {
        // a group under the object found that blanks it together: named, not all of its children
        const kidObj = (finds.filter((c) => c.o && c.o !== hit.o && below(c)) as ObjFind[]).reduce<ObjFind | null>(better, null);
        const why = kidObj ? `of ${p}'s children, hiding ${list(hit.group.hid)} together brings it closer most${cl(hit.group.closeness)}: ${blank}; ${kidObj.o.path} alone brings it closer less${cl(kidObj.closeness)}` : `${none}, but hiding ${list(hit.group.hid)} together does${cl(hit.group.closeness)}: ${blank}`;
        return { ...out, ...also, found: brief(hit.o, hit.m), trail: hit.trail, why: `${why}${after}`, ...groupOut(hit.group) };
      }
      const own = kid ? `of ${p}'s children, ${kidText(kid)}: hiding ${p} itself brings it closer most` : hit.kids.length ? `${none}: ${p} itself, or several of its children together, do it` : null;
      return { ...out, ...also, found: brief(hit.o, hit.m), trail: hit.trail, why: own ? `${own}${after}` : spent ? `${spentText} before it was through${left}; ${more}` : null, together: hit.kids.length && !kid ? hit.kids.map((k) => k.path) : null };
    }
    if (hit?.group) {
      // objects that blank it together; the best single object, when one brings it closer less, is named too
      const obj = (finds.filter((c) => c.o && c.group !== hit.group) as ObjFind[]).reduce<ObjFind | null>(better, null);
      const also = obj ? { also: brief(obj.o, obj.m) } : {};
      const g = hit.group;
      // out of shots while leaving its members out: it still brings it closer, maybe with objects it does not need
      const some = g.partial ? ' (the shots ran out while leaving members out: not all of them may be needed)' : '';
      const why = obj
        ? `no ${cut || spent ? 'object it tried alone' : 'single object'} brings it closer as much as hiding ${list(g.hid)} together does${cl(g.closeness)}${some}: ${blank}`
        : spent
          ? `${spentText} without finding one object whose hiding brings it closer to the lead; hiding ${list(g.hid)} together does${cl(g.closeness)}${some}: ${blank}`
          : cut
            ? `hiding ${list(g.hid)} together brings it closer${cl(g.closeness)}: ${blank}`
            : `hiding no single object brings it closer to the lead, but hiding ${list(g.hid)} together does${cl(g.closeness)}: ${blank}`;
      return { ...out, ...also, found: null, why: obj && spent ? `${spentText}; ${why}${left}; ${more}` : spent ? `${why}${left}; ${more}` : why, ...groupOut(g) };
    }
    // nothing found: a negative claim only when every check ran (a run out of shots says what it did not check)
    if (spent) return { ...out, found: null, why: `${spentText} before it was through, and no object or set of objects it hid brings it closer to the lead${left}; ${more}` };
    if (!changedAny) return { ...out, found: null, why: `no half of the scene alone changes it, and hiding them all, or all but each part of them, brings it no closer: what draws it is several objects together (${pool.slice(0, 6).map((o) => o.path).join(', ')}), or no scene object at all (a post pass, the clear colour, the DOM or a second canvas)`, together: pool.map((o) => o.path) };
    return { ...out, found: null, why: 'hiding no single object brings it closer to the lead: nothing in the scene blanks it or is out of place there (the objects that change it draw it; a wrong look there is their material, a light or a post pass)' };
  } catch (err) {
    return { info, notes, steps, clock: shoot.clock(), failed: String(errorMessage(err) ?? err).split('\n')[0] };
  }
}

/** A scene object as a bisect report names it. */
type HideObj = { path: string; name: string | null; type: string; objects: number };
/** Objects a bisect report names together, with the closeness [with them, hidden]. */
type HideGroup = { hid: string[]; objects: number; closeness: number[] | null };
/** What every hide or bisect report starts with: the run (a bisect's region, a failed one's too), its notes and how long it took. */
type HideHead = {
  scene: string; mode: string; region?: string; at: string; script: string; shot: string; seed: number; renderer: string; gpu: boolean | null;
  gpuAsked: boolean; clock: string; build: Awaited<ReturnType<typeof resolveKitTarget>>['kind']; pageLoads: number; outDir: string; notes: string[];
  durationMs: number;
};
/**
 * What runHide returns and writes (hide.json or bisect.json): a run that failed (with the bisect's steps so far), a page
 * refused for having no three.js scene, a bisect's find, or the hide variants ranked. Each arm marks the keys only the
 * others have as undefined, so a reader can test any of them on the union.
 */
export type HideResult =
  | (HideHead & {
    ok: false; failed: string; steps?: BisectStep[];
    refused?: undefined; observed?: undefined; rect?: undefined; noise?: undefined; info?: undefined; found?: undefined; trail?: undefined; why?: undefined;
    together?: undefined; group?: undefined; also?: undefined; biggest?: undefined; spent?: undefined; shots?: undefined; budget?: undefined;
    unchecked?: undefined; lights?: undefined; scores?: undefined; base?: undefined; variants?: undefined; ranked?: undefined; perRegion?: undefined;
    knobEffects?: undefined; best?: undefined; after?: undefined; timeMoves?: undefined; sheet?: undefined;
  })
  | (HideHead & {
    ok: false; refused: string; observed: { scenes: number; renderers: number } | null;
    failed?: undefined; steps?: undefined; rect?: undefined; noise?: undefined; info?: undefined; found?: undefined; trail?: undefined; why?: undefined;
    together?: undefined; group?: undefined; also?: undefined; biggest?: undefined; spent?: undefined; shots?: undefined; budget?: undefined;
    unchecked?: undefined; lights?: undefined; scores?: undefined; base?: undefined; variants?: undefined; ranked?: undefined; perRegion?: undefined;
    knobEffects?: undefined; best?: undefined; after?: undefined; timeMoves?: undefined; sheet?: undefined;
  })
  | (HideHead & {
    ok: true; region: string; rect: ReturnType<typeof regionRect> | null; noise: { share: number; mean: number; points: number }; info: HideReply;
    steps: BisectStep[]; found: HideObj | null; trail: string[]; why: string | null; together: string[] | null; group: HideGroup | null;
    also: (HideObj & { closeness: number[] | null; hid?: undefined }) | HideGroup | null; biggest: (Partial<HideObj> & { closeness: number[] | null }) | null; spent: boolean;
    shots: number; budget: number; unchecked: string[] | null; lights: { hid: string[]; changed: boolean; mean: number; holds?: string[] } | null;
    scores: { base: number; hidden: number } | null; base: { file: string };
    failed?: undefined; refused?: undefined; observed?: undefined; variants?: undefined; ranked?: undefined; perRegion?: undefined;
    knobEffects?: undefined; best?: undefined; after?: undefined; timeMoves?: undefined; sheet?: undefined;
  })
  | (HideHead & ReturnType<typeof rankVariants> & {
    ok: true; info: HideReply; timeMoves: boolean; sheet: string | null;
    failed?: undefined; refused?: undefined; observed?: undefined; steps?: undefined; rect?: undefined; found?: undefined; trail?: undefined;
    why?: undefined; together?: undefined; group?: undefined; also?: undefined; biggest?: undefined; spent?: undefined; shots?: undefined;
    budget?: undefined; unchecked?: undefined; lights?: undefined; scores?: undefined;
  });

/** Every key of the members of a union. */
type KeysOfUnion<U> = U extends unknown ? keyof U : never;
/** A union whose members each mark the keys only the others have as undefined, so a reader can test any of them on it. */
type Marked<U, K extends PropertyKey = KeysOfUnion<U>> = U extends unknown ? U & { [P in Exclude<K, keyof U>]?: undefined } : never;
/** A bisect's report: HideResult's arm with a trail. */
type BisectReport = Extract<HideResult, { trail: unknown }>;
/** A hide run's ranked report: HideResult's arm with a ranking. */
type HideRanked = Extract<HideResult, { ranked: unknown }>;
/** What runScript keeps of runHide's `at` hook (its atResult): what onShot returned, or { error } when it threw. */
type AtResult = Marked<{ failedBefore: Parameters<NonNullable<Parameters<typeof runScript>[3]['at']>['onShot']>[0]['steps'][number] } | Awaited<ReturnType<typeof shootHides>> | Awaited<ReturnType<typeof shootBisect>> | { error: string }>;

// ---------------------------------------------------------------------------------------------------- the run

/** The live page of a browser run at its shot, as runScript's `at` hook gives it: page calls, the kit's steps. */
function liveOf({ page, ctx, step }: { page: Page; ctx: Parameters<typeof runStep>[1]; step: Parameters<typeof runStep>[0] }): HideLive {
  return {
    evalIn: (fn, arg, what) => evalIn(page, fn, arg, what),
    shot: async (name) => {
      const r = await runStep({ kind: 'screenshot', name, settleMs: step.settleMs ?? 0 }, ctx);
      if (!r.ok) throw new Error(`screenshot ${name}: ${r.error}`);
      // a screenshot step that succeeded carries the path it wrote (kit-driver.mts runStepOnce, case 'screenshot'); StepResult types it unknown
      return r.file as string;
    },
    tick: async () => {
      const r = await runStep({ kind: 'tick', n: 1 }, ctx);
      if (!r.ok) throw new Error(`tick 1: ${r.error}`);
    },
  };
}

/**
 * A run's own drive: the game's Playwright, the kit target, one browser, the recipe to its shot, the renderer read. Its
 * Playwright and what the target refuses with nothing served (kit-driver.mts checkKitTarget) are checked as it is
 * made, before its turn at the game's browser (`turn`, taken by runHide) can wait.
 */
function browserDrive({ root, cwd, target: t, gpu, env, resolvePw, command, say, browserWait }: { root: string; cwd: string; target: Record<string, any>; gpu: boolean; env: Record<string, string | undefined>; resolvePw?: (dir: string) => any; command: string; say?: (line: string) => void; browserWait?: BrowserWaitSeams }): HideDrive {
  const pw = (resolvePw ?? resolvePlaywright)(t.dir ? path.resolve(cwd, t.dir) : root);
  if (!pw) throw fail(`Playwright is not resolvable from the game: ${PLAYWRIGHT_INSTALL_STEPS}`, 'variants-playwright');
  // what the target refuses with nothing served is refused at once, never after the wait
  const where = { dir: t.dir, url: t.url, cmd: t.cmd, port: t.port, preview: t.preview };
  checkKitTarget(cwd, where);
  const turn = () => takeBrowserTurn(root, { command }, { say, inside: env[GATE_RUN_ENV] ?? null, ...browserWait });
  return Object.assign(async ({ outDir, seed, steps, shot, onShot }: Parameters<HideDrive>[0]) => {
    const kitTarget = await resolveKitTarget({ cwd, ...where, reuseBuild: t.reuseBuild, env });
    let browser = null;
    let run = null;
    let renderer = null;
    try {
      // on the machine's GPU with --gpu, else as PIXELRIVER_PLAYTEST_GPU asks
      browser = await launchWebgl(pw.chromium, gpu ? { gpu: true } : {}, { pw, dir: t.dir ? path.resolve(cwd, t.dir) : root });
      run = await runScript(browser, kitTarget.url, { steps }, {
        outDir, seed, staticBuild: servesFiles(kitTarget), audio: false, readyMs: startLimit(root, gpu),
        // runScript calls onShot on a screenshot step that succeeded, with the path it wrote (kit-driver.mts runScript)
        at: { shot, onShot: (at) => onShot({ live: liveOf(at), file: at.file as string, steps: at.steps }) },
      });
      renderer = await probeRenderer(browser);
    } finally {
      if (browser) await browser.close().catch(() => {});
      await kitTarget.stop().catch(() => {});
    }
    return { run, renderer, build: kitTarget.kind, notes: kitTarget.notes ?? [] };
  }, { turn });
}

/**
 * Run --hide variants or a --bisect of one region in one page load of the scene's recipe. Once its hides or region,
 * recipe, Playwright and target (kit-driver.mts checkKitTarget: what resolveKitTarget refuses with nothing served) are
 * checked it takes its turn at the game's browser (browser-run.mts takeBrowserTurn: `say` gets the wait's lines,
 * `browserWait` is its test seams): it waits while the scenario gate or another browser run of the game runs (up to 15
 * min, then refused: browser-busy, with no run folder made and nothing started), then records itself from the build
 * until its browser closes and the build's server stops, on error too. Inside the gate that holds the gate record
 * (`env` GATE_RUN_ENV: its commit's hooks) it never waits. A drive without a turn (a test's, in Node) takes none.
 * @param opts (`maxShots`: a bisect's shot budget, MAX_BISECT_SHOTS; `drive`: how the run reaches its shot (a browser, by
 *   default; a drive given here leaves resolvePw, say and browserWait unused, and checks no Playwright or target))
 */
export async function runHide(opts: {
    root: string; cwd: string; id: string; scene: Scene; hides?: string[][]; bisect?: string | null; gpu?: boolean;
    seed?: number | null; target?: Record<string, any>; out?: string | null; now?: Date; env?: Record<string, string | undefined>;
    resolvePw?: (dir: string) => any; maxShots?: number; drive?: HideDrive; say?: (line: string) => void; browserWait?: BrowserWaitSeams;
  }): Promise<HideResult> {
  const { root, cwd, id, scene, hides = [], bisect = null, gpu = false, target = {}, now = new Date(), env = process.env } = opts;
  const started = Date.now();
  if (!sceneTarget(root, scene)) throw fail(`the lead of ${id} (${targetArtDir(root)}/${scene.fromState}.png) is missing`, 'variants-lead');
  if (!bisect && !hides.length) throw fail('name what to hide: --hide "<name or path>[,...]" (each --hide is one variant), or --bisect <region>', 'hide-spec');
  if (hides.length > MAX_HIDES) throw fail(`${hides.length} --hide variants, at most ${MAX_HIDES} per run`, 'hide-spec');
  if (bisect && bisect !== 'frame' && !(scene.regions ?? []).some((r) => r.name === bisect)) throw fail(`${id} has no region ${bisect} (regions: ${(scene.regions ?? []).map((r) => r.name).join(', ') || 'none'}; or frame)`, 'hide-region', `name it first: pixelriver scene regions ${id} --add ${bisect}=x,y,w,h --px`);
  const recipe = readRecipe(root, scene, id);
  // a recipe that stages its cast (a scoped pass's framing) on a kit copy older than stage(): refused before any browser
  const kitRefusal = recipe.staged ? stageKitRefusal(root, [recipe.script]) : null;
  if (kitRefusal) throw kitRefusal;
  const notes = [];
  const t = { ...target };
  const named = Boolean(t.url || t.cmd || t.preview || t.dir);
  const helpers = editingHelpers(root, now);
  if (!named && helpers.length) {
    t.preview = true;
    notes.push(`${helpers.length} helper${helpers.length === 1 ? '' : 's'} editing (${helpers.slice(0, 3).map((h) => h.name).join(', ')}): ran on the frozen preview build`);
  }
  // what the helpers out have saved so far in their own files is in the build the shots are taken of
  const editing = helpers.length ? await helpersEditing(root, env).catch(() => []) : [];
  if (editing.length) notes.push(`the build includes the unstaged edits of ${editingText(editing)}: rerun once they are in if a result leans on those files`);
  const drive = opts.drive ?? browserDrive({ root, cwd, target: t, gpu, env, resolvePw: opts.resolvePw, command: `pixelriver scene variants ${id} ${bisect ? `--bisect ${bisect}` : '--hide'}`, say: opts.say, browserWait: opts.browserWait });
  const seed = opts.seed ?? recipe.parsed.seed ?? 1;
  // its turn at the game's browser, held from the build (or the dev server) until the browser closes and the server
  // stops, given back on error too; a refusal after the wait makes no run folder
  const releaseRun = drive.turn ? await drive.turn() : () => {};
  let outDir: string;
  try {
    outDir = runFolder(root, id, now, opts.out ?? null, bisect ? 'bisect' : 'hide');
  } catch (err) {
    releaseRun();
    throw err;
  }
  const variants = hides.map((h, i) => ({ name: `h${i + 1}`, hide: h }));
  let base: { file: string; img: ReturnType<typeof decodePng> } | null = null;
  let rect: ReturnType<typeof regionRect> | null = null;
  let noise = { share: 0, mean: 0 };
  // closeness to the lead of a shot: the region's, or for "frame" the overall (the mean over the named regions, else
  // the thirds), as the hide variants rank it; a hide that raises it by more than the base's own wobble is "closer"
  const close = new Map<string, number>();
  const closenessOf = (f: string) => {
    if (!close.has(f)) {
      const sc = scoreCapture(root, id, scene, f);
      close.set(f, bisect === 'frame' ? sc.overall : sc.regions.find((x) => x.name === bisect)?.closeness ?? sc.frame ?? 0);
    }
    return close.get(f)!;
  };
  let noisePoints = 0;
  const measure = (file: string, { noise: isNoise = false, against = null }: { noise?: boolean; against?: string | null } = {}) => {
    const img = decodePng(readFileSync(file));
    // measure runs only in a bisect (shootBisect), after onShot below set base
    rect ??= regionRect(root, id, scene, base!.file, bisect!);
    const delta = rectChange(against ? decodePng(readFileSync(against)) : base!.img, img, rect);
    if (isNoise) {
      noise = delta;
      noisePoints = Math.abs(closenessOf(file) - closenessOf(base!.file));
      return { changed: false, delta };
    }
    if (!regionChanged(delta, noise)) return { changed: false, delta };
    const closeness = [closenessOf(against ?? base!.file), closenessOf(file)];
    const gain = closeness[1] - closeness[0];
    return { changed: true, delta, gain, closer: gain > Math.max(1, noisePoints), closeness };
  };
  let driven: HideDriven;
  try {
    driven = await drive({
      outDir, seed, steps: recipe.parsed.steps, shot: recipe.shot,
      onShot: (at) => {
        const bad = failedBeforeShot(at.steps);
        if (bad) return { failedBefore: bad };
        if (!bisect) return shootHides(at, { variants });
        base = { file: at.file, img: decodePng(readFileSync(at.file)) };
        return shootBisect(at, { measure, maxShots: opts.maxShots ?? MAX_BISECT_SHOTS, setBase: (f) => { base = { file: f, img: decodePng(readFileSync(f)) }; } });
      },
    });
  } finally {
    releaseRun();
  }
  notes.push(...driven.notes);
  const { run, renderer } = driven;
  const rh = rendererHead(renderer, gpu);
  if (rh.note) notes.push(rh.note);
  // onShot is this run's only at hook: runScript keeps what it returned, or { error } when it threw (kit-driver.mts runScript)
  const r = run?.atResult as AtResult | undefined;
  // the region on every bisect report, a failed one too (its first line names it)
  const head = { scene: id, mode: bisect ? 'bisect' : 'hide', ...(bisect ? { region: bisect } : {}), at: now.toISOString(), script: recipe.script, shot: recipe.shot, seed, renderer: rh.renderer, gpu: rh.gpu, gpuAsked: rh.gpuAsked, clock: r?.clock ?? 'paused', build: driven.build, pageLoads: 1, outDir: toPosix(path.relative(root, outDir)) || toPosix(outDir), notes };
  const done = <T extends HideReport>(rep: T) => {
    const rel = (f: string | null | undefined) => (f ? toPosix(path.relative(root, f)) || toPosix(f) : f);
    const out = { ...rep, durationMs: Date.now() - started };
    if (out.steps) out.steps = out.steps.map((s) => ({ ...s, file: rel(s.file) }));
    if (out.base?.file) out.base = { ...out.base, file: rel(out.base.file) };
    if (out.variants) out.variants = out.variants.map((v) => ({ ...v, file: rel(v.file) }));
    writeFileSync(path.join(outDir, `${bisect ? 'bisect' : 'hide'}.json`), `${JSON.stringify(out, null, 2)}\n`);
    return out;
  };
  if (!run?.stoppedAt) {
    const failedStep = run?.steps?.find((s) => !s.ok);
    return done({ ...head, ok: false, failed: `the recipe did not reach the shot: ${run?.error ?? (failedStep ? `step ${failedStep.i} (${failedStep.step}) failed: ${failedStep.error}` : `no ${recipe.shot} screenshot`)}` });
  }
  if (r?.failedBefore) return done({ ...head, ok: false, failed: failedBeforeText(recipe, r.failedBefore) });
  // the stage steps ran: every shot is taken on that staging
  if (recipe.staged) head.notes.push(`${recipe.script} stages its cast before the shot (${recipe.staged} stage step${recipe.staged === 1 ? '' : 's'}): every shot is taken on that staging, so a staged object is one bisect can name`);
  if (r?.refused === 'no-three') return done({ ...head, ok: false, refused: 'no-three', observed: r.observed });
  head.notes.push(...(r?.notes ?? []));
  if (r?.error || r?.failed) return done({ ...head, ok: false, failed: r.error ?? r.failed, ...(r.steps ? { steps: r.steps } : {}) });
  if (bisect) {
    // closeness with the object found and with it hidden (a found object's hiding always raises it)
    // past the stoppedAt check above r is set (runScript sets atResult with stoppedAt, kit-driver.mts runScript), and
    // past the refused and failed checks it is shootBisect's find: its info, its steps and its count of shots
    const scores = r!.found?.closeness ? { base: r!.found.closeness[0], hidden: r!.found.closeness[1] } : null;
    const obj = (o: { path: string; name: string | null; type: string; objects: number } | null | undefined) => (o ? { path: o.path, name: o.name, type: o.type, objects: o.objects } : null);
    return done({ ...head, ok: true, region: bisect, rect, noise: { share: Math.round(noise.share * 1000) / 1000, mean: Math.round(noise.mean * 10) / 10, points: Math.round(noisePoints * 10) / 10 }, info: r!.info!, steps: r!.steps!, found: obj(r!.found), trail: r!.trail ?? [], why: r!.why ?? null, together: r!.together ?? null, group: r!.group ?? null, also: r!.also ?? null, biggest: r!.biggest ? { ...obj(r!.biggest), closeness: r!.biggest.closeness } : null, spent: Boolean(r!.spent), shots: (r!.shots as number | undefined) ?? r!.steps?.length ?? 0, budget: r!.budget ?? opts.maxShots ?? MAX_BISECT_SHOTS, unchecked: r!.unchecked ?? null, lights: r!.lights ?? null, scores, base: { file: base!.file } });
  }
  const crops = path.join(outDir, 'crops');
  // no bisect: r is shootHides' result, which past the refused and failed checks above carries its shots and knobs
  const ranking = rankVariants(r as Parameters<typeof rankVariants>[0], (file, name) => scoreCapture(root, id, scene, file, { out: path.join(crops, name) }));
  const sheet = writeVariantSheet(outDir, ranking);
  // game time moving one tick per shot (no snapshot): the base after the hides cannot match the first one
  // r is set past the stoppedAt check (kit-driver.mts runScript), and shootHides' result past the refused check has its info
  return done({ ...head, ok: true, info: r!.info!, ...ranking, timeMoves: head.clock === 'tick', sheet: sheet ? toPosix(path.relative(root, sheet)) : null });
}

/** The words for how a run's shots were taken (shooter's clock). */
const CLOCK_TEXT: Readonly<Record<string, string>> = Object.freeze({ paused: 'clock paused', snapshot: 'clock paused, each shot the saved state plus one tick', tick: 'clock paused, one tick per shot (game time moves)' });

/** A name or path safe to print in a double-quoted --hide: letters, digits, spaces and _ # . / - (--hide splits on commas). */
const SAFE_HIDE_RE = /^[\p{L}\p{N}_ #./-]+$/u;
/** The --hide that names these objects, or null when a name holds a character a shell would read inside double quotes. */
const hideArg = (names: string[]) => (names.length && names.every((n) => SAFE_HIDE_RE.test(n)) ? `--hide "${names.join(',')}"` : null);

// ------------------------------------------------------------------------------------------------------ text

/** The refusal for a page with no three.js scene, the same for --hide and --bisect. */
export const NO_THREE_LINE = 'REFUSED: no three.js scene here: the three probe (window.__THREE_DEVTOOLS__) saw no scene drawn, so there is nothing to hide (--hide and --bisect work on three.js games; a 2D game tunes with --knob variants, and pixelriver scene regions measures any game)';

/** The report as lines. */
export function hideText(rep: HideResult) {
  const lines = [`${rep.scene} ${rep.mode === 'bisect' ? `bisect of region ${rep.region}` : 'hide variants'}: ${rep.script} to shot ${rep.shot}, seed ${rep.seed}, ${CLOCK_TEXT[rep.clock] ?? CLOCK_TEXT.paused}, ${rep.renderer}, ${rep.build}, 1 page load, ${Math.round(rep.durationMs / 1000)} s`];
  for (const n of rep.notes ?? []) lines.push(`note: ${n}`);
  if (!rep.ok) {
    if (rep.refused === 'no-three') lines.push(NO_THREE_LINE);
    else lines.push(`FAILED: ${rep.failed}`);
    return reportText(lines);
  }
  if (rep.info) lines.push(`scene: ${rep.info.scene} (three r${rep.info.revision ?? '?'}), ${rep.info.top} top-level objects, ${rep.info.objects} in all`);
  if (rep.mode === 'bisect') {
    // mode bisect: runHide wrote a bisect's report
    lines.push(`noise in ${rep.region}: the base shot again moved ${(rep.noise.share * 100).toFixed(2)}% of its pixels (mean ${(rep.noise as BisectReport['noise']).mean}${rep.noise.points ? `, closeness ${countOf(rep.noise.points, 'point')}` : ''}); a hide counts when it moves ${Math.round(REGION_CHANGED_SHARE * 100)}%+ of them, and brings it closer when it raises the closeness to the lead by more than ${Math.max(1, rep.noise.points ?? 0)}`);
    for (const s of rep.steps ?? []) lines.push(`  ${String(s.shot).padStart(2)}. hid ${s.hid.length === 1 ? s.hid[0] : `${s.hid.length} objects (${s.hid.slice(0, 3).join(', ')}${s.hid.length > 3 ? ', …' : ''})`}: ${s.closer ? 'CLOSER' : s.changed ? 'CHANGED' : 'no change'} (${(s.share * 100).toFixed(1)}% of the region, mean ${s.mean}${s.closeness ? `; closeness ${s.closeness[0]} -> ${s.closeness[1]}` : ''})`);
    const what = (o: Partial<HideObj>) => `${o.path} (${o.type}${o.name ? `, name "${o.name}"` : ''}, ${o.objects} object${o.objects === 1 ? '' : 's'})`;
    // the best find of the other kind, which brings it closer less: a group beside the object found, or an object beside
    // the objects that blank it together
    const also = (a: NonNullable<HideResult['also']>) => (a.hid
      ? `also: hiding ${a.hid.length > MAX_LISTED ? memberList(a.hid) : a.hid.join(', ')} together brings ${rep.region} closer, less${a.closeness ? ` (closeness ${a.closeness[0]} -> ${a.closeness[1]})` : ''}: several objects together blank it (one object added twice, or blockers that overlap)${a.hid.length <= MAX_HIDE_NAMES && hideArg(a.hid) ? `; confirm: pixelriver scene variants ${rep.scene} ${hideArg(a.hid)}` : ''}`
      : `also: ${what(a)} alone brings ${rep.region} closer, less${a.closeness ? ` (closeness ${a.closeness[0]} with it, ${a.closeness[1]} hidden)` : ''}`);
    if (rep.found) {
      lines.push(`found: ${what(rep.found)}: hiding it brings ${rep.region} closer to the lead${rep.scores ? ` (closeness ${rep.scores.base} with it, ${rep.scores.hidden} hidden)` : ''}`);
      if (rep.trail?.length > 1) lines.push(`path down: ${rep.trail.join(' > ')}`);
      if (rep.why) {
        // its children, named right after what it says of them (before what a run out of shots did not check)
        const kids = rep.together?.length && !rep.group ? ` (its children: ${rep.together.slice(0, 6).join(', ')}${rep.together.length > 6 ? ', …' : ''})` : '';
        // inside if (rep.why) above
        const at = Math.min(...['; the search used its', '; not checked: ', '; to go on: --shots', `; ${MAX_SHOTS} shots is the most`].map((m) => rep.why!.indexOf(m)).filter((i) => i >= 0), rep.why.length);
        lines.push(`note: ${rep.why.slice(0, at)}${kids}${rep.why.slice(at)}`);
      }
      const confirm = hideArg(rep.group && rep.group.hid.length <= MAX_HIDE_NAMES ? rep.group.hid : [rep.found.path]);
      lines.push(`next: look at it in code (its name, its material and its draw order), ${confirm ? `or confirm: pixelriver scene variants ${rep.scene} ${confirm}` : `and hide it there to confirm (its path holds characters a shell would read, so no --hide line is given; ${rep.outDir}/bisect.json has it)`}`);
      if (rep.also) lines.push(also(rep.also));
    } else {
      lines.push(`not found: ${rep.why}`);
      // several objects that blank it together: where the game adds them, and the one --hide that hides them all
      if (rep.group) lines.push(`next: look in code for where ${rep.group.hid.length === 2 ? 'both are' : 'they are'} added (the same object added twice, or one that overlaps another)${rep.group.hid.length <= MAX_HIDE_NAMES && hideArg(rep.group.hid) ? `, or confirm: pixelriver scene variants ${rep.scene} ${hideArg(rep.group.hid)}` : ''}`);
      if (rep.also) lines.push(also(rep.also));
      if (rep.biggest) lines.push(`changes it most: ${what(rep.biggest)}${rep.biggest.closeness ? ` (closeness ${rep.biggest.closeness[0]} with it, ${rep.biggest.closeness[1]} hidden)` : ''}: it draws ${rep.region}${rep.biggest.closeness && rep.biggest.closeness[1] < rep.biggest.closeness[0] ? ', and hiding it takes the region further from the lead' : ''}`);
    }
    if (rep.lights) lines.push(`lights (checked apart, never bisected): hiding ${rep.lights.hid.slice(0, 4).join(', ')}${rep.lights.holds ? ` (and what they hold, ${rep.lights.holds.slice(0, 4).join(', ')}, bisected on its own)` : ''} ${rep.lights.changed ? `also changes ${rep.region} (mean ${rep.lights.mean}): it is lit by them, which says nothing about what draws it` : `does not change ${rep.region}`}`);
    lines.push(`shots: ${rep.outDir}/ (bisect.json lists each)`);
    return reportText(lines);
  }
  lines.push(rep.noise.share === 0 ? 'noise: the base shot again matches it exactly' : `noise: the base shot again differs in ${(rep.noise.share * 100).toFixed(2)}% of pixels: differences under ${countOf(Math.max(1, rep.noise.points), 'point')} of closeness are noise`);
  // not a bisect: runHide wrote a hide run's ranked report
  for (const v of (rep as HideRanked).variants) {
    const what = `${v.name} (hide ${v.knobs.hide})`;
    if (v.status === 'refused') lines.push(`${what}: ${v.error}`);
    else if (v.status === 'no-effect') lines.push(`${what}: no visible change at this framing (it is hidden behind something, off screen, or draws nothing here)`);
    else if (v.status === 'duplicate') lines.push(`${what}: the same frame as ${v.duplicateOf}`);
    for (const w of v.warnings ?? []) lines.push(`${v.name}: ${w}`);
  }
  // the base and the ranked rows carry their regions and overall: rankVariants gives each ranked row its score
  // (scene-variants.mts rankVariants, Object.assign(row, score(...)))
  const cell = (row: HideRanked['base'] | HideRanked['variants'][number]) => row.regions!.map((x) => `${x.name} ${x.closeness ?? '-'}`).join('  ');
  // runHide ranks with scoreCapture, so the base carries its named (rankVariants types its score as Score)
  lines.push(`per hide (closeness 0-100 against the lead; overall = the mean over ${(rep as HideRanked).base.regions.length} ${((rep as HideRanked).base as HideRanked['base'] & ReturnType<typeof scoreCapture>).named ? 'named regions' : 'thirds'}):`);
  for (const name of (rep as HideRanked).ranked) {
    // ranked names the variants rankVariants ranked
    const v = (rep as HideRanked).variants.find((x) => x.name === name)!;
    lines.push(`  ${v.name}  hide ${v.set?.hide ?? v.knobs.hide}  overall ${v.overall} (${v.overall! - (rep as HideRanked).base.overall >= 0 ? '+' : ''}${Math.round((v.overall! - (rep as HideRanked).base.overall) * 10) / 10})  ${cell(v)}`);
  }
  lines.push(`  base  overall ${(rep as HideRanked).base.overall}  ${cell((rep as HideRanked).base)}`);
  if (rep.after && !rep.after.back && !rep.timeMoves) lines.push('warning: the base shot after the hides differs from the first: something did not come back');
  if (rep.sheet) lines.push(`sheet: ${rep.sheet} (a row per region: lead | base | each hide); report: ${rep.outDir}/hide.json`);
  return reportText(lines);
}
