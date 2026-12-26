// `pixelriver look`: a quick look at the game as it is now, on the warm browser (warm-host.mts) and the machine's graphics
// card: the named setups, scenes or step files, each on a fresh page of the running game, on one contact sheet, beside a
// target picture when one is named. It proves nothing (evidence.mts leaves its folder out): it is how a change is seen
// while it is being made. The pictures go to .pixelriver/look/l<n>/, the newest KEEP_LOOKS kept; beside.json there names
// the locked frames a look was put beside.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Browser } from 'playwright';
import { framesLookedAt, LOOKED_FILE } from './checks-due.mts';
import { discoverKit, pickStates } from './critic-packet.mts';
import { LOADER_WAIT_MS, runScript, startLimit } from './kit-driver.mts';
import { CliError, count } from './output.mts';
import type { RendererInfo } from './page-watch.mts';
import { linkBelowScratch, toPosix } from './paths.mts';
import { judgeKeyPictures, pictureFault, rendererName } from './picture-browser.mts';
import type { KeyPicture } from './picture-browser.mts';
import { capturePages, pool } from './pool.mts';
import { fileSafeName, parseJsonText, parseScript, SpecError } from './scenario-spec.mts';
import type { ParsedStep } from './scenario-spec.mts';
import { lockedLeads, readScenes } from './scene-store.mts';
import { writeJsonAtomic } from './services/ledger.mts';
import { readRecipe } from './scene-variants.mts';
import { readPng, writeSheet } from './sheet.mts';
import type { parseSizes } from './viewports.mts';

type Viewport = ReturnType<typeof parseSizes>[number];

export const LOOK_DIR = path.join('.pixelriver', 'look');
/** The looks kept: older folders go when a new one is made. */
const KEEP_LOOKS = 20;
/** Setups on a look that names none, beside the title. */
const DEFAULT_SETUPS = 5;
/** Pictures on one sheet: more are too small to see a change in. */
export const MAX_TILES = 12;
/** Frames ticked after a setup (and on the title) before its picture. */
export const LOOK_FRAMES = 60;

/** Record that a look put the game beside `file` (absolute), when it is a locked frame (checks-due.mts framesNotCompared). */
export function recordBeside(root: string, file: string): void {
  if (![...lockedLeads(root).values()].some((f) => path.resolve(root, f) === file)) return;
  const frames = new Set(framesLookedAt(root));
  if (frames.size !== frames.add(toPosix(path.relative(root, file))).size) writeJsonAtomic(path.join(root, LOOKED_FILE), [...frames]);
}

/** One thing to look at: its name, the steps that end on its picture, and whether every screenshot on the way counts (a step file). */
type Plan = { name: string; steps: ParsedStep[]; seed: number; every: boolean };
/** What a look found. Paths are project-relative. */
export type LookReport = {
  sheet: string; renderer: string; software: boolean; shown: Array<{ name: string; file: string }>; missing: Array<{ name: string; why: string }>;
  beside: string | null; notes: string[]; ms: number;
};

const fail = (message: string, code: string, fix: string) => new CliError(message, 1, { error: { code, fix } });

/** The picture named by --beside: a PNG file, or the state of a locked target frame. Absolute. */
export function besidePicture(root: string, cwd: string, named: string): string {
  const file = path.resolve(cwd, named);
  const lead = existsSync(file) ? file : lockedLeads(root).get(named);
  if (!lead) throw fail(`--beside ${named}: no such picture, and no locked target frame of that name (${[...lockedLeads(root).keys()].join(', ') || 'none is locked'})`, 'look-beside', 'name a PNG file, or a locked state');
  const abs = path.resolve(root, lead);
  try {
    readPng(abs);
  } catch (err) {
    throw fail(`--beside ${named}: ${err instanceof Error ? err.message : String(err)}`, 'look-beside', 'give it as a PNG');
  }
  return abs;
}

/** A step file as a plan: every screenshot it takes. */
function filePlan(root: string, rel: string): Plan {
  const abs = path.resolve(root, rel);
  if (!existsSync(abs)) throw fail(`${rel} does not exist`, 'look-name', 'name a playtest step file, a scene of pixelriver scene, or a setup the game declares');
  try {
    const script = parseScript(parseJsonText(readFileSync(abs, 'utf8'), rel));
    if (!script.steps.some((s) => s.kind === 'screenshot')) throw fail(`${rel} takes no screenshot`, 'look-name', 'add a {"screenshot": "<name>"} step');
    return { name: path.basename(rel, '.json'), steps: script.steps, seed: script.seed ?? 1, every: true };
  } catch (err) {
    if (err instanceof SpecError) throw fail(`${rel} is no step file: ${err.message}`, 'look-name', 'step shapes: pixelriver playtest --help');
    throw err;
  }
}

/** The names as plans: a .json step file, a scene with a framing script, else a setup the game declares (the kit refuses one it does not). */
export function lookPlans(root: string, names: readonly string[], frames: number): Plan[] {
  const read = readScenes(root);
  const scenes = read.ok && read.data ? read.data.scenes : {};
  const picture = (name: string, steps: ParsedStep[]): Plan => ({ name, steps: [...steps, { kind: 'tick', n: frames }, { kind: 'screenshot', name: 'look', settleMs: 250 }], seed: 1, every: false });
  return names.map((name) => {
    if (/\.json$/i.test(name)) return filePlan(root, name);
    const scene = Object.hasOwn(scenes, name) ? scenes[name] : null;
    if (scene?.capture?.script && scene.capture.shot) {
      const r = readRecipe(root, scene, name);
      return { name, steps: r.parsed.steps.slice(0, r.parsed.steps.findIndex((s) => s.kind === 'screenshot' && s.name === r.shot) + 1), seed: r.parsed.seed ?? 1, every: false };
    }
    return name === 'title' ? picture(name, []) : picture(name, [{ kind: 'inject', name }]);
  });
}

/** A new look folder: numbered on from the last, the oldest beyond KEEP_LOOKS removed. */
function newLook(root: string): string {
  const parent = path.join(root, LOOK_DIR);
  if (linkBelowScratch(path.join(parent, 'l1'))) throw fail(`${toPosix(LOOK_DIR)} goes through a symbolic link or junction, so nothing is written through it`, 'scratch-link', 'make every folder below .pixelriver an ordinary folder');
  mkdirSync(parent, { recursive: true });
  const old = readdirSync(parent).flatMap((n) => (/^l\d+$/.test(n) ? [Number(n.slice(1))] : [])).sort((a, b) => b - a);
  for (const n of old.slice(KEEP_LOOKS - 1)) rmSync(path.join(parent, `l${n}`), { recursive: true, force: true });
  const dir = path.join(parent, `l${(old[0] ?? 0) + 1}`);
  mkdirSync(dir);
  return dir;
}

/** Take the pictures on `browser` and lay them on one sheet. Throws when none of what was asked for could be shown. */
export async function lookAt(browser: Browser, url: string, renderer: RendererInfo, o: { root: string; names: readonly string[]; frames: number; viewport: Viewport; beside: string | null; staticBuild: boolean }): Promise<LookReport> {
  const started = Date.now();
  const notes: string[] = [];
  const readyMs = startLimit(o.root, renderer.software === false);
  let names = o.names;
  if (!names.length) {
    const kit = await discoverKit(browser, url, readyMs);
    const setups = kit ? pickStates(kit.scenarios, null, { max: DEFAULT_SETUPS }) : null;
    names = ['title', ...(setups?.picked.map((s) => s.name) ?? [])];
    if (setups?.dropped.length) notes.push(`not shown: ${setups.dropped.join(', ')} (name the ones you want)`);
  }
  const plans = lookPlans(o.root, names, o.frames);
  const dir = newLook(o.root);
  const runs = await pool(plans.map((p, k) => () => runScript(browser, url, { steps: p.steps }, { outDir: dir, seed: p.seed, viewport: o.viewport, shotSuffix: `-${k + 1}-${fileSafeName(p.name)}`, audio: false, staticBuild: o.staticBuild, root: o.root, loaderWaitMs: LOADER_WAIT_MS, readyMs })), capturePages());
  const shown: Array<{ name: string; file: string }> = [];
  const missing: LookReport['missing'] = [];
  const pictures: KeyPicture[] = [];
  for (const [k, p] of plans.entries()) {
    const r = runs[k];
    const bad = r.steps.find((s) => !s.ok);
    if (r.error || bad) missing.push({ name: p.name, why: r.error ?? `step ${bad?.i} (${bad?.step}): ${bad?.error}` });
    // a setup or a scene that did not get there shows some other place: no picture of it
    if (bad && !p.every) continue;
    for (const s of r.steps) {
      if (s.kind !== 'screenshot' || typeof s.file !== 'string') continue;
      const step = p.steps[s.i];
      const name = p.every ? `${p.name} ${step.name}` : p.name;
      if (!p.every && s.i !== p.steps.length - 1) continue;
      shown.push({ name, file: s.file });
      pictures.push({ name, size: o.viewport.id, group: s.file, fault: pictureFault(s.file, typeof s.loader === 'string' ? s.loader : null) });
    }
    if (r.pageErrors.length) notes.push(`${p.name}: ${count(r.pageErrors.length, 'page error')}, first: ${r.pageErrors[0]}`);
  }
  if (!shown.length) {
    rmSync(dir, { recursive: true, force: true });
    throw fail(`nothing to see: ${missing.map((m) => `${m.name}: ${m.why}`).join('; ')}`, 'look-nothing', 'name a setup the game declares, a scene of pixelriver scene or a step file; pixelriver look alone shows the title and the setups (a game without the playtest kit: pixelriver playtest .)');
  }
  const key = judgeKeyPictures(pictures);
  notes.push(...key.refused, ...key.warned);
  const tiles = shown.slice(0, MAX_TILES);
  if (shown.length > tiles.length) notes.push(`the sheet holds the first ${MAX_TILES} of ${shown.length} pictures; the others are beside it`);
  const files = [...(o.beside ? [o.beside] : []), ...tiles.map((s) => s.file)];
  const sheet = path.join(dir, 'sheet.png');
  const drawnOn = rendererName(renderer);
  writeSheet({
    out: sheet,
    files,
    labels: [...(o.beside ? [`target: ${path.basename(o.beside)}`] : []), ...tiles.map((s) => s.name)],
    cols: files.length <= 2 ? files.length : files.length <= 4 ? 2 : 3,
    height: files.length <= 2 ? 540 : files.length <= 4 ? 450 : 360,
    note: `drawn on ${drawnOn}. A look, never gate evidence`,
  });
  if (o.beside) recordBeside(o.root, o.beside);
  const rel = (f: string) => toPosix(path.relative(o.root, f));
  return { sheet: rel(sheet), renderer: drawnOn, software: renderer.software !== false, shown: shown.map((s) => ({ ...s, file: rel(s.file) })), missing, beside: o.beside && rel(o.beside), notes, ms: Date.now() - started };
}
