// In-scene close-ups for 3D bake-offs (the 3D side of positional judge ties): a judge that compares the whole lead,
// where each part is a few dozen pixels, with candidates shot in another light ties on model after model, because
// nothing tells two good models apart at the size the player sees them. A close-up gives the judge each candidate rendered in
// the game's own look at its use size, beside the target's crop:
// - `scripted`: a playtest script that loads a candidate into the game (its `{{label}}` and `{{file}}` tokens take each
//   candidate's label and its model's served path) runs to its shot once per candidate: the game's lighting and camera
//   distance. Used when the bake-off (or the command) names such a script.
// - `turntable`: else the model on three angles, rendered with the game's own three.js (node_modules/three) under a
//   light rig matched to the target crop (key from its brightest tenth, fill from its middle, ground from its darkest
//   tenth, the background its median), at its use size (the crop's height in the game's frame), then enlarged.
// Each candidate's strip (target crop | its renders) is put FIRST in its evidence, so a model judge's four images (and
// every session judge) include it; `pixelriver bakeoff closeups <aspect> --rejudge` then judges once more (blind, both orders,
// a third on a tie). A tie that survives goes to the owner with tie.png (every candidate's strip, one page) and
// tie.md (the judge's one-line recommendation); `pixelriver status` names the ties waiting on the owner and for how long.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Browser } from 'playwright';
import { errorMessage, isRecord } from '../guards.mts';
import { composeGrid } from '../sheet.mts';
import { decodePng, encodePng } from '../png.mts';
import { toPosix } from '../paths.mts';
import { bakeoffError as fail, inside } from './bakeoff-judges.mts';
import { STAMP_RE, withBakeoffLock } from './bakeoff-state.mts';
import { projectPaths } from './home.mts';
import type { BakeoffData, Candidate, Live, ReviewRecord } from './bakeoff.mts';

declare global {
  interface Window {
    /** The turntable page (TURNTABLE_PAGE) sets it when its three.js has loaded. */
    __ready?: boolean;
    /** The turntable page's render of one candidate. */
    __closeup: (a: { url: string; rig: ReturnType<typeof lightRig>; useSize: number; angles: readonly number[]; elevation: number }) => Promise<{ size: number[]; canvas: number; exposure: number; renders: Array<{ angle: number; png: string }> }>;
  }
}

/** One render of a candidate: a turntable angle (none for a scripted shot of the game) and its pixels. */
type Render = { angle?: number | null; img: ReturnType<typeof decodePng> };
/** A candidate's close-up renders (`error` says why a candidate that did not load has none). */
type Closeup = { renders: Render[]; size?: number[]; canvas?: number; exposure?: number; error?: string };

export const CLOSEUP_DIR = 'closeups';
/** The angles of a turntable (degrees about the up axis; 0 faces the camera) and the camera's elevation. */
export const TURNTABLE_ANGLES = Object.freeze([30, 90, 210]);
export const ELEVATION_DEG = 10;
/** The game frame height a use size is given in, and the size used when no crop says it. */
export const FRAME_HEIGHT = 720;
export const DEFAULT_USE_SIZE = 160;
/** How tall each tile of a strip is drawn (enlarged from the use size). */
export const STRIP_HEIGHT = 320;
const MODEL_EXT = /\.(?:glb|gltf)$/i;
const IMAGE_EXT = /\.(?:png)$/i;

/** Does the bake-off judge 3D models (its kind, or a candidate with a .glb/.gltf file)? */
export const is3d = (data: BakeoffData | null | undefined) => data?.kind === '3d-gen' || (data?.candidates ?? []).some((c) => (c.files ?? []).some((f) => MODEL_EXT.test(f.path)));

/** A candidate's first model file (absolute), or null. */
export const modelOf = (b: Pick<Live, 'dir'>, c: Candidate) => {
  const f = (c.files ?? []).find((x) => MODEL_EXT.test(x.path));
  return f ? path.join(b.dir, f.path) : null;
};

/**
 * The target crop to show beside each candidate: `crop` (a PNG the caller already checked, an absolute path or one
 * relative to the project), else a PNG path the brief names that lies inside the project (by real path), else the
 * bake-off's whole target image. `useSize`: the crop's height in the game's frame (the lead's height scaled to
 * FRAME_HEIGHT) when it came from the lead, else DEFAULT_USE_SIZE.
 */
export function targetCrop(root: string, b: Live, { crop = null, useSize = null }: { crop?: string | null; useSize?: number | null } = {}) {
  const fromBrief = /(?:^|\s)((?:\.?[\w.-]+\/)*[\w.-]+\.png)\b/i.exec(String(b.data.brief ?? ''))?.[1] ?? null;
  const briefFile = fromBrief ? path.resolve(root, fromBrief) : null;
  const tries = [crop ? { file: path.resolve(root, crop), by: '--target-crop' } : null, briefFile && inside(briefFile, root) ? { file: briefFile, by: 'the brief' } : null, b.data.target?.path ? { file: path.join(b.dir, b.data.target.path), by: 'the whole target (no crop named)' } : null].filter(Boolean) as Array<{ file: string; by: string }>; // filter(Boolean) drops the nulls
  for (const t of tries) {
    if (!existsSync(t.file) || !IMAGE_EXT.test(t.file)) continue;
    const img = decodePng(readFileSync(t.file));
    let size = useSize;
    let sizeWhy = useSize ? '--use-size' : null;
    if (!size && t.by !== 'the whole target (no crop named)') {
      const leadFile = b.data.target?.path ? path.join(b.dir, b.data.target.path) : null;
      const lead = leadFile && existsSync(leadFile) && IMAGE_EXT.test(leadFile) ? decodePng(readFileSync(leadFile)) : null;
      size = Math.max(24, Math.round(lead ? (img.height * FRAME_HEIGHT) / lead.height : img.height));
      sizeWhy = lead ? `the crop's ${img.height} px of the ${lead.height} px lead, in a ${FRAME_HEIGHT} px frame` : `the crop's height (${img.height} px)`;
    }
    return { img, file: t.file, rel: toPosix(path.relative(root, t.file)), by: t.by, useSize: size ?? DEFAULT_USE_SIZE, sizeWhy: sizeWhy ?? `no crop names it: ${DEFAULT_USE_SIZE} px` };
  }
  return null;
}

const hex = ([r, g, b]: number[]) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
/**
 * A light rig matched to an image: key from the mean colour of its brightest tenth, fill from its middle half, ground
 * from its darkest tenth, background its median colour; intensities from their luma; `subjectLuma` the mean luma of
 * the image's middle, which the turntable's exposure is matched to.
 */
export function lightRig(img: ReturnType<typeof decodePng>) {
  const px: Array<{ c: number[]; l: number }> = [];
  for (let i = 0; i < img.width * img.height; i++) {
    const o = i * 4;
    const [r, g, b] = [img.data[o], img.data[o + 1], img.data[o + 2]];
    px.push({ c: [r, g, b], l: 0.2126 * r + 0.7152 * g + 0.0722 * b });
  }
  px.sort((a, b) => a.l - b.l);
  const n = px.length;
  const mean = (a: number, z: number) => {
    const s = px.slice(Math.floor(a * n), Math.max(Math.floor(a * n) + 1, Math.floor(z * n)));
    return [0, 1, 2].map((k) => s.reduce((t, p) => t + p.c[k], 0) / s.length);
  };
  const lum = (c: number[]) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
  const key = mean(0.9, 1);
  const fill = mean(0.25, 0.75);
  const ground = mean(0, 0.1);
  const median = px[Math.floor(n / 2)].c;
  // the subject's own brightness: the mean luma of the crop's middle (a crop is framed on its part), which the render's
  // exposure is matched to, so a dark part in a dark scene still shows its form at the target's value
  let sum = 0;
  let cnt = 0;
  for (let y = Math.floor(img.height / 4); y < Math.ceil((img.height * 3) / 4); y++) {
    for (let x = Math.floor(img.width / 4); x < Math.ceil((img.width * 3) / 4); x++) {
      const o = (y * img.width + x) * 4;
      sum += 0.2126 * img.data[o] + 0.7152 * img.data[o + 1] + 0.0722 * img.data[o + 2];
      cnt++;
    }
  }
  return { key: hex(key), keyIntensity: Math.round((0.8 + 3 * lum(key)) * 100) / 100, fill: hex(fill), ground: hex(ground), fillIntensity: Math.round((0.3 + 1.5 * lum(fill)) * 100) / 100, background: hex(median), subjectLuma: Math.round(cnt ? sum / cnt : 128) };
}

/** The game's three.js package folder (node_modules/three with its addons), or null. */
export function findThree(root: string, dir: string | null = null) {
  for (const d of [dir, path.join(root, 'node_modules', 'three')].filter(Boolean) as string[]) { // filter(Boolean) drops a null dir
    try {
      const pkg = JSON.parse(readFileSync(path.join(d, 'package.json'), 'utf8'));
      if (pkg.name === 'three' && existsSync(path.join(d, 'build', 'three.module.js')) && existsSync(path.join(d, 'examples', 'jsm', 'loaders', 'GLTFLoader.js'))) return { dir: d, version: pkg.version };
    } catch {
      // not here
    }
  }
  return null;
}

/**
 * The turntable page: the game's three.js through an import map, one render call per candidate. The loader gets the
 * game's own Meshopt, Draco and KTX2 decoders where its three.js has them (`pixelriver model optimize --meshopt` writes
 * EXT_meshopt_compression), so a compressed candidate loads like a raw one.
 */
export const TURNTABLE_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>closeups</title>
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<style>html,body{margin:0;background:#000}</style></head><body><script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
const optional = async (spec) => { try { return await import(spec); } catch { return null; } };
const meshopt = await optional('three/addons/libs/meshopt_decoder.module.js');
const draco = await optional('three/addons/loaders/DRACOLoader.js');
const ktx2 = await optional('three/addons/loaders/KTX2Loader.js');
window.__decoders = { meshopt: Boolean(meshopt?.MeshoptDecoder), draco: Boolean(draco?.DRACOLoader), ktx2: Boolean(ktx2?.KTX2Loader) };
const loaderFor = (renderer) => {
  const loader = new GLTFLoader();
  if (meshopt?.MeshoptDecoder) loader.setMeshoptDecoder(meshopt.MeshoptDecoder);
  if (draco?.DRACOLoader) loader.setDRACOLoader(new draco.DRACOLoader().setDecoderPath('/three/examples/jsm/libs/draco/gltf/'));
  if (ktx2?.KTX2Loader) loader.setKTX2Loader(new ktx2.KTX2Loader().setTranscoderPath('/three/examples/jsm/libs/basis/').detectSupport(renderer));
  return loader;
};
window.__closeup = async ({ url, rig, useSize, angles, elevation }) => {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  let gltf;
  try {
    gltf = await loaderFor(renderer).loadAsync(url);
  } catch (err) {
    renderer.dispose();
    throw err;
  }
  const model = gltf.scene;
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  model.position.sub(box.getCenter(new THREE.Vector3()));
  const pivot = new THREE.Group();
  pivot.add(model);
  const radius = Math.max(1e-6, size.length() / 2);
  // the canvas makes the model's height about useSize pixels: the bounding sphere spans the canvas height
  const h = Math.max(32, Math.min(1024, Math.round(useSize * (2 * radius) / Math.max(1e-6, size.y))));
  renderer.setPixelRatio(1);
  renderer.setSize(h, h);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(rig.background);
  scene.add(new THREE.HemisphereLight(rig.fill, rig.ground, rig.fillIntensity));
  const key = new THREE.DirectionalLight(rig.key, rig.keyIntensity);
  key.position.set(-2, 3, 2.5);
  scene.add(key);
  const rim = new THREE.DirectionalLight(rig.key, rig.keyIntensity * 0.4);
  rim.position.set(2, 1.5, -3);
  scene.add(rim);
  scene.add(pivot);
  const fov = 30;
  const cam = new THREE.PerspectiveCamera(fov, 1, radius * 0.01, radius * 100);
  const d = radius / Math.sin((fov * Math.PI) / 360);
  const el = (elevation * Math.PI) / 180;
  cam.position.set(0, Math.sin(el) * d, Math.cos(el) * d);
  cam.lookAt(0, 0, 0);
  // exposure matched to the target's subject: one render with no background measures the model's own mean luma
  let exposure = 1;
  if (rig.subjectLuma) {
    renderer.setClearColor(0x000000, 0);
    scene.background = null;
    pivot.rotation.y = (angles[0] * Math.PI) / 180;
    renderer.render(scene, cam);
    const c2 = document.createElement('canvas');
    c2.width = h;
    c2.height = h;
    const g2 = c2.getContext('2d');
    g2.drawImage(renderer.domElement, 0, 0);
    const d = g2.getImageData(0, 0, h, h).data;
    let s = 0;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200) { s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; n++; }
    const mean = n ? s / n : rig.subjectLuma;
    exposure = Math.max(0.5, Math.min(8, rig.subjectLuma / Math.max(4, mean)));
    renderer.toneMappingExposure = exposure;
    scene.background = new THREE.Color(rig.background);
  }
  const out = [];
  for (const a of angles) {
    pivot.rotation.y = (a * Math.PI) / 180;
    renderer.render(scene, cam);
    out.push({ angle: a, png: renderer.domElement.toDataURL('image/png') });
  }
  renderer.dispose();
  renderer.domElement.remove();
  return { size: [size.x, size.y, size.z].map((v) => Math.round(v * 1000) / 1000), canvas: h, exposure: Math.round(exposure * 100) / 100, renders: out };
};
window.__ready = true;
</script></body></html>`;

const MIME: Record<string, string> = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm' };
/**
 * A local server for the page, the game's three.js and the candidates' model folders; closed through its handle. It
 * answers only requests addressed to its own 127.0.0.1 host and port (a rebound DNS name is refused), serves only
 * files that lie inside those folders by real path (a link that leads out is a 404), and a path that does not decode
 * is a 400, never an exception in the listener.
 */
export async function serveTurntable(threeDir: string, models: string[]) {
  let host: string | null = null;
  const srv = http.createServer((req, res) => {
    let u;
    try {
      u = decodeURIComponent(new URL(req.url!, 'http://x').pathname); // url!: a request an http.Server got always has its url
    } catch {
      res.writeHead(400);
      res.end();
      return;
    }
    if (req.headers.host !== host) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (u === '/' || u === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(TURNTABLE_PAGE);
      return;
    }
    const m = /^\/m\/(\d+)\/(.+)$/.exec(u);
    const base = u.startsWith('/three/') ? threeDir : m && models[Number(m[1])] ? path.dirname(models[Number(m[1])]) : null;
    const file = base ? path.join(base, u.startsWith('/three/') ? u.slice('/three/'.length) : m![2]) : null; // m!: base is set from m when u is not a /three/ path
    let body = null;
    try {
      if (file && inside(file, base!) && statSync(file).isFile()) body = readFileSync(file); // base!: file is set only with a base
    } catch {
      body = null; // missing, or gone between the check and the read
    }
    if (!body) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file!).toLowerCase()] ?? 'application/octet-stream' }); // file!: body is read only from a file
    res.end(body);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  host = `127.0.0.1:${(srv.address() as AddressInfo).port}`; // as AddressInfo: the server listens on a TCP host and port (the line above)
  return { url: `http://${host}/`, close: () => new Promise<void>((r) => srv.close(() => r())) };
}

const dataPng = (url: unknown) => decodePng(Buffer.from(String(url).split(',')[1] ?? '', 'base64'));

/**
 * Render each candidate's model on a turntable in a browser (`browser`: a Playwright browser the caller owns).
 */
export async function renderTurntables(browser: Browser, { threeDir, candidates, rig, useSize, angles = TURNTABLE_ANGLES, elevation = ELEVATION_DEG, timeoutMs = 120_000 }: { threeDir: string; candidates: Array<{ label: string; model: string }>; rig: ReturnType<typeof lightRig>; useSize: number; angles?: readonly number[]; elevation?: number; timeoutMs?: number }): Promise<Record<string, Closeup>> {
  const srv = await serveTurntable(threeDir, candidates.map((c) => c.model));
  const out: Record<string, Closeup> = {};
  // the server closes on every path, a browser that gives no context included (it would keep the process alive)
  let ctx: Awaited<ReturnType<Browser['newContext']>> | null = null;
  try {
    ctx = await browser.newContext({ viewport: { width: 1100, height: 1100 } });
    const page = await ctx.newPage();
    await page.goto(srv.url, { waitUntil: 'load', timeout: timeoutMs });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: timeoutMs });
    for (const [i, c] of candidates.entries()) {
      // one candidate that does not load (a decoder the page lacks, a broken file) is said, not fatal to the rest
      try {
        const r = await page.evaluate((a) => window.__closeup(a), { url: `/m/${i}/${path.basename(c.model)}`, rig, useSize, angles, elevation });
        out[c.label] = { size: r.size, canvas: r.canvas, exposure: r.exposure, renders: r.renders.map((x) => ({ angle: x.angle, img: dataPng(x.png) })) };
      } catch (err) {
        out[c.label] = { renders: [], error: String(errorMessage(err) ?? err).replace(/^page\.evaluate: /, '') };
      }
    }
  } finally {
    await ctx?.close().catch(() => {});
    await srv.close();
  }
  return out;
}

/** Substitute {{label}} and {{file}} in a playtest script for one candidate. */
export function scriptFor(script: unknown, { label, file }: { label: string; file: string }) {
  return JSON.parse(JSON.stringify(script).replace(/\{\{label\}\}/g, label.replace(/["\\]/g, '')).replace(/\{\{file\}\}/g, file.replace(/\\/g, '/').replace(/"/g, '')));
}

/** A close-up method and why (closeupPlan): a script, a turntable with the game's three.js, or none. */
type CloseupPlan =
  | { method: 'scripted'; script: string; why: string; three?: undefined }
  | { method: 'turntable'; three: NonNullable<ReturnType<typeof findThree>>; why: string; script?: undefined }
  | { method: null; why: string; script?: undefined; three?: undefined };

/**
 * Which close-up method a bake-off gets and why: `scripted` when a playtest script that loads a candidate is named
 * (--script, or the bake-off's `closeups.script`), else `turntable` when the game has three.js, else none.
 */
export function closeupPlan(root: string, b: Live, { script = null, threeDir = null }: { script?: string | null; threeDir?: string | null } = {}): CloseupPlan {
  const s = script ?? (isRecord(b.data.closeups) && typeof b.data.closeups.script === 'string' ? b.data.closeups.script : null);
  if (s) return { method: 'scripted', script: s, why: `${s} loads each candidate into the game ({{label}}, {{file}}): its own lighting and camera distance` };
  const three = findThree(root, threeDir);
  if (three) return { method: 'turntable', three, why: `no script loads a candidate into the game (pixelriver bakeoff closeups --script <file.json> --shot <name> names one), so each model turns on three angles under a light rig matched to the target crop, rendered with the game's own three.js ${three.version} at its use size` };
  return { method: null, why: 'no script loads a candidate into the game and the game has no three.js to render a turntable with: give --script <file.json> --shot <name> (its {{label}} and {{file}} tokens take each candidate), or --three-dir <a three.js package>' };
}

/** A render's tile label in a strip: its angle, or `in game` for a scripted shot. Never the candidate's label. */
const angleLabel = (r: { angle?: unknown }) => (typeof r.angle === 'number' ? `${r.angle} deg` : 'in game');

/**
 * A candidate's strip: the target crop, then its renders, each scaled to STRIP_HEIGHT (rendered at the use size). The
 * strip goes into the blind packet, so its pixels never name the candidate (the tiles say only the angle).
 */
function strip(crop: NonNullable<ReturnType<typeof targetCrop>>, renders: Render[]) {
  return composeGrid([[{ img: crop.img, label: `target (${crop.by === 'the whole target (no crop named)' ? 'whole' : 'crop'})` }, ...renders.map((r) => ({ img: r.img, label: angleLabel(r) }))]], { height: STRIP_HEIGHT });
}

/**
 * Make the close-ups of a 3D bake-off: `<bake-off>/closeups/<label>.png` (target crop | renders), `sheet.png` (every
 * candidate, one row each), `closeups.json`. `render` (tests) replaces the browser render: (candidates, plan, rig,
 * useSize) → { [label]: { renders: [{ angle, img }] } }.
 * @param b currentBakeoff's answer
 */
export async function makeCloseups(root: string, b: Live, { crop = null, useSize = null, script = null, threeDir = null, render }: {
    crop?: string | null; useSize?: number | null; script?: string | null; threeDir?: string | null;
    render: (candidates: any[], plan: Extract<CloseupPlan, { method: string }>, rig: ReturnType<typeof lightRig>, useSize: number) => Promise<Record<string, Closeup>>;
  }) {
  if (!is3d(b.data)) throw fail(`the bake-off for "${b.data.aspect}" judges no 3D models: close-ups are for model candidates`, 'closeups-not-3d');
  const t = targetCrop(root, b, { crop, useSize });
  if (!t) throw fail('no target image to set beside the candidates', 'closeups-no-target', `pixelriver bakeoff closeups ${b.data.aspect} --target-crop <png of the part in the lead>`);
  const plan = closeupPlan(root, b, { script, threeDir });
  if (!plan.method) throw fail(plan.why, 'closeups-no-method');
  const all = b.data.candidates.map((c) => ({ label: c.label, model: modelOf(b, c) }));
  const candidates = all.filter((c) => c.model && existsSync(c.model));
  if (candidates.length < 2) throw fail('fewer than two candidates have a model file here', 'closeups-no-models');
  // like with like: a judge shown one candidate with a close-up and another without compares unlike evidence
  const noModel = all.filter((c) => !candidates.includes(c)).map((c) => c.label);
  if (noModel.length) throw fail(`no model file here for ${noModel.join(', ')}: no close-ups are attached, so every candidate is judged on the same kind of evidence`, 'closeups-incomplete');
  const rig = lightRig(t.img);
  const rendered = await render(candidates, plan, rig, t.useSize);
  const missed = candidates.filter((c) => !(rendered[c.label]?.renders ?? []).length).map((c) => c.label);
  if (missed.length) throw fail(`no close-up rendered for ${missed.join(', ')}${rendered[missed[0]]?.error ? ` (${String(rendered[missed[0]].error).split('\n')[0].slice(0, 160)})` : ''}: no close-ups are attached, so every candidate is judged on the same kind of evidence`, 'closeups-incomplete');
  const dir = path.join(b.dir, CLOSEUP_DIR);
  mkdirSync(dir, { recursive: true });
  const files: Record<string, string> = {};
  const rows = [];
  for (const c of candidates) {
    const rs = rendered[c.label]?.renders ?? [];
    const file = path.join(dir, `${c.label}.png`);
    writeFileSync(file, encodePng(strip(t, rs)));
    files[c.label] = file;
    rows.push([{ img: t.img, label: 'target' }, ...rs.map((r) => ({ img: r.img, label: `${c.label} ${r.angle ?? ''}`.trim() }))]);
  }
  const sheet = path.join(dir, 'sheet.png');
  writeFileSync(sheet, encodePng(composeGrid(rows, { height: 240 })));
  const info = { at: new Date().toISOString(), method: plan.method, why: plan.why, crop: t.rel, cropBy: t.by, useSize: t.useSize, useSizeWhy: t.sizeWhy, rig, angles: plan.method === 'turntable' ? TURNTABLE_ANGLES : null, elevation: plan.method === 'turntable' ? ELEVATION_DEG : null, strips: Object.fromEntries(Object.entries(files).map(([k, f]) => [k, toPosix(path.relative(b.dir, f))])), sizes: Object.fromEntries(Object.entries(rendered).map(([k, v]) => [k, v.size ?? null])), exposures: Object.fromEntries(Object.entries(rendered).map(([k, v]) => [k, v.exposure ?? null])) };
  writeFileSync(path.join(dir, 'closeups.json'), `${JSON.stringify(info, null, 2)}\n`);
  return { ...info, dir, sheet, files };
}

/**
 * Put each candidate's close-up strip FIRST in its evidence (a model judge takes four images, evidence first), under
 * the bake-off lock; an earlier close-up of the same candidate is replaced. Returns the labels changed.
 * @param files label → absolute close-up file
 * @param save saveBakeoff bound to the home
 */
export function attachCloseups(b: Live, files: Record<string, string>, save: (b: Live) => void) {
  return withBakeoffLock(b.dir, () => {
    const data = JSON.parse(readFileSync(path.join(b.dir, 'bakeoff.json'), 'utf8')) as BakeoffData; // bakeoff.json as saveBakeoff writes it: not validated on this read
    // every candidate gets one, or none does (a judge never compares a close-up with a candidate shown without one)
    if (data.candidates.some((c) => !files[c.label])) throw fail(`no close-up for ${data.candidates.filter((c) => !files[c.label]).map((c) => c.label).join(', ')}: none attached`, 'closeups-incomplete');
    const changed = [];
    for (const c of data.candidates) {
      const file = files[c.label];
      const cdir = c.files?.[0]?.path ? path.posix.dirname(path.posix.dirname(toPosix(c.files[0].path))) : `candidates/${c.label}`;
      mkdirSync(path.join(b.dir, cdir, 'evidence'), { recursive: true });
      const rel = `${cdir}/evidence/closeup.png`;
      copyFileSync(file, path.join(b.dir, rel));
      c.evidence = [{ path: rel, from: toPosix(path.relative(b.dir, file)), bytes: statSync(file).size, closeup: true, model: modelStamp(b, c) }, ...(c.evidence ?? []).filter((e) => !e.closeup)];
      changed.push(c.label);
    }
    data.closeups = { ...(isRecord(data.closeups) ? data.closeups : {}), attached: new Date().toISOString() };
    save({ ...b, data });
    return changed;
  });
}

/** The model a close-up shows: its file (relative to the bake-off) and size, or null with no model file. */
function modelStamp(b: Pick<Live, 'dir'>, c: Candidate) {
  const m = modelOf(b, c);
  if (!m || !existsSync(m)) return null;
  return { path: toPosix(path.relative(b.dir, m)), bytes: statSync(m).size };
}

/**
 * Are the close-ups current: every candidate's evidence led by a close-up of its present model file (same file, same
 * size)? A candidate added, replaced or re-made since says no, so the next review makes them again.
 */
export function closeupsCurrent(b: Live) {
  const cs = b.data?.candidates ?? [];
  if (!cs.length) return false;
  return cs.every((c) => {
    const e = c.evidence?.[0];
    const now = modelStamp(b, c);
    return Boolean(e?.closeup && now && e.model && e.model.path === now.path && e.model.bytes === now.bytes);
  });
}

/** Take every close-up out of the candidates' evidence (none current for all of them); returns the labels changed. */
export function detachCloseups(b: Live, save: (b: Live) => void) {
  return withBakeoffLock(b.dir, () => {
    const data = JSON.parse(readFileSync(path.join(b.dir, 'bakeoff.json'), 'utf8')) as BakeoffData; // bakeoff.json as saveBakeoff writes it: not validated on this read
    const changed = [];
    for (const c of data.candidates) {
      if (!(c.evidence ?? []).some((e) => e.closeup)) continue;
      c.evidence = c.evidence.filter((e) => !e.closeup);
      changed.push(c.label);
    }
    if (isRecord(data.closeups)) delete data.closeups.attached;
    if (changed.length) save({ ...b, data });
    return changed;
  });
}

// --------------------------------------------------------------------------------------------- ties for the owner

/** "the judge leans a (0.63 vs b 0.58 over 3 runs), inside the tie margin": the judge's one-line recommendation. */
export function tieRecommendation(review: ReviewRecord | null | undefined) {
  const a = review?.agent;
  const labels = review?.blind?.labels ?? {};
  if (!a?.means) return 'the judge gave no scores';
  const ranked = Object.entries(a.means).sort((x, y) => y[1] - x[1]);
  const [top, next] = ranked;
  if (!next) return `the judge leans ${labels[top[0]] ?? top[0]}`;
  const runs = (a.runs ?? []).length;
  return `the judge leans ${labels[top[0]] ?? top[0]} (${top[1].toFixed(2)} vs ${labels[next[0]] ?? next[0]} ${next[1].toFixed(2)} over ${runs} run${runs === 1 ? '' : 's'}), inside the tie margin: your eye decides`;
}

/**
 * The owner's one page for a tie that survived the re-judge: tie.png (the close-up sheet) and tie.md (the candidates,
 * the judge's recommendation, how to pick). Returns the files written.
 */
export function writeTiePage(b: Live, review: ReviewRecord | null | undefined, closeups: Awaited<ReturnType<typeof makeCloseups>> | null | undefined) {
  const dir = path.join(b.dir, CLOSEUP_DIR);
  mkdirSync(dir, { recursive: true });
  const png = path.join(dir, 'tie.png');
  if (closeups?.sheet && existsSync(closeups.sheet)) copyFileSync(closeups.sheet, png);
  const labels = b.data.candidates.map((c) => c.label);
  const md = [
    `# ${b.data.aspect}: a tie for you to settle`,
    '',
    `The agent judge could not separate ${labels.join(' and ')} (blind, both orders${(review?.agent?.runs ?? []).length > 2 ? ', and a third order' : ''}), even with the in-scene close-ups.`,
    '',
    `Recommendation: ${tieRecommendation(review)}.`,
    '',
    `![every candidate beside the target](tie.png)`,
    '',
    `Close-ups: ${closeups?.method ?? 'none'}${closeups?.why ? ` (${closeups.why})` : ''}; use size ${closeups?.useSize ?? '?'} px.`,
    '',
    `Pick with: pixelriver bakeoff pick ${b.data.aspect} <${labels.join('|')}> --why "<your words>"`,
    '',
  ].join('\n');
  writeFileSync(path.join(dir, 'tie.md'), md);
  return { png: existsSync(png) ? png : null, md: path.join(dir, 'tie.md') };
}

/**
 * The bake-offs whose latest review is a tie waiting on the owner (status pending, the judge tied): `{ aspect, since,
 * waitedMin, closeups, page }`, oldest first. Reading only.
 */
export function waitingTies(root: string, { now = new Date() }: { now?: Date } = {}) {
  const base = projectPaths(root).bakeoffsDir;
  let aspects = [];
  try {
    aspects = readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
  const out = [];
  for (const aspect of aspects.slice(0, 200)) {
    try {
      const cur = readFileSync(path.join(base, aspect, 'current'), 'utf8').trim();
      if (!STAMP_RE.test(cur)) continue; // a pointer that names no bake-off folder
      const dir = path.join(base, aspect, cur);
      const data = JSON.parse(readFileSync(path.join(dir, 'bakeoff.json'), 'utf8'));
      if (data.status === 'decided' || data.decision) continue;
      const r = (data.reviews ?? []).at(-1);
      if (!r || r.status !== 'pending' || !r.agent?.tie) continue;
      const since = Date.parse(r.at);
      out.push({ aspect, since: r.at, waitedMin: Number.isFinite(since) ? Math.max(0, Math.round((now.getTime() - since) / 60_000)) : null, closeups: existsSync(path.join(dir, CLOSEUP_DIR, 'closeups.json')), is3d: is3d(data), tiePage: existsSync(path.join(dir, CLOSEUP_DIR, 'tie.md')) ? toPosix(path.relative(root, path.join(dir, CLOSEUP_DIR, 'tie.md'))) : null });
    } catch {
      // a bake-off that does not read: pixelriver bakeoff show says why
    }
  }
  return out.sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
}

const waited = (m: number | null) => (m === null ? 'a while' : m < 120 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`);
/** The `pixelriver status` line for the ties waiting on the owner, or null. */
export function tiesLine(ties: ReturnType<typeof waitingTies> | null | undefined) {
  if (!ties?.length) return null;
  const noClose = ties.filter((t) => t.is3d && !t.closeups);
  const list = ties.slice(0, 6).map((t) => `${t.aspect} (${waited(t.waitedMin)})`).join(', ');
  return `bake-off ties waiting on the owner: ${list}${ties.length > 6 ? `, ${ties.length - 6} more` : ''}${noClose.length ? `; re-judge the 3D ones with in-scene close-ups first: pixelriver bakeoff closeups ${noClose[0].aspect} --rejudge` : ''}; then show the owner each tie page (closeups/tie.md) and record the pick: pixelriver bakeoff pick <aspect> <label> --why "<their words>"`;
}
