// `pixelriver model check` and `pixelriver model optimize`: keep generated 3D models (Meshy, Tripo) at the quality the provider
// made them (pixelriver-services references/3d-models.md).
//
// check: every shipped .glb against its raw download (found through its provenance record): local decimation, normal
// maps saved lossy (JPEG, lossy WebP), texture maps cut far below the download, PBR maps dropped, normals reset in a
// recorded processing step, large files; and, for a three.js game that loads glTF, a scene with no environment map.
// check also reads each model's rig (glb.mts rigOf): an armature scaled far from 1, missing idle / move / attack clips,
// a rest-pose height far from the expected one, feet off the ground and a head count off the style; the expected
// height, style and clips come from flags or the wiki ("Model height:", "Proportions:", "Clips:" lines), never from a
// product name. Rigid models can also animate nodes directly. Only skinned clips are sampled from the file
// (glb-clips.mts): a limb rolled past 90 deg in the clip itself, and each locomotion clip's own ground speed against
// the speeds the game plays it at ("Speeds:" line or --speeds) or the speeds its name says. A model a "Holds:" line
// names (or --holds) is checked as a held object (glb-held.mts): grip and muzzle markers, and its size in the hand.
// optimize: smaller files, triangles untouched: every map capped at --max px (only ever shrunk), colour maps re-encoded
// once as WebP, normal maps stored as lossless WebP; optional Meshopt compression (quantizes vertex data). It runs
// glTF-Transform and sharp from the game project (optional peers like Playwright: GLTF_TRANSFORM_PACKAGES).
import type { Dirent } from 'node:fs';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { errorMessage, isRecord } from './guards.mts';
import { animationTracks, describeGlb, parseGlb, rigOf, slotSizes } from './glb.mts';
import { clipFindings, clipReport, clipSummary, isLocomotion, parseSpeeds } from './glb-clips.mts';
import { handleFindings, heldFindings, heldInfo, heldKind } from './glb-held.mts';
import { groundSpeed, readClipsData } from './glb-pack.mts';
import { statesFindings } from './model-states.mts';
import { detectKitEngine, installedKit, kitAddCommand } from './kit.mts';
import { playwrightSearchDirs } from './resolve-playwright.mts';
import { readAllAssetMeta } from './services/provenance.mts';
import { count as countOf } from './output.mts';

/** What model optimize loads from the game project, named one by one (pnpm and Yarn do not hoist a CLI's dependencies). */
export const GLTF_TRANSFORM_INSTALL = 'npm i -D @gltf-transform/core @gltf-transform/functions @gltf-transform/extensions sharp meshoptimizer';
export const GLTF_TRANSFORM_INSTALL_HINT = `glTF-Transform is not installed. In the game folder run: ${GLTF_TRANSFORM_INSTALL}`;
const MB = 1024 * 1024;
/** A shipped model over this size gets a note to run pixelriver model optimize. */
export const LARGE_MODEL_BYTES = 20 * MB;
/** Folders never searched for models or game code, at any depth. */
const SKIP_ANYWHERE = new Set(['node_modules', '.git', '.pixelriver', '.claude', '.vite']);
/** Folders skipped at the project's top level only (builds, the wiki). */
const SKIP_TOP = new Set(['dist', 'build', 'pixelriver', 'coverage']);
const PROCESSING_NORMALS = /recalc\w* normals|normals? recalc|custom normals clear|clear\w* custom normals|smooth[- ]by[- ]angle|flat shading|shade[_ ]flat|auto[- ]?smooth/i;
const LOSSY = new Set(['jpeg', 'webp']);
/** One finding of a model check. */
type ModelFinding = { level: 'error' | 'warning' | 'note'; code: string; file: string; message: string; measured?: number; limit?: number | [number, number] };
/**
 * What one model is checked against, from flags (checkModels `expect`): `faces` the face budget and `facesTolerance` the
 * percent over it allowed (default FACES_TOLERANCE); `states` the animation states file of the one model checked, and
 * `clipsFile` the clips data its bands are held to in place of the one beside the model (a recipe step's, which is
 * another step's take); `held` says each model checked is the thing `holds` names, whatever its file is called (a
 * recipe step's take is named for its output), and `holds` gives its kind.
 */
type CheckExpect = { height?: number; style?: string; heads?: [number, number]; clips?: string; holds?: string; speeds?: string; faces?: number; facesTolerance?: number; states?: string; clipsFile?: string; held?: boolean };
/** The percent a model's faces may run over its budget before faces-over (a provider's count is a target, not a cap). */
export const FACES_TOLERANCE = 10;
/** Every warning code model check gives: the codes --fail-on may name. */
export const MODEL_WARNINGS: readonly string[] = Object.freeze([
  'large-model', 'normals-changed', 'map-dropped', 'texture-shrunk', 'no-environment-map', 'armature-scale', 'clips-missing', 'height-off', 'not-grounded', 'proportion-off', 'no-finger-bones',
  'clip-twist', 'clip-speed-off', 'speeds-unreadable', 'speeds-unscoped', 'held-markers-missing', 'held-scale-off', 'faces-over', 'anim-band-speed', 'clips-scale-stale', 'clips-file-invalid',
  'held-no-handle', 'held-grip-off-handle',
]);
/** The warning codes read from sampled clips (a band's speed is its clip's): a model whose clips did not sample cannot give them. */
const UNSAMPLED_CODES: ReadonlyArray<[string, readonly string[]]> = [['clip-unsampled', ['clip-twist', 'clip-speed-off']], ['clips-unreadable', ['clip-twist', 'clip-speed-off']], ['anim-speeds-unmeasured', ['anim-band-speed']]];

/**
 * The fail-on codes a model's check could not measure, each with the note that says why: a code read from clips it could
 * not sample was never looked for, so a check that fails on it fails (the command and a recipe's step hold one rule).
 */
export function failOnUnmeasured(notes: ReadonlyArray<{ code: string; message: string }>, failOn: readonly string[]): Array<{ code: string; why: string }> {
  const out = new Map<string, string>();
  for (const [note, codes] of UNSAMPLED_CODES) {
    const n = notes.find((x) => x.code === note);
    if (n) for (const c of failOn) if (codes.includes(c) && !out.has(c)) out.set(c, n.message);
  }
  return [...out].map(([code, why]) => ({ code, why }));
}
/** What the held-object pass adds to a held model's row: its holders, its markers and its size. */
type HeldRow = { by: string[]; markers: string[]; size: number[]; matched?: string };
/** A model as read, for the held-object pass (a held model's row gains `held`). */
type Checked = { rel: string; rig: ReturnType<typeof rigOf> | null; want: ReturnType<typeof modelWant>; held: ReturnType<typeof heldInfo>; row: { notes: Array<{ code: string; message: string }>; held?: HeldRow } };
/** A texture slot that holds a normal map (normalTexture, clearcoatNormalTexture, …). */
const isNormalSlot = (slot: string) => /normal/i.test(slot);

const fold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
const isInside = (child: string, parent: string) => {
  const rel = path.relative(fold(parent), fold(child));
  return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};
/** Are two paths the same file name (case-insensitive on Windows)? A string test, for walking folders. */
const samePath = (a: string, b: string) => fold(path.resolve(a)) === fold(path.resolve(b));

/**
 * glTF-Transform and sharp from one node_modules folder, each package loaded from inside its own folder (never from a
 * folder above, as resolve-playwright explains). Returns null when they are not there, or `{ error }` when they are but
 * one would not load (a sharp whose native binary is missing, say), so the hint can say why.
 */
function tryIn(nodeModules: string) {
  const req = createRequire(path.join(nodeModules, '..', '__pixelriver__.js'));
  const contained = (pkg: string, entry: string) => isInside(realpathSync(entry), realpathSync(path.join(nodeModules, ...pkg.split('/'))));
  const present = (pkg: string) => existsSync(path.join(nodeModules, ...pkg.split('/'), 'package.json'));
  const pkgs = ['@gltf-transform/core', '@gltf-transform/functions', '@gltf-transform/extensions', 'sharp'];
  if (!pkgs.every(present)) return null;
  try {
    const mods: Record<string, unknown> = {};
    for (const pkg of pkgs) {
      const entry = req.resolve(pkg);
      if (!contained(pkg, entry)) return null;
      mods[pkg] = req(entry);
    }
    // meshoptimizer is ESM only (no require condition): its index.js, checked the same way, is imported when needed
    let meshoptEntry = null;
    if (present('meshoptimizer')) {
      const entry = path.join(nodeModules, 'meshoptimizer', 'index.js');
      if (existsSync(entry) && contained('meshoptimizer', entry)) meshoptEntry = entry;
    }
    const version = JSON.parse(readFileSync(path.join(nodeModules, '@gltf-transform', 'core', 'package.json'), 'utf8')).version;
    return { core: mods['@gltf-transform/core'], functions: mods['@gltf-transform/functions'], extensions: mods['@gltf-transform/extensions'], sharp: mods.sharp, meshoptEntry, from: nodeModules, version };
  } catch (err) {
    // never empty (it starts with the folder and a colon), so a caller's if (lib.error) tells the two results apart
    return { error: `${nodeModules}: ${String(errorMessage(err) ?? err).split('\n')[0].slice(0, 200)}` as const };
  }
}

/**
 * Find glTF-Transform (core, functions, extensions) and sharp: the game project's node_modules first, then next to the
 * CLI, then the npm global roots (the folders resolve-playwright searches). `{ error }` when the packages were found
 * but would not load and nothing else loaded.
 * @param fromDir the game folder
 */
export function resolveGltfTransform(fromDir: string) {
  const dirs = playwrightSearchDirs(fromDir, { game: true });
  const seen = new Set();
  let firstError = null;
  for (const d of [...dirs.project, ...dirs.cli, ...dirs.global]) {
    if (seen.has(d)) continue;
    seen.add(d);
    const hit = tryIn(d);
    if (hit?.error) firstError ??= hit;
    else if (hit) return hit;
  }
  return firstError;
}

/** "base 4096 jpeg, normal 4096 png" style summary of a model's maps, slot by slot. */
export function mapsLine(desc: ReturnType<typeof describeGlb>) {
  const parts: string[] = [];
  const short: Record<string, string> = { baseColorTexture: 'base', metallicRoughnessTexture: 'metal-rough', normalTexture: 'normal', occlusionTexture: 'occlusion', emissiveTexture: 'emissive' };
  const seen = new Map();
  for (const m of desc.materials) for (const [slot, t] of Object.entries(m.textures)) if (!seen.has(slot)) seen.set(slot, t);
  for (const [slot, t] of seen) parts.push(`${short[slot] ?? slot} ${Math.max(t.width, t.height)} ${t.format}`);
  return parts.join(', ') || 'no textures';
}

/**
 * Make a model's file smaller without changing its triangles. Every texture is handled by its role: one used by a
 * normal-map slot (normalTexture, clearcoatNormalTexture, …) is capped at `normalMax` and stored as lossless WebP; any
 * other (colour, metallic-roughness, occlusion, emissive, extension slots, unused) is capped at `max` and stored as
 * WebP at `quality`, unless it is already WebP within the cap (never re-encoded lossy twice). Maps are never enlarged.
 * `meshopt` adds Meshopt compression, which quantizes positions, UVs and normals (the game's GLTFLoader then needs
 * setMeshoptDecoder). Meshopt-compressed input is decoded when meshoptimizer is installed; Draco input is refused.
 */
export async function optimizeModel({ src, out, max = 2048, normalMax, quality = 90, meshopt = false, lib }: {
    src: string; out: string; max?: number; normalMax?: number; quality?: number; meshopt?: boolean;
    lib: { core: any; functions: any; extensions: any; sharp: any; meshoptEntry: string | null };
  }): Promise<{ before: ReturnType<typeof describeGlb>; after: ReturnType<typeof describeGlb>; lossyNormalsIn: boolean }> {
  const before = describeGlb(src);
  if (before.extensionsUsed.includes('KHR_draco_mesh_compression')) throw new Error('the model is Draco-compressed: optimize the provider\'s uncompressed .glb instead');
  const { NodeIO } = lib.core;
  const quiet = new lib.core.Logger(lib.core.Logger.Verbosity.ERROR);
  const io = new NodeIO().setLogger(quiet).registerExtensions(lib.extensions.ALL_EXTENSIONS);
  const deps: Record<string, unknown> = { sharp: lib.sharp };
  if (lib.meshoptEntry) {
    const { MeshoptEncoder, MeshoptDecoder } = await import(pathToFileURL(lib.meshoptEntry).href);
    await MeshoptEncoder.ready;
    await MeshoptDecoder.ready;
    deps['meshopt.encoder'] = MeshoptEncoder;
    deps['meshopt.decoder'] = MeshoptDecoder;
  } else if (meshopt || before.extensionsUsed.includes('EXT_meshopt_compression')) {
    throw new Error(`${meshopt ? '--meshopt needs the meshoptimizer package' : 'the model is Meshopt-compressed and the meshoptimizer package is missing'}: in the game folder run npm i -D meshoptimizer`);
  }
  io.registerDependencies(deps);
  const doc = await io.read(src);
  doc.setLogger(quiet);
  const { compressTexture, listTextureSlots } = lib.functions;
  const nMax = normalMax ?? max;
  for (const texture of doc.getRoot().listTextures()) {
    const slots = listTextureSlots(texture);
    const mime = texture.getMimeType();
    const size = texture.getSize() ?? [0, 0];
    if (slots.some(isNormalSlot)) {
      await compressTexture(texture, { encoder: lib.sharp, targetFormat: 'webp', lossless: true, resize: [nMax, nMax] });
    } else if (mime === 'image/webp' && size[0] <= max && size[1] <= max) {
      continue; // already WebP within the cap: a second lossy encode would only lose detail
    } else {
      await compressTexture(texture, { encoder: lib.sharp, targetFormat: 'webp', quality, resize: [max, max] });
    }
  }
  if (doc.getRoot().listTextures().some((t: { getMimeType(): string }) => t.getMimeType() === 'image/webp')) doc.createExtension(lib.extensions.EXTTextureWebP).setRequired(true);
  if (meshopt) {
    // a skin with no inverse bind matrices has identity ones (the glTF rule), and the quantize step of meshopt rescales a
    // skin's matrices as if they were there: write the identity matrices out first, which draws the same
    for (const skin of doc.getRoot().listSkins()) {
      if (skin.getInverseBindMatrices()) continue;
      const joints = skin.listJoints().length;
      const identity = new Float32Array(16 * joints);
      for (let j = 0; j < joints; j++) for (const k of [0, 5, 10, 15]) identity[16 * j + k] = 1;
      const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer();
      skin.setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(identity).setBuffer(buffer));
    }
    await doc.transform(lib.functions.meshopt({ encoder: deps['meshopt.encoder'], level: 'medium' }));
  }
  mkdirSync(path.dirname(out), { recursive: true });
  await io.write(out, doc);
  const after = describeGlb(out);
  for (const m of after.materials) {
    const n = m.textures.normalTexture;
    if (n && LOSSY.has(n.format)) {
      rmSync(out, { force: true });
      throw new Error(`the written normal map is ${n.format}, not lossless: this glTF-Transform or sharp ignored the lossless option; keep the original file (nothing was written)`);
    }
  }
  const lossyNormalsIn = before.materials.some((m) => LOSSY.has(m.textures.normalTexture?.format ?? ''));
  return { before, after, lossyNormalsIn };
}

// ------------------------------------------------------------------------------------------------ check

/** Every .glb under `dir` (default the project root): not node_modules, .git, .pixelriver drafts, or a top-level build or wiki folder. */
export function shippedModels(root: string, dir: string = root) {
  const out: string[] = [];
  const walk = (d: string, depth: number): void => {
    if (depth > 12) return;
    let entries: Dirent[] = [];
    try {
      entries = readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (SKIP_ANYWHERE.has(e.name) || (samePath(d, root) && SKIP_TOP.has(e.name))) continue;
        walk(p, depth + 1);
      } else if (/\.glb$/i.test(e.name)) out.push(p);
    }
  };
  walk(dir, 0);
  return out.sort();
}

/** The oldest file in a record's derivedFrom chain (the raw download), and every processing step on the way. */
function chainOf(record: ReturnType<typeof readAllAssetMeta>[number] | undefined) {
  const steps: string[] = [];
  let raw: string | null = null;
  let d = record?.derivedFrom;
  while (d && typeof d === 'object') {
    if (typeof d.processing === 'string') steps.push(d.processing);
    if (typeof d.asset === 'string' && d.asset) raw = d.asset;
    d = d.derivedFrom;
  }
  return { raw, steps };
}

/** Does a model use PBR (metal or roughness maps, a normal map, or metal) on a lit material? */
const hasPbrMaps = (desc: ReturnType<typeof describeGlb>) => desc.materials.some((m) => !m.unlit && (m.textures.metallicRoughnessTexture || m.textures.normalTexture || m.metallic > 0.05));

/** Whether a three.js game's source loads glTF, and whether it sets scene.environment anywhere. */
function environmentStatus(root: string) {
  const files: string[] = [];
  const walk = (dir: string, depth: number): void => {
    if (depth > 10) return;
    let entries: Dirent[] = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_ANYWHERE.has(e.name)) walk(p, depth + 1);
      } else if (/\.(m?[jt]sx?)$/i.test(e.name)) files.push(p);
    }
  };
  walk(path.join(root, 'src'), 0);
  let loadsGltf = false;
  let environment = false;
  for (const f of files) {
    let text = '';
    try {
      if (statSync(f).size > 2 * MB) continue;
      text = readFileSync(f, 'utf8');
    } catch {
      continue;
    }
    if (/GLTFLoader/.test(text)) loadsGltf = true;
    if (/\.environment\s*=(?!=)/.test(text)) environment = true;
  }
  return { loadsGltf, environment };
}

// ------------------------------------------------------------------------------------------------ art trial
// The representative asset gate (pixelriver-target-art references/art-trial.md): before a family is made in bulk, one
// representative asset (for 3D: a textured, rigged hero at game scale, grounded, shown idle, move, turn, attack and hurt
// in the game camera) is accepted, recorded on art/direction.md `## Art trial`:
//
//   ### hero-models
//   - Representative: public/models/halla.glb (rigged and animated model)
//   - Covers: wolf-models, villager-models
//   - Checks: pixelriver model check public/models/halla.glb: 0 warnings
//   - Strip: capture:art-trial-hero (idle, move, turn, attack, hurt in the game camera)
//   - accepted: capture:art-trial-hero; the owner: "she looks right" (or: agent, hands-off)
//
// The last `accepted:` / `rejected:` / `pending:` line of an entry is its state.

const TRIAL_STATE_RE = /^\s{0,3}(?:[-*+]\s+)?(?:\*\*|__)?(accepted|rejected|pending)(?:\*\*|__)?\s*(?::|[—–](?=\s))\s*(.*)$/i;
const TRIAL_FIELD_RE = /^\s{0,3}(?:[-*+]\s+)?(?:\*\*|__)?(representative|covers|checks|strip)(?:\*\*|__)?\s*:\s*(.*)$/i;
/** Evidence an acceptance cites: a kind:ref token (capture:, scenario:, owner:, device: …), a path or a file name. */
const TRIAL_EVIDENCE_RE = /\b[a-z]+:[^\s/]|[\w.-]+\/[\w.-]+|\w\.(?:png|jpe?g|webp|gif|webm|mp4|json|glb|gltf)\b/i;
const trialSlug = (s: unknown) => String(s).toLowerCase().replace(/[`*_]/g, '').replace(/\([^)]*\)/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** One `## Art trial` entry (parseArtTrial); `stated` is kept only while the text is read. */
type ArtTrial = { family: string; slug: string; line: number; state: 'accepted' | 'rejected' | 'pending'; evidence: string; representative: string | null; covers: string[]; checks: string | null; strip: string | null; problems: string[]; stated?: boolean };

/**
 * The `## Art trial` record of an art/direction.md text: `{ found, trials }`, each trial `{ family, slug, line, state,
 * evidence, representative, covers, checks, strip, problems }`. `state` is 'accepted', 'rejected' or 'pending' (an
 * entry with no state line, or `accepted:` with no evidence, is pending, with a problem saying why).
 */
export function parseArtTrial(text: string) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const trials: ArtTrial[] = [];
  let inSection = false;
  let found = false;
  let fence: string | null = null;
  let cur: ArtTrial | null = null;
  lines.forEach((line, i) => {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      return;
    }
    if (f) {
      fence = f[1];
      return;
    }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h && h[1].length <= 2) {
      inSection = h[1].length === 2 && /^art trial\b/i.test(h[2].replace(/[*_`]/g, ''));
      found ||= inSection;
      cur = null;
      return;
    }
    if (!inSection) return;
    if (h) {
      cur = { family: h[2].replace(/[`*_]/g, '').trim(), slug: trialSlug(h[2]), line: i + 1, state: 'pending', evidence: '', representative: null, covers: [], checks: null, strip: null, problems: [], stated: false };
      trials.push(cur);
      return;
    }
    if (!cur) return;
    const s = TRIAL_STATE_RE.exec(line);
    if (s) {
      // TRIAL_STATE_RE's first group is accepted, rejected or pending, in any case
      [cur.state, cur.evidence, cur.stated] = [s[1].toLowerCase() as ArtTrial['state'], s[2].replace(/[*_]/g, '').trim(), true];
      return;
    }
    const fld = TRIAL_FIELD_RE.exec(line);
    if (!fld) return;
    // TRIAL_FIELD_RE's first group is one of these four, in any case
    const key = fld[1].toLowerCase() as 'representative' | 'covers' | 'checks' | 'strip';
    const value = fld[2].replace(/[*_]/g, '').trim();
    if (key === 'covers') cur.covers = value.split(/[,;]/).map(trialSlug).filter(Boolean);
    else cur[key] = value || null;
  });
  for (const t of trials) {
    if (!t.stated) t.problems.push('no "- accepted: <evidence>", "- rejected: <why>" or "- pending: <what is left>" line');
    else if (t.state === 'accepted' && !TRIAL_EVIDENCE_RE.test(t.evidence)) {
      t.problems.push(`accepted with no evidence ("${t.evidence.slice(0, 60)}"): cite the capture or scenario of the strip and who accepted it`);
      t.state = 'pending';
    }
    delete t.stated;
  }
  return { found, trials };
}

/**
 * The `## Art trial` record of a project's art/direction.md (parseArtTrial); none when the page is missing.
 * @param [wikiRoot] the project's wiki folder (wiki.mts wikiRootFor: project.json paths.wiki); pixelriver/wiki when not given
 */
export function readArtTrial(projectRoot: string, wikiRoot: string = path.join(projectRoot, 'pixelriver', 'wiki')) {
  try {
    return parseArtTrial(readFileSync(path.join(wikiRoot, 'art', 'direction.md'), 'utf8'));
  } catch {
    return { found: false, trials: [] };
  }
}

/**
 * The art trial a family answers to: the entry named like it (the same slug, or one inside the other at dash
 * boundaries: "hero" and "hero-models"), else an entry whose Covers line names it. `state` is 'none' when no entry does.
 */
export function artTrialFor(record: ReturnType<typeof parseArtTrial>, family: string): { state: 'accepted' | 'rejected' | 'pending' | 'none'; trial: any } {
  const f = trialSlug(family);
  const named = (s: string) => s && (s === f || `-${f}-`.includes(`-${s}-`) || `-${s}-`.includes(`-${f}-`));
  const trial = record.trials.find((t) => named(t.slug)) ?? record.trials.find((t) => t.covers.some(named)) ?? null;
  return { state: trial ? trial.state : 'none', trial };
}

// ------------------------------------------------------------------------------------------------ rig checks

/**
 * Head counts (rest-pose height / head height) per style word: a seed list. A style not in it needs a range ("2-3
 * heads" on its Proportions line, or --heads).
 */
export const HEADS_BY_STYLE: Readonly<Record<string, [number, number]>> = Object.freeze({ chibi: [1.5, 3.2], 'super-deformed': [1.5, 3.2], toy: [2.5, 4.5], stylized: [3.5, 6.5], cartoon: [3.5, 6.5], anime: [6, 8.5], realistic: [6.5, 8.5], human: [6.5, 8.5] });
/** The clips a rigged model needs by default: one clip named like a word of each group. */
export const DEFAULT_CLIPS = Object.freeze(['idle', 'walk|run|move|locomotion|jog', 'attack|slash|punch|swing|strike|shoot|cast']);
/** A rest-pose height this many times off the expected one (either way) is height-off. */
export const HEIGHT_FACTOR = 1.5;
/** Clip lists that turn the clip check off: the clips ship in other files, or the model needs none. */
const NO_CLIPS_RE = /^(?:none|n\/a|separate(?: files?)?|in other files)\b/i;

/** "2-3", "2 to 3", "2.5" (± 0.5) heads → [lo, hi], else null. */
export function parseHeads(text: unknown): [number, number] | null {
  const s = String(text ?? '');
  const range = /(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)/.exec(s);
  if (range) {
    const [a, b] = [Number(range[1]), Number(range[2])];
    return a > 0 && b > 0 ? [Math.min(a, b), Math.max(a, b)] : null;
  }
  const one = /(\d+(?:\.\d+)?)/.exec(s);
  return one && Number(one[1]) > 0 ? [Number(one[1]) - 0.5, Number(one[1]) + 0.5] : null;
}

/**
 * The head count a style option asks for: a head count alone ("3", "2-3", "4 heads") or a named style (HEADS_BY_STYLE),
 * else null (a style with no head-count range, which no model can be checked against).
 */
export function styleHeads(text: string): [number, number] | null {
  const t = text.trim();
  return /^\d+(?:\.\d+)?$/.test(t) ? parseHeads(t) : parseProportions(t).heads;
}
/** The values a style option takes, in words for a refusal. */
export const STYLE_VALUES = `a head count (3, 2-3, "4 heads") or a named style: ${Object.keys(HEADS_BY_STYLE).join(', ')}`;

/** A Proportions value ("chibi", "chibi (2-3 heads)", "4 heads", "stocky dwarves") → { style, heads }. */
export function parseProportions(text: unknown): { style: string | null; heads: [number, number] | null } {
  const s = String(text ?? '').trim();
  const heads = /\d/.test(s) && /heads?|\d\s*(?:-|–|to)\s*\d/i.test(s) ? parseHeads(s) : null;
  const word = Object.keys(HEADS_BY_STYLE).find((k) => new RegExp(`\\b${k}\\b`, 'i').test(s));
  return { style: s || null, heads: heads ?? (word ? [...HEADS_BY_STYLE[word]] : null) };
}

const escRx = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Does this text name the file: its path, or its file name on its own (hero.glb is not superhero.glb)? */
function mentionsFile(text: unknown, rel: string) {
  const base = path.posix.basename(rel);
  return String(text).includes(rel) || new RegExp(`(?:^|[^\\w.-])${escRx(base)}`, 'im').test(String(text));
}

/**
 * Every "<Label>: value" line of a page (list item, bold label, any indent), each with its scope: `Speeds
 * (guard.glb): patrol 2.6` names the model it is for (`{ qualifier }`); a line inside a list item or paragraph that
 * names a .glb (a characters.md: "- **Guard** `.../guard.glb`: ..." then "  Speeds: patrol 2.6") is that
 * model's (`{ context }`: the nearest line above it, in the same block, that names one); any other line is the page's
 * (scope null). A blank line ends a block unless the line is indented (a list item's later paragraph); a heading
 * always does.
 */
export function labelLines(text: unknown, label: string): Array<{ value: string; scope: null | { qualifier: string } | { context: string } }> {
  const lines = String(text ?? '').split(/\r?\n/);
  const rx = new RegExp(`^(\\s{0,12})(?:(?:[-*+]|\\d+[.)])\\s+)?(?:\\*\\*|__)?${label}(?:\\s*\\(([^)]*)\\))?(?:\\*\\*|__)?\\s*:\\s*(?:\\*\\*|__)?\\s*(.+)$`, 'i');
  const out: ReturnType<typeof labelLines> = [];
  lines.forEach((line, i) => {
    const m = rx.exec(line);
    if (!m) return;
    const value = m[3].replace(/[*_`]/g, '').trim();
    if (!value || /TODO\(pixelriver\)/.test(value)) return;
    if (m[2] && m[2].trim()) return out.push({ value, scope: { qualifier: m[2].trim() } });
    const indented = m[1].length >= 2;
    let scope: ReturnType<typeof labelLines>[number]['scope'] = null;
    for (let j = i - 1; j >= 0; j--) {
      const above = lines[j];
      if (/^\s{0,3}#{1,6}\s/.test(above)) break;
      if (!above.trim()) {
        if (indented) continue;
        break;
      }
      if (/\.glb\b/i.test(above)) {
        scope = { context: above };
        break;
      }
    }
    out.push({ value, scope });
  });
  return out;
}

/** Is a scoped line (labelLines) this model's? null scope: the page's, every model's. */
function scopeFits(scope: { qualifier?: string; context?: string } | null, rel: string) {
  if (!scope) return true;
  if (scope.qualifier) return holdsNames(scope.qualifier, rel) || mentionsFile(scope.qualifier, rel);
  return mentionsFile(scope.context, rel);
}

/**
 * --speeds split by file: "hero.glb: stalk 1.5-2.7, run 6; guard.glb: patrol 2.6" gives each list its file; a list
 * before any file name is every file's. Returns [{ file (lower-case file name) | null, text }].
 */
export function speedGroups(text: unknown) {
  const groups: { file: string | null; parts: string[] }[] = [];
  let cur: (typeof groups)[number] | null = null;
  for (const part of String(text ?? '').split(/[,;]/)) {
    const m = /^\s*([^\s:,;]+\.glb)\s*:\s*(.*)$/i.exec(part);
    if (m) {
      cur = { file: path.posix.basename(m[1].replace(/\\/g, '/')).toLowerCase(), parts: [] };
      groups.push(cur);
      if (m[2].trim()) cur.parts.push(m[2].trim());
      continue;
    }
    if (!part.trim()) continue;
    if (!cur) {
      cur = { file: null, parts: [] };
      groups.push(cur);
    }
    cur.parts.push(part.trim());
  }
  return groups.map((g) => ({ file: g.file, text: g.parts.join(', ') }));
}

/** The --speeds list for one file (speedGroups): { text, scoped } or null when none applies to it. */
export function speedsForFile(text: unknown, rel: string) {
  const groups = speedGroups(text);
  const base = path.posix.basename(rel).toLowerCase();
  const mine = groups.find((g) => g.file === base);
  if (mine) return { text: mine.text, scoped: true };
  const all = groups.find((g) => !g.file);
  return all ? { text: all.text, scoped: false } : null;
}

/** What the wiki expects of one model, each with the page it came from (wikiModelExpectations). */
type WikiExpectations = { height?: number; proportions?: string; clips?: string; holds?: string; speeds?: string; from: Record<string, string>; unscoped: string[] };

/**
 * What the wiki expects of one model: "Model height: 1.6 m", "Proportions: chibi (2-3 heads)", "Clips: idle,
 * walk|run, attack", "Holds: sidearm" and "Speeds: stalk 1.5-2.7" lines on an asset page (pixelriver/wiki/assets/*.md)
 * that names the file, else (height, proportions, clips) on art/direction.md. A page often lists several models: a line
 * scoped to this model (labelLines: "Speeds (guard.glb): ...", or under the model's own list item) wins over the
 * page's own lines, and a line scoped to another model is never this one's. `unscoped` lists the labels read from a
 * page-wide line (one line read for every model on the page).
 * @param root the project root
 * @param rel the model's path, relative to the project
 * @param [wikiRoot] the project's wiki folder (wiki.mts wikiRootFor: project.json paths.wiki); pixelriver/wiki when not given
 */
export function wikiModelExpectations(root: string, rel: string, wikiRoot: string = path.join(root, 'pixelriver', 'wiki')): WikiExpectations {
  const pages: string[] = [];
  try {
    for (const f of readdirSync(path.join(wikiRoot, 'assets')).filter((n) => n.endsWith('.md')).sort()) pages.push(`assets/${f}`);
  } catch {
    // no asset pages
  }
  const read = (p: string) => {
    try {
      return readFileSync(path.join(wikiRoot, ...p.split('/')), 'utf8');
    } catch {
      return '';
    }
  };
  // the path, or the file name on its own (not inside a longer name: hero.glb is not superhero.glb)
  const naming = pages.filter((p) => mentionsFile(read(p), rel));
  const texts = [...naming, 'art/direction.md'].map((page) => ({ page, text: read(page) })).filter((p) => p.text);
  const out: WikiExpectations = { from: {}, unscoped: [] };
  /**
   * One label's value for this model: a line scoped to it on any page first, then a page-wide line (pages in order).
   * `parse` gives the value, null to read on, or false for an explicit nothing ("Holds: none"). `assetOnly`:
   * art/direction.md speaks for every model, so it never says what one holds or how fast it moves.
   */
  const pick = <K extends keyof Omit<WikiExpectations, 'from' | 'unscoped'>>(key: K, label: string, parse: (value: string) => WikiExpectations[K] | null | false, assetOnly = false): void => {
    const pool = texts.filter((p) => !(assetOnly && p.page === 'art/direction.md'));
    for (const pass of ['scoped', 'page']) {
      for (const { page, text } of pool) {
        for (const l of labelLines(text, label)) {
          if ((pass === 'scoped') !== Boolean(l.scope) || !scopeFits(l.scope, rel)) continue;
          const v = parse(l.value);
          if (v === null || v === undefined) continue;
          if (v === false) return;
          out[key] = v;
          out.from[key] = page;
          if (pass === 'page') out.unscoped.push(key);
          return;
        }
      }
    }
  };
  pick('height', 'model height', (h) => {
    const m = /(\d+(?:\.\d+)?)\s*(cm|m)\b/i.exec(h);
    return m && Number(m[1]) > 0 ? Number(m[1]) / (m[2].toLowerCase() === 'cm' ? 100 : 1) : null;
  });
  pick('proportions', 'proportions', (v) => v);
  pick('clips', 'clips', (v) => v);
  pick('holds', 'holds', (v) => (/^(nothing|none|no|n\/a|-)$/i.test(v) ? false : v), true);
  pick('speeds', 'speeds', (v) => v, true);
  return out;
}

/** A rig or bounds finding: height-off and not-grounded carry what was measured and the limit it broke. */
type RigFinding = { level: 'warning' | 'note'; code: string; message: string; measured?: number; limit?: number | [number, number] };

/**
 * Height and grounding from a model's drawn bounds (glb.mts rigOf: through its node transforms, a skinned mesh through
 * its joints), rigged or not: height-off (over HEIGHT_FACTOR off the expected height either way), not-grounded (its lowest
 * point more than max(2 cm, 5% of its height) off y = 0), the height-unchecked note with no height to compare.
 */
export function boundsFindings(rig: Pick<ReturnType<typeof rigOf>, 'bounds' | 'height'>, want: { height?: number; from?: Record<string, string> } = {}): RigFinding[] {
  const out: RigFinding[] = [];
  if (rig.bounds === null || rig.height === null) return [{ level: 'note', code: 'bounds-unknown', message: 'no POSITION bounds to measure: height and grounding were not checked' }];
  const h = rig.height;
  const from = want.from?.height ? ` (${want.from.height})` : '';
  if (typeof want.height === 'number' && want.height > 0) {
    const ratio = h / want.height;
    const limit: [number, number] = [Math.round((want.height / HEIGHT_FACTOR) * 1e4) / 1e4, Math.round(want.height * HEIGHT_FACTOR * 1e4) / 1e4];
    if (ratio > HEIGHT_FACTOR || ratio < 1 / HEIGHT_FACTOR) out.push({ level: 'warning', code: 'height-off', message: `drawn ${h} m tall in its rest pose against the expected ${want.height} m${from}: ${ratio.toFixed(2)}x; fitModel scales it to the target height at load, pixelriver model mark --height ${want.height} --ground writes it into the file, or fix the export scale`, measured: h, limit });
  } else {
    out.push({ level: 'note', code: 'height-unchecked', message: `drawn ${h} m tall in its rest pose; no expected height to compare ("Model height: <n> m" on its asset page or art/direction.md, or --height)` });
  }
  const minY = rig.bounds.min[1];
  const tol = Math.round(Math.max(0.02, h * 0.05) * 1e4) / 1e4;
  if (Math.abs(minY) > tol) out.push({ level: 'warning', code: 'not-grounded', message: `its lowest point is ${Math.abs(minY)} m ${minY > 0 ? 'above' : 'below'} the origin (${h} m tall): fitModel grounds it (lowest point at y = 0), pixelriver model mark --ground writes it into the file, or move the origin to the feet in Blender`, measured: minY, limit: tol });
  return out;
}

/**
 * Rig findings for one model's rig (glb.mts rigOf): armature-scale, clips-missing, height-off, not-grounded,
 * proportion-off, no-finger-bones when it holds something (warnings), and notes for checks needing a skeleton.
 */
export function rigFindings(rig: ReturnType<typeof rigOf>, want: { height?: number; heads?: [number, number] | null; style?: string | null; clips?: string | null; holds?: string | null; from?: Record<string, string> } = {}): RigFinding[] {
  const out: RigFinding[] = [];
  const add = (level: 'warning' | 'note', code: string, message: string) => out.push({ level, code, message });
  const from = (k: string) => (want.from?.[k] ? ` (${want.from[k]})` : '');
  function checkClipNames() {
    const clips = want.clips ?? null;
    if (!(clips && NO_CLIPS_RE.test(clips.trim()))) {
      const groups = clips ? clips.split(',').map((g) => g.trim()).filter(Boolean) : [...DEFAULT_CLIPS];
      const names = rig.animations.map((a) => a.name.toLowerCase());
      const missing = groups.filter((g) => !g.split('|').some((w) => w.trim() && names.some((n) => n.includes(w.trim().toLowerCase()))));
      if (missing.length) {
        add('warning', 'clips-missing', `no clip named ${missing.map((g) => `"${g}"`).join(', ')}${rig.animations.length ? ` (clips: ${rig.animations.map((a) => a.name).slice(0, 8).join(', ')})` : ' (no animation clips)'}${clips ? from('clips') : ' (default: idle, move, attack)'}: add them (the provider's animation step, or Blender), or when the clips ship as other files write "Clips: separate files" on its asset page (or pass --clips none)`);
      }
    }
  }
  if (!rig.skins.length) {
    // a height given as a flag measures any model's height and grounding from its bounds (a recipe's fit check)
    const measured = want.from?.height === '--height' && typeof want.height === 'number';
    // A rigid door and a character made of animated pieces both use node clips. Check what the
    // game asks for without assuming either model needs the default humanoid actions.
    const animated = rig.animations.length > 0;
    if (animated && want.clips?.trim()) checkClipNames();
    const kind = animated ? countOf(rig.animations.length, 'node animation clip') : 'a static prop';
    add('note', 'rig-skipped', `no skin: ${kind}. Skipped armature scale and proportions${measured ? '. Measured height and grounding from bounds' : ''}`);
    if (measured) out.push(...boundsFindings(rig, want));
    return out;
  }
  const h0 = rig.height;
  for (const skin of rig.skins) {
    const s = skin.scaled[0];
    if (!s) continue;
    const factor = s.scale < 1 ? Math.round(1 / s.scale) : Math.round(s.scale);
    // inverse bind matrices often undo the scale: raw and drawn heights that agree (within HEIGHT_FACTOR) are no trap
    const off = rig.rawHeight !== null && h0 !== null && rig.rawHeight > 0 && h0 > 0 ? Math.max(rig.rawHeight / h0, h0 / rig.rawHeight) : null;
    if (off !== null && off <= HEIGHT_FACTOR) {
      add('note', 'armature-scale', `${s.joint ? 'joint' : 'armature node'} "${s.node}" is scaled ${s.scale}, but the raw geometry (${rig.rawHeight} tall) and the drawn model (${h0} m) agree: its inverse bind matrices compensate, so bounds read either way are consistent`);
      continue;
    }
    add('warning', 'armature-scale', `${s.joint ? 'joint' : 'armature node'} "${s.node}" is scaled ${s.scale}: bounds read from the raw geometry${rig.rawHeight !== null ? ` (${rig.rawHeight} tall)` : ''} or before a full matrix update are about ${factor}x off what is drawn${h0 !== null ? ` (${h0} m)` : ''}: load it through fitModel (src/core/fit-model.ts: world matrices updated, skinned bounds, scaled to the target height, grounded), or apply the scale in Blender (Apply All Transforms) and export again`);
  }
  checkClipNames();
  out.push(...handFindings(rig, want));
  if (rig.bounds === null) {
    add('note', 'bounds-unknown', 'no POSITION bounds to measure: height, grounding and proportions were not checked');
    return out;
  }
  out.push(...boundsFindings(rig, want));
  const h = rig.height;
  const heads = want.heads ?? null;
  if (heads) {
    if (rig.headJoint === null || rig.headBaseY === null) {
      add('note', 'proportions-unchecked', 'no head joint (a joint named head): proportions were not checked');
    } else {
      const headH = rig.bounds.max[1] - rig.headBaseY;
      const count = headH > 0 ? h / headH : null;
      if (count === null) add('note', 'proportions-unchecked', `the head joint "${rig.headJoint}" is at or above the top of the model: proportions were not checked`);
      // the head count measured, as data (a recipe's check says it as the value that would pass)
      else if (count < heads[0] || count > heads[1]) out.push({ level: 'warning', code: 'proportion-off', message: `about ${count.toFixed(1)} heads tall (head joint "${rig.headJoint}"), the style${want.style ? ` "${want.style}"` : ''} wants ${heads[0]}-${heads[1]}${from('proportions')}: regenerate with the style-true prompt (pixelriver-target-art references/art-trial.md) before rigging or animating more of the family`, measured: Math.round(count * 10) / 10, limit: [heads[0], heads[1]] });
    }
  } else if (want.style) {
    add('note', 'proportions-unchecked', `the style "${want.style}" has no head-count range: write "Proportions: <style> (<n>-<m> heads)" or pass --heads <n>-<m>`);
  }
  return out;
}

/**
 * The hands and limbs of a rig (glb.mts rigOf hands, twistJoints): no-finger-bones (a warning when the model holds
 * something: a "Holds:" line on its asset page or --holds; else a note) and the no-twist-bones note.
 */
export function handFindings(rig: ReturnType<typeof rigOf>, want: { holds?: string | null; from?: Record<string, string> } = {}) {
  const out: Array<{ level: 'warning' | 'note'; code: string; message: string }> = [];
  const hands = rig.hands ?? [];
  const bare = hands.filter((h) => h.fingerJoints === 0);
  if (hands.length && bare.length === hands.length) {
    const names = bare.map((h) => h.joint).join(', ');
    if (want.holds) {
      out.push({
        level: 'warning',
        code: 'no-finger-bones',
        message: `its hands stop at the wrist (${names}: no finger joints), and it holds ${want.holds}${want.from?.holds ? ` (${want.from.holds})` : ''}: an open rest-pose hand can never close on a grip, so the held object floats beside a flat palm. Re-rig with finger bones (a Meshy model: Meshy rigging with include_fingers: true; else Blender Rigify through pixelriver run --app blender, or AccuRIG or Mixamo by hand), or generate the character with its hands in loose fists and fit the prop to the fist, or swap in a hand-holding-the-object mesh; then measure it with pixelriver hold check`,
      });
    } else {
      out.push({ level: 'note', code: 'no-finger-bones', message: `its hands stop at the wrist (${names}: no finger joints): it cannot close a hand on anything; if it ever holds one, write "Holds: <the held model's file name>" on its asset page (Holds: sidearm, for sidearm.glb), under its own entry on a page that lists several models` });
    }
  }
  if (hands.length && !rig.twistJoints) {
    out.push({ level: 'note', code: 'no-twist-bones', message: 'no twist joints: an IK or aim layer that rolls an upper arm or forearm past about 90 degrees candy-wraps the skin; keep the clip\'s twist in IK (pixelriver rig check measures it in the running game)' });
  }
  return out;
}

/** Each locomotion clip's own ground speed, for the model's row (glb-clips.mts clipReport). */
function clipSpeeds(report: NonNullable<ReturnType<typeof clipReport>>) {
  return report.clips.filter(isLocomotion).map((c) => ({ clip: c.name, mps: c.speed.mps, from: c.speed.from, ...(c.crouch ? { crouched: true } : {}) }));
}

/** Does a Holds line name this file (its stem as a word: "sidearm" for weapons/sidearm.glb)? */
function holdsNames(holds: string, rel: string) {
  const stem = path.posix.basename(rel).replace(/\.glb$/i, '');
  const words = stem.split(/[-_.\s]+/).filter((w) => w.length > 1);
  return new RegExp(`(?:^|[^a-z0-9])${escRx(stem)}(?:$|[^a-z0-9])`, 'i').test(holds) || (words.length > 1 && words.every((w) => new RegExp(`(?:^|[^a-z0-9])${escRx(w)}`, 'i').test(holds)));
}

/** Does a Holds line name this model's kind ("a pistol in the right hand" for sidearm.glb: both are pistols)? */
function holdsKind(holds: string, rel: string) {
  const want = heldKind(holds);
  return Boolean(want) && heldKind(path.posix.basename(rel).replace(/\.glb$/i, ''))?.kind === want!.kind;
}

/**
 * The held-object pass (glb-held.mts): a model with no skin that a holder's "Holds:" line (or --holds) names is checked
 * for grip and muzzle markers and for its size in that holder's hand. A line names a model by its file stem
 * ("Holds: sidearm"); when it names none of the checked models so, by kind ("a pistol" is sidearm.glb, a pistol by its
 * name). A holder whose line names no checked model at all gets a holds-unmatched note.
 * @param {string} root
 * @param checked (a held model's row gains `held`)
 */
function holdFindings(checked: Checked[]) {
  const out: ModelFinding[] = [];
  const props = checked.filter((c) => c.held);
  // the filter keeps a model only when it has a Holds line and a rig with hands
  const holders = checked.filter((c) => c.want.holds && c.rig?.hands?.length).map((c) => {
    const named = props.filter((p) => holdsNames(c.want.holds!, p.rel));
    const byKind = named.length ? [] : props.filter((p) => holdsKind(c.want.holds!, p.rel));
    if (!named.length && !byKind.length) {
      c.row.notes.push({ code: 'holds-unmatched', message: `"Holds: ${c.want.holds}"${c.want.from?.holds ? ` (${c.want.from.holds})` : ''} names no checked model: name the held model's file in it ("Holds: sidearm" for sidearm.glb) and check its folder too, so it is checked as held (grip and muzzle markers, its size in this hand)` });
    }
    return { rel: c.rel, holds: c.want.holds, from: c.want.from?.holds ?? null, height: c.want.height ?? c.rig!.height ?? null, props: new Set([...named, ...byKind].map((p) => p.rel)), byKind: !named.length && byKind.length > 0 };
  });
  for (const c of checked) {
    if (!c.held) continue;
    const by = holders.filter((h) => h.props.has(c.rel));
    // a page that names both (Holds: on the holder's page, which also lists this file), or --holds, with no holder checked
    const own = !by.length && c.want.holds && (c.want.held || holdsNames(c.want.holds, c.rel) || holdsKind(c.want.holds, c.rel)) ? { rel: null, holds: c.want.holds, from: c.want.from?.holds ?? null, height: c.want.height ?? null } : null;
    if (!by.length && !own) {
      // held by nobody named, but marked as held (a grip marker): its grip is still held to its handle
      if (c.held.markers.grip) for (const f of handleFindings(c.held, c.rel)) out.push({ level: f.level, code: f.code, file: c.rel, message: f.message });
      continue;
    }
    const h = own ?? by[0];
    // nulls first, then the heights above 0: null > 0 is false, so the same heights stay, in the same order
    const heights = by.map((x) => x.height).filter((v) => v !== null).filter((v) => v > 0);
    const holderHeight = heights.length ? Math.round((heights.reduce((a, b) => a + b, 0) / heights.length) * 100) / 100 : h.height;
    const holder = by.length ? by.map((x) => path.posix.basename(x.rel)).join(' and ') : null;
    // no holder here means own is set (the continue above), and own needs c.want.holds
    const kindOnly = by.length ? by.every((x) => x.byKind) : !holdsNames(c.want.holds!, c.rel);
    c.row.held = { by: by.map((x) => x.rel), markers: Object.keys(c.held.markers), size: c.held.size, ...(kindOnly ? { matched: 'kind' } : {}) };
    for (const f of heldFindings(c.held, { name: path.posix.basename(c.rel), file: c.rel, holds: h.holds, holder, holderHeight, plural: by.length > 1, from: h.from })) {
      out.push({ level: f.level, code: f.code, file: c.rel, message: f.message });
    }
  }
  return out;
}

/**
 * A held model checked without its holder (`pixelriver model check sidearm.glb`, as model mark's next line runs it): the
 * shipped rigged models whose wiki "Holds:" line names one of the checked held models, read for the held pass only
 * (their own findings are not reported), so the held checks run as they do when the whole game is checked. None when
 * no files were given (every shipped model is checked already) or nothing checked is a held model.
 */
function holdersOf(root: string, checked: Checked[], files: string[] | undefined, wikiRoot: string): Array<{ rel: string; rig: any; want: any; held: null; row: { notes: any[] } }> {
  const props = checked.filter((c) => c.held);
  if (!files?.length || !props.length) return [];
  const seen = new Set(checked.map((c) => c.rel));
  const out: ReturnType<typeof holdersOf> = [];
  for (const abs of shippedModels(root, root)) {
    const rel = path.relative(root, abs).split(path.sep).join('/');
    if (seen.has(rel)) continue;
    // the wiki's lines only: the flags were given for the checked files
    const want = modelWant(root, rel, {}, wikiRoot);
    const { holds } = want;
    if (!holds || !props.some((p) => holdsNames(holds, p.rel) || holdsKind(holds, p.rel))) continue;
    let rig: ReturnType<typeof rigOf> | null = null;
    try {
      const parsed = parseGlb(readFileSync(abs));
      rig = rigOf(parsed.gltf, parsed.bin);
    } catch {
      rig = null;
    }
    if (rig?.hands?.length) out.push({ rel, rig, want, held: null, row: { notes: [] } });
  }
  return out;
}

/**
 * One Speeds line read for several models (a page-wide line on a page that lists them, or an unscoped --speeds) that
 * share a clip it names: each is checked against speeds the game may play only for another (speeds-unscoped); and a
 * --speeds list naming a file that was not checked (speeds-unreadable).
 */
function sharedSpeedFindings(checked: Checked[], expect: CheckExpect, wikiRel: string) {
  const out: ModelFinding[] = [];
  const groups = new Map<string, Checked[]>();
  for (const c of checked) {
    if (!c.want.speedsShared || !c.rig?.animations?.length) continue;
    const key = `${c.want.from.speeds ?? ''}\n${c.want.speeds}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(c);
  }
  for (const cs of groups.values()) {
    if (cs.length < 2) continue;
    const sp = parseSpeeds(cs[0].want.speeds);
    if (!sp.uses) continue;
    // every model in a group has a rig with clips (the loop above groups only those)
    const has = (c: Checked, n: string) => c.rig!.animations.some((a) => a.name.toLowerCase() === n.toLowerCase());
    const shared = [...sp.uses.keys()].filter((n) => cs.filter((c) => has(c, n)).length > 1);
    if (!shared.length) continue;
    const files = cs.filter((c) => shared.some((n) => has(c, n))).map((c) => path.posix.basename(c.rel));
    const from = cs[0].want.from.speeds ?? 'the wiki';
    const flag = from === '--speeds';
    out.push({
      level: 'warning',
      code: 'speeds-unscoped',
      file: flag ? '--speeds' : `${wikiRel}/${from}`,
      message: `one Speeds line (${from}) is read for ${files.join(' and ')}, which all have ${shared.map((n) => `"${n}"`).join(', ')}: each is checked against speeds the game may play only for another. Scope it to its model: ${flag ? `--speeds "${files[0]}: <clip> <m/s>, ...; ${files[1]}: ..."` : `"Speeds (${files[0]}): <clip> <m/s>, ..." on the page, or the line under that model's own entry (the list item naming its .glb)`}`,
    });
  }
  if (expect.speeds !== undefined) {
    const seen = new Set(checked.map((c) => path.posix.basename(c.rel).toLowerCase()));
    for (const g of speedGroups(expect.speeds)) {
      if (g.file && !seen.has(g.file)) out.push({ level: 'warning', code: 'speeds-unreadable', file: '--speeds', message: `--speeds names ${g.file}, which is not among the checked models (${[...seen].join(', ') || 'none'})` });
    }
  }
  return out;
}

/**
 * Findings that send the agent to the kit's three helpers (three-hold attachHeld, three-pose pickClip) say how to get
 * them when the game's kit lacks them (an older kit, or no kit yet): pixelriver kit add brings them.
 */
function kitHints(root: string, findings: Array<{ message: string }>) {
  const cites = findings.filter((f) => /three-hold|three-pose/.test(f.message));
  if (!cites.length || detectKitEngine(root) !== 'three') return;
  const kit = installedKit(root);
  const lacks = (file: string) => !kit || kit.missing.includes(file);
  for (const f of cites) {
    const need = ['three-hold.js', 'three-pose.js'].filter((file) => f.message.includes(file.replace(/\.js$/, '')) && lacks(file));
    if (!need.length) continue;
    f.message += kit
      ? `. This game's playtest kit (${kit.dir}${kit.cliVersion ? `, from PixelRiver ${kit.cliVersion}` : ''}) has no ${need.join(' or ')} yet: ${kitAddCommand(kit.dir)} brings ${need.length > 1 ? 'them' : 'it'}`
      : `. This game has no playtest kit yet: pixelriver kit add brings it, with ${need.join(' and ')}`;
  }
}

/** What one model is checked against: the flags first, then the wiki's lines for it (wikiModelExpectations). */
function modelWant(root: string, rel: string, expect: CheckExpect, wikiRoot: string) {
  const wiki = wikiModelExpectations(root, rel, wikiRoot);
  const flagged = expect.style !== undefined || expect.heads !== undefined;
  const prop = flagged ? parseProportions(expect.style ?? '') : parseProportions(wiki.proportions ?? '');
  // --speeds may name each list's file ("hero.glb: stalk 1.5-2.7; guard.glb: patrol 2.6"): only this file's applies
  const flagSpeeds = expect.speeds !== undefined ? speedsForFile(expect.speeds, rel) : null;
  const speeds = expect.speeds !== undefined ? flagSpeeds?.text ?? null : wiki.speeds ?? null;
  return {
    height: expect.height ?? wiki.height,
    heads: expect.heads ?? prop.heads,
    style: flagged ? expect.style ?? null : prop.style,
    clips: expect.clips ?? wiki.clips ?? null,
    holds: expect.holds ?? wiki.holds ?? null,
    held: expect.held === true,
    speeds,
    // one line read for every model (a page's own Speeds line, or an unscoped --speeds): checked for shared clip names
    speedsShared: Boolean(speeds) && (expect.speeds !== undefined ? !flagSpeeds?.scoped : wiki.unscoped.includes('speeds')),
    from: {
      height: expect.height !== undefined ? '--height' : wiki.from.height,
      proportions: flagged ? (expect.heads !== undefined ? '--heads' : '--style') : wiki.from.proportions,
      clips: expect.clips !== undefined ? '--clips' : wiki.from.clips,
      holds: expect.holds !== undefined ? '--holds' : wiki.from.holds,
      speeds: expect.speeds !== undefined ? '--speeds' : wiki.from.speeds,
    },
  };
}

/** A clips file's height and a model's that differ by more than this share: clips-scale-stale. */
export const CLIPS_SCALE_TOLERANCE = 0.02;

/**
 * The speeds a states file's bands are held to: the clips file `given`, else the one beside the model (model pack writes it), read at the
 * model's size now (its speeds times the model's height over the height it records; more than CLIPS_SCALE_TOLERANCE
 * apart is clips-scale-stale), else the speeds measured here (glb-pack's measure). A clips file that does not read is a
 * warning and the measure is used; clips that could not be sampled (compressed key data) give no speeds (null: the
 * bands are not checked, said in a note), never "does not move".
 */
function bandSpeeds(root: string, abs: string, rig: ReturnType<typeof rigOf>, clips: ReturnType<typeof clipReport>, parsed: ReturnType<typeof parseGlb> | null, add: (level: ModelFinding['level'], code: string, message: string) => void, notes: Array<{ code: string; message: string }>, given: string | undefined): { from: string; of: Map<string, number | null> } | null {
  const clipsFile = given !== undefined ? path.resolve(root, given) : abs.replace(/\.glb$/i, '.clips.json');
  const clipsShown = path.relative(root, clipsFile).split(path.sep).join('/');
  if (clipsFile !== abs && existsSync(clipsFile)) {
    let read: ReturnType<typeof readClipsData>;
    try {
      read = readClipsData(JSON.parse(readFileSync(clipsFile, 'utf8')));
    } catch (err) {
      read = { problem: `it is not JSON (${errorMessage(err)})` };
    }
    if ('problem' in read) add('warning', 'clips-file-invalid', `${clipsShown}${given !== undefined ? ', the clips data bound to the check,' : ' beside it'} could not be read (${read.problem}): the bands are held to the speeds measured here`);
    else {
      const was = read.data.height;
      const k = was !== null && was > 0 && rig.height !== null && rig.height > 0 ? rig.height / was : 1;
      if (Math.abs(k - 1) > CLIPS_SCALE_TOLERANCE) add('warning', 'clips-scale-stale', `${clipsShown} was measured with the model ${was} m tall and it stands ${rig.height} m now: its speeds are read times ${Math.round(k * 1000) / 1000}; write it again at this size (${given !== undefined ? 'in a recipe: give the step that packs it, model.pack, its height and ground, and fit nothing after it' : `pixelriver model pack … --height ${rig.height}, or fit with pixelriver model mark --height, which rewrites it`})`);
      return { from: clipsShown, of: new Map(read.data.clips.map((c) => [c.name, c.speed === null ? null : Math.round(c.speed * k * 100) / 100])) };
    }
  }
  const unread = parsed ? animationTracks(parsed.gltf, parsed.bin).filter((t) => t.skipped > 0).map((t) => t.name) : [];
  if (!clips || unread.length) {
    notes.push({ code: 'anim-speeds-unmeasured', message: `the clips${unread.length ? ` ${unread.map((n) => `"${n}"`).join(', ')}` : ''} could not be sampled (compressed or unreadable key data): the bands' speeds were not checked; check the file before it is compressed, or keep its clips file beside it` });
    return null;
  }
  return { from: 'as measured here', of: new Map(clips.clips.map((c) => [c.name, groundSpeed(c)?.speed ?? null])) };
}

/**
 * Check shipped models against their raw downloads and the game's lighting.
 * Findings: `{ level: 'error'|'warning'|'note', code, file, message }`. Errors: local-decimation (a textured model with
 * far fewer triangles than its download), normal-map-lossy (a JPEG or lossy WebP normal map the download did not have),
 * unreadable. Warnings: texture-shrunk, map-dropped, normals-changed, no-environment-map, large-model. Note:
 * provider-normal-lossy (the download's own normal map is lossy).
 * @param root the project root
 * Rig warnings (rigFindings): armature-scale, clips-missing, height-off, not-grounded, proportion-off; a rig check that
 * cannot run (a static prop: rig-skipped) is a note on the model's row (`notes`), never a finding.
 * Clip warnings (glb-clips.mts): clip-twist, clip-speed-off, speeds-unreadable; held warnings (glb-held.mts, for a
 * model a "Holds:" line or --holds names): held-markers-missing, held-scale-off; and for that model or any other with a
 * grip marker, held along its length: held-no-handle, held-grip-off-handle.
 *   models or folders to check (default: every shipped .glb); `expect` (from flags) wins over the wiki's lines;
 *   `wikiRoot`: the project's wiki folder (wiki.mts wikiRootFor: project.json paths.wiki), pixelriver/wiki when not given
 */
export function checkModels(root: string, { files, largeBytes = LARGE_MODEL_BYTES, expect = {}, wikiRoot = path.join(root, 'pixelriver', 'wiki') }: { files?: string[]; largeBytes?: number; expect?: CheckExpect; wikiRoot?: string } = {}) {
  const findings: ModelFinding[] = [];
  const models = [];
  const list: string[] = [];
  for (const f of files?.length ? files : [root]) {
    const abs = path.resolve(root, f);
    let dir = false;
    try {
      dir = statSync(abs).isDirectory();
    } catch {
      dir = false;
    }
    list.push(...(dir ? shippedModels(root, abs) : [abs]));
  }
  const records = new Map(readAllAssetMeta(root).map((r) => [r.asset, r]));
  let anyPbr = false;
  /** Each model as read, for the held-object pass after the loop. */
  const checked: Checked[] = [];
  for (const abs of [...new Set(list)]) {
    const rel = path.relative(root, abs).split(path.sep).join('/');
    const add = (level: ModelFinding['level'], code: string, message: string, measure: Pick<ModelFinding, 'measured' | 'limit'> = {}) => findings.push({ level, code, file: rel, message, ...measure });
    let desc: ReturnType<typeof describeGlb>;
    try {
      desc = describeGlb(abs);
    } catch (err) {
      add('error', 'unreadable', `could not read it as a .glb: ${errorMessage(err)}`);
      continue;
    }
    if (hasPbrMaps(desc)) anyPbr = true;
    const { raw, steps } = chainOf(records.get(rel));
    let rawDesc: ReturnType<typeof describeGlb> | null = null;
    if (raw && raw !== rel && /\.glb$/i.test(raw) && existsSync(path.join(root, ...raw.split('/')))) {
      try {
        rawDesc = describeGlb(path.join(root, ...raw.split('/')));
      } catch {
        rawDesc = null;
      }
    }
    const lossyNormal = desc.materials.map((m) => m.textures.normalTexture).find((n) => n && LOSSY.has(n.format));
    if (lossyNormal) {
      const rawLossy = rawDesc?.materials.some((m) => LOSSY.has(m.textures.normalTexture?.format ?? ''));
      const what = lossyNormal.format === 'jpeg' ? 'JPEG' : 'lossy WebP';
      if (rawLossy) add('note', 'provider-normal-lossy', `normal map is ${what}, as the provider delivered it: re-encoding cannot repair it; regenerate if the surface shows blocks`);
      else add('error', 'normal-map-lossy', `normal map is ${what} (${lossyNormal.width} px): compression blocks read as dents and seams; rebuild it from the raw download with pixelriver model optimize (lossless WebP)`);
    }
    if (typeof expect.faces === 'number') {
      const tolerance = expect.facesTolerance ?? FACES_TOLERANCE;
      const limit = Math.floor(Math.round(expect.faces * (100 + tolerance) * 1e6) / 1e8);
      if (desc.triangles > limit) add('warning', 'faces-over', `${desc.triangles} faces against the budget of ${expect.faces} (${tolerance}% over it allowed: at most ${limit}): ask the provider again with the budget (Meshy target_polycount, Tripo face_limit), never decimate a textured model here`, { measured: desc.triangles, limit });
    }
    if (desc.bytes > largeBytes) add('warning', 'large-model', `${(desc.bytes / MB).toFixed(2)} MB: run pixelriver model optimize ${rel} --out <smaller.glb> (WebP maps, triangles untouched)`);
    const normalsStep = steps.find((s) => PROCESSING_NORMALS.test(s));
    if (normalsStep) add('warning', 'normals-changed', `a recorded step changed its normals ("${normalsStep.slice(0, 90)}"): the provider's normal map was baked against the original normals`);
    if (rawDesc) {
      const textured = rawDesc.materials.some((m) => Object.keys(m.textures).length);
      if (textured && rawDesc.triangles > 0 && desc.triangles < rawDesc.triangles * 0.9) {
        add('error', 'local-decimation', `${desc.triangles} triangles against ${rawDesc.triangles} in the download (${raw}): ask the provider for the face budget (Meshy target_polycount, Tripo face_limit) instead of decimating a textured model`);
      }
      const was = slotSizes(rawDesc);
      const now = slotSizes(desc);
      for (const [slot, size] of Object.entries(was)) {
        if (!size) continue; // an external or unreadable image: no size to compare
        if (!(slot in now)) add('warning', 'map-dropped', `${slot} was dropped (the download has a ${size} px one): fine only for a flat or toon look`);
        else if (now[slot] && now[slot] < size && (now[slot] < 1024 || now[slot] * 2 < size)) add('warning', 'texture-shrunk', `${slot} cut from ${size} to ${now[slot]} px: keep 2048+ for anything the camera gets close to (1024 for small props)`);
      }
    }
    const notes: Array<{ code: string; message: string }> = [];
    let rig: ReturnType<typeof rigOf> | null = null;
    let parsed: ReturnType<typeof parseGlb> | null = null;
    let clips: ReturnType<typeof clipReport> = null;
    let held: ReturnType<typeof heldInfo> | null = null;
    const want = modelWant(root, rel, expect, wikiRoot);
    try {
      parsed = parseGlb(readFileSync(abs));
      rig = rigOf(parsed.gltf, parsed.bin);
    } catch (err) {
      notes.push({ code: 'rig-unreadable', message: `its rig could not be read (${errorMessage(err)}): rig checks skipped` });
    }
    if (rig) {
      for (const f of rigFindings(rig, want)) {
        if (f.level === 'note') notes.push({ code: f.code, message: f.message });
        else add(f.level, f.code, f.message, { ...(f.measured !== undefined ? { measured: f.measured } : {}), ...(f.limit !== undefined ? { limit: f.limit } : {}) });
      }
    }
    if (rig?.skins.length && rig.animations.length) {
      try {
        // rig is set only after parsed, in the try above
        clips = clipReport(parsed!.gltf, parsed!.bin, { height: rig.height });
      } catch (err) {
        notes.push({ code: 'clips-unreadable', message: `its clips could not be sampled (${errorMessage(err)}): clip checks skipped` });
      }
      for (const f of clipFindings(clips, { speeds: want.speeds, from: want.from, height: want.height ?? null, rigHeight: rig.height })) {
        if (f.level === 'note') notes.push({ code: f.code, message: f.message });
        else add(f.level, f.code, f.message);
      }
    }
    if (parsed && !rig?.skins.length) {
      try {
        // a thing that does not fire, by what it holds or its file's name, is held by a handle along its length
        const kind = heldKind(want.holds ?? '') ?? heldKind(path.posix.basename(rel).replace(/\.glb$/i, ''));
        held = heldInfo(parsed.gltf, parsed.bin, { long: kind ? !kind.muzzle : null });
      } catch (err) {
        held = null;
        notes.push({ code: 'held-unreadable', message: `its shape could not be read as a held object (${errorMessage(err)}): the held checks (markers, size in the hand) were skipped` });
      }
    }
    // the animation states file: the one given (--states), else <base>.anim.json beside the model
    const given = expect.states !== undefined;
    const statesFile = given ? path.resolve(root, String(expect.states)) : abs.replace(/\.glb$/i, '.anim.json');
    if (rig && (given || (statesFile !== abs && existsSync(statesFile)))) {
      const shown = path.relative(root, statesFile).split(path.sep).join('/');
      let value: { json: unknown } | { problem: string };
      try {
        value = { json: JSON.parse(readFileSync(statesFile, 'utf8')) };
      } catch (err) {
        value = { problem: `it could not be read as JSON (${errorMessage(err)})` };
      }
      // beside the model and not named: only a PixelRiver states file ("schema": 1 with "states") is checked, so a file
      // of the game's own by that name never fails its check
      const ours = 'json' in value && isRecord(value.json) && value.json.schema === 1 && 'states' in value.json;
      if (!given && !ours) {
        notes.push({ code: 'anim-not-checked', message: `${shown} is not a PixelRiver states file ("schema": 1 with "states"): not checked` });
      } else {
        const speeds = bandSpeeds(root, abs, rig, clips, parsed, add, notes, expect.clipsFile);
        for (const f of statesFindings(value, rig.animations.map((a) => a.name), speeds, new Map(rig.animations.map((a) => [a.name, a.seconds])))) {
          if (f.level === 'note') notes.push({ code: f.code, message: `${shown}: ${f.message}` });
          else add(f.level, f.code, `${shown}: ${f.message}`, { ...(f.measured !== undefined ? { measured: f.measured } : {}), ...(f.limit !== undefined ? { limit: f.limit } : {}) });
        }
      }
    }
    const rigRow = rig ? { skins: rig.skins.length, joints: rig.joints, clips: rig.animations.map((a) => a.name), height: rig.height, rawHeight: rig.rawHeight, ...(rig.hands?.length ? { hands: rig.hands, twistJoints: rig.twistJoints ?? 0 } : {}), ...(clips && (clips.limbs || clipSpeeds(clips).length) ? { clipCheck: clipSummary(clips), speeds: clipSpeeds(clips) } : {}) } : null;
    // what a caller reads the outcome by: the standing height and lowest point from the drawn bounds, the faces
    const row: { file: string; raw: string | null; triangles: number; rawTriangles: number | null; bytes: number; maps: string; height: number | null; lowest: number | null; faces: number; rig: typeof rigRow; notes: typeof notes; held?: HeldRow } = { file: rel, raw: rawDesc ? raw : null, triangles: desc.triangles, rawTriangles: rawDesc?.triangles ?? null, bytes: desc.bytes, maps: mapsLine(desc), height: rig?.height ?? null, lowest: rig?.bounds ? rig.bounds.min[1] : null, faces: desc.triangles, rig: rigRow, notes };
    models.push(row);
    checked.push({ rel, rig, want, held, row });
  }
  findings.push(...holdFindings([...checked, ...holdersOf(root, checked, files, wikiRoot)]));
  findings.push(...sharedSpeedFindings(checked, expect, path.relative(root, wikiRoot).split(path.sep).join('/')));
  kitHints(root, findings);
  if (anyPbr) {
    const env = environmentStatus(root);
    if (env.loadsGltf && !env.environment) {
      findings.push({ level: 'warning', code: 'no-environment-map', file: 'src/', message: 'the game loads glTF models with PBR maps but never sets scene.environment: glossy and metallic surfaces reflect black. Add scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture (skip it only for an all-toon look)' });
    }
  }
  return { models, findings };
}
