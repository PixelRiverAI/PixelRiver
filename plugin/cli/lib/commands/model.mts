// `pixelriver model check [<file.glb|folder>…] [--strict] [--fail-on <codes>] [--height <m>] [--faces <n>] [--faces-tolerance <percent>] [--states <file>] [--style <words>] [--heads <n-m>] [--clips <list>] [--holds <what>] [--speeds <clip m/s,...> or "<file>.glb: <clip m/s>,...; <file>.glb: ..."]` and `pixelriver model optimize <in.glb> --out <out.glb> [--max 2048]
// [--normal-max N] [--quality 90] [--meshopt]`: keep generated 3D models at the quality the provider made them
// (pixelriver-services references/3d-models.md). `pixelriver model mark <file.glb> [--grip x,y,z] [--muzzle x,y,z]
// [--from-estimate] [--scale <k>] [--height <m>] [--ground] [--out <file.glb>] [--force]` writes a held model's grip and
// muzzle markers (and a real-size scale, or a standing height and a lift to the ground) into its JSON chunk
// (glb-mark.mts), keeping the original in .pixelriver/retired/ and recording the step with provenance derive.
// `pixelriver model pack <a.glb> [<b.glb>…] --out <c.glb> --names <n,…> [--in-place]` packs the clips of files that share
// one skeleton into one model with each clip's measured speed beside it (glb-pack.mts), and `pixelriver model states
// <packed.glb> --clips <clips.json> --out <base>.anim.json` drafts its animation states from the clips' roles
// (model-states.mts). `pixelriver model shot <file.glb> --out <picture.png> [--size WxH] [--clip <name> [--at <s>]]`
// draws its four sides on PixelRiver's neutral stage (model-stage.mts).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CliError, count as countOf, usage } from '../output.mts';
import { PROJECT_FILE, findProjectRoot, nearestProjectRoot, readProject } from '../project.mts';
import { toPosix } from '../paths.mts';
import { outsideRunNext } from '../recipes/hand-in-words.mts';
import { isoDateTime } from '../dates.mts';
import { FACES_TOLERANCE, GLTF_TRANSFORM_INSTALL, GLTF_TRANSFORM_INSTALL_HINT, MODEL_WARNINGS, checkModels, failOnUnmeasured, mapsLine, optimizeModel, parseHeads, resolveGltfTransform, speedGroups } from '../model.mts';
import { parseGlb, rigOf } from '../glb.mts';
import { CLIP_NAME, LEAVE_OUT, clipsData, packGlb, readClipsData, scaledClips } from '../glb-pack.mts';
import { draftStates } from '../model-states.mts';
import { sameFile } from '../same-file.mts';
import { assetRelPath, deriveAssetMeta, moveAssetMeta } from '../services/provenance.mts';
import type { ReceiptLink } from '../services/provenance.mts';
import { hashBytes } from '../recipes/hash.mts';
import { commandReceipt } from '../recipes/receipts.mts';
import { askedFrom } from '../recipes/recorder.mts';
import { ensureScratch } from '../services/ledger.mts';
import { parseSpeeds } from '../glb-clips.mts';
import { fmtPoint, markGlb, parsePoint } from '../glb-mark.mts';
import { wikiRootFor } from '../wiki.mts';
import { errorMessage, field } from '../guards.mts';
import type { CommandContext, CommandResult } from './index.mts';

type Expect = NonNullable<NonNullable<Parameters<typeof checkModels>[1]>['expect']>;
/** The context a model subcommand gets: tests may pass `deps.resolveGltfTransform`. */
type ModelContext = CommandContext & { deps?: { resolveGltfTransform?: typeof resolveGltfTransform } };

const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);

function checkFlags(flags: CommandContext['flags'], allowed: readonly string[], sub: string, booleans: readonly string[] = []) {
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (booleans.includes(name)) {
      if (typeof value !== 'boolean') usage(`--${name} takes no value`);
      continue;
    }
    if (!allowed.includes(name)) usage(`pixelriver model ${sub} takes ${[...allowed, ...booleans].map((f) => `--${f}`).join(', ') || 'no option'} and --json`);
    if (typeof value !== 'string' || !value.trim()) usage(`--${name} needs a value`);
  }
}

const intFlag = (flags: CommandContext['flags'], k: string, min: number, max: number, dflt: number) => {
  if (flags[k] === undefined) return dflt;
  const n = Number(flags[k]);
  if (!/^\d+$/.test(String(flags[k]).trim()) || !Number.isInteger(n) || n < min || n > max) usage(`--${k} must be an integer from ${min} to ${max}`);
  return n;
};

function projectRoot(cwd: string) {
  const root = findProjectRoot(cwd);
  if (!existsSync(path.join(root, PROJECT_FILE))) throw new CliError('this is not a PixelRiver project (no pixelriver/project.json)', 1, { error: { code: 'not-a-project', fix: 'run it inside the game project' } });
  return root;
}

const mb = (n: number) => `${(n / (1024 * 1024)).toFixed(2)} MB`;

/** A height flag in metres: 1.6, 1.6m or 160cm (above 0, under 1000 m), else a usage error saying what it is. */
function metres(value: unknown, what: string): number {
  const m = /^(\d+(?:\.\d+)?)\s*(cm|m)?$/i.exec(String(value).trim());
  const n = m ? Number(m[1]) / (m[2]?.toLowerCase() === 'cm' ? 100 : 1) : NaN;
  if (!(n > 0 && n < 1000)) usage(`--height is ${what} in metres (e.g. 1.6, 1.6m or 160cm)`);
  return n;
}

/** The expectations given as flags (they win over the wiki's Model height, Proportions and Clips lines). */
function expectFlags(flags: CommandContext['flags']) {
  const out: Expect = {};
  if (flags.height !== undefined) out.height = metres(flags.height, 'the expected rest-pose height');
  if (flags.faces !== undefined) {
    const raw = String(flags.faces).trim();
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || !(n >= 1 && n <= 10_000_000)) usage('--faces is the face budget, a whole number from 1 to 10000000 (a provider\'s count is a target, not a cap: --faces-tolerance sets how far over it may run)');
    out.faces = n;
  }
  if (flags['faces-tolerance'] !== undefined) {
    const n = Number(String(flags['faces-tolerance']).trim().replace(/%$/, ''));
    if (out.faces === undefined) usage('--faces-tolerance needs --faces (the budget it is a share of)');
    if (!(Number.isFinite(n) && n >= 0 && n <= 1000)) usage(`--faces-tolerance is the percent over the budget allowed, from 0 to 1000 (default ${FACES_TOLERANCE})`);
    out.facesTolerance = n;
  }
  if (flags.heads !== undefined) {
    const h = parseHeads(flags.heads);
    if (!h) usage('--heads is the head count the style wants, e.g. 2-3 (chibi) or 7');
    out.heads = h;
  }
  if (flags.style !== undefined) out.style = String(flags.style).trim();
  if (flags.clips !== undefined) out.clips = String(flags.clips).trim();
  if (flags.holds !== undefined) out.holds = String(flags.holds).trim();
  if (flags.speeds !== undefined) {
    // a list per file ("hero.glb: stalk 1.5-2.7; guard.glb: patrol 2.6"), or one for every file checked
    const groups = speedGroups(flags.speeds);
    for (const g of groups.length ? groups : [{ file: null, text: '' }]) {
      const sp = parseSpeeds(g.text);
      if (sp.error) usage(`--speeds is each clip the game plays and the body speeds it plays it at, in m/s (a list per file: "hero.glb: stalk 1.5-2.7; guard.glb: patrol 2.6"): ${g.file ? `${g.file}: ` : ''}${sp.error}`);
    }
    out.speeds = String(flags.speeds).trim();
  }
  return out;
}

/** --fail-on: warning codes, each one model check gives, else a usage error naming the codes there are. */
function failOnFlag(value: unknown): string[] {
  if (value === undefined) return [];
  const codes = String(value).split(',').map((c) => c.trim()).filter(Boolean);
  const unknown = codes.filter((c) => !MODEL_WARNINGS.includes(c));
  if (!codes.length || unknown.length) usage(`--fail-on takes warning codes of model check, comma-separated${unknown.length ? ` (${unknown.map((c) => `"${c}"`).join(', ')} ${unknown.length === 1 ? 'is no warning code' : 'are no warning codes'}: an error fails the call by itself)` : ''}: ${MODEL_WARNINGS.join(', ')}`);
  return [...new Set(codes)];
}

async function check(ctx: CommandContext) {
  checkFlags(ctx.flags, ['height', 'style', 'heads', 'clips', 'holds', 'speeds', 'faces', 'faces-tolerance', 'fail-on', 'states'], 'check', ['strict']);
  const expect = expectFlags(ctx.flags);
  const failOn = failOnFlag(ctx.flags['fail-on']);
  const root = projectRoot(ctx.cwd);
  const files = ctx.argv.map((f) => path.resolve(ctx.cwd, f));
  for (const f of files) if (!existsSync(f)) usage(`${f} does not exist`);
  if (ctx.flags.states !== undefined) {
    const states = path.resolve(ctx.cwd, String(ctx.flags.states));
    if (files.length !== 1 || !/\.glb$/i.test(files[0])) usage('--states checks one model\'s animation states: name that one .glb (pixelriver model check <model.glb> --states <file>)');
    if (!existsSync(states)) usage(`${ctx.flags.states} does not exist`);
    expect.states = states;
  }
  let project;
  try {
    project = readProject(root);
  } catch (err) {
    throw new CliError((err as Error).message, 1, { error: { code: 'project-invalid' } }); // as Error: not checked; readProject throws only Error (its own and Node's fs errors)
  }
  const r = checkModels(root, { files, expect, wikiRoot: wikiRootFor(root, project) });
  const errors = r.findings.filter((f) => f.level === 'error').length;
  const warnings = r.findings.filter((f) => f.level === 'warning').length;
  const lines = [`${countOf(r.models.length, 'model')} checked: ${countOf(errors, 'error')}, ${countOf(warnings, 'warning')}`];
  for (const m of r.models) {
    const tris = m.rawTriangles != null ? `${m.triangles} tris (download ${m.rawTriangles})` : `${m.triangles} tris`;
    const rig = m.rig?.skins ? `, rig: ${countOf(m.rig.skins, 'skin')}, ${m.rig.joints} joints, ${m.rig.clips.length ? `clips ${m.rig.clips.slice(0, 6).join(', ')}` : 'no clips'}, ${m.rig.height !== null ? `${m.rig.height} m tall` : 'height not measured'}${m.rig.rawHeight !== null ? ` (raw geometry ${m.rig.rawHeight})` : ''}${m.rig.hands?.length ? `, hands: ${m.rig.hands.map((h) => `${h.joint} ${h.fingerJoints ? `${h.fingerJoints} finger joints` : 'no finger bones'}`).join(', ')}` : ''}` : '';
    lines.push(`  ${m.file}: ${tris}, ${mb(m.bytes)}, ${m.maps}${rig}${m.raw ? '' : ' (no raw download found through its provenance record)'}`);
    if (m.rig?.clipCheck) {
      const sp = (m.rig.speeds ?? []).map((s) => `${s.clip} ${s.mps} m/s${s.crouched ? ' crouched' : ''}`).join(', ');
      const tw = m.rig.clipCheck.worstTwist.length ? `most-twisted limbs ${m.rig.clipCheck.worstTwist.join(', ')}` : 'no limb twisted past 45 deg';
      lines.push(`    clips: ${m.rig.clipCheck.clips} sampled at 30 fps; ${tw}${sp ? `; ground speeds ${sp}` : ''}`);
    }
    if (m.held) lines.push(`    held${m.held.by.length ? ` by ${m.held.by.join(', ')}` : ''}: markers ${m.held.markers.length ? m.held.markers.join(', ') : 'none'}; size ${m.held.size.join(' x ')} m`);
    for (const n of m.notes ?? []) lines.push(`    note ${n.code}: ${n.message}`);
  }
  for (const f of r.findings) lines.push(`${f.level.toUpperCase()} ${f.code} ${f.file}: ${f.message}`);
  // a --fail-on code read from clips the check could not sample was never looked for: it fails, as a recipe's step does
  const unmeasured = r.models.flatMap((m) => failOnUnmeasured(m.notes ?? [], failOn).map((u) => ({ file: m.file, ...u })));
  for (const u of unmeasured) lines.push(`UNMEASURED ${u.code} ${u.file}: --fail-on ${u.code} could not be measured: ${u.why}`);
  const failedOn = [...new Set([...r.findings.filter((f) => f.level === 'warning' && failOn.includes(f.code)).map((f) => f.code), ...unmeasured.map((u) => u.code)])];
  if (failedOn.length) lines.push(`fails on ${failedOn.join(', ')} (--fail-on)`);
  const exitCode = errors || failedOn.length || (ctx.flags.strict === true && warnings) ? 1 : 0;
  return { data: { ...r, errors, warnings, failOn, failedOn, unmeasured }, text: lines.join('\n'), exitCode };
}

async function optimize(ctx: ModelContext) {
  const startedAt = new Date();
  checkFlags(ctx.flags, ['out', 'max', 'normal-max', 'quality'], 'optimize', ['meshopt']);
  const [src, ...extra] = ctx.argv;
  if (!src || extra.length || typeof ctx.flags.out !== 'string') usage('usage: pixelriver model optimize <in.glb> --out <out.glb> [--max 2048] [--normal-max N] [--quality 90] [--meshopt]');
  const abs = path.resolve(ctx.cwd, src);
  const out = path.resolve(ctx.cwd, ctx.flags.out);
  if (!existsSync(abs)) usage(`${src} does not exist`);
  if (!/\.glb$/i.test(abs)) usage('pixelriver model optimize reads a .glb file');
  if (!/\.glb$/.test(out)) usage('name the output <something>.glb (lowercase .glb: glTF-Transform writes any other name as a .gltf with side files)');
  if (sameFile(abs, out)) usage('write the optimized model to a new file (--out), so the original stays as it was');
  const max = intFlag(ctx.flags, 'max', 256, 8192, 2048);
  const normalMax = intFlag(ctx.flags, 'normal-max', 256, 8192, max);
  const quality = intFlag(ctx.flags, 'quality', 50, 100, 90);
  const meshopt = ctx.flags.meshopt === true;
  const root = projectRoot(ctx.cwd);
  const lib = (ctx.deps?.resolveGltfTransform ?? resolveGltfTransform)(root);
  if (!lib) throw new CliError(GLTF_TRANSFORM_INSTALL_HINT, 1, { error: { code: 'gltf-transform-missing', fix: `${GLTF_TRANSFORM_INSTALL} (in the game folder)` } });
  if (lib.error) throw new CliError(`glTF-Transform was found but would not load (${lib.error})`, 1, { error: { code: 'gltf-transform-broken', fix: `reinstall it in the game folder: ${GLTF_TRANSFORM_INSTALL} (sharp needs its native binary for this platform)` } });
  mkdirSync(path.dirname(out), { recursive: true });
  let r;
  try {
    r = await optimizeModel({ src: abs, out, max, normalMax, quality, meshopt, lib });
  } catch (err) {
    throw new CliError(`model optimize: ${(err as Error).message}`, 1, { error: { code: 'optimize-failed' } }); // as Error: not checked; optimizeModel throws Error, its own and glTF-Transform's or sharp's
  }
  const processing = `pixelriver model optimize: maps capped at ${max} px (normal maps ${normalMax} px, lossless WebP), other maps WebP q${quality}; ${meshopt ? 'triangle count unchanged, vertex data Meshopt-quantized' : 'geometry unchanged'}`;
  // the receipt first (whether or not the input has a record), then the output's record naming it
  const receipt = commandReceipt(root, {
    type: 'model.optimize',
    options: { max, meshopt, normalMax, quality },
    asked: askedFrom(ctx.flags, { max: 'max', meshopt: 'meshopt', 'normal-max': 'normalMax', quality: 'quality' }),
    inputs: [{ name: 'model', file: abs }],
    outputs: [{ name: 'model', file: out }],
    details: { before: r.before, after: r.after, gltfTransform: lib.version, lossyNormalsIn: Boolean(r.lossyNormalsIn) },
    startedAt,
  });
  let record = null;
  let recordError = null;
  try {
    record = toPosix(path.relative(root, deriveAssetMeta(root, abs, out, { processing, receipt: receipt.linkFor(out) }).record));
  } catch (err) {
    recordError = (err as Error).message; // as Error: not checked; deriveAssetMeta throws CliError (an Error) and Node's own fs errors
  }
  const lines = [
    `${toPosix(path.relative(ctx.cwd, abs))}: ${mb(r.before.bytes)}, ${r.before.triangles} tris, ${mapsLine(r.before)}`,
    `${toPosix(path.relative(ctx.cwd, out))}: ${mb(r.after.bytes)}, ${r.after.triangles} tris, ${mapsLine(r.after)}`,
    `glTF-Transform ${lib.version} from ${toPosix(lib.from)}`,
    record ? `provenance: ${record}` : `provenance: NOT recorded (${recordError}); pixelriver model check cannot find its raw download until it has a record`,
    ...(receipt.run ? [`receipt: ${receipt.run}`] : []),
  ];
  if (receipt.note) lines.push(`note: ${receipt.note}`);
  if (r.after.bytes >= r.before.bytes) lines.push('note: the result is not smaller than the input: keep the original');
  if (r.lossyNormalsIn) lines.push('note: the input normal map was already lossy (JPEG or lossy WebP); lossless storage keeps it from getting worse but cannot repair it');
  if (meshopt) lines.push('Meshopt: give the game\'s GLTFLoader a decoder: loader.setMeshoptDecoder(MeshoptDecoder) from three/examples/jsm/libs/meshopt_decoder.module.js');
  const next = receipt.run ? outsideRunNext(root, [out]) : null;
  if (next) lines.push(next);
  return { data: { before: r.before, after: r.after, processing, record, recordError, receipt: receipt.run, notes: receipt.note ? [receipt.note] : [], from: lib.from, version: lib.version }, text: lines.join('\n') };
}

const MARK_USAGE = 'usage: pixelriver model mark <file.glb> [--grip x,y,z] [--muzzle x,y,z] [--from-estimate] [--scale <k>] [--height <m>] [--ground] [--out <file.glb>] [--force]';

/**
 * In a project, the marked file's provenance record made from the original's (deriveAssetMeta: derivedFrom with the
 * step), then the asset pages' record blocks refreshed. Never fails the mark: a missing source record or a file
 * outside the project becomes a note naming the fix.
 */
async function recordMark(root: string, from: string, to: string, processing: string, receipt: ReceiptLink | null) {
  const rel = (f: string) => toPosix(path.relative(root, f));
  let r;
  try {
    r = deriveAssetMeta(root, from, to, { processing, receipt });
  } catch (err) {
    if (field(field(field(err, 'details'), 'error'), 'code') === 'provenance-missing') {
      return { record: null, pages: [], note: `the original has no provenance record, so ${rel(to)} got none: record where it came from (pixelriver provenance add ${rel(to)} --source <capability> --how "<how it was made>")` };
    }
    return { record: null, pages: [], note: `no provenance record written: ${String(errorMessage(err) ?? err).split('\n')[0]}` };
  }
  const { refreshAssetBlocks } = await import('../wiki-records.mts');
  const pages = await refreshAssetBlocks(root);
  return { record: rel(r.record), pages, note: null };
}

async function mark(ctx: CommandContext) {
  const startedAt = new Date();
  checkFlags(ctx.flags, ['grip', 'muzzle', 'scale', 'height', 'out'], 'mark', ['from-estimate', 'force', 'ground']);
  const [src, ...extra] = ctx.argv;
  if (!src || extra.length) usage(MARK_USAGE);
  const point = (k: string) => {
    if (ctx.flags[k] === undefined) return null;
    const p = parsePoint(ctx.flags[k]);
    if (!p) usage(`--${k} is a point in the file's own units: x,y,z (e.g. --${k} 0.001,-0.239,0.333, as pixelriver model check prints it)`);
    return p;
  };
  const grip = point('grip');
  const muzzle = point('muzzle');
  let scale = null;
  if (ctx.flags.scale !== undefined) {
    const s = Number(String(ctx.flags.scale).trim().replace(/x$/i, ''));
    if (!(Number.isFinite(s) && s >= 0.001 && s <= 1000) || s === 1) usage('--scale is the factor to draw it at, from 0.001 to 1000 and not 1 ("about 0.26x" in pixelriver model check is --scale 0.26)');
    scale = s;
  }
  const height = ctx.flags.height !== undefined ? metres(ctx.flags.height, 'the standing height to scale it to') : null;
  const ground = ctx.flags.ground === true;
  if (scale !== null && height !== null) usage('--scale and --height both set its size: give one (--height scales it to a standing height in metres, --scale by a factor)');
  const fromEstimate = ctx.flags['from-estimate'] === true;
  const force = ctx.flags.force === true;
  if (!grip && !muzzle && !fromEstimate && scale === null && height === null && !ground) usage(`${MARK_USAGE}: say what to write (--from-estimate takes the grip and muzzle pixelriver model check estimates, --scale the factor it prints, --height and --ground fit it to a standing height and the ground)`);
  const root = projectRoot(ctx.cwd);
  const abs = path.resolve(ctx.cwd, src);
  if (!existsSync(abs)) usage(`${src} does not exist`);
  if (!/\.glb$/i.test(abs)) usage('pixelriver model mark writes a .glb (a .gltf with side files: add the empties in Blender)');
  const out = typeof ctx.flags.out === 'string' ? path.resolve(ctx.cwd, ctx.flags.out) : null;
  let rel = null;
  if (out) {
    if (!/\.glb$/i.test(out)) usage('--out names a .glb file');
    if (sameFile(abs, out)) usage('--out names the input: leave --out off to write it in place (the original is kept in .pixelriver/retired/)');
    if (existsSync(out) && !force) usage(`${ctx.flags.out} exists: name a new file, or add --force to replace it`);
  } else {
    try {
      rel = assetRelPath(root, abs);
    } catch {
      usage(`${src} is outside the project, so it is not written in place (the original is kept in the project's .pixelriver/retired/): write a copy with --out <file.glb>`);
    }
  }
  // the original's bytes: marked here, and hashed for the receipt before anything is written over them
  const original = readFileSync(abs);
  const r = markGlb(original, { name: path.basename(abs), grip, muzzle, fromEstimate, force, scale, height, ground });
  const shown = (f: string) => toPosix(path.relative(ctx.cwd, f)) || toPosix(f);
  const inRoot = (f: string) => toPosix(path.relative(root, f));
  const kept = r.kept.map((k) => `kept: its ${k.kind} marker "${k.node}" at ${fmtPoint(k.at)} (--force places it again)`);
  // the grip against the handle its shape has, as model check warns of it
  const skipped = [...r.skipped.map((s) => `no ${s.kind} marker: ${s.why}`), ...r.held.map((f) => `warning ${f.code}: ${f.message}`)];
  const base = { file: inRoot(abs), written: r.written, kept: r.kept, skipped: r.skipped, held: r.held, scale: r.scale, length: r.length, lengthAfter: r.lengthAfter, fit: r.fit };
  if (!r.bytes) {
    const why = grip || muzzle || fromEstimate ? 'it has every marker asked for' : 'it stands at that height and on the ground already';
    return { data: { ...base, out: null, backup: null, bytes: r.size, record: null, pages: [], receipt: null, notes: [] }, text: [`${shown(abs)}: nothing written: ${why}`, ...kept, ...skipped].join('\n') };
  }
  // a clips file beside the model (model pack wrote it) holds speeds at the model's size: written again beside the output,
  // its height and speeds times the factor (read and checked now, written with the model)
  const clipsWritten = clipsAtScale(abs, out ?? abs, r.scale, force);
  // write: a new file, or in place with the original moved (with its provenance record) into .pixelriver/retired/
  let backup = null;
  let moveNotes: string[] = [];
  if (out) {
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, r.bytes);
  } else {
    ensureScratch(root);
    const stamp = isoDateTime(new Date()).replace(/:/g, '-');
    let dir = path.join(root, '.pixelriver', 'retired', stamp);
    for (let n = 2; existsSync(dir); n++) dir = path.join(root, '.pixelriver', 'retired', `${stamp}-${n}`);
    backup = path.join(dir, ...rel!.split('/')); // rel!: set whenever out is null (the assetRelPath try above, whose catch ends in usage(), which throws)
    try {
      moveNotes = moveAssetMeta(root, abs, backup).warnings;
    } catch (err) {
      if (err instanceof CliError) throw err;
      throw new CliError(`could not move ${rel} into .pixelriver/retired/ to keep the original (${(err as Error).message}); nothing written`, 1, { error: { code: 'mark-write-failed', fix: 'close any program holding the file (a viewer, an exporter), then run it again, or write a copy with --out' } }); // as Error: not checked; moveAssetMeta's own throws are CliError (rethrown above), the rest Node's fs errors
    }
    try {
      writeFileSync(abs, r.bytes);
    } catch (err) {
      let restored = false;
      try {
        rmSync(abs, { force: true });
        moveAssetMeta(root, backup, abs);
        restored = true;
      } catch {
        restored = false;
      }
      throw new CliError(`could not write ${rel} (${errorMessage(err)}); ${restored ? 'the original is back in place' : `the original is in ${inRoot(backup)}`}`, 1, { error: { code: 'mark-write-failed', fix: 'check the folder is writable, then run it again' } });
    }
  }
  const target = out ?? abs;
  if (clipsWritten) {
    // in place, the old clips file goes beside the retired original
    if (backup && clipsWritten.file === clipsWritten.from) writeFileSync(backup.replace(/\.glb$/i, '.clips.json'), readFileSync(clipsWritten.from));
    writeFileSync(clipsWritten.file, clipsWritten.text);
  }
  const fitText = r.fit ? `${r.scale !== null ? `scaled ${r.scale}x` : ''}${r.scale !== null && r.fit.lift ? ' and ' : ''}${r.fit.lift ? `${r.fit.lift > 0 ? 'lifted' : 'lowered'} ${Math.abs(r.fit.lift)} m` : ''} by a root node: ${r.fit.heightAfter} m tall (was ${r.fit.height}), its lowest point at ${r.fit.lowestAfter} m (was ${r.fit.lowest})` : null;
  const step = [
    ...r.written.map((w) => `${w.kind} marker ${w.moved ? 'moved to' : 'at'} ${fmtPoint(w.at)}${w.from === 'estimate' ? ' (estimated from its shape)' : ''}`),
    ...(fitText ? [fitText] : r.scale !== null ? [`scaled ${r.scale}x by a root node`] : []),
  ].join(', ');
  // the receipt first (whether or not the original has a record): in place, its input is the original as it was (hashed
  // before the write) at the asset's own path, and the retired copy is named in details; each point as written, in the
  // grammar --grip and --muzzle take
  const pointOf = (kind: string) => {
    const w = r.written.find((x) => x.kind === kind);
    return w ? w.at.join(',') : null;
  };
  // In place, the moves log took the original to .pixelriver/retired/ above, before this receipt, whose time is taken
  // now: the Library files a receipt made at the same instant as a move away from its path under the path's new
  // occupant, so the marked file keeps it. The output is the bytes written here, so a file another command wrote
  // meanwhile is never receipted as this one's.
  const receipt = commandReceipt(root, {
    type: 'model.mark',
    // the options as given (a factor --height asked is a detail: --scale and --height are never given together);
    // --from-estimate as what it asked of the estimate: the grip alone where the file's name left the muzzle out
    options: { grip: pointOf('grip'), muzzle: pointOf('muzzle'), estimate: fromEstimate ? (r.skipped.some((s) => s.kind === 'muzzle') ? 'grip' : 'grip-muzzle') : null, scale, height, ground },
    asked: askedFrom(ctx.flags, { grip: 'grip', muzzle: 'muzzle', 'from-estimate': 'estimate', scale: 'scale', height: 'height', ground: 'ground' }),
    inputs: [out ? { name: 'model', file: abs } : { name: 'model', file: abs, hash: hashBytes(original, abs), bytes: original.length }],
    outputs: [{ name: 'model', file: target, hash: hashBytes(r.bytes, target), bytes: r.bytes.length }],
    details: {
      estimated: r.written.filter((w) => w.from === 'estimate').map((w) => w.kind), moved: r.written.filter((w) => w.moved).map((w) => w.kind),
      kept: r.kept, skipped: r.skipped, fromEstimate, force, retired: backup ? inRoot(backup) : null, parent: r.parent, bytes: r.size, length: r.length, lengthAfter: r.lengthAfter,
      factor: r.scale, fit: r.fit, clipsFile: clipsWritten?.file ?? null,
    },
    startedAt,
  });
  const rec = await recordMark(root, out ? abs : backup!, target, `pixelriver model mark: ${step}; JSON chunk only, binary chunk unchanged`, receipt.linkFor(target)); // backup!: set whenever out is null (the else branch of if (out) above)
  const lines = [];
  if (r.written.length) {
    const allEst = r.written.every((w) => w.from === 'estimate');
    lines.push(`${shown(target)}: ${r.written.map((w) => `${w.kind} ${w.moved ? 'moved to' : 'at'} ${fmtPoint(w.at)}${w.up ? ` with +Y up the handle along ${fmtPoint(w.up)}` : ''}${!allEst && w.from === 'estimate' ? ' (estimated from its shape)' : ''}`).join(', ')}${allEst ? ', estimated from its shape' : ''}, in the file's units${r.scale !== null ? ' before the scale' : ''}${r.written.some((w) => !w.moved) ? `, under ${r.parent}` : ''}`);
  }
  if (r.fit) {
    lines.push(`${r.written.length ? '' : `${shown(target)}: `}${fitText} (a new root node "real-size", above ${r.skinned ? 'the armature: the skin and the markers follow it' : 'its roots: the markers follow it'}). If the game fits it at load, drop that: it would fit twice`);
  } else if (r.scale !== null) {
    lines.push(`${r.written.length ? '' : `${shown(target)}: `}scaled ${r.scale}x by a new root node "real-size" (the markers scale with it)${r.length !== null ? `: it is now ${r.lengthAfter} m long (was ${r.length})` : ''}. If the game scales it at load, drop that: it would shrink twice`);
  }
  lines.push(...kept, ...skipped);
  if (clipsWritten) lines.push(`${shown(clipsWritten.file)}: written again at this size (height and speeds times ${clipsWritten.k})${clipsWritten.states ? `; ${shown(clipsWritten.states)} still holds the old band speeds: draft it again with pixelriver model states` : ''}`);
  lines.push(out
    ? `wrote ${shown(out)} (${r.size.after} bytes; ${shown(abs)} unchanged): the JSON chunk only, the binary chunk byte-identical`
    : `written in place (${r.size.before} -> ${r.size.after} bytes): the JSON chunk only, the binary chunk byte-identical; the original: ${inRoot(backup!)}`); // backup!: set whenever out is null (the else branch of if (out) above)
  lines.push(rec.record ? `provenance: ${rec.record} (made from ${out ? inRoot(abs) : 'the original'}, with this step)` : `provenance: ${rec.note}`);
  if (receipt.run) lines.push(`receipt: ${receipt.run}`);
  if (receipt.note) lines.push(`note: ${receipt.note}`);
  for (const n of moveNotes) lines.push(`note: ${n}`);
  if (rec.pages.length) lines.push(`asset page${rec.pages.length === 1 ? '' : 's'} updated from the records: ${rec.pages.join(', ')}`);
  // model check on the held file alone reads its holder's Holds line from the asset pages, so the held checks run
  if (r.fit) lines.push(`next: pixelriver model check ${shown(target)} --height ${height ?? r.fit.heightAfter} (height-off and not-grounded measure it)`);
  const clears = [r.written.length ? 'held-markers-missing' : null, r.scale !== null && !r.fit ? 'held-scale-off' : null].filter(Boolean);
  if (clears.length) lines.push(`next: pixelriver model check ${shown(target)} (${clears.join(' and ')} ${clears.length > 1 ? 'clear' : 'clears'})${r.written.length ? '; in the game three-hold attachHeld() finds the markers with no addMarkers() call, and pixelriver hold check measures the hold' : ''}`);
  return {
    data: { ...base, out: out ? inRoot(out) : null, backup: backup ? inRoot(backup) : null, parent: r.parent, bytes: r.size, binary: 'unchanged', record: rec.record, pages: rec.pages, receipt: receipt.run, notes: [...(rec.note ? [rec.note] : []), ...(receipt.note ? [receipt.note] : []), ...moveNotes] },
    text: lines.join('\n'),
  };
}

/**
 * The clips file beside a model that is scaled by `k`, to be written again beside the output (in place: over itself)
 * with its height and speeds times k: the file and its text, read and checked before anything is written; null when
 * there is none, or nothing to scale. `states`: a states file beside the output, whose band speeds go stale. An
 * existing clips file beside another output is kept unless --force.
 */
function clipsAtScale(abs: string, target: string, k: number | null, force: boolean): { file: string; from: string; k: number; text: string; states: string | null } | null {
  const from = abs.replace(/\.glb$/i, '.clips.json');
  if (k === null || k === 1 || !existsSync(from)) return null;
  const to = target.replace(/\.glb$/i, '.clips.json');
  let read: ReturnType<typeof readClipsData>;
  try {
    read = readClipsData(JSON.parse(readFileSync(from, 'utf8')));
  } catch (err) {
    read = { problem: `it is not JSON (${errorMessage(err)})` };
  }
  if ('problem' in read) throw refuse(`${path.basename(from)} beside it could not be read (${read.problem}), so its speeds cannot follow the new size; nothing written`, 'mark-clips-invalid', 'remove it or pack the model again (pixelriver model pack), then mark it');
  if (to !== from && existsSync(to) && !force) throw refuse(`${path.basename(to)} exists beside the output`, 'mark-clips-invalid', 'name another output, or add --force to replace it');
  const states = target.replace(/\.glb$/i, '.anim.json');
  return { file: to, from, k, text: `${JSON.stringify(scaledClips(read.data, path.basename(target), k), null, 2)}\n`, states: existsSync(states) ? states : null };
}

const PACK_USAGE = 'usage: pixelriver model pack <a.glb> [<b.glb>…] --out <c.glb> --names <name|-,…> [--in-place] [--height <m>] [--ground]';
const refuse = (message: string, code: string, fix: string) => new CliError(message, 1, { error: { code, fix } });

/** A new output file: refused (`code`) when it names an input or a file that exists. */
function newOutput(out: string, inputs: readonly string[], code: string, shown: string) {
  if (inputs.some((f) => sameFile(f, out))) throw refuse(`${shown} is one of the inputs`, code, 'write the result to a new file, so the inputs stay as they were');
  if (existsSync(out)) throw refuse(`${shown} exists`, code, 'name a new file (a recipe step writes each take to its own)');
}

async function pack(ctx: CommandContext) {
  const startedAt = new Date();
  checkFlags(ctx.flags, ['out', 'names', 'height'], 'pack', ['in-place', 'ground']);
  if (!ctx.argv.length || typeof ctx.flags.out !== 'string' || typeof ctx.flags.names !== 'string') usage(PACK_USAGE);
  const files = ctx.argv.map((f) => path.resolve(ctx.cwd, f));
  for (const [i, f] of files.entries()) {
    if (!existsSync(f)) usage(`${ctx.argv[i]} does not exist`);
    if (!/\.glb$/i.test(f)) throw refuse(`${ctx.argv[i]} is not a .glb`, 'pack-unreadable', 'convert it to a binary glTF (.glb) first');
  }
  const out = path.resolve(ctx.cwd, ctx.flags.out);
  const shown = (f: string) => toPosix(path.relative(ctx.cwd, f)) || toPosix(f);
  if (!/\.glb$/.test(out)) throw refuse(`--out ${ctx.flags.out} is not a lowercase .glb`, 'pack-out-invalid', 'name the packed model <something>.glb');
  const clipsFile = out.replace(/\.glb$/, '.clips.json');
  newOutput(out, files, 'pack-out-invalid', shown(out));
  newOutput(clipsFile, files, 'pack-out-invalid', shown(clipsFile));
  const names = String(ctx.flags.names).split(',').map((n) => n.trim());
  const inPlace = ctx.flags['in-place'] === true;
  const height = ctx.flags.height !== undefined ? metres(ctx.flags.height, 'the standing height to fit the packed model to') : null;
  const ground = ctx.flags.ground === true;
  const root = projectRoot(ctx.cwd);
  const r = packGlb(files.map((f) => ({ file: shown(f), bytes: readFileSync(f) })), { names, inPlace, fit: height !== null || ground ? { height, ground } : null });
  const clipsBytes = Buffer.from(`${JSON.stringify(clipsData(path.basename(out), r.height, r.clips), null, 2)}\n`);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, r.bytes);
  writeFileSync(clipsFile, clipsBytes);
  const receipt = commandReceipt(root, {
    type: 'model.pack',
    options: { names, inPlace, height, ground },
    asked: askedFrom(ctx.flags, { names: 'names', 'in-place': 'inPlace', height: 'height', ground: 'ground' }),
    inputs: files.map((file) => ({ name: 'models', file })),
    outputs: [{ name: 'model', file: out, hash: hashBytes(r.bytes, out), bytes: r.bytes.length }, { name: 'clips', file: clipsFile, hash: hashBytes(clipsBytes, clipsFile), bytes: clipsBytes.length }],
    details: { clips: r.clips, left: r.left, height: r.height },
    startedAt,
  });
  const fitted = height !== null || ground ? `, fitted${height !== null ? ` to ${height} m` : ''}${ground ? ' on the ground' : ''}` : '';
  const rec = await recordMark(root, files[0], out, `pixelriver model pack: ${r.clips.length} clips${files.length > 1 ? ` from ${files.length} files` : ''} named ${r.clips.map((c) => c.name).join(', ')}${r.clips.some((c) => c.inPlace) ? ', the travel of each clip that loops taken out after its speed was measured' : ''}${fitted}`, receipt.linkFor(out));
  // how a clip moves: travelled, taken out, kept because it does not loop, or in place; its speed and how it was measured
  const travel = (c: (typeof r.clips)[number]) => (!c.travelled ? 'in place' : c.inPlace ? 'travelled, taken out' : inPlace && !c.loops ? 'keeps its travel: it does not loop' : 'travelled');
  const speedText = (c: (typeof r.clips)[number]) => (c.speed === null ? `no speed: it does not move along the ground${c.travelled ? `; ${travel(c)}` : ''}` : `${c.speed.toFixed(2)} m/s, ${travel(c)}, ${c.measuredBy === 'root' ? 'measured by the root' : 'by the feet'}`);
  const lines = [
    ...r.clips.map((c) => `${c.name}: ${c.seconds} s, ${speedText(c)}${c.loops || (c.travelled && inPlace) ? '' : ', does not loop'} (${c.from.file} "${c.from.clip}")`),
    ...(r.left.length ? [`left out: ${r.left.map((c) => `${c.file} "${c.clip}"`).join(', ')}`] : []),
    `wrote ${shown(out)} (${countOf(r.clips.length, 'clip')}${r.height !== null ? `, ${r.height} m tall` : ''}${fitted}) and ${shown(clipsFile)}`,
    rec.record ? `provenance: ${rec.record}` : `provenance: ${rec.note}`,
    ...(receipt.run ? [`receipt: ${receipt.run}`] : []),
    ...(receipt.note ? [`note: ${receipt.note}`] : []),
    `next: pixelriver model states ${shown(out)} --clips ${shown(clipsFile)} --out ${shown(out.replace(/\.glb$/, '.anim.json'))}`,
  ];
  return { data: { out: toPosix(path.relative(root, out)), clipsFile: toPosix(path.relative(root, clipsFile)), clips: r.clips, left: r.left, height: r.height, record: rec.record, receipt: receipt.run, notes: [...(rec.note ? [rec.note] : []), ...(receipt.note ? [receipt.note] : [])] }, text: lines.join('\n') };
}

const STATES_USAGE = 'usage: pixelriver model states <packed.glb> --clips <clips.json> --out <base>.anim.json';

async function states(ctx: CommandContext) {
  const startedAt = new Date();
  checkFlags(ctx.flags, ['clips', 'out'], 'states');
  const [src, ...extra] = ctx.argv;
  if (!src || extra.length || typeof ctx.flags.clips !== 'string' || typeof ctx.flags.out !== 'string') usage(STATES_USAGE);
  const shown = (f: string) => toPosix(path.relative(ctx.cwd, f)) || toPosix(f);
  const abs = path.resolve(ctx.cwd, src);
  const clipsFile = path.resolve(ctx.cwd, ctx.flags.clips);
  const out = path.resolve(ctx.cwd, ctx.flags.out);
  if (!existsSync(abs)) usage(`${src} does not exist`);
  if (!existsSync(clipsFile)) usage(`${ctx.flags.clips} does not exist`);
  if (!/\.anim\.json$/.test(out)) throw refuse(`--out ${ctx.flags.out} is not a <base>.anim.json`, 'states-out-invalid', `name it after the model: ${shown(abs.replace(/\.glb$/i, '.anim.json'))} (the kit and model check find it beside the model)`);
  newOutput(out, [abs, clipsFile], 'states-out-invalid', shown(out));
  const root = projectRoot(ctx.cwd);
  let modelClips: string[];
  try {
    const { gltf, bin } = parseGlb(readFileSync(abs));
    modelClips = rigOf(gltf, bin).animations.map((a) => a.name);
  } catch (err) {
    throw refuse(`${src} could not be read as a .glb (${errorMessage(err)})`, 'states-model-unreadable', 'name the packed model pixelriver model pack wrote');
  }
  let read: ReturnType<typeof readClipsData>;
  try {
    read = readClipsData(JSON.parse(readFileSync(clipsFile, 'utf8')));
  } catch (err) {
    read = { problem: `it is not JSON (${errorMessage(err)})` };
  }
  if ('problem' in read) throw refuse(`${ctx.flags.clips} could not be read: ${read.problem}`, 'states-clips-invalid', 'name the clips file pixelriver model pack wrote beside the model');
  if (read.data.model !== path.basename(abs)) throw refuse(`${ctx.flags.clips} is the clips file of ${read.data.model}, not of ${path.basename(abs)}`, 'states-clips-invalid', `name the clips file beside the model (${shown(abs.replace(/\.glb$/i, '.clips.json'))})`);
  const bad = read.data.clips.filter((c) => !CLIP_NAME.test(c.name)).map((c) => c.name);
  if (bad.length) throw refuse(`${bad.map((n) => `"${n}"`).join(', ')} ${bad.length === 1 ? 'is no role name' : 'are no role names'}: the states are drafted from clips named by role`, 'states-clips-invalid', 'pack the clips with role names: pixelriver model pack … --names idle,walk,run,attack,hit,die');
  const draft = draftStates(read.data, modelClips);
  const bytes = Buffer.from(`${JSON.stringify(draft.states, null, 2)}\n`);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, bytes);
  const receipt = commandReceipt(root, {
    type: 'model.states',
    options: {},
    inputs: [{ name: 'model', file: abs }, { name: 'clips', file: clipsFile }],
    outputs: [{ name: 'states', file: out, hash: hashBytes(bytes, out), bytes: bytes.length }],
    details: { default: draft.states.default, states: Object.keys(draft.states.states), triggers: draft.states.transitions.map((t) => t.on) },
    startedAt,
  });
  const rec = await recordMark(root, abs, out, `pixelriver model states: animation states drafted from the clips' roles and measured speeds (${shown(clipsFile)})`, receipt.linkFor(out));
  const lines = [
    ...draft.lines,
    ...draft.notes.map((n) => `note: ${n}`),
    `wrote ${shown(out)}`,
    rec.record ? `provenance: ${rec.record}` : `provenance: ${rec.note}`,
    ...(receipt.run ? [`receipt: ${receipt.run}`] : []),
    ...(receipt.note ? [`note: ${receipt.note}`] : []),
    `next: pixelriver model check ${shown(abs)} --states ${shown(out)}`,
  ];
  return { data: { out: toPosix(path.relative(root, out)), states: draft.states, notes: draft.notes, record: rec.record, receipt: receipt.run }, text: lines.join('\n') };
}

const SHOT_USAGE = 'usage: pixelriver model shot <file.glb> --out <picture.png> [--size 1600x640] [--clip <name> [--at <seconds>]]';

async function shot(ctx: ModelContext) {
  checkFlags(ctx.flags, ['out', 'size', 'clip', 'at'], 'shot');
  const [src, ...extra] = ctx.argv;
  if (!src || extra.length || typeof ctx.flags.out !== 'string') usage(SHOT_USAGE);
  const { parseShotSize, shootModel, formatShot } = await import('../model-stage.mts');
  let size;
  if (typeof ctx.flags.size === 'string') {
    const parsed = parseShotSize(ctx.flags.size);
    if ('problem' in parsed) usage(parsed.problem);
    size = parsed;
  }
  const clip = typeof ctx.flags.clip === 'string' ? ctx.flags.clip : null;
  let at = null;
  if (ctx.flags.at !== undefined) {
    if (clip === null) usage('--at is a time on a clip: give --clip <name> with it (without --clip the model is shown in its rest pose)');
    if (!/^\d+(\.\d+)?$/.test(String(ctx.flags.at).trim())) usage('--at is the time on the clip in seconds, 0 or more (e.g. 0.5)');
    at = Number(ctx.flags.at);
  }
  const r = await shootModel({
    file: path.resolve(ctx.cwd, src),
    out: path.resolve(ctx.cwd, ctx.flags.out),
    cwd: ctx.cwd,
    project: nearestProjectRoot(ctx.cwd),
    ...(size ? { size } : {}),
    clip,
    at,
    asked: askedFrom(ctx.flags, { size: 'size', clip: 'clip', at: 'at' }),
  });
  return { data: r, text: formatShot(r) };
}

const SUBCOMMANDS: Readonly<Record<string, (ctx: ModelContext) => Promise<CommandResult>>> = { check, optimize, mark, pack, states, shot };

/** @param ctx */
export async function run(ctx: CommandContext & { deps?: Record<string, any> }) {
  const [sub, ...rest] = ctx.argv;
  const fn = Object.hasOwn(SUBCOMMANDS, sub ?? '') ? SUBCOMMANDS[sub] : null;
  if (!fn) usage(`Unknown or missing model subcommand "${String(sub ?? '').slice(0, 40)}" (expected: ${Object.keys(SUBCOMMANDS).join(', ')})`);
  return fn({ ...ctx, argv: rest });
}
