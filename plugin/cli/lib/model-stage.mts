// The model stage: a .glb shown and measured on PixelRiver's own neutral page, with no game server and no game code.
// Chromium (headless, from the game's Playwright) opens one made-up origin whose every answer comes from memory: a blank
// page, the vendored three.js bundle (vendor/three-viewer), the model's bytes and, for the clip check, the kit's
// animation runtime (plugin/kit/three-anim.js and three-pose.js). Every other request is refused and named, so nothing
// is fetched from the network. The browser is closed on every path.
//
// `pixelriver model shot <file.glb> --out <png>` (shootModel, the step type model.shot): four sides of the model in one
// picture (front, right, back, left: the model turns on its own vertical axis under one fixed camera), on a ground with
// metre marks beside a 1.8 m bar, under the bundle's room light. A rigged model is shown in its rest pose (the file's
// node transforms), the same every time; `--clip <name> [--at <seconds>]` poses it on a clip instead. A small model (under
// a third of the three-quarter view's height) gets a close view too, framed to itself beside a stick ticked to its size.
//
// The clip check (checkClips, the step type rig.check): with the three probe installed on the stage page, the kit's
// animation runtime plays every state of the states file (every clip when there is none) and the rig probe measures
// each (rig-probe.mts: twist, bends, joints bent backwards, override). It fails when nothing was measured, when a state
// was never entered, and on the rig codes the recipe lists. Foot slide and loop rate need a game's ground speed: they
// are not judged here.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Browser, Page, Route } from 'playwright';
import { readAnimStates } from '../../kit/three-anim.js';
import type { AnimStates } from '../../kit/three-anim.js';
import { chromiumState, browserProblem } from './browser-install.mts';
import { errorMessage, field } from './guards.mts';
import { CliError, count as countOf } from './output.mts';
import { CLI_ROOT, toPosix } from './paths.mts';
import { launchWebgl } from './playtest.mts';
import { INSTALL_BROWSER_COMMAND, PLAYWRIGHT_INSTALL_STEPS, resolvePlaywright } from './resolve-playwright.mts';
import type { ResolvedPlaywright } from './resolve-playwright.mts';
import { rigFindings } from './rig-probe.mts';
import type { RigLimits } from './rig-probe.mts';
import { capped, dataUrlBytes, THREE_PROBE_SCRIPT } from './three-probe.mts';
import { hashBytes } from './recipes/hash.mts';
import { recordStep } from './recipes/recorder.mts';
import type { StepRecorder } from './recipes/recorder.mts';
import { stageClipProbe, stageDrawProbe, stageFrameProbe, stageLoadProbe, stagePosesProbe } from './model-stage.page.mjs';
import type { StageBox, StageCell, StageClip, StageMarker, StagePlan, StageStatePlan, StageStateResult } from './model-stage.page.mjs';
import { parseGlb } from './glb.mts';
import { markerKind } from './glb-held.mts';

export { stageClipProbe, stageDrawProbe, stageFrameProbe, stageLoadProbe, stagePosesProbe };
export type { StageBox, StageCell, StageClip, StagePlan, StageStatePlan, StageStateResult };

/** The stage page's origin: made up, answered from memory only. */
export const STAGE_ORIGIN = 'http://pixelriver-stage.localhost';
/** The four views: their names and the model's turn about its vertical axis (glTF's front faces +z, the camera). */
export const STAGE_VIEWS: readonly { name: string; turn: number }[] = Object.freeze([
  { name: 'front', turn: 0 },
  { name: 'right', turn: 90 },
  { name: 'back', turn: 180 },
  { name: 'left', turn: 270 },
]);
/** The picture's size when none is asked, and the side limits. */
export const SHOT_SIZE = Object.freeze({ width: 1600, height: 640 });
export const SHOT_SIDE = Object.freeze({ min: 256, max: 4096 });
/**
 * The three-quarter view (its own picture beside the four sides): the model turned so its front and its right side face
 * the camera, seen from higher up, as a game's camera mostly sees it.
 */
export const ANGLE_VIEW = Object.freeze({ name: 'three-quarter', turn: 40, elevationDeg: 30, width: 1200, height: 900 });
/** A clip strip: the poses drawn of each clip, from its start to its end, and each pose's cell in pixels. */
export const STRIP_POSES = Object.freeze({ count: 6, cellWidth: 300, cellHeight: 400 });
/** The bar beside the model: a person's height, its first metre in another colour. */
export const BAR_HEIGHT = 1.8;
/** The camera: its vertical field of view, how far it looks down, and the share of the frame kept clear at the edges. */
export const STAGE_CAMERA = Object.freeze({ fovDeg: 30, elevationDeg: 10, margin: 0.08 });
/** The clip check's fixed step (seconds) and the longest it plays one state. */
export const CLIP_DT = 1 / 30;
export const CLIP_MAX_SECONDS = 30;
/** The rig codes the stage judges, and those it leaves to a running game (they need its ground speed). */
export const STAGE_RIG_CODES: readonly string[] = Object.freeze(['rig-twist', 'rig-bend', 'rig-lean', 'rig-crank', 'rig-backwards', 'rig-override']);
const NOT_ON_STAGE = new Set(['rig-foot-slide', 'rig-rate']);
/** Caps on the stage's page calls. */
const LOAD_MS = 60_000;
const DRAW_MS = 60_000;
const CLIPS_MS = 180_000;

const COLOURS = Object.freeze({ background: '#b4b7bb', ground: '#8e9298', grid: '#6c7076', axis: '#3e4147', text: '#121418', halo: 'rgba(255,255,255,0.85)', border: '#55595f', warn: '#a3141b', marker: '#d4147a' });
const BAR_PARTS = Object.freeze([
  { to: 1, colour: '#2f6fde', label: '1 m' },
  { to: BAR_HEIGHT, colour: '#f4f4f4', label: '1.8 m' },
]);

type Vec = [number, number, number];

/** The picture's size from `WxH` (each side 256 to 4096), or the reason it is not one. */
export function parseShotSize(text: string): { width: number; height: number } | { problem: string } {
  const m = /^(\d{1,5})x(\d{1,5})$/i.exec(text.trim());
  if (!m) return { problem: `--size is WxH in pixels (e.g. ${SHOT_SIZE.width}x${SHOT_SIZE.height}), not "${text.slice(0, 40)}"` };
  const width = Number(m[1]);
  const height = Number(m[2]);
  if ([width, height].some((n) => n < SHOT_SIDE.min || n > SHOT_SIDE.max)) return { problem: `--size ${width}x${height}: each side is ${SHOT_SIDE.min} to ${SHOT_SIDE.max} pixels` };
  return { width, height };
}

/** The four views' cells: in a row when the picture is at least twice as wide as tall, else two by two. Equal cells. */
export function stageLayout(width: number, height: number): StageCell[] {
  const row = width / height >= 2;
  const cols = row ? 4 : 2;
  const rows = row ? 1 : 2;
  const w = Math.floor(width / cols);
  const h = Math.floor(height / rows);
  return STAGE_VIEWS.map((v, i) => ({ x: (i % cols) * w, y: Math.floor(i / cols) * h, w, h, name: v.name, turn: v.turn }));
}

/**
 * The camera that fits `box` whole, looking at its centre from the front (+z), raised `elevationDeg`: the distance at
 * which every corner is inside the frame with `margin` of it kept clear at each edge. In the camera's axes a corner
 * at (x, y, z) from the centre (z towards the camera) is in frame from distance d when |x| <= tanH (1 - margin)
 * (d - z), and the same for y with tanV: d is the largest of z + |x| / (tanH (1 - margin)) and z + |y| / (tanV
 * (1 - margin)) over the corners.
 */
export function fitCamera(box: StageBox, { fovDeg = STAGE_CAMERA.fovDeg, aspect, elevationDeg = STAGE_CAMERA.elevationDeg, margin = STAGE_CAMERA.margin }: { fovDeg?: number; aspect: number; elevationDeg?: number; margin?: number }) {
  const e = (elevationDeg * Math.PI) / 180;
  const target: Vec = [0, 1, 2].map((k) => (box.min[k] + box.max[k]) / 2) as Vec;
  const back: Vec = [0, Math.sin(e), Math.cos(e)];
  const up: Vec = [0, Math.cos(e), -Math.sin(e)];
  const tanV = Math.tan((fovDeg * Math.PI) / 360) * (1 - margin);
  const tanH = tanV * aspect;
  let distance = 0;
  let nearest = -Infinity;
  let farthest = Infinity;
  for (const cx of [box.min[0], box.max[0]]) {
    for (const cy of [box.min[1], box.max[1]]) {
      for (const cz of [box.min[2], box.max[2]]) {
        const v: Vec = [cx - target[0], cy - target[1], cz - target[2]];
        const x = v[0];
        const y = v[1] * up[1] + v[2] * up[2];
        const z = v[1] * back[1] + v[2] * back[2];
        distance = Math.max(distance, z + Math.abs(x) / tanH, z + Math.abs(y) / tanV);
        nearest = Math.max(nearest, z);
        farthest = Math.min(farthest, z);
      }
    }
  }
  const position: Vec = [target[0], target[1] + distance * back[1], target[2] + distance * back[2]];
  return { target, position, distance, near: Math.max(0.01, (distance - nearest) * 0.5), far: (distance - farthest) * 2 };
}

/**
 * The ground for a model reaching `extent` metres from its axis: a grid of 1 m squares (10 m past 100 m) at least
 * one square past the extent, and the step between its numbered marks (at most about ten numbers across).
 */
export function groundMarks(extent: number) {
  const step = extent > 100 ? 10 : 1;
  const half = Math.max(step, Math.ceil(extent / step) * step);
  const labelStep = step * Math.max(1, Math.ceil((2 * half) / step / 10));
  return { half, step, labelStep };
}

/** What a plan may draw besides the four sides: other cells, the camera's height, a strip's clip, a caption, the marker nodes. */
export type PlanParts = { cells?: StageCell[]; elevationDeg?: number; clip?: string | null; caption?: StagePlan['caption']; markers?: boolean };

/**
 * What the stage draws for a model whose bounds over its turns (and poses) are `box` (centred on the axis), in a picture
 * of `width` x `height`: the cells (the four sides unless `parts` gives others), the bar beside the model, the ground and
 * its numbered marks along the front, and one camera that fits the model, the bar and the marks in every cell, raised
 * `elevationDeg`; a strip's clip and the caption along the foot.
 */
export function stagePlan(box: StageBox, width: number, height: number, parts: PlanParts = {}): StagePlan {
  const cells = parts.cells ?? stageLayout(width, height);
  const size = Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2], 0.1);
  const gap = Math.max(0.15, size * 0.08);
  const barWidth = Math.min(0.3, Math.max(0.06, size * 0.02));
  const barX = box.max[0] + gap + barWidth / 2;
  const markZ = box.max[2] + gap;
  const reach = Math.max(-box.min[0], barX + barWidth, -box.min[2], markZ);
  const ground = groundMarks(reach + gap);
  const first = Math.ceil(-ground.half / ground.labelStep) * ground.labelStep;
  const marks: StagePlan['marks'] = [];
  for (let x = first; x <= ground.half + 1e-9; x += ground.labelStep) marks.push({ x, z: markZ, text: x === 0 ? '0 m' : String(x) });
  // room right of the bar for its labels ("1.8 m"): about a fifth of the height in view
  const tall = Math.max(box.max[1], BAR_HEIGHT) - Math.min(box.min[1], 0);
  const fit: StageBox = {
    min: [box.min[0], Math.min(box.min[1], 0), box.min[2]],
    max: [barX + barWidth / 2 + tall * 0.2, Math.max(box.max[1], BAR_HEIGHT), markZ],
  };
  const aspect = cells[0].w / cells[0].h;
  const cam = fitCamera(fit, { aspect, elevationDeg: parts.elevationDeg ?? STAGE_CAMERA.elevationDeg });
  const font = { big: Math.round(Math.min(28, Math.max(12, cells[0].h * 0.04))), small: Math.round(Math.min(20, Math.max(10, cells[0].h * 0.028))) };
  // the solid ground reaches past the frame's foot and well behind the model, so its edge is never seen in front
  const floor = Math.max(ground.half, Math.ceil(cam.distance * 3));
  return {
    width,
    height,
    cells,
    camera: { fov: STAGE_CAMERA.fovDeg, aspect, near: cam.near, far: Math.max(cam.far, cam.distance + floor * 2), position: cam.position, target: cam.target },
    ground: { half: ground.half, step: ground.step, floor },
    bar: { x: barX, z: 0, width: barWidth, parts: BAR_PARTS.map((p) => ({ ...p })) },
    marks,
    colours: { ground: COLOURS.ground, grid: COLOURS.grid, axis: COLOURS.axis, text: COLOURS.text, halo: COLOURS.halo, border: COLOURS.border, warn: COLOURS.warn, marker: COLOURS.marker },
    font,
    clip: parts.clip ?? null,
    caption: parts.caption ?? null,
    markers: parts.markers ?? false,
  };
}

/** The three-quarter view's plan: one cell, the model turned ANGLE_VIEW.turn, the camera raised ANGLE_VIEW.elevationDeg. */
export function anglePlan(box: StageBox, caption: StagePlan['caption'] = null, markers = false): StagePlan {
  const { width, height } = ANGLE_VIEW;
  return stagePlan(box, width, height, { cells: [{ x: 0, y: 0, w: width, h: height, name: ANGLE_VIEW.name, turn: ANGLE_VIEW.turn }], elevationDeg: ANGLE_VIEW.elevationDeg, caption, markers });
}

/**
 * The marker nodes a .glb carries (empties named grip, muzzle, support or fore: glb-held.mts markerKind, the names the
 * hold check and the kit's hold helper read), each by its node index and name, in node order; none for a file that does
 * not parse (the stage then refuses it with the loader's words).
 */
export function markerNodes(bytes: Buffer): StageMarker[] {
  let gltf: ReturnType<typeof parseGlb>['gltf'];
  try {
    gltf = parseGlb(bytes).gltf;
  } catch {
    return [];
  }
  const nodes: unknown[] = Array.isArray(gltf.nodes) ? gltf.nodes : [];
  const joints = new Set((Array.isArray(gltf.skins) ? gltf.skins : []).flatMap((s: unknown) => {
    const j = field(s, 'joints');
    return Array.isArray(j) ? j : [];
  }));
  return nodes.flatMap((n, i) => {
    if (Number.isInteger(field(n, 'mesh')) || joints.has(i) || Number.isInteger(field(n, 'camera'))) return [];
    const name = field(n, 'name');
    return typeof name === 'string' && markerKind(name) !== null ? [{ node: i, name }] : [];
  });
}

/**
 * The times a strip poses a clip `seconds` long at: `poses` of them from its start to its end, the last just inside it
 * (a looping clip's end is its start again). Rounded to the millisecond.
 */
export function stripTimes(seconds: number, poses: number): number[] {
  const end = Math.max(0, seconds) * 0.999;
  return Array.from({ length: poses }, (_, i) => Math.round(((end * i) / (poses - 1)) * 1000) / 1000);
}

/** A clip strip's plan: one cell per pose in a row, from the three-quarter view, each named by its time (the first by the clip too). */
export function stripPlan(box: StageBox, clip: string, times: readonly number[]): StagePlan {
  const w = STRIP_POSES.cellWidth;
  const h = STRIP_POSES.cellHeight;
  const cells = times.map((t, i) => ({ x: i * w, y: 0, w, h, name: i === 0 ? `${clip} ${t} s` : `${t} s`, turn: ANGLE_VIEW.turn, at: t }));
  return stagePlan(box, w * times.length, h, { cells, elevationDeg: ANGLE_VIEW.elevationDeg, clip });
}

/**
 * The close view (beside the three-quarter view, for a small thing): the same turn and height, framed to the model
 * alone so it fills about `fill` of the picture, beside a short stick of tick marks scaled to it. Made when the model is
 * under `under` of the three-quarter view's height: that view is framed for the 1.8 m bar, so a small thing is a speck
 * in it.
 */
export const CLOSE_VIEW = Object.freeze({ name: 'close-up', turn: ANGLE_VIEW.turn, elevationDeg: ANGLE_VIEW.elevationDeg, width: 1200, height: 900, fill: 0.7, under: 1 / 3 });
/** The steps a close view's stick is ticked at (m): the smallest that gives it at most five ticks. */
const TICK_STEPS = Object.freeze([0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5]);
/** A tick's label: centimetres under a metre, else metres. */
export const tickLabel = (m: number) => (m < 1 ? `${Math.round(m * 100)} cm` : `${Math.round(m * 100) / 100} m`);

/** The share of the picture's height a camera shows `box` at: its corners projected, top to bottom (the camera level, world +Y up). */
function shownHeight(box: StageBox, cam: StagePlan['camera']): number {
  const f = [0, 1, 2].map((k) => cam.target[k] - cam.position[k]);
  const fl = Math.hypot(...f);
  const fw = f.map((v) => v / fl);
  // right = forward x up(0,1,0), then the camera's own up = right x forward
  const rl = Math.hypot(fw[2], fw[0]);
  const right = [-fw[2] / rl, 0, fw[0] / rl];
  const up = [right[1] * fw[2] - right[2] * fw[1], right[2] * fw[0] - right[0] * fw[2], right[0] * fw[1] - right[1] * fw[0]];
  const tan = Math.tan((cam.fov * Math.PI) / 360);
  const ys: number[] = [];
  for (const x of [box.min[0], box.max[0]]) for (const y of [box.min[1], box.max[1]]) for (const z of [box.min[2], box.max[2]]) {
    const d = [x - cam.position[0], y - cam.position[1], z - cam.position[2]];
    const depth = d[0] * fw[0] + d[1] * fw[1] + d[2] * fw[2];
    ys.push((d[0] * up[0] + d[1] * up[1] + d[2] * up[2]) / (depth * tan));
  }
  return (Math.max(...ys) - Math.min(...ys)) / 2;
}

/**
 * The close view's plan for a model whose bounds over its turn are `box`, or null when the three-quarter view `angle`
 * (anglePlan of the same box) shows it at `under` of the picture's height or more. The stick stands beside the model, ticked at
 * the smallest of TICK_STEPS that gives at most five ticks up to its height (each tick labelled, the ticks in turn blue
 * and white); the ground's grid is ruled at the same step; one camera fits the model, the stick and its labels with
 * the frame's margin set so the model fills about `fill` of the picture.
 */
export function closePlan(box: StageBox, angle: StagePlan, caption: StagePlan['caption'] = null, markers = false): StagePlan | null {
  const ext = [0, 1, 2].map((k) => box.max[k] - box.min[k]);
  const size = Math.max(...ext);
  if (!(size > 0) || shownHeight(box, angle.camera) >= CLOSE_VIEW.under) return null;
  const tall = box.max[1] - Math.min(box.min[1], 0);
  const stick = tall > size * 0.05 ? tall : size;
  const step = TICK_STEPS.find((s) => stick / s <= 5) ?? TICK_STEPS[TICK_STEPS.length - 1];
  const ticks = Math.max(1, Math.floor(stick / step + 1e-9));
  const parts = Array.from({ length: ticks }, (_, i) => ({ to: (i + 1) * step, colour: BAR_PARTS[i % 2].colour, label: tickLabel((i + 1) * step) }));
  const gap = size * 0.12;
  const barWidth = Math.max(0.003, size * 0.03);
  const barX = box.max[0] + gap + barWidth / 2;
  const fit: StageBox = {
    min: [box.min[0], Math.min(box.min[1], 0), box.min[2]],
    max: [barX + barWidth / 2 + size * 0.25, Math.max(box.max[1], ticks * step), box.max[2]],
  };
  const { width, height } = CLOSE_VIEW;
  const aspect = width / height;
  const c = fitCamera(fit, { aspect, elevationDeg: CLOSE_VIEW.elevationDeg, margin: (1 - CLOSE_VIEW.fill) / 2 });
  const reach = Math.max(-fit.min[0], fit.max[0], -fit.min[2], fit.max[2]) + gap;
  const half = Math.ceil(reach / step) * step;
  const floor = Math.max(half, Math.ceil(c.distance * 3));
  return {
    width,
    height,
    cells: [{ x: 0, y: 0, w: width, h: height, name: CLOSE_VIEW.name, turn: CLOSE_VIEW.turn }],
    camera: { fov: STAGE_CAMERA.fovDeg, aspect, near: Math.min(c.near, c.distance * 0.1), far: Math.max(c.far, c.distance + floor * 2), position: c.position, target: c.target },
    ground: { half, step, floor },
    bar: { x: barX, z: 0, width: barWidth, parts },
    marks: [],
    colours: { ...angle.colours },
    font: { ...angle.font },
    clip: null,
    caption,
    markers,
  };
}

/** The pictures beside a shot: its three-quarter view, its close view, and its strip for the clip at `index` (from 1). */
export function shotSibling(out: string, which: 'angle' | 'close' | number): string {
  return out.replace(/\.png$/i, which === 'angle' ? '-angle.png' : which === 'close' ? '-close.png' : `-clip-${which}.png`);
}

/** A state that stays: a one-shot with no `then` (three-anim.js). */
const stays = (def: AnimStates['states'][string]) => def.once === true && def.then === undefined;
/** Does a transition leave state `id` (three-anim.js accepts: "*" is every state but its `to` and the states that stay). */
const leaves = (t: AnimStates['transitions'][number], id: string, defs: AnimStates['states']) => (t.from === '*' ? id !== t.to && !stays(defs[id] ?? {}) : Array.isArray(t.from) ? t.from.includes(id) : t.from === id);

/**
 * How the clip check reaches and plays each state of `states` (as readAnimStates gives it, `lengths` each clip's
 * seconds): the shortest chain from the default state (fire a trigger; wait for a one-shot's return to its `then`), then
 * each band at its speed (or the clip) for its clip's length. A state no chain reaches gets an empty chain: it is not
 * entered, and the check says so.
 */
export function clipPlans(states: AnimStates, lengths: ReadonlyMap<string, number>): StageStatePlan[] {
  const speedIn = (id: string) => states.states[id]?.bands?.[0]?.speed ?? 0;
  const chains = new Map<string, StageStatePlan['chain']>([[states.default, []]]);
  const queue = [states.default];
  while (queue.length) {
    const id = queue.shift()!;
    const def = states.states[id];
    const next: Array<[string, StageStatePlan['chain'][number]]> = states.transitions.filter((t) => leaves(t, id, states.states)).map((t) => [t.to, { fire: t.on, speed: speedIn(id) }]);
    if (def.once && def.then !== undefined) next.push([def.then, { until: def.then, speed: 0 }]);
    for (const [to, step] of next) {
      if (chains.has(to)) continue;
      chains.set(to, [...chains.get(id)!, step]);
      queue.push(to);
    }
  }
  const secs = (clip: string) => Math.min(CLIP_MAX_SECONDS, lengths.get(clip) ?? 0);
  return Object.entries(states.states).map(([id, def]) => ({
    state: id,
    chain: chains.get(id) ?? [],
    play: def.bands ? def.bands.map((b) => ({ speed: b.speed, seconds: secs(b.clip) })) : [{ speed: 0, seconds: secs(def.clip!) }],
  }));
}

/** One rig finding of the clip check: the state it was measured in, the rig, and the finding's code, value and limit. */
export type ClipFinding = { state: string; rig: string; code: string; bone?: string; clip?: string | null; value: number | null; limit: number | number[]; short: string };
/** One reason the clip check failed: the measure (a rig code, anim-state-unseen, rig-not-measured), its limit and where. */
export type ClipFailure = { measure: string; limit: number | number[] | null; value?: number | null; state?: string; message: string };

/**
 * The clip check's verdict from what the stage played (`results`, one a state or clip) and the runtime's `entered`
 * counts: it fails when nothing was measured (no skinned rig sampled), when a state was never entered, and on each
 * finding whose code is in `failOn`. Foot slide and loop rate are left out (they need a game's ground speed).
 * `measured` lists every finding with its state, value and limit; `failed` each reason it failed.
 */
export function judgeClipCheck({ entered, results, failOn = [], limits = {} }: { entered: Readonly<Record<string, number>>; results: readonly StageStateResult[]; failOn?: readonly string[]; limits?: Partial<RigLimits> }) {
  const findings: ClipFinding[] = [];
  let samples = 0;
  const rigs = new Set<string>();
  for (const r of results) {
    for (const rig of r.summary?.rigs ?? []) {
      if (!rig.samples) continue;
      rigs.add(rig.id);
      samples += rig.samples;
      for (const f of rigFindings(rig, limits)) {
        if (NOT_ON_STAGE.has(f.code)) continue;
        findings.push({ state: r.state, rig: rig.id, code: f.code, ...(f.bone ? { bone: f.bone } : {}), ...(f.clip ? { clip: f.clip } : {}), value: f.value, limit: f.limit, short: f.short });
      }
    }
  }
  const failed: ClipFailure[] = [];
  if (!samples) failed.push({ measure: 'rig-not-measured', limit: null, message: 'nothing was measured: no skinned rig was sampled while the clips played (a model with no skin, or no clip to play)' });
  const unseen = results.filter((r) => !((entered[r.state] ?? 0) > 0));
  for (const r of unseen) failed.push({ measure: 'anim-state-unseen', limit: 1, value: 0, state: r.state, message: `the state "${r.state}" was never entered${r.refused ? `: ${r.refused}` : ': no chain of triggers from the default state reached it'}` });
  for (const f of findings) if (failOn.includes(f.code)) failed.push({ measure: f.code, limit: f.limit, value: f.value, state: f.state, message: `${f.short} in the state "${f.state}"` });
  return {
    ok: failed.length === 0,
    measured: {
      states: results.length,
      rigs: [...rigs],
      samples,
      entered: { ...entered },
      unseen: unseen.map((r) => r.state),
      findings: findings.map(({ short: _short, ...f }) => f),
    },
    findings,
    failed,
  };
}

/**
 * Whether the stage can run for the game in `gameDir`: a Playwright that resolves from it and the Chromium build it
 * launches. When not, `reason` says why and `command` what to run in the game folder. `resolve` is a seam for tests.
 */
export function stageReady(gameDir: string, { env = process.env, resolve = resolvePlaywright }: { env?: Record<string, string | undefined>; resolve?: typeof resolvePlaywright } = {}): { ready: true; reason: null; command: null } | { ready: false; reason: string; command: string } {
  const pw = resolve(gameDir, { env, game: true });
  if (!pw) return { ready: false, reason: 'Playwright is not installed for this game', command: PLAYWRIGHT_INSTALL_STEPS };
  if (!chromiumState(pw).ready) return { ready: false, reason: browserProblem(pw) ?? 'Chromium for Playwright is not installed', command: INSTALL_BROWSER_COMMAND };
  return { ready: true, reason: null, command: null };
}

/** The files the stage page may load, by path: what each is and its bytes. */
type StageFile = { type: string; bytes: Buffer | string };
const KIT = path.join(CLI_ROOT, '..', 'kit');
const BUNDLE = path.join(CLI_ROOT, 'vendor', 'three-viewer', 'three-viewer.mjs');
const PAGE = '<!doctype html><html><head><meta charset="utf-8"><title>PixelRiver model stage</title></head><body style="margin:0"></body></html>';
const JS = 'text/javascript; charset=utf-8';

/** A stage page in a browser: the page, the requests it refused, the page's errors, and close (on every path). */
export type StageSession = { page: Page; blocked: string[]; pageErrors: string[]; close: () => Promise<void> };

/**
 * Launch Chromium from `pw` and open the stage page with `model`'s bytes behind it. With `probe` the three probe is
 * installed before anything loads, and the kit's animation runtime is served (`runtime`: another module in its place,
 * a test's). An abort of `signal` closes the browser.
 */
export async function openStage(pw: ResolvedPlaywright, { model, dir, probe = false, runtime = null, signal }: { model: Buffer; dir: string; probe?: boolean; runtime?: string | null; signal?: AbortSignal }): Promise<StageSession> {
  const files = new Map<string, StageFile>([
    ['/', { type: 'text/html; charset=utf-8', bytes: PAGE }],
    ['/three-viewer.mjs', { type: JS, bytes: readFileSync(BUNDLE) }],
    ['/model.glb', { type: 'model/gltf-binary', bytes: model }],
  ]);
  if (probe) {
    files.set('/kit/three-anim.js', { type: JS, bytes: readFileSync(path.join(KIT, 'three-anim.js')) });
    files.set('/kit/three-pose.js', { type: JS, bytes: readFileSync(path.join(KIT, 'three-pose.js')) });
    if (runtime) files.set('/kit/runtime.js', { type: JS, bytes: readFileSync(runtime) });
  }
  const browser: Browser = await launchWebgl(pw.chromium, {}, { pw, dir });
  const close = async () => {
    await browser.close().catch(() => {});
  };
  const onAbort = () => void close();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const context = await browser.newContext({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
    if (probe) await context.addInitScript({ content: THREE_PROBE_SCRIPT });
    const blocked: string[] = [];
    await context.route('**/*', (route: Route) => {
      const url = new URL(route.request().url());
      const file = url.origin === STAGE_ORIGIN ? files.get(url.pathname) : undefined;
      if (!file) {
        if (url.pathname !== '/favicon.ico' && blocked.length < 20) blocked.push(`${url.origin}${url.pathname}`);
        return route.abort('blockedbyclient');
      }
      return route.fulfill({ status: 200, contentType: file.type, body: file.bytes, headers: { 'cache-control': 'no-store' } });
    });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => {
      if (pageErrors.length < 20) pageErrors.push(String(err.message ?? err).split('\n')[0].slice(0, 300));
    });
    await page.goto(`${STAGE_ORIGIN}/`, { waitUntil: 'load', timeout: 30_000 });
    return {
      page,
      blocked,
      pageErrors,
      close: async () => {
        signal?.removeEventListener('abort', onAbort);
        await close();
      },
    };
  } catch (err) {
    signal?.removeEventListener('abort', onAbort);
    await close();
    throw err;
  }
}

const refuse = (message: string, code: string, fix: string) => new CliError(message, 1, { error: { code, fix } });

/** A page call capped at `ms`: its answer, or a CliError naming `what` when the page did not answer in time. */
export async function pageCall<T>(call: Promise<T>, ms: number, what: string): Promise<T> {
  const TIMED_OUT = Symbol('timed out');
  const r = await capped(call, ms, TIMED_OUT);
  if (r === TIMED_OUT) throw refuse(`the stage did not ${what} within ${Math.round(ms / 1000)} s`, 'stage-timeout', 'a model this large may need a GPU: try again, or optimize it first (pixelriver model optimize)');
  return r as T;
}

/** Playwright for the stage, or a refusal saying what to install in the game folder. */
function stagePlaywright(gameDir: string, find: typeof resolvePlaywright, env: Record<string, string | undefined>) {
  const pw = find(gameDir, { env, game: true });
  if (!pw) throw refuse('the model stage needs Chromium from Playwright, and Playwright is not installed for this game', 'stage-no-playwright', `in the game folder run: ${PLAYWRIGHT_INSTALL_STEPS}`);
  return pw;
}

/** The model's bytes, refused unless it is a .glb that exists. */
function readModel(file: string, shown: string): Buffer {
  if (!existsSync(file)) throw refuse(`${shown} does not exist`, 'stage-model-missing', 'name the .glb file to show');
  if (!/\.glb$/i.test(file)) throw refuse(`${shown} is not a .glb`, 'stage-model-unreadable', 'convert it to a binary glTF (.glb) first');
  return readFileSync(file);
}

/** Load the model on the stage page (with the marker nodes to draw, `markers`); a model that does not load is refused with the loader's words. */
async function loadOnStage(s: StageSession, shown: string, markers: StageMarker[] = []) {
  const loaded = await pageCall(s.page.evaluate(stageLoadProbe, { lib: '/three-viewer.mjs', model: '/model.glb', background: COLOURS.background, markers }), LOAD_MS, `load ${shown}`);
  if ('error' in loaded) {
    const refusedTo = s.blocked.length ? ` (the stage refused ${s.blocked.join(', ')}: a .glb must hold its own buffers and textures)` : '';
    throw refuse(`${shown} did not load on the stage: ${loaded.error}${refusedTo}`, 'stage-model-unreadable', 'open it in a glTF viewer or pixelriver model check to see what is wrong, then export it again as one .glb');
  }
  return loaded;
}

/**
 * The pose a shot asks for, held to the model's `clips` (as the stage loaded them): refused when the clip is not one of
 * them or the time is past its end. No clip is the rest pose.
 */
export function checkPose(clips: readonly StageClip[], clip: string | null, at: number | null, shown: string): void {
  if (clip === null) return;
  const c = clips.find((x) => x.name === clip);
  if (!c) throw refuse(`${shown} has no clip "${clip}" (its clips: ${clips.map((x) => `"${x.name}"`).join(', ') || 'none'})`, 'stage-clip-unknown', 'name one of its clips, or leave --clip out for the rest pose');
  const end = Math.round(c.seconds * 1000) / 1000;
  if ((at ?? 0) > c.seconds) throw refuse(`--at ${at} is past the end of "${clip}" (${end} s long)`, 'stage-at-invalid', `give a time from 0 to ${end}`);
}

/** The picture the stage drew (a PNG data URL) as bytes, or a refusal when it gave none. */
export function shotPng(dataUrl: string): Buffer {
  const got = dataUrlBytes(dataUrl);
  if (!got) throw refuse('the stage gave no picture', 'stage-draw-failed', 'run it again; if it keeps failing, report it as a PixelRiver bug');
  return got;
}

/**
 * Whether the model's front was named before the shot (a recipe's front check and turn): the view it was named in and
 * the turn applied (`named` null: nobody named it, and it was handed on as it came).
 */
export type ShotFront = { named: string | null; turn: number | null };

/** The caption a shot carries for its front: the turn applied and the view it was named in, or a warning that it was not. */
export function frontCaption(front: ShotFront): NonNullable<StagePlan['caption']> {
  if (front.named === null) return { text: 'front not confirmed: shown as it came', warn: true };
  return { text: front.turn ? `front: turned ${front.turn}° (named in the ${front.named} view)` : `front: as it came (named in the ${front.named} view)`, warn: false };
}

/** What shootModel takes. */
export type ShootOptions = {
  file: string; out: string; cwd: string; project: string | null;
  size?: { width: number; height: number }; clip?: string | null; at?: number | null;
  /** The front as a recipe run named it (absent: nothing is said of the front). */
  front?: ShotFront | null;
  /** The options the person gave (a one-step receipt's `asked`). */
  asked?: string[];
  recorder?: StepRecorder; signal?: AbortSignal; env?: Record<string, string | undefined>; resolvePlaywright?: typeof resolvePlaywright;
};

/**
 * Draw the four views of the .glb `file` into the PNG `out` and its three-quarter view from above beside it
 * (`<out>-angle.png`), a small model's close view (`<out>-close.png`: closePlan), and each clip of the model as a strip
 * of STRIP_POSES.count poses from the three-quarter view (`<out>-clip-<n>.png`), all in one browser session; then record the step (model.shot: its one-step receipt in a
 * project, or the recorder's record in a recipe run). Refused, with nothing written: a file that is not a .glb or does
 * not load, a clip the model lacks, a time past the clip's end, a model with nothing to show, no Playwright or Chromium.
 */
export async function shootModel(o: ShootOptions) {
  const startedAt = new Date();
  const env = o.env ?? process.env;
  const shown = (f: string) => toPosix(path.relative(o.cwd, f)) || toPosix(f);
  const size = o.size ?? { width: SHOT_SIZE.width, height: SHOT_SIZE.height };
  const clip = o.clip ?? null;
  const at = clip === null ? null : (o.at ?? 0);
  if (!/\.png$/i.test(o.out)) throw refuse(`--out ${shown(o.out)} is not a .png`, 'stage-out-invalid', 'name the picture <something>.png');
  const bytes = readModel(o.file, shown(o.file));
  const gameDir = o.project ?? o.cwd;
  const pw = stagePlaywright(gameDir, o.resolvePlaywright ?? resolvePlaywright, env);
  const caption = o.front ? frontCaption(o.front) : null;
  // the marker nodes it carries (grip, muzzle), drawn and named in the four sides and the three-quarter view
  const markers = markerNodes(bytes);
  const s = await openStage(pw, { model: bytes, dir: gameDir, signal: o.signal });
  let png: Buffer;
  let anglePng: Buffer;
  let close: { png: Buffer; tick: number } | null = null;
  const strips: Array<{ clip: string; seconds: number; times: number[]; png: Buffer }> = [];
  let loaded: Exclude<Awaited<ReturnType<typeof stageLoadProbe>>, { error: string }>;
  let own: StageBox;
  let box: StageBox;
  try {
    loaded = await loadOnStage(s, shown(o.file), markers);
    checkPose(loaded.clips, clip, at, shown(o.file));
    const framed = await pageCall(s.page.evaluate(stageFrameProbe, { clip, at: at ?? 0, turns: STAGE_VIEWS.map((v) => v.turn) }), DRAW_MS, `pose ${shown(o.file)}`);
    if (framed.empty) throw refuse(`${shown(o.file)} has nothing to show: no mesh with vertices`, 'stage-model-empty', 'export the model with its meshes');
    own = framed.own;
    box = framed.box;
    const plan = stagePlan(box, size.width, size.height, { caption, markers: markers.length > 0 });
    png = shotPng((await pageCall(s.page.evaluate(stageDrawProbe, plan), DRAW_MS, `draw ${shown(o.file)}`)).png);
    // the same pose from the three-quarter view: framed on its own turn, so the model fills the picture
    const angled = await pageCall(s.page.evaluate(stageFrameProbe, { clip, at: at ?? 0, turns: [ANGLE_VIEW.turn] }), DRAW_MS, `pose ${shown(o.file)}`);
    if (angled.empty) throw refuse(`${shown(o.file)} has nothing to show: no mesh with vertices`, 'stage-model-empty', 'export the model with its meshes');
    const aPlan = anglePlan(angled.box, caption, markers.length > 0);
    anglePng = shotPng((await pageCall(s.page.evaluate(stageDrawProbe, aPlan), DRAW_MS, `draw ${shown(o.file)}`)).png);
    // a small thing again, framed to itself beside a stick scaled to it (the three-quarter view keeps its true scale)
    const cPlan = closePlan(angled.box, aPlan, caption, markers.length > 0);
    if (cPlan) close = { png: shotPng((await pageCall(s.page.evaluate(stageDrawProbe, cPlan), DRAW_MS, `draw ${shown(o.file)}`)).png), tick: cPlan.ground.step };
    for (const c of loaded.clips) {
      const times = stripTimes(c.seconds, STRIP_POSES.count);
      const posed = await pageCall(s.page.evaluate(stagePosesProbe, { clip: c.name, times, turn: ANGLE_VIEW.turn }), DRAW_MS, `pose ${shown(o.file)} on "${c.name}"`);
      if (posed.empty) continue;
      const drawn = await pageCall(s.page.evaluate(stageDrawProbe, stripPlan(posed.box, c.name, times)), DRAW_MS, `draw "${c.name}" of ${shown(o.file)}`);
      strips.push({ clip: c.name, seconds: c.seconds, times, png: shotPng(drawn.png) });
    }
  } finally {
    await s.close();
  }
  mkdirSync(path.dirname(o.out), { recursive: true });
  writeFileSync(o.out, png);
  const angleOut = shotSibling(o.out, 'angle');
  writeFileSync(angleOut, anglePng);
  const closeOut = close ? shotSibling(o.out, 'close') : null;
  if (close && closeOut) writeFileSync(closeOut, close.png);
  // the views after the three-quarter one: the close view when there is one, then the strips
  const first = close ? 3 : 2;
  const stripOuts = strips.map((st, i) => {
    const file = shotSibling(o.out, i + 1);
    writeFileSync(file, st.png);
    return file;
  });
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const model = {
    height: r3(own.max[1] - own.min[1]),
    width: r3(own.max[0] - own.min[0]),
    depth: r3(own.max[2] - own.min[2]),
    lowest: r3(own.min[1]),
    meshes: loaded.meshes,
    skinned: loaded.skinned,
    clips: loaded.clips.map((c) => c.name),
  };
  const pose = clip === null ? (loaded.skinned ? 'rest pose' : 'as stored') : `clip "${clip}" at ${at} s`;
  const notes: string[] = [];
  if (Math.abs(model.lowest) > 0.02 * Math.max(model.height, 0.1)) notes.push(`its lowest point is at ${model.lowest} m: it ${model.lowest < 0 ? 'sinks below' : 'floats above'} the ground (pixelriver model mark --ground puts it on it)`);
  if (caption) notes.push(caption.text);
  if (close) notes.push(`close-up: at ${model.height} m tall it is small beside the ${BAR_HEIGHT} m bar, so a close view frames it alone, ticks every ${tickLabel(close.tick)}`);
  const stripRows = strips.map((st) => ({ clip: st.clip, seconds: r3(st.seconds), poses: st.times.length, times: st.times }));
  // the words each picture is shown with (the Workshop's review): keyed by output, and by output.index in a list
  const labels: Record<string, string> = { shot: `four sides, ${pose}`, 'views.1': `three-quarter from above, ${pose}` };
  if (close) labels['views.2'] = `close-up, ${pose}, ticks every ${tickLabel(close.tick)}`;
  stripRows.forEach((st, i) => (labels[`views.${i + first}`] = `${st.clip}: ${st.poses} poses over ${st.seconds} s`));
  const receipt = recordStep(o.project, {
    type: 'model.shot',
    options: { size: `${size.width}x${size.height}`, clip, at },
    asked: o.asked ?? [],
    inputs: [{ name: 'model', file: o.file }],
    outputs: [
      { name: 'shot', file: o.out, hash: hashBytes(png, o.out), bytes: png.length },
      { name: 'views', index: 1, file: angleOut, hash: hashBytes(anglePng, angleOut), bytes: anglePng.length },
      ...(close && closeOut ? [{ name: 'views', index: 2, file: closeOut, hash: hashBytes(close.png, closeOut), bytes: close.png.length }] : []),
      ...strips.map((st, i) => ({ name: 'views', index: i + first, file: stripOuts[i], hash: hashBytes(st.png, stripOuts[i]), bytes: st.png.length })),
    ],
    details: { views: STAGE_VIEWS.map((v) => v.name), angle: { turn: ANGLE_VIEW.turn, elevation: ANGLE_VIEW.elevationDeg }, close: close ? { tick: close.tick } : null, pose, model, strips: stripRows, labels, ...(loaded.markers.length ? { markers: loaded.markers } : {}), ...(o.front ? { front: { ...o.front, confirmed: o.front.named !== null } } : {}), blocked: s.blocked },
    notes: [...notes],
    startedAt,
  }, {}, o.recorder);
  if (receipt.note) notes.push(receipt.note);
  return { out: shown(o.out), angle: shown(angleOut), close: closeOut && close ? { out: shown(closeOut), tick: close.tick } : null, strips: stripRows.map((st, i) => ({ ...st, out: shown(stripOuts[i]) })), size, pose, clip, at, views: STAGE_VIEWS.map((v) => v.name), model, markers: loaded.markers, blocked: s.blocked, receipt: receipt.run, notes };
}

/** The shot as text: what was drawn, the model's size, the picture and the receipt. */
export function formatShot(r: Awaited<ReturnType<typeof shootModel>>) {
  const m = r.model;
  return [
    `model shot: ${r.views.join(', ')} in ${r.size.width}x${r.size.height}, ${r.pose}, beside a ${BAR_HEIGHT} m bar on a 1 m grid`,
    `model: ${m.height} m tall, ${m.width} m wide, ${m.depth} m deep (${r.pose}); ${countOf(m.meshes, 'mesh', 'meshes')}${m.skinned ? `, ${m.skinned} skinned` : ''}; ${m.clips.length ? `clips ${m.clips.join(', ')}` : 'no clips'}${r.markers.length ? `; markers drawn and named: ${r.markers.join(', ')}` : ''}`,
    ...r.notes.map((n) => `note: ${n}`),
    `wrote ${r.out} (four sides), ${r.angle} (three-quarter from above)${r.close ? `, ${r.close.out} (close-up)` : ''}`,
    ...r.strips.map((st) => `wrote ${st.out} (${st.clip}: ${st.poses} poses over ${st.seconds} s)`),
    ...(r.receipt ? [`receipt: ${r.receipt}`] : []),
  ].join('\n');
}

/** What checkClips takes. `runtime` is a test seam: another animation runtime module served in place of the kit's. */
export type ClipCheckOptions = {
  file: string; states?: string | null; failOn?: readonly string[]; cwd: string; project: string | null;
  limits?: Partial<RigLimits>; runtime?: string | null; signal?: AbortSignal; env?: Record<string, string | undefined>; resolvePlaywright?: typeof resolvePlaywright;
};

/** The clip check's result: pass or fail, what it measured, and why it failed. */
export type ClipCheckResult = {
  outcome: 'pass' | 'fail';
  measured: ReturnType<typeof judgeClipCheck>['measured'];
  resolved: { failOn: string };
  details: { failed: ClipFailure[]; played: Array<{ state: string; clip: string; frames: number }>; blocked: string[]; pageErrors: string[] };
  notes: string[];
  error?: { code: string; message: string };
};

/**
 * Play the clips of the .glb `file` on the stage through the kit's animation runtime (with `states`, a states file;
 * without, every clip on its own) and judge the rig measures (judgeClipCheck). A states file the runtime refuses fails
 * the check with the runtime's code. Refused (thrown): a file that is not a .glb or does not load, a states file that is
 * not JSON, a code in `failOn` the stage does not judge, no Playwright or Chromium.
 */
export async function checkClips(o: ClipCheckOptions): Promise<ClipCheckResult> {
  const env = o.env ?? process.env;
  const shown = (f: string) => toPosix(path.relative(o.cwd, f)) || toPosix(f);
  const failOn = [...(o.failOn ?? [])];
  const odd = failOn.filter((c) => !STAGE_RIG_CODES.includes(c));
  if (odd.length) throw refuse(`failOn names ${odd.join(', ')}, which the stage does not judge`, 'option-value', `name codes from ${STAGE_RIG_CODES.join(', ')} (foot slide and loop rate are judged in the running game: pixelriver rig check --anim)`);
  const bytes = readModel(o.file, shown(o.file));
  let states: unknown = null;
  if (o.states) {
    if (!existsSync(o.states)) throw refuse(`${shown(o.states)} does not exist`, 'stage-states-missing', 'bind the states file pixelriver model states wrote');
    try {
      states = JSON.parse(readFileSync(o.states, 'utf8'));
    } catch (err) {
      throw refuse(`${shown(o.states)} is not JSON (${errorMessage(err)})`, 'stage-states-unreadable', 'fix the file, or draft it again with pixelriver model states');
    }
  }
  const gameDir = o.project ?? o.cwd;
  const pw = stagePlaywright(gameDir, o.resolvePlaywright ?? resolvePlaywright, env);
  const s = await openStage(pw, { model: bytes, dir: gameDir, probe: true, runtime: o.runtime ?? null, signal: o.signal });
  const resolved = { failOn: failOn.join(',') };
  const fail = (code: string, message: string, notes: string[] = []): ClipCheckResult => ({
    outcome: 'fail',
    measured: judgeClipCheck({ entered: {}, results: [] }).measured,
    resolved,
    details: { failed: [{ measure: code, limit: null, message }], played: [], blocked: s.blocked, pageErrors: s.pageErrors },
    notes,
    error: { code, message },
  });
  try {
    const loaded = await loadOnStage(s, shown(o.file));
    let plans: StageStatePlan[] = [];
    if (states !== null) {
      const lengths = new Map(loaded.clips.map((c) => [c.name, c.seconds]));
      try {
        plans = clipPlans(readAnimStates(states, { clips: [...lengths.keys()], lengths }), lengths);
      } catch (err) {
        const code = field(err, 'code');
        return fail(typeof code === 'string' ? code : 'anim-invalid', `the states file is refused by the animation runtime: ${errorMessage(err)}`);
      }
    } else if (!loaded.clips.length) return fail('rig-not-measured', `${shown(o.file)} has no clips to play`);
    await pageCall(s.page.evaluate(stageFrameProbe, { clip: null, at: 0, turns: [0] }), DRAW_MS, `pose ${shown(o.file)}`);
    const run = await pageCall(
      s.page.evaluate(stageClipProbe, { runtime: o.runtime ? '/kit/runtime.js' : '/kit/three-anim.js', states, plans, dt: CLIP_DT, maxFrames: Math.round(CLIP_MAX_SECONDS / CLIP_DT) }),
      CLIPS_MS,
      `play the clips of ${shown(o.file)}`,
    );
    if ('error' in run) return fail(run.code ?? 'anim-error', `the animation runtime stopped: ${run.error}`);
    const v = judgeClipCheck({ entered: run.entered, results: run.results, failOn, limits: o.limits });
    const notes = v.findings.filter((f) => !failOn.includes(f.code)).map((f) => `warning: ${f.short} in the state "${f.state}"`);
    if (s.pageErrors.length) notes.push(`the stage page reported: ${s.pageErrors.slice(0, 3).join('; ')}`);
    const details = { failed: v.failed, played: run.results.map((r) => ({ state: r.state, clip: r.clip, frames: r.frames })), blocked: s.blocked, pageErrors: s.pageErrors };
    if (v.ok) return { outcome: 'pass', measured: v.measured, resolved, details, notes };
    return { outcome: 'fail', measured: v.measured, resolved, details, notes, error: { code: 'rig-check-failed', message: v.failed.map((f) => f.message).join('; ') } };
  } finally {
    await s.close();
  }
}
