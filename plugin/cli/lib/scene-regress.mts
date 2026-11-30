// `pixelriver scene regions <scene> --since <prev> [--capture <new>]`: the whole-frame regression check a look wave runs
// before its commit. The
// previous capture and the new one are measured cell by cell: a grid (default 6x4, cells g<row><col>), the scene's
// named regions and its HUD cells (regions named hud-*), each against the scene's lead at the lead's framing. A cell
// is flagged when it moves AWAY from the lead by more than these thresholds: luma 6 on p50 or p90, warm
// or hot share 1.5 points, detail 30%, chroma C* 6, hue 35 degrees where both sides have C* 6 or more; a shot with no
// lead (a gameplay camera) is checked prev against new with luma 9. HUD cells are also checked against the lead
// outright (|C* - lead C*| > 10): the HUD is the same DOM in both captures, so a colour gap there is a state leak even
// when prev and new agree. A noise pair (two captures of the same build) marks the cells that change on their own,
// whichever way (independent of the lead); a flag there is noise only while its change is within the same-build change
// plus the threshold. An accepted change (--accept <cell>="<why>") is kept in scenes.json for that pair of captures (a
// HUD colour for the lead). With no --capture, the newest run of --since's script captured after it is the new side
// (never the noise capture), else nothing is compared. Exit 1 while a flag is neither noise nor accepted, or prev and
// new ran on different renderers, so a wave commit can chain on it. Also the profile (rows/cols) and halo modes (ring
// means around a light, the game's halo.cjs) for the lead, prev and new.
//
// The lead is resampled to each capture by exact area averaging (ffmpeg's flags=area, which the game's thresholds
// were measured with), not regions' box resampler: p90 of thin highlights moves several points between the two.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { FLAT_DETAIL, fitMap, luma601, mapRect, regionStats } from './compare.mts';
import { errorMessage } from './guards.mts';
import { CliError } from './output.mts';
import { toPosix } from './paths.mts';
import { decodePng, encodePng } from './png.mts';
import { sameFile } from './same-file.mts';
import { targetArtDir } from './game-targets.mts';
import { SCENES_FILE, SCENE_DIR, captureRuns, latestCapture, loadScenes, rendererOfCapture, sceneTarget, staleRegions, updateScenes, validateScenes } from './scene-store.mts';
import { composeWrapped } from './sheet.mts';
import { cropFrame } from './sprite.mts';

type Img = { width: number; height: number; data: Uint8Array };
type Rect = { x: number; y: number; width: number; height: number };
/** A scene of scenes.json as the store hands it out. */
type Scene = Parameters<typeof sceneTarget>[1];
/** One cell's numbers (cellStats). */
type Stats = ReturnType<typeof cellStats>;
/** The numeric metrics of a cell's stats. */
type NumMetric = 'p10' | 'p50' | 'p90' | 'warm' | 'hot' | 'detail' | 'chroma' | 'hue';
/** The numbers of a cell's stats that the flags read (its hex is never read). */
type Metrics = Pick<Stats, NumMetric>;
/** A flag of one cell: a metric that moved away from the lead, or (HUD) a colour off the lead outright. */
type Flag = { metric: NumMetric; text: string; away: number; absolute?: undefined; noise?: boolean; change?: number; noiseChange?: number; accepted?: boolean }
  | { metric: 'hud'; text: string; away: number; absolute: true; noise?: boolean; change?: number; noiseChange?: number; accepted?: boolean };
/** A metric that moved between two captures of one build. */
type NoiseFlag = { metric: NumMetric; text: string; change: number };
/** One cell of a shot: a grid cell, a named region or a HUD region. */
type Cell = { name: string; kind: 'grid' | 'hud' | 'region'; rect: number[]; gameRect?: number[] | null };
/** One side of the comparison (readSide). */
type Side = { kind: 'file' | 'folder'; abs: string; rel: string; shots: Map<string, string>; script: string | null; round?: number };
/** A rect grown to show context, with the cell's place in it. */
type Context = Rect & { cell: Rect };
/** What the same build changes on its own in one cell (a noise capture against prev). */
type Same = { flags: NoiseFlag[]; delta: Record<string, number> };
/** One measured cell of a shot. */
type RowCell = { name: string; kind: Cell['kind']; rect: number[]; gameRect?: number[]; lead: Stats | null; prev: Stats; now: Stats; flags: Flag[]; noise: Same | null; accepted: { why: string; at: string; hud?: { chroma: number; hue: number } } | null; outside?: undefined };
/** A cell that falls outside a capture. */
type OutsideCell = { name: string; kind: Cell['kind']; outside: true; lead?: undefined; prev?: undefined; now?: undefined; flags?: undefined; noise?: undefined; accepted?: undefined };
/** One shot of the comparison: its cells and the numbers beside them. */
type Shot = { shot: string; lead: boolean; prev: string; now: string; noise: string | null; shas: { prev: string; now: string }; renderers: { prev: string | null; now: string | null }; rendererChanged: boolean; size: { prev: number[]; now: number[] }; cells: Array<OutsideCell | RowCell> };
/** An accepted change as recorded in scenes.json. */
type Recorded = { cell: string; why: string; prev: string; now: string; at: string; lead?: string; hud?: { chroma: number; hue: number } };

/** The thresholds (luma in BT.601 points 0-255, shares in percentage points). */
export const REGRESS = Object.freeze({ luma: 6, lumaFree: 9, share: 1.5, detail: 0.3, chroma: 6, hue: 35, hueMinChroma: 6, hudChroma: 10 });
export const DEFAULT_GRID = Object.freeze([6, 4]);
/** Warm: red over blue by more than 28 at luma above 50; hot: luma above 200 (the game's definitions). */
const WARM_RB = 28;
const WARM_LUMA = 50;
const HOT_LUMA = 200;
const MAX_ACCEPT_WHY = 400;
/** A byte-order mark at the start of a JSON file. */
const BOM_RE = new RegExp(`^${String.fromCharCode(0xfeff)}`);
const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });
const r1 = (v: number) => Math.round(v * 10) / 10;
const shaOf = (file: string) => createHash('sha1').update(readFileSync(file)).digest('hex').slice(0, 12);

// ------------------------------------------------------------------------------------------------ measuring

/** Per output pixel along one axis, the source pixels it overlaps with their share of its footprint. */
function areaAxis(start: number, length: number, count: number, size: number) {
  const out: number[][] = [];
  for (let i = 0; i < count; i++) {
    const a = start + (i * length) / count;
    const b = start + ((i + 1) * length) / count;
    const w: number[] = [];
    let total = 0;
    for (let k = Math.max(0, Math.floor(a)); k < Math.min(size, Math.ceil(b)); k++) {
      const o = Math.min(b, k + 1) - Math.max(a, k);
      if (o > 0) {
        w.push(k, o);
        total += o;
      }
    }
    if (!w.length) {
      // a footprint outside the frame: the nearest edge pixel
      w.push(Math.min(size - 1, Math.max(0, Math.floor((a + b) / 2))), 1);
      total = 1;
    }
    for (let j = 1; j < w.length; j += 2) w[j] /= total;
    out.push(w);
  }
  return out;
}

/**
 * The region `src` of a frame (fractional pixels) resampled to width x height by exact area averaging: each output
 * pixel is the mean of the source area its footprint covers, partial pixels weighted by their share (ffmpeg's
 * flags=area). Enlarging blends the one or two pixels under it.
 */
export function areaResample(frame: { width: number; height: number; data: Uint8Array }, src: { x: number; y: number; width: number; height: number }, width: number, height: number) {
  const cols = areaAxis(src.x, src.width, width, frame.width);
  const rows = areaAxis(src.y, src.height, height, frame.height);
  const data = new Uint8Array(width * height * 4);
  const px = frame.data;
  for (let y = 0; y < height; y++) {
    const ry = rows[y];
    for (let x = 0; x < width; x++) {
      const cx = cols[x];
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let j = 0; j < ry.length; j += 2) {
        const row = ry[j] * frame.width;
        const wy = ry[j + 1];
        for (let i = 0; i < cx.length; i += 2) {
          const o = (row + cx[i]) * 4;
          const w = wy * cx[i + 1];
          r += px[o] * w;
          g += px[o + 1] * w;
          b += px[o + 2] * w;
          a += px[o + 3] * w;
        }
      }
      const o = (y * width + x) * 4;
      data[o] = Math.round(r);
      data[o + 1] = Math.round(g);
      data[o + 2] = Math.round(b);
      data[o + 3] = Math.round(a);
    }
  }
  return { width, height, data };
}

/**
 * One cell's numbers: regionStats (luma p10/p50/p90 BT.601, mean colour with C* and hue, detail) plus the warm and hot
 * shares in percent.
 * @param img a crop
 */
export function cellStats(img: { width: number; height: number; data: Uint8Array }) {
  const s = regionStats(img);
  let warm = 0;
  let hot = 0;
  const n = img.width * img.height;
  for (let i = 0; i < img.data.length; i += 4) {
    const r = img.data[i];
    const b = img.data[i + 2];
    const l = luma601(r, img.data[i + 1], b);
    if (r - b > WARM_RB && l > WARM_LUMA) warm += 1;
    if (l > HOT_LUMA) hot += 1;
  }
  return { p10: s.p10, p50: s.p50, p90: s.p90, warm: n ? r1((100 * warm) / n) : 0, hot: n ? r1((100 * hot) / n) : 0, detail: s.detail, chroma: s.chroma, hue: s.hue, hex: s.hex };
}

const hueGap = (a: number, b: number) => {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
};
const num = (v: unknown, d = 0) => (typeof v === 'number' ? v.toFixed(d) : '-');
/** The decimals each metric prints with. */
const DECIMALS: Readonly<Record<string, number>> = Object.freeze({ p50: 0, p90: 0, warm: 1, hot: 1, detail: 2, chroma: 1 });

/**
 * A metric's threshold on a cell: luma 6 at the lead's framing (9 on a shot with no lead), warm/hot 1.5 points,
 * detail 30% of the lead's (of prev's with no lead), C* 6, hue 35 degrees.
 */
export function limitOf(metric: string, t: Metrics | null | undefined, p: Metrics, th = REGRESS) {
  if (metric === 'p50' || metric === 'p90') return t ? th.luma : th.lumaFree;
  if (metric === 'warm' || metric === 'hot') return th.share;
  if (metric === 'detail') return th.detail * Math.max(FLAT_DETAIL, (t ?? p).detail);
  if (metric === 'chroma') return th.chroma;
  if (metric === 'hue') return th.hue;
  return Infinity;
}

/** How far a metric moved between two stats, whichever way (hue: the angle between them). */
const movedBy = (metric: NumMetric, a: Metrics, b: Metrics) => (metric === 'hue' ? hueGap(a.hue, b.hue) : Math.abs(b[metric] - a[metric]));

/**
 * What changed between two captures of one build (prev `p` and the noise capture `z`), whichever way and whatever
 * the lead: each metric that moved by more than its threshold (limitOf), hue where both sides have C* 6 or more.
 */
export function noiseFlags(t: Metrics | null | undefined, p: Metrics, z: Metrics, th = REGRESS): NoiseFlag[] {
  const out: NoiseFlag[] = [];
  for (const k of ['p50', 'p90', 'warm', 'hot', 'detail', 'chroma'] as const) {
    const d = movedBy(k, p, z);
    if (d > limitOf(k, t, p, th)) out.push({ metric: k, change: r1(d), text: `${k} ${num(p[k], DECIMALS[k])}->${num(z[k], DECIMALS[k])}` });
  }
  if (p.chroma >= th.hueMinChroma && z.chroma >= th.hueMinChroma && movedBy('hue', p, z) > th.hue) out.push({ metric: 'hue', change: movedBy('hue', p, z), text: `hue ${p.hue}->${z.hue}` });
  return out;
}

/**
 * The flags of one cell. With a lead (`t`): each metric that moved away from it by more than its threshold (hue:
 * turned away from a coloured lead's hue by more than 35 degrees); a HUD cell also when its chroma is off the lead's
 * outright. With no lead (or a near-grey lead, for hue): each metric that changed by more than its threshold (luma
 * lumaFree).
 */
export function cellFlags(t: Metrics | null | undefined, p: Metrics, n: Metrics, { hud = false, th = REGRESS }: { hud?: boolean; th?: typeof REGRESS } = {}): Flag[] {
  const out: Flag[] = [];
  // called only under the if (t) below
  const away = (k: NumMetric) => Math.abs(n[k] - t![k]) - Math.abs(p[k] - t![k]);
  if (t) {
    for (const k of ['p50', 'p90'] as const) if (away(k) > th.luma) out.push({ metric: k, away: r1(away(k)), text: `${k} ${p[k]}->${n[k]} (lead ${t[k]})` });
    for (const k of ['warm', 'hot'] as const) if (away(k) > th.share) out.push({ metric: k, away: r1(away(k)), text: `${k} ${num(p[k], 1)}->${num(n[k], 1)} (lead ${num(t[k], 1)})` });
    if (away('detail') > th.detail * Math.max(FLAT_DETAIL, t.detail)) out.push({ metric: 'detail', away: r1(away('detail')), text: `detail ${num(p.detail, 2)}->${num(n.detail, 2)} (lead ${num(t.detail, 2)})` });
    if (away('chroma') > th.chroma) out.push({ metric: 'chroma', away: r1(away('chroma')), text: `chroma ${num(p.chroma, 1)}->${num(n.chroma, 1)} (lead ${num(t.chroma, 1)})` });
  } else {
    for (const k of ['p50', 'p90'] as const) if (Math.abs(n[k] - p[k]) > th.lumaFree) out.push({ metric: k, away: Math.abs(n[k] - p[k]), text: `${k} ${p[k]}->${n[k]}` });
    for (const k of ['warm', 'hot'] as const) if (Math.abs(n[k] - p[k]) > th.share) out.push({ metric: k, away: r1(Math.abs(n[k] - p[k])), text: `${k} ${num(p[k], 1)}->${num(n[k], 1)}` });
    if (Math.abs(n.detail - p.detail) > th.detail * Math.max(FLAT_DETAIL, p.detail)) out.push({ metric: 'detail', away: r1(Math.abs(n.detail - p.detail)), text: `detail ${num(p.detail, 2)}->${num(n.detail, 2)}` });
    if (Math.abs(n.chroma - p.chroma) > th.chroma) out.push({ metric: 'chroma', away: r1(Math.abs(n.chroma - p.chroma)), text: `chroma ${num(p.chroma, 1)}->${num(n.chroma, 1)}` });
  }
  if (p.chroma >= th.hueMinChroma && n.chroma >= th.hueMinChroma) {
    if (t && t.chroma >= th.hueMinChroma) {
      // a coloured lead: only a turn away from its hue (a wave that turns a cell onto the lead's hue is no regression)
      const away = hueGap(n.hue, t.hue) - hueGap(p.hue, t.hue);
      if (away > th.hue) out.push({ metric: 'hue', away: r1(away), text: `hue ${p.hue}->${n.hue} (lead ${t.hue})` });
    } else if (hueGap(p.hue, n.hue) > th.hue) out.push({ metric: 'hue', away: hueGap(p.hue, n.hue), text: `hue ${p.hue}->${n.hue}${t ? ` (lead ${t.hue}, near grey)` : ''}` });
  }
  if (t && hud && Math.abs(n.chroma - t.chroma) > th.hudChroma) out.push({ metric: 'hud', away: r1(Math.abs(n.chroma - t.chroma)), absolute: true, text: `HUD colour off the lead: C* ${num(n.chroma, 1)} h${n.hue} against ${num(t.chroma, 1)} h${t.hue}` });
  return out;
}

// -------------------------------------------------------------------------------------------------- the cells

/** The grid size from "6x4" (columns x rows), 1-10 each (cells are named g<row><col>: one digit each). */
export function parseGrid(spec: unknown) {
  if (spec === undefined || spec === null) return [...DEFAULT_GRID];
  const m = /^(\d{1,2})x(\d{1,2})$/i.exec(String(spec).trim());
  const [c, r] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
  if (!m || c < 1 || r < 1 || c > 10 || r > 10) throw fail(`--grid takes columns x rows, each 1-10 (got "${String(spec).slice(0, 20)}"), e.g. --grid 6x4 (cells are named g<row><col>, one digit each)`, 'scene-regress');
  return [c, r];
}

/** A HUD cell: a region named hud or hud-<part>. */
export const isHudRegion = (name: unknown) => /^hud(?:-|$)/.test(String(name ?? ''));

/**
 * The cells of one shot: the grid (fractions of the lead at the lead's framing; of the capture for a shot with no
 * lead), then, at the lead's framing, the named regions, and the HUD cells in every shot. A region may carry `gameRect`
 * (fractions of the capture) where the game's layout differs from the lead's.
 */
function cellsOf(scene: Scene, [cols, rows]: number[], { lead, stale }: { lead: boolean; stale: ReadonlySet<unknown> }) {
  const cells: Cell[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push({ name: `g${r}${c}`, kind: 'grid', rect: [c / cols, r / rows, 1 / cols, 1 / rows] });
  for (const reg of scene.regions ?? []) {
    if (stale.has(reg.name)) continue;
    const hud = isHudRegion(reg.name);
    if (!lead && !hud) continue;
    cells.push({ name: reg.name, kind: hud ? 'hud' : 'region', rect: reg.rect, gameRect: Array.isArray(reg.gameRect) ? reg.gameRect : null });
  }
  return cells;
}

/** A cell's whole-pixel rect in one capture: its game rect, else its lead rect through the fit (a grid cell of a shot with no lead: the capture's fractions). */
function cellRect(cell: Cell, img: Img, { lead, leadSize }: { lead: boolean; leadSize: Img }) {
  if (cell.gameRect) return mapRect(cell.gameRect, img);
  if (cell.kind === 'grid' && !lead) return mapRect(cell.rect, img);
  return mapRect(cell.rect, img, fitMap(leadSize, img), leadSize);
}

/**
 * The lead's part of a capture rect (default: the cell's), area-resampled to the size the capture shows it at. A call
 * with no cell passes its rect.
 */
function leadCrop(cell: Cell | null, lead: Img, img: Img, cr: Rect = mapRect(cell!.rect, img, fitMap(lead, img), lead)) {
  const fit = fitMap(lead, img);
  if (!cr.width || !cr.height) return null;
  const src = { x: (cr.x - fit.dx) * fit.inverse, y: (cr.y - fit.dy) * fit.inverse, width: cr.width * fit.inverse, height: cr.height * fit.inverse };
  return areaResample(lead, src, cr.width, cr.height);
}

/** The most a sheet tile's sides differ: a thinner cell (a 1280x18 lip band) is shown with context around it. */
const SHEET_ASPECT = 4;

/** A rect grown on its short side (centred, inside the image) to at most SHEET_ASPECT, and the cell's place in it. */
function contextRect(r: Rect, img: Img): Context {
  let { x, y, width, height } = r;
  if (width > height * SHEET_ASPECT) {
    const h = Math.min(img.height, Math.ceil(width / SHEET_ASPECT));
    y = Math.max(0, Math.min(img.height - h, Math.round(y + height / 2 - h / 2)));
    height = h;
  } else if (height > width * SHEET_ASPECT) {
    const w = Math.min(img.width, Math.ceil(height / SHEET_ASPECT));
    x = Math.max(0, Math.min(img.width - w, Math.round(x + width / 2 - w / 2)));
    width = w;
  }
  return { x, y, width, height, cell: { x: r.x - x, y: r.y - y, width: r.width, height: r.height } };
}

/** A copy of a crop with the cell outlined (magenta, 1 px) when the crop shows context around it. */
function outlined(img: Img, box: Rect) {
  if (box.x === 0 && box.y === 0 && box.width === img.width && box.height === img.height) return img;
  const out = { width: img.width, height: img.height, data: new Uint8Array(img.data) };
  const set = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= out.width || y >= out.height) return;
    out.data.set([255, 0, 255, 255], (y * out.width + x) * 4);
  };
  for (let x = box.x - 1; x <= box.x + box.width; x++) {
    set(x, box.y - 1);
    set(x, box.y + box.height);
  }
  for (let y = box.y - 1; y <= box.y + box.height; y++) {
    set(box.x - 1, y);
    set(box.x + box.width, y);
  }
  return out;
}

/** The sheet tiles of a flagged cell: lead (at a lead framing), prev and new, each with context when the cell is thin. */
function sheetCrops(cell: Cell, { lead, P, N, rp, rn, withLead }: { lead: Img; P: Img; N: Img; rp: Rect; rn: Rect; withLead: boolean }) {
  const ep = contextRect(rp, P);
  const en = contextRect(rn, N);
  return {
    lead: withLead ? (() => {
      const er = cell.gameRect ? contextRect(mapRect(cell.rect, P, fitMap(lead, P), lead), P) : ep;
      const img = leadCrop(cell, lead, P, er);
      return img ? outlined(img, er.cell) : null;
    })() : null,
    prev: outlined(cropFrame(P, ep), ep.cell),
    now: outlined(cropFrame(N, en), en.cell),
  };
}

// ------------------------------------------------------------------------------------------- captures, pairs

const IMG_RE = /\.png$/i;

/**
 * One side of the comparison: a PNG, a run folder (its PNGs by shot name) or r<n> (a recorded round's capture).
 */
function readSide(root: string, cwd: string, spec: string, scene: Scene, what: string): Side {
  const round = /^r(\d+)$/i.exec(String(spec));
  if (round) {
    const r = (scene.rounds ?? []).find((x) => x.n === Number(round[1]));
    if (!r?.capture || !existsSync(path.join(root, r.capture))) throw fail(`${what} ${spec}: ${r ? 'that round has no capture' : 'no such round'}`, 'scene-regress', 'name a capture (PNG) or a run folder');
    const abs = path.join(root, r.capture);
    return { kind: 'file', abs, rel: r.capture, shots: new Map([[scene.capture?.shot ?? 'capture', abs]]), script: null, round: r.n };
  }
  const abs = path.resolve(cwd, String(spec));
  const rel = toPosix(path.relative(root, abs)) || toPosix(abs);
  let st;
  try {
    st = statSync(abs);
  } catch {
    throw fail(`${what} ${toPosix(String(spec))}: no such file or folder`, 'scene-regress', 'give a capture (PNG), a playtest run folder (its PNGs paired by name) or r<n> (a recorded round)');
  }
  if (st.isFile()) {
    if (!IMG_RE.test(abs)) throw fail(`${what} ${rel} is not a PNG`, 'scene-regress');
    return { kind: 'file', abs, rel, shots: new Map([[path.basename(abs, path.extname(abs)), abs]]), script: null };
  }
  const shots = new Map();
  for (const n of readdirSync(abs).sort()) if (IMG_RE.test(n) && statSync(path.join(abs, n)).isFile()) shots.set(path.basename(n, path.extname(n)), path.join(abs, n));
  if (!shots.size) throw fail(`${what} ${rel} holds no PNG`, 'scene-regress', 'a playtest run folder holds its screenshots: name that folder or one PNG');
  let script = null;
  try {
    script = JSON.parse(readFileSync(path.join(abs, 'report.json'), 'utf8').replace(BOM_RE, '')).script ?? null;
  } catch {
    // no report: a folder of PNGs
  }
  return { kind: 'folder', abs, rel, shots, script: typeof script === 'string' ? toPosix(script) : null };
}

/** The newest modification time of a side's PNGs (ms), or 0. */
function newestOf(side: Side) {
  let t = 0;
  for (const f of side.shots.values()) {
    try {
      t = Math.max(t, statSync(f).mtimeMs);
    } catch {
      // gone meanwhile
    }
  }
  return t;
}

/**
 * The newest run folder under .pixelriver/ of the same script as `prev` that was captured after it (its newest PNG later than
 * prev's), never prev itself or an excluded folder (the noise capture), for a --since folder with no --capture.
 */
function newerRun(root: string, prev: Side, { exclude = [] }: { exclude?: string[] } = {}) {
  if (!prev.script) return null;
  const since = newestOf(prev);
  const skip = [prev.abs, ...exclude];
  const hits = [];
  for (const r of captureRuns(root)) {
    if (!r.pngs.length) continue;
    const mtime = Math.max(...r.pngs.map((p) => p.mtimeMs));
    if (mtime <= since || skip.some((x) => sameFile(x, r.dir))) continue;
    try {
      const rep = JSON.parse(readFileSync(path.join(r.dir, 'report.json'), 'utf8').replace(BOM_RE, ''));
      if (toPosix(String(rep.script ?? '')) === prev.script) hits.push({ dir: r.dir, mtime });
    } catch {
      // unreadable report
    }
  }
  hits.sort((a, b) => b.mtime - a.mtime);
  return hits[0]?.dir ?? null;
}

/**
 * The new side when --capture is not given: for a --since run folder, the newest run of its script captured after it
 * (never the --noise capture); else the scene's latest capture (its latest round's, else the newest run of its script),
 * when it is newer than --since. Refused when there is none, so the check never runs backwards or on one capture twice.
 */
function autoCapture(root: string, id: string, scene: Scene, prev: Side, noise: Side | null): { spec: string; picked: string } {
  const exclude = noise ? [noise.abs, ...(noise.kind === 'file' ? [path.dirname(noise.abs)] : [])] : [];
  const fix = `pass --capture <png or run folder> (the new tree's capture${prev.script ? `, e.g. pixelriver playtest script ${prev.script} --out <folder>` : ''})`;
  if (prev.kind === 'folder' && prev.script) {
    const dir = newerRun(root, prev, { exclude });
    if (!dir) throw fail(`no run of ${prev.script} under .pixelriver/ was captured after ${prev.rel}${noise ? ' (the --noise capture is never the new side)' : ''}, so there is nothing newer to compare it with`, 'scene-regress', fix);
    return { spec: dir, picked: `the newest run of ${prev.script} after --since` };
  }
  const latest = latestCapture(root, id, scene);
  const newer = latest && !sameFile(latest.file, prev.abs) && !exclude.some((x) => sameFile(x, latest.file) || sameFile(x, path.dirname(latest.file)))
    && (prev.round != null && latest.round != null ? latest.round > prev.round : statSync(latest.file).mtimeMs > newestOf(prev));
  if (!newer) throw fail(`no capture newer than ${prev.rel} to compare it with${latest ? ` (the scene's latest, ${toPosix(path.relative(root, latest.file))}, is not newer)` : ''}`, 'scene-regress', fix);
  return { spec: latest.file, picked: latest.source };
}

/**
 * The shot pairs to compare: { shot, prev, now, lead } where `lead` marks the shot framed like the scene's lead.
 * Folders pair their PNGs by name; a file pairs with a folder's PNG of its own name (else the lead's shot).
 */
function pairsOf(prev: Side, now: Side, { shot, scene, id }: { shot: string | null | undefined; scene: Scene; id: string }) {
  const leadShot = shot ?? scene.capture?.shot ?? null;
  // two files: one comparison at the lead's framing, named by the scene's shot (so an accepted change keeps its key)
  if (prev.kind === 'file' && now.kind === 'file') return [{ shot: leadShot ?? 'capture', prev: [...prev.shots.values()][0], now: [...now.shots.values()][0], lead: true }];
  if (prev.kind === 'file' || now.kind === 'file') {
    const file = prev.kind === 'file' ? prev : now;
    const folder = prev.kind === 'file' ? now : prev;
    const name = [...file.shots.keys()][0];
    const match = folder.shots.get(name) ?? (leadShot ? folder.shots.get(leadShot) : null) ?? (folder.shots.size === 1 ? [...folder.shots.values()][0] : null);
    if (!match) throw fail(`${folder.rel} has no ${name}.png${leadShot && leadShot !== name ? ` or ${leadShot}.png` : ''} to pair with ${file.rel} (it holds ${[...folder.shots.keys()].map((s) => `${s}.png`).join(', ')})`, 'scene-regress', '--shot <name> names the screenshot framed like the lead, or give two PNGs');
    return [{ shot: leadShot ?? name, prev: prev.kind === 'file' ? file.abs : match, now: now.kind === 'file' ? file.abs : match, lead: true }];
  }
  const common = [...prev.shots.keys()].filter((k) => now.shots.has(k));
  if (!common.length) throw fail(`${prev.rel} and ${now.rel} share no screenshot name (${[...prev.shots.keys()].join(', ')} | ${[...now.shots.keys()].join(', ')})`, 'scene-regress', 'capture both with the same playtest script');
  let lead = leadShot && common.includes(leadShot) ? leadShot : null;
  if (!lead && common.length === 1) lead = common[0];
  if (!lead) throw fail(`which screenshot is framed like the lead? ${common.map((s) => `${s}.png`).join(', ')} are in both${leadShot ? ` (the scene's shot ${leadShot} is not)` : ''}`, 'scene-regress', `--shot <name> names it (or once: pixelriver scene set ${id} --shot <name>); the others are compared prev against new with no lead`);
  return common.map((s) => ({ shot: s, prev: prev.shots.get(s)!, now: now.shots.get(s)!, lead: s === lead })).sort((a, b) => Number(b.lead) - Number(a.lead));
}

const decode = (file: string) => {
  try {
    return decodePng(readFileSync(file));
  } catch (err) {
    throw fail(`${toPosix(file)} is not a PNG this decoder reads (${errorMessage(err)})`, 'scene-regress');
  }
};

// ---------------------------------------------------------------------------------------------------- compare

/**
 * Parse `--accept <cell>="<why>"` values: `{ cell, shot, why }` (shot null: the cell of the shot framed like the lead,
 * or of the only shot; a cell of another shot is named <shot>:<cell>).
 */
export function parseAccepts(specs: string[]) {
  return specs.map((spec) => {
    const m = /^(?:([\w.-]+):)?([a-z0-9]+(?:-[a-z0-9]+)*)=([\s\S]+)$/.exec(String(spec).trim());
    const why = m ? m[3].trim().replace(/^"([\s\S]*)"$/, '$1').trim() : '';
    if (!m || !why) throw fail(`--accept takes <cell>="<why>" with the why in words (got "${String(spec).slice(0, 60)}"), e.g. --accept lip="the lip was dimmed on purpose" or --accept opening:g14="<why>"`, 'scene-regress');
    if (why.length > MAX_ACCEPT_WHY) throw fail(`--accept ${m[2]}: the why is longer than ${MAX_ACCEPT_WHY} characters`, 'scene-regress');
    return { shot: m[1] ?? null, cell: m[2], why };
  });
}

/** An accepted HUD colour stays accepted (for the same lead) while the HUD's colour stays this close to it. */
const HUD_KEEP = Object.freeze({ chroma: REGRESS.hudChroma / 2, hue: REGRESS.hue });

/**
 * The accepted entry that explains a cell's flags, or null: one recorded for this pair of captures; or, for a cell
 * whose only flags are HUD-colour ones (a lasting state, not a change), one recorded for the same lead and HUD colour
 * (C* within 5, hue within 35 degrees), whatever the captures.
 */
function acceptedFor(accepted: NonNullable<Scene['accepted']>, key: string, { shas, leadSha, flags, now }: { shas: { prev: string; now: string }; leadSha: string; flags: Flag[]; now: Stats }) {
  return accepted.find((a) => {
    if (a.cell !== key) return false;
    if (a.prev === shas.prev && a.now === shas.now) return true;
    if (!a.lead || a.lead !== leadSha || !a.hud || !flags.length || !flags.every((f) => f.absolute)) return false;
    const coloured = a.hud.chroma >= REGRESS.hueMinChroma && now.chroma >= REGRESS.hueMinChroma;
    return Math.abs(now.chroma - a.hud.chroma) <= HUD_KEEP.chroma && (!coloured || hueGap(now.hue, a.hud.hue) <= HUD_KEEP.hue);
  }) ?? null;
}

/**
 * The regression check of a scene (see the file comment). Writes regress.json and, when a cell is flagged, sheet.png
 * (lead | prev | new per flagged cell) to `out`; records `accept` entries in scenes.json for this pair of captures.
 * @param opts `out`:
 *   a folder, 'default' (regressOut), or null (nothing written but the accepted entries)
 */
export function regressScene(root: string, id: string, { cwd, since, capture = null, noise = null, shot = null, grid = [...DEFAULT_GRID], accept = [], out = null, now = new Date() }: {
    cwd: string; since: string; capture?: string | null; noise?: string | null; shot?: string | null; grid?: number[];
    accept?: Array<{ shot: string | null; cell: string; why: string }>; out?: string | null; now?: Date;
  }) {
  const data = loadScenes(root);
  const scene = data.scenes[id];
  if (!scene) throw fail(`no scene "${id}"${Object.keys(data.scenes).length ? ` (scenes: ${Object.keys(data.scenes).join(', ')})` : ''}`, 'scene-unknown', `start it with pixelriver scene set ${id}`);
  const target = sceneTarget(root, scene);
  if (!target) throw fail(`the lead ${scene.fromState} is not locked in ${targetArtDir(root)}/`, 'scene-unknown');
  const lead = decode(target.abs);
  const leadSha = target.sha.slice(0, 12);
  const prevSide = readSide(root, cwd, since, scene, '--since');
  // the noise side first: an automatic pick never takes it as the new capture
  const noiseSide = noise ? readSide(root, cwd, noise, scene, '--noise') : null;
  let nowSide;
  let picked = null;
  if (capture) nowSide = readSide(root, cwd, capture, scene, '--capture');
  else {
    const auto = autoCapture(root, id, scene, prevSide, noiseSide);
    nowSide = readSide(root, cwd, auto.spec, scene, '--capture');
    picked = auto.picked;
  }
  if (sameFile(prevSide.abs, nowSide.abs)) throw fail(`--since and the capture are the same (${nowSide.rel})`, 'scene-regress', 'pass the new capture with --capture');
  const pairs = pairsOf(prevSide, nowSide, { shot, scene, id });
  if (out === 'default') out = regressOut(root, id, prevSide.rel, nowSide.rel);
  const stale = new Set(staleRegions(scene, target.sha).map((r) => r.name));
  const accepted = Array.isArray(scene.accepted) ? scene.accepted : [];
  // the renderer of each capture: its own report.json, else (scanned once) a report beside a PNG with its bytes
  let runs = null;
  const rendererOf = (file: string) => rendererOfCapture(root, file, []) ?? rendererOfCapture(root, file, (runs ??= captureRuns(root)));
  const shots: Shot[] = [];
  const crops = [];
  for (const pair of pairs) {
    const P = decode(pair.prev);
    const N = decode(pair.now);
    const noiseFile = noiseSide ? (noiseSide.kind === 'file' ? (pairs.length === 1 || pair.lead ? noiseSide.abs : null) : noiseSide.shots.get(pair.shot) ?? null) : null;
    const Z = noiseFile ? decode(noiseFile) : null;
    const shas = { prev: shaOf(pair.prev), now: shaOf(pair.now) };
    const cells: Array<OutsideCell | RowCell> = [];
    for (const cell of cellsOf(scene, grid, { lead: pair.lead, stale })) {
      const ctx = { lead: pair.lead, leadSize: lead };
      const rp = cellRect(cell, P, ctx);
      const rn = cellRect(cell, N, ctx);
      if (!rp.width || !rp.height || !rn.width || !rn.height) {
        cells.push({ name: cell.name, kind: cell.kind, outside: true });
        continue;
      }
      const cp = cropFrame(P, rp);
      const cn = cropFrame(N, rn);
      const ct = pair.lead ? leadCrop(cell, lead, P) : null;
      const st = ct ? cellStats(ct) : null;
      const sp = cellStats(cp);
      const sn = cellStats(cn);
      const flags = cellFlags(st, sp, sn, { hud: cell.kind === 'hud' });
      let same = null;
      if (Z) {
        const rz = cellRect(cell, Z, ctx);
        if (rz.width && rz.height) {
          const sz = cellStats(cropFrame(Z, rz));
          // what the same build changes on its own, whichever way: independent of the lead
          same = { flags: noiseFlags(st, sp, sz), delta: { p50: Math.abs(sz.p50 - sp.p50), p90: Math.abs(sz.p90 - sp.p90), warm: r1(Math.abs(sz.warm - sp.warm)), hot: r1(Math.abs(sz.hot - sp.hot)), chroma: r1(Math.abs(sz.chroma - sp.chroma)) } };
        }
      }
      for (const f of flags) {
        // noise only while the change is within what the same build changes on its own, plus the threshold: a
        // larger change on a noisy cell is still a regression (a HUD colour off the lead is a state, never noise)
        f.noise = false;
        if (f.absolute) continue;
        const z = same?.flags.find((x) => x.metric === f.metric);
        f.change = r1(movedBy(f.metric, sp, sn));
        f.noise = Boolean(z) && f.change <= z!.change + limitOf(f.metric, st, sp);
        if (z && !f.noise) f.noiseChange = z.change;
      }
      const ok = acceptedFor(accepted, `${pair.shot}:${cell.name}`, { shas, leadSha, flags: flags.filter((f) => !f.noise), now: sn });
      for (const f of flags) f.accepted = Boolean(ok);
      const row = { name: cell.name, kind: cell.kind, rect: cell.rect, ...(cell.gameRect ? { gameRect: cell.gameRect } : {}), lead: st, prev: sp, now: sn, flags, noise: same, accepted: ok ? { why: ok.why, at: ok.at, ...(ok.hud ? { hud: ok.hud } : {}) } : null };
      cells.push(row);
      if (flags.length) crops.push({ shot: pair.shot, framed: pair.lead, cell: cell.name, ...sheetCrops(cell, { lead, P, N, rp, rn, withLead: pair.lead }) });
    }
    const rend = { prev: rendererOf(pair.prev)?.renderer ?? null, now: rendererOf(pair.now)?.renderer ?? null };
    shots.push({
      shot: pair.shot, lead: pair.lead, prev: toPosix(path.relative(root, pair.prev)), now: toPosix(path.relative(root, pair.now)), noise: noiseFile ? toPosix(path.relative(root, noiseFile)) : null, shas,
      renderers: { prev: rend.prev?.label ?? null, now: rend.now?.label ?? null },
      // SwiftShader against the GPU: the numbers are not like for like
      rendererChanged: Boolean(rend.prev && rend.now && rend.prev.key !== rend.now.key),
      size: { prev: [P.width, P.height], now: [N.width, N.height] }, cells,
    });
  }
  // --accept: each names a flagged cell of this comparison (a bare name: the lead's shot, or the only shot); recorded
  // only once every one is valid
  const recorded: Recorded[] = [];
  const leadShot = shots.find((s) => s.lead) ?? (shots.length === 1 ? shots[0] : null);
  const shown = (s: (typeof shots)[number], c: OutsideCell | RowCell) => (s === leadShot ? c.name : `${s.shot}:${c.name}`);
  if (accept.length) {
    const at = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
    for (const a of accept) {
      const inShots = a.shot ? shots.filter((s) => s.shot === a.shot) : leadShot ? [leadShot] : [];
      // a cell with flags is a measured one (RowCell)
      const hits = inShots.flatMap((s) => (s.cells.filter((c) => c.name === a.cell && c.flags?.length) as RowCell[]).map((c) => ({ s, c })));
      if (!hits.length) {
        const flagged = shots.flatMap((s) => s.cells.filter((c) => c.flags?.length && !c.flags.every((f) => f.noise)).map((c) => shown(s, c)));
        const other = !a.shot && shots.some((s) => s !== leadShot && s.cells.some((c) => c.name === a.cell && c.flags?.length));
        throw fail(`--accept ${a.shot ? `${a.shot}:` : ''}${a.cell}: no flag on that cell${!a.shot && leadShot && shots.length > 1 ? ` of ${leadShot.shot} (the lead's framing)` : ''} in this comparison, so nothing to accept${flagged.length ? ` (flagged: ${flagged.join(', ')})` : ' (nothing is flagged)'}`, 'scene-regress', other ? `a cell of another shot is named <shot>:<cell>, e.g. --accept ${shots.find((s) => s !== leadShot && s.cells.some((c) => c.name === a.cell && c.flags?.length))!.shot}:${a.cell}="<why>"` : undefined);
      }
      for (const { s, c } of hits) {
        // a cell whose open flags are all HUD-colour ones is a lasting state: kept for this lead and colour
        const open = c.flags.filter((f) => !f.noise);
        const hud = open.length && open.every((f) => f.absolute) ? { lead: leadSha, hud: { chroma: c.now.chroma, hue: c.now.hue } } : {};
        recorded.push({ cell: `${s.shot}:${c.name}`, why: a.why, prev: s.shas.prev, now: s.shas.now, at, ...hud });
      }
    }
    updateScenes(root, (fresh) => {
      const sc = fresh.scenes[id];
      if (!sc) throw fail(`no scene "${id}" in ${SCENES_FILE} any more, so nothing was accepted`, 'scene-unknown');
      const keep = (Array.isArray(sc.accepted) ? sc.accepted : []).filter((x) => !recorded.some((y) => y.cell === x.cell && ((y.prev === x.prev && y.now === x.now) || (y.lead && y.lead === x.lead))));
      sc.accepted = [...keep, ...recorded];
      const problems = validateScenes(fresh);
      if (problems.length) throw fail(`--accept would leave ${SCENES_FILE} invalid: ${problems.slice(0, 2).join('; ')}`, 'scene-regress');
    });
    for (const s of shots) {
      for (const c of s.cells) {
        const hit = recorded.find((x) => x.cell === `${s.shot}:${c.name}` && x.prev === s.shas.prev && x.now === s.shas.now);
        if (!hit || !c.flags) continue;
        c.accepted = { why: hit.why, at: hit.at, ...(hit.hud ? { hud: hit.hud } : {}) };
        for (const f of c.flags) f.accepted = true;
      }
    }
  }
  // a cell with flags is a measured one (RowCell)
  const open = shots.flatMap((s) => (s.cells.filter((c) => c.flags?.some((f) => !f.noise && !f.accepted)) as RowCell[]).map((c) => ({ shot: s.shot, cell: c.name, flags: c.flags.filter((f) => !f.noise && !f.accepted) })));
  const mixed = shots.filter((s) => s.rendererChanged).map((s) => ({ shot: s.shot, prev: s.renderers.prev, now: s.renderers.now }));
  let sheet = null;
  if (out) {
    mkdirSync(out, { recursive: true });
    if (crops.length) {
      const rows = crops.slice(0, 40).map((x) => {
        const name = `${x.framed ? '' : `${x.shot}:`}${x.cell}`;
        return [...(x.lead ? [{ img: x.lead, label: `${name} lead` }] : []), { img: x.prev, label: `${name} prev` }, { img: x.now, label: `${name} new` }];
      });
      sheet = path.join(out, 'sheet.png');
      // wrapped like the regions sheet: a wide region no longer sets one tile height (and a 5000 px wide sheet) for all
      writeFileSync(sheet, encodePng(composeWrapped(rows, { height: 180 })));
    }
  }
  const result = {
    scene: id,
    lead: target.rel,
    since: prevSide.rel,
    capture: nowSide.rel,
    picked,
    files: { since: prevSide.abs, capture: nowSide.abs },
    noise: noiseSide?.rel ?? null,
    grid,
    thresholds: REGRESS,
    shots,
    accepted: recorded,
    open,
    rendererChanged: mixed,
    sheet: sheet ? toPosix(path.relative(root, sheet)) : null,
    exitCode: open.length || mixed.length ? 1 : 0,
  };
  // the file keeps project-relative paths only (lead, since, capture): `files` holds this machine's absolute ones
  if (out) writeFileSync(path.join(out, 'regress.json'), `${JSON.stringify({ ...result, files: undefined }, null, 1)}\n`);
  return result;
}

/** The default folder for a regression check's files: .pixelriver/scene/<scene>/regress/<since>--<capture>/. */
export function regressOut(root: string, id: string, since: string, capture: string) {
  // a name cut to fit keeps a short hash of the whole path, so two long names never share a folder
  const stem = (s: string) => {
    const t = String(s).replace(/\.png$/i, '').split(/[\\/]/).filter(Boolean).slice(-2).join('-').replace(/[^\w.-]+/g, '-');
    return t.length > 40 ? `${t.slice(0, 33)}-${createHash('sha1').update(String(s)).digest('hex').slice(0, 6)}` : t;
  };
  return path.join(root, SCENE_DIR, id, 'regress', `${stem(since)}--${stem(capture)}`);
}

// ------------------------------------------------------------------------------------------------- profiles

/**
 * The images a profile or a halo reads: the lead, the capture and (with `since`) prev, at the shot framed like the
 * lead: --shot, else the scene's shot, else a folder's only PNG; a folder of several PNGs with none of them named is
 * refused with its list. `pair.shot` names the screenshot actually used.
 */
function framedImages(root: string, id: string, { cwd, since = null, capture, shot = null }: { cwd: string; since?: string | null; capture: string; shot?: string | null }) {
  const scene = loadScenes(root).scenes[id];
  if (!scene) throw fail(`no scene "${id}"`, 'scene-unknown', `start it with pixelriver scene set ${id}`);
  const target = sceneTarget(root, scene);
  if (!target) throw fail(`the lead ${scene.fromState} is not locked in ${targetArtDir(root)}/`, 'scene-unknown');
  const lead = decode(target.abs);
  const nowSide = readSide(root, cwd, capture, scene, '--capture');
  const prevSide = since ? readSide(root, cwd, since, scene, '--since') : null;
  let pair;
  // pairsOf returns the pair framed like the lead (lead: true) among its pairs, or throws
  if (prevSide) pair = pairsOf(prevSide, nowSide, { shot, scene, id }).find((p) => p.lead)!;
  else if (nowSide.kind === 'file') pair = { shot: [...nowSide.shots.keys()][0], prev: null, now: nowSide.abs };
  else {
    const want = shot ?? scene.capture?.shot ?? null;
    const name = want && nowSide.shots.has(want) ? want : nowSide.shots.size === 1 ? [...nowSide.shots.keys()][0] : null;
    if (!name) throw fail(`which screenshot of ${nowSide.rel} is framed like the lead? It holds ${[...nowSide.shots.keys()].map((s) => `${s}.png`).join(', ')}${want ? ` (no ${want}.png)` : ''}`, 'scene-regress', `--shot <name> names it (or once: pixelriver scene set ${id} --shot <name>)`);
    // name is one of nowSide.shots' keys (has, or its only key)
    pair = { shot: name, prev: null, now: nowSide.shots.get(name)! };
  }
  return { scene, lead, pair, P: pair.prev ? decode(pair.prev) : null, N: decode(pair.now) };
}

/** The ring radii the game's halo.cjs used (pixels of the capture). */
export const HALO_RADII = Object.freeze([0, 4, 8, 12, 16, 24, 32, 48, 64]);
/** How far each image's centre may move to its brightest 5x5 spot (px of the capture), as in halo.cjs. */
const HALO_SEARCH = 12;

/** `--radii 0,4,8,…`: 2-16 increasing whole radii, 0-400 px of the capture. */
export function parseRadii(spec: unknown) {
  if (spec === undefined || spec === null) return [...HALO_RADII];
  const radii = String(spec).split(',').map((s) => Number(s.trim()));
  if (radii.length < 2 || radii.length > 16 || radii.some((v, i) => !Number.isInteger(v) || v < 0 || v > 400 || (i > 0 && v <= radii[i - 1]))) {
    throw fail(`--radii takes 2-16 increasing whole radii in pixels of the capture, 0-400 (got "${String(spec).slice(0, 40)}"), e.g. --radii 0,4,8,16,32,64`, 'scene-regress');
  }
  return radii;
}

const lumaAt = (img: Img, x: number, y: number) => {
  const o = (y * img.width + x) * 4;
  return luma601(img.data[o], img.data[o + 1], img.data[o + 2]);
};

/** The centre of the brightest 5x5 mean within HALO_SEARCH px of (cx, cy), inside the image. */
function brightestNear(img: Img, cx: number, cy: number) {
  let best = -1;
  let at = [Math.min(img.width - 1, Math.max(0, cx)), Math.min(img.height - 1, Math.max(0, cy))];
  for (let y = Math.max(2, cy - HALO_SEARCH); y <= Math.min(img.height - 3, cy + HALO_SEARCH); y++) {
    for (let x = Math.max(2, cx - HALO_SEARCH); x <= Math.min(img.width - 3, cx + HALO_SEARCH); x++) {
      let s = 0;
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) s += lumaAt(img, x + i, y + j);
      if (s > best) {
        best = s;
        at = [x, y];
      }
    }
  }
  return at;
}

/** Mean luma per ring around (cx, cy): ring k holds the pixels at a distance d with radii[k-1] < d <= radii[k] (the first: d <= radii[0]). */
function ringMeans(img: Img, cx: number, cy: number, radii: number[]) {
  return radii.map((outer, k) => {
    const inner = k ? radii[k - 1] : -1;
    let s = 0;
    let n = 0;
    for (let y = Math.max(0, cy - outer); y <= Math.min(img.height - 1, cy + outer); y++) {
      for (let x = Math.max(0, cx - outer); x <= Math.min(img.width - 1, cx + outer); x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d > inner && d <= outer) {
          s += lumaAt(img, x, y);
          n += 1;
        }
      }
    }
    return n ? Math.round(s / n) : null;
  });
}

/** The first radius whose ring is at or under halfway from the centre ring to the outer one (the halo's half width), or null. */
function halfRadius(radii: number[], rings: Array<number | null>) {
  // rings holds one mean per radius: two or more (parseRadii, HALO_RADII)
  const [first, last] = [rings[0], rings.at(-1)!];
  if (first === null || last === null || first <= last) return null;
  const mid = last + (first - last) / 2;
  const k = rings.findIndex((v) => v !== null && v <= mid);
  return k < 0 ? null : radii[k];
}

/**
 * The radial falloff around a light (the game's halo.cjs, built in): at a region's centre or x,y in pixels of the
 * capture, each image's centre moved to its brightest 5x5 spot within 12 px, then the mean luma (BT.601) of each ring
 * out to the last radius, for the lead (area-resampled to the capture's scale), prev (with `since`) and the capture.
 * A bloom that spreads wider or a glint that burns hotter shows ring by ring, and in the half-width radius.
 */
export function haloOf(root: string, id: string, { cwd, since = null, capture, shot = null, at, radii = [...HALO_RADII] }: { cwd: string; since?: string | null; capture: string; shot?: string | null; at: unknown; radii?: number[] }): { at: string; region: string | null; shot: string; radii: number[]; lines: Array<{ who: string; centre: number[]; rings: Array<number | null>; half: number | null }> } {
  const spec = String(at ?? '').trim();
  const xy = /^(\d{1,5}),(\d{1,5})$/.exec(spec);
  const scene0 = loadScenes(root).scenes[id];
  const reg = xy ? null : (scene0?.regions ?? []).find((r) => r.name === spec);
  if (!xy && !reg) throw fail(`--halo takes a region of ${id} or x,y in pixels of the capture (got "${spec.slice(0, 40)}")${scene0?.regions?.length ? `; regions: ${scene0.regions.map((r) => r.name).join(', ')}` : ''}`, 'scene-region', `e.g. --halo lamp, or --halo 640,360`);
  const { lead, pair, P, N } = framedImages(root, id, { cwd, since, capture, shot });
  let centreOf: (img: Img) => number[];
  if (xy) {
    const [x, y] = [Number(xy[1]), Number(xy[2])];
    if (x >= N.width || y >= N.height) throw fail(`--halo ${spec} is outside the capture (${N.width}x${N.height})`, 'scene-region');
    centreOf = (img: Img) => [Math.round((x * img.width) / N.width), Math.round((y * img.height) / N.height)];
  } else {
    // with no x,y a region was found (refused above otherwise)
    const cell: Cell = { name: reg!.name, kind: 'region', rect: reg!.rect, gameRect: Array.isArray(reg!.gameRect) ? reg!.gameRect : null };
    centreOf = (img: Img) => {
      const r = cellRect(cell, img, { lead: true, leadSize: lead });
      return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)];
    };
  }
  const measure = (who: string, img: Img, [cx, cy]: number[], [ox, oy]: number[] = [0, 0]) => {
    const [x, y] = brightestNear(img, cx, cy);
    const rings = ringMeans(img, x, y, radii);
    return { who, centre: [x + ox, y + oy], rings, half: halfRadius(radii, rings) };
  };
  const lines = [];
  // the lead: a window around the centre (the rings and the search), area-resampled to the capture's scale
  const base = P ?? N;
  const [bx, by] = centreOf(base);
  // radii: two or more (parseRadii, HALO_RADII)
  const reach = radii.at(-1)! + HALO_SEARCH + 3;
  const x0 = Math.max(0, bx - reach);
  const y0 = Math.max(0, by - reach);
  const win = { x: x0, y: y0, width: Math.min(base.width, bx + reach + 1) - x0, height: Math.min(base.height, by + reach + 1) - y0 };
  const lc = leadCrop(null, lead, base, win);
  if (lc) lines.push(measure('lead', lc, [bx - x0, by - y0], [x0, y0]));
  if (P) lines.push(measure('prev', P, centreOf(P)));
  lines.push(measure(P ? 'new' : 'game', N, centreOf(N)));
  return { at: xy ? `${xy[1]},${xy[2]}` : spec, region: reg?.name ?? null, shot: pair.shot, radii, lines };
}

/** A halo as text lines. */
export function haloText(h: ReturnType<typeof haloOf>) {
  const head = `halo ${h.region ? `of ${h.region}` : `at ${h.at}`} (${h.shot}; mean luma per ring, BT.601, radii in px of the capture; each centre moved to its image's brightest 5x5 spot within ${HALO_SEARCH} px; half: the first ring at or under halfway from the centre to the outer ring)`;
  return [head, ...h.lines.map((l) => `  ${l.who.padEnd(5)} ${l.centre.join(',').padEnd(9)} ${l.rings.map((v, i) => `r${h.radii[i]}:${v ?? '-'}`).join(' ')}${l.half !== null ? `  half r${l.half}` : ''}`)].join('\n');
}

/**
 * A luma profile across a named region (BT.601, at the capture's scale): `rows` gives each pixel row's mean and p90
 * (binned to at most `bins` rows), `cols` the mean luma of `bins` column bins. For the lead (area-resampled to the
 * capture's scale), prev (with `since`) and the capture: thin features (a 2-3 px lip, bright gaps between piers)
 * that a cell's percentiles average away line up across the images.
 */
export function profileOf(root: string, id: string, { cwd, since = null, capture, shot = null, region, axis, bins = null }: { cwd: string; since?: string | null; capture: string; shot?: string | null; region: string; axis: string; bins?: number | null }): { region: string; axis: 'rows' | 'cols'; bins: number; shot: string; lines: Array<{ who: string; values: string[]; size: number[] }> } {
  if (axis !== 'rows' && axis !== 'cols') throw fail(`a profile runs along rows or cols (got "${String(axis).slice(0, 20)}")`, 'scene-regress');
  const scene = loadScenes(root).scenes[id];
  const reg = (scene?.regions ?? []).find((r) => r.name === region);
  if (!reg) throw fail(`${id} has no region "${String(region).slice(0, 40)}"${scene?.regions?.length ? ` (regions: ${scene.regions.map((r) => r.name).join(', ')})` : ''}`, 'scene-region', `name it first: pixelriver scene regions ${id} --add ${region}=x,y,w,h --px`);
  const { lead, pair, P, N } = framedImages(root, id, { cwd, since, capture, shot });
  const cell: Cell = { name: reg.name, kind: 'region', rect: reg.rect, gameRect: Array.isArray(reg.gameRect) ? reg.gameRect : null };
  const imgs = [];
  const lc = leadCrop(cell, lead, P ?? N);
  if (lc) imgs.push({ who: 'lead', img: lc });
  const ctx = { lead: true, leadSize: lead };
  if (P) imgs.push({ who: 'prev', img: cropFrame(P, cellRect(cell, P, ctx)) });
  imgs.push({ who: P ? 'new' : 'game', img: cropFrame(N, cellRect(cell, N, ctx)) });
  if (imgs.some((x) => !x.img.width || !x.img.height)) throw fail(`${reg.name} falls outside the capture`, 'scene-region');
  // imgs holds the capture's crop pushed above
  const n = axis === 'cols' ? (bins ?? 32) : Math.min(bins ?? 48, imgs.at(-1)!.img.height);
  const lines = imgs.map(({ who, img }) => {
    const values = [];
    if (axis === 'cols') {
      const k = Math.min(n, img.width);
      for (let b = 0; b < k; b++) {
        const x0 = Math.floor((b * img.width) / k);
        const x1 = Math.max(x0 + 1, Math.floor(((b + 1) * img.width) / k));
        let s = 0;
        for (let y = 0; y < img.height; y++) for (let x = x0; x < x1; x++) s += lumaAt(img, x, y);
        values.push(String(Math.round(s / ((x1 - x0) * img.height))));
      }
    } else {
      const k = Math.min(n, img.height);
      for (let b = 0; b < k; b++) {
        const y0 = Math.floor((b * img.height) / k);
        const y1 = Math.max(y0 + 1, Math.floor(((b + 1) * img.height) / k));
        const ls = [];
        for (let y = y0; y < y1; y++) for (let x = 0; x < img.width; x++) ls.push(lumaAt(img, x, y));
        ls.sort((a, c) => a - c);
        values.push(`${Math.round(ls.reduce((a, c) => a + c, 0) / ls.length)}/${Math.round(ls[Math.floor(0.9 * (ls.length - 1))])}`);
      }
    }
    return { who, values, size: [img.width, img.height] };
  });
  return { region: reg.name, axis, bins: n, shot: pair.shot, lines };
}

// ------------------------------------------------------------------------------------------------------ text

const statText = (s: Stats | null | undefined) => (s ? `${num(s.p10).padStart(3)}/${num(s.p50).padStart(3)}/${num(s.p90).padStart(3)} w${num(s.warm, 1).padStart(4)} h${num(s.hot, 1).padStart(4)} d${num(s.detail, 1).padStart(4)} C${num(s.chroma, 1).padStart(5)} h${String(s.hue).padStart(3)}` : '');

/**
 * The report: what was compared, a table (the flagged and noisy cells; every cell with `all`), the noise floor, the
 * accepted and unexplained flags and the exit.
 */
export function regressText(r: ReturnType<typeof regressScene>, { all = false, id = r.scene } = {}) {
  const lines = [];
  const named = r.shots[0]?.cells.filter((c) => c.kind === 'region').length ?? 0;
  const hud = r.shots[0]?.cells.filter((c) => c.kind === 'hud').length ?? 0;
  // a cell of the lead's shot by its bare name, any other shot's as <shot>:<cell> (what --accept takes)
  const q = (shot: string, cell: string) => `${r.shots.find((s) => s.shot === shot)?.lead || r.shots.length === 1 ? '' : `${shot}:`}${cell}`;
  lines.push(`${id}: regression check, ${r.since} (prev) against ${r.capture} (new${r.picked ? `, picked without --capture: ${r.picked}` : ''}), lead ${r.lead}`);
  lines.push(`cells: a ${r.grid[0]}x${r.grid[1]} grid (g<row><col>), ${named} named region${named === 1 ? '' : 's'}, ${hud} HUD cell${hud === 1 ? '' : 's'} (regions named hud-*${hud ? '' : `: none named, pixelriver scene regions ${id} --add hud-health=x,y,w,h names one over a HUD panel, in fractions of the frame (--px takes pixels of the lead, not of the capture)`}); per cell luma p10/p50/p90 (BT.601), warm % (r-b > 28, luma > 50), hot % (luma > 200), detail, the mean colour's C* and hue`);
  lines.push(`a flag: moved AWAY from the lead by more than luma ${REGRESS.luma} (p50, p90), warm/hot ${REGRESS.share} pts, detail ${REGRESS.detail * 100}%, C* ${REGRESS.chroma}, hue ${REGRESS.hue} deg (both C* >= ${REGRESS.hueMinChroma}); a shot with no lead: prev against new, luma ${REGRESS.lumaFree}; HUD cells also |C* - lead C*| > ${REGRESS.hudChroma}`);
  for (const s of r.shots) {
    const live = s.cells.filter((c) => !c.outside);
    const flagged = live.filter((c) => c.flags.length);
    const shown = all ? live : live.filter((c) => c.flags.length || c.noise?.flags.length);
    lines.push('');
    lines.push(`${s.shot} (${s.lead ? 'the lead\'s framing' : 'no lead: prev against new'}; ${s.prev} | ${s.now}${s.renderers.prev || s.renderers.now ? `; ${s.renderers.prev ?? 'renderer unknown'} | ${s.renderers.now ?? 'renderer unknown'}` : ''}): ${flagged.length} of ${live.length} cells flagged`);
    if (s.size.prev.join('x') !== s.size.now.join('x')) lines.push(`  warning: prev is ${s.size.prev.join('x')}, new ${s.size.now.join('x')}: each is fit to the lead on its own`);
    if (s.rendererChanged) lines.push(`  warning: prev ran on ${s.renderers.prev}, new on ${s.renderers.now}: not like for like, so a flag here may be the renderer and not the wave`);
    if (shown.length) {
      const w = Math.max(9, ...shown.map((c) => c.name.length));
      lines.push(`   ${'cell'.padEnd(w)} ${s.lead ? `${'lead p10/p50/p90 warm hot detail C* h'.padEnd(43)}| ` : ''}${'prev'.padEnd(43)}| new`);
      for (const c of shown) {
        const mark = c.flags.some((f) => !f.noise && !f.accepted) ? '!! ' : c.flags.length ? 'ok ' : '   ';
        const notes = [
          ...c.flags.map((f) => `${f.text}${f.noise ? ' (noise)' : typeof f.noiseChange === 'number' ? ` (beyond the noise: the same build moves ${f.noiseChange})` : ''}${f.accepted ? ' (accepted)' : ''}`),
          ...(c.noise?.flags.length && !c.flags.length ? [`noisy: ${c.noise.flags.map((f) => f.text).join(', ')}`] : []),
        ];
        lines.push(`${mark}${c.name.padEnd(w)} ${s.lead ? `${statText(c.lead).padEnd(43)}| ` : ''}${statText(c.prev).padEnd(43)}| ${statText(c.now)}${notes.length ? `  <- ${notes.join('; ')}` : ''}`);
      }
    }
    const out = s.cells.filter((c) => c.outside).map((c) => c.name);
    if (out.length) lines.push(`  outside the capture: ${out.join(', ')}`);
  }
  if (r.noise) {
    // the filter keeps the measured cells with a noise row
    const cells = r.shots.flatMap((s) => (s.cells.filter((c) => c.noise) as Array<RowCell & { noise: Same }>).map((c) => ({ s, c })));
    const noisy = cells.filter(({ c }) => c.noise.flags.length);
    const floor: Record<string, number> = {};
    for (const { c } of cells) for (const [k, v] of Object.entries(c.noise.delta)) floor[k] = Math.max(floor[k] ?? 0, v);
    lines.push('');
    lines.push(`noise (${r.noise} against prev: two captures of one build): ${noisy.length} of ${cells.length} cells change on their own${noisy.length ? ` (${noisy.map(({ s, c }) => `${q(s.shot, c.name)} ${c.noise.flags.map((f) => f.text).join(', ')}`).join('; ')})` : ''}; largest same-build change: luma p50 ${floor.p50 ?? 0}, p90 ${floor.p90 ?? 0}, warm ${floor.warm ?? 0} pts, hot ${floor.hot ?? 0} pts, C* ${floor.chroma ?? 0}`);
    if (noisy.length) lines.push('  a flag of the same kind on a noisy cell is marked (noise) and does not fail while its change is within the same-build change plus the threshold (a larger one still fails); a cell that changes between two captures of one build is unseeded randomness or an animation caught mid-way: seed it and settle it in capture mode');
  }
  // the filter keeps the measured cells with an accepted change
  const accCells = r.shots.flatMap((s) => (s.cells.filter((c) => c.accepted && c.flags?.length) as Array<RowCell & { accepted: NonNullable<RowCell['accepted']> }>).map((c) => ({ s, c })));
  const acc = accCells.map(({ s, c }) => `${q(s.shot, c.name)} ("${c.accepted.why}"${c.accepted.hud ? `; the HUD colour, kept for this lead while it stays near C* ${num(c.accepted.hud.chroma, 1)} h${c.accepted.hud.hue}` : ''})`);
  if (acc.length) lines.push('', `accepted (intended, recorded in pixelriver/targets/scenes.json for this pair of captures${accCells.some(({ c }) => c.accepted.hud) ? '; a HUD colour for this lead' : ''}): ${acc.join('; ')}`);
  lines.push('');
  if (r.open.length) {
    lines.push(`unexplained: ${r.open.length} cell${r.open.length === 1 ? '' : 's'} (${r.open.map((o) => `${q(o.shot, o.cell)} ${o.flags.map((f) => f.text).join(', ')}`).join('; ')}): exit 1`);
    if (!r.rendererChanged?.length) lines.push(`each is a regression to fix, or an intended change to record: --accept ${q(r.open[0].shot, r.open[0].cell)}="<why>" (repeatable; a cell of a shot not framed like the lead: <shot>:<cell>)`);
  } else lines.push(`no unexplained flag${r.rendererChanged?.length ? '' : ': exit 0'}${r.shots.some((s) => s.cells.some((c) => c.flags?.length)) ? ' (every flag is noise or accepted)' : ''}`);
  if (r.rendererChanged?.length) lines.push(`not like for like: ${r.rendererChanged.map((x) => `${x.shot} prev ran on ${x.prev}, new on ${x.now}`).join('; ')}: capture prev and new on one renderer (PIXELRIVER_PLAYTEST_GPU=1 runs the capture on the GPU) and check again: exit 1`);
  if (r.sheet) lines.push(`flagged cells side by side: ${r.sheet} (lead | prev | new); every number in ${path.posix.dirname(r.sheet)}/regress.json`);
  lines.push('The numbers are cues, the crops decide: open the sheet before fixing or accepting.');
  return lines.join('\n');
}

/** A profile as text lines. */
export function profileText(p: ReturnType<typeof profileOf>) {
  // profileOf gives a line per image, the capture's at least
  const head = p.axis === 'cols' ? `mean luma in ${p.bins} column bins, left to right` : `mean/p90 luma per row${p.bins < p.lines.at(-1)!.size[1] ? ` (${p.bins} row bins)` : ''}, top to bottom`;
  return [`profile ${p.axis} of ${p.region} (${p.shot}; ${head}; BT.601 at the capture's scale)`, ...p.lines.map((l) => `  ${l.who.padEnd(5)} ${l.values.join(' ')}`)].join('\n');
}
