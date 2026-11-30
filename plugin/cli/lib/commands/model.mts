// `pixelriver model check [<file.glb|folder>…] [--strict] [--height <m>] [--style <words>] [--heads <n-m>] [--clips <list>] [--holds <what>] [--speeds <clip m/s,...> or "<file>.glb: <clip m/s>,...; <file>.glb: ..."]` and `pixelriver model optimize <in.glb> --out <out.glb> [--max 2048]
// [--normal-max N] [--quality 90] [--meshopt]`: keep generated 3D models at the quality the provider made them
// (pixelriver-services references/3d-models.md). `pixelriver model mark <file.glb> [--grip x,y,z] [--muzzle x,y,z]
// [--from-estimate] [--scale <k>] [--out <file.glb>] [--force]` writes a held model's grip and muzzle markers (and a
// real-size scale) into its JSON chunk (glb-mark.mts), keeping the original in .pixelriver/retired/ and recording the step
// with provenance derive.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CliError, count as countOf, usage } from '../output.mts';
import { PROJECT_FILE, findProjectRoot, readProject } from '../project.mts';
import { toPosix } from '../paths.mts';
import { isoDateTime } from '../dates.mts';
import { GLTF_TRANSFORM_INSTALL, GLTF_TRANSFORM_INSTALL_HINT, checkModels, mapsLine, optimizeModel, parseHeads, resolveGltfTransform, speedGroups } from '../model.mts';
import { sameFile } from '../same-file.mts';
import { assetRelPath, deriveAssetMeta, moveAssetMeta } from '../services/provenance.mts';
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

/** The expectations given as flags (they win over the wiki's Model height, Proportions and Clips lines). */
function expectFlags(flags: CommandContext['flags']) {
  const out: Expect = {};
  if (flags.height !== undefined) {
    const m = /^(\d+(?:\.\d+)?)\s*(cm|m)?$/i.exec(String(flags.height).trim());
    const n = m ? Number(m[1]) / (m[2]?.toLowerCase() === 'cm' ? 100 : 1) : NaN;
    if (!(n > 0 && n < 1000)) usage('--height is the expected rest-pose height in metres (e.g. 1.6, 1.6m or 160cm)');
    out.height = n;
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

async function check(ctx: CommandContext) {
  checkFlags(ctx.flags, ['height', 'style', 'heads', 'clips', 'holds', 'speeds'], 'check', ['strict']);
  const expect = expectFlags(ctx.flags);
  const root = projectRoot(ctx.cwd);
  const files = ctx.argv.map((f) => path.resolve(ctx.cwd, f));
  for (const f of files) if (!existsSync(f)) usage(`${f} does not exist`);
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
    const rig = m.rig?.skins ? `, rig: ${countOf(m.rig.skins, 'skin')}, ${m.rig.joints} joints, ${m.rig.clips.length ? `clips ${m.rig.clips.slice(0, 6).join(', ')}` : 'no clips'}, ${m.rig.height} m tall (raw geometry ${m.rig.rawHeight})${m.rig.hands?.length ? `, hands: ${m.rig.hands.map((h) => `${h.joint} ${h.fingerJoints ? `${h.fingerJoints} finger joints` : 'no finger bones'}`).join(', ')}` : ''}` : '';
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
  const exitCode = errors || (ctx.flags.strict === true && warnings) ? 1 : 0;
  return { data: { ...r, errors, warnings }, text: lines.join('\n'), exitCode };
}

async function optimize(ctx: ModelContext) {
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
  let record = null;
  let recordError = null;
  try {
    record = toPosix(path.relative(root, deriveAssetMeta(root, abs, out, { processing }).record));
  } catch (err) {
    recordError = (err as Error).message; // as Error: not checked; deriveAssetMeta throws CliError (an Error) and Node's own fs errors
  }
  const lines = [
    `${toPosix(path.relative(ctx.cwd, abs))}: ${mb(r.before.bytes)}, ${r.before.triangles} tris, ${mapsLine(r.before)}`,
    `${toPosix(path.relative(ctx.cwd, out))}: ${mb(r.after.bytes)}, ${r.after.triangles} tris, ${mapsLine(r.after)}`,
    `glTF-Transform ${lib.version} from ${toPosix(lib.from)}`,
    record ? `provenance: ${record}` : `provenance: NOT recorded (${recordError}); pixelriver model check cannot find its raw download until it has a record`,
  ];
  if (r.after.bytes >= r.before.bytes) lines.push('note: the result is not smaller than the input: keep the original');
  if (r.lossyNormalsIn) lines.push('note: the input normal map was already lossy (JPEG or lossy WebP); lossless storage keeps it from getting worse but cannot repair it');
  if (meshopt) lines.push('Meshopt: give the game\'s GLTFLoader a decoder: loader.setMeshoptDecoder(MeshoptDecoder) from three/examples/jsm/libs/meshopt_decoder.module.js');
  return { data: { before: r.before, after: r.after, processing, record, recordError, from: lib.from, version: lib.version }, text: lines.join('\n') };
}

const MARK_USAGE = 'usage: pixelriver model mark <file.glb> [--grip x,y,z] [--muzzle x,y,z] [--from-estimate] [--scale <k>] [--out <file.glb>] [--force]';

/**
 * In a project, the marked file's provenance record made from the original's (deriveAssetMeta: derivedFrom with the
 * step), then the asset pages' record blocks refreshed. Never fails the mark: a missing source record or a file
 * outside the project becomes a note naming the fix.
 */
async function recordMark(root: string, from: string, to: string, processing: string) {
  const rel = (f: string) => toPosix(path.relative(root, f));
  let r;
  try {
    r = deriveAssetMeta(root, from, to, { processing });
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
  checkFlags(ctx.flags, ['grip', 'muzzle', 'scale', 'out'], 'mark', ['from-estimate', 'force']);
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
  const fromEstimate = ctx.flags['from-estimate'] === true;
  const force = ctx.flags.force === true;
  if (!grip && !muzzle && !fromEstimate && scale === null) usage(`${MARK_USAGE}: say what to write (--from-estimate takes the grip and muzzle pixelriver model check estimates, --scale the factor it prints)`);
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
  const r = markGlb(readFileSync(abs), { name: path.basename(abs), grip, muzzle, fromEstimate, force, scale });
  const shown = (f: string) => toPosix(path.relative(ctx.cwd, f)) || toPosix(f);
  const inRoot = (f: string) => toPosix(path.relative(root, f));
  const kept = r.kept.map((k) => `kept: its ${k.kind} marker "${k.node}" at ${fmtPoint(k.at)} (--force places it again)`);
  const skipped = r.skipped.map((s) => `no ${s.kind} marker: ${s.why}`);
  const base = { file: inRoot(abs), written: r.written, kept: r.kept, skipped: r.skipped, scale: r.scale, length: r.length, lengthAfter: r.lengthAfter };
  if (!r.bytes) {
    return { data: { ...base, out: null, backup: null, bytes: r.size, record: null, pages: [], notes: [] }, text: [`${shown(abs)}: nothing written: it has every marker asked for`, ...kept, ...skipped].join('\n') };
  }
  // write: a new file, or in place with the original moved (with its provenance record) into .pixelriver/retired/
  let backup = null;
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
      moveAssetMeta(root, abs, backup);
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
  const step = [
    ...r.written.map((w) => `${w.kind} marker ${w.moved ? 'moved to' : 'at'} ${fmtPoint(w.at)}${w.from === 'estimate' ? ' (estimated from its shape)' : ''}`),
    ...(r.scale !== null ? [`scaled ${r.scale}x by a root node`] : []),
  ].join(', ');
  const rec = await recordMark(root, out ? abs : backup!, target, `pixelriver model mark: ${step}; JSON chunk only, binary chunk unchanged`); // backup!: set whenever out is null (the else branch of if (out) above)
  const lines = [];
  if (r.written.length) {
    const allEst = r.written.every((w) => w.from === 'estimate');
    lines.push(`${shown(target)}: ${r.written.map((w) => `${w.kind} ${w.moved ? 'moved to' : 'at'} ${fmtPoint(w.at)}${w.up ? ` with +Y up the handle along ${fmtPoint(w.up)}` : ''}${!allEst && w.from === 'estimate' ? ' (estimated from its shape)' : ''}`).join(', ')}${allEst ? ', estimated from its shape' : ''}, in the file's units${r.scale !== null ? ' before the scale' : ''}${r.written.some((w) => !w.moved) ? `, under ${r.parent}` : ''}`);
  }
  if (r.scale !== null) {
    lines.push(`${r.written.length ? '' : `${shown(target)}: `}scaled ${r.scale}x by a new root node "real-size" (the markers scale with it)${r.length !== null ? `: it is now ${r.lengthAfter} m long (was ${r.length})` : ''}. If the game scales it at load, drop that: it would shrink twice`);
  }
  lines.push(...kept, ...skipped);
  lines.push(out
    ? `wrote ${shown(out)} (${r.size.after} bytes; ${shown(abs)} unchanged): the JSON chunk only, the binary chunk byte-identical`
    : `written in place (${r.size.before} -> ${r.size.after} bytes): the JSON chunk only, the binary chunk byte-identical; the original: ${inRoot(backup!)}`); // backup!: set whenever out is null (the else branch of if (out) above)
  lines.push(rec.record ? `provenance: ${rec.record} (made from ${out ? inRoot(abs) : 'the original'}, with this step)` : `provenance: ${rec.note}`);
  if (rec.pages.length) lines.push(`asset page${rec.pages.length === 1 ? '' : 's'} updated from the records: ${rec.pages.join(', ')}`);
  // model check on the held file alone reads its holder's Holds line from the asset pages, so the held checks run
  const clears = [r.written.length ? 'held-markers-missing' : null, r.scale !== null ? 'held-scale-off' : null].filter(Boolean);
  if (clears.length) lines.push(`next: pixelriver model check ${shown(target)} (${clears.join(' and ')} ${clears.length > 1 ? 'clear' : 'clears'})${r.written.length ? '; in the game three-hold attachHeld() finds the markers with no addMarkers() call, and pixelriver hold check measures the hold' : ''}`);
  return {
    data: { ...base, out: out ? inRoot(out) : null, backup: backup ? inRoot(backup) : null, parent: r.parent, bytes: r.size, binary: 'unchanged', record: rec.record, pages: rec.pages, notes: rec.note ? [rec.note] : [] },
    text: lines.join('\n'),
  };
}

const SUBCOMMANDS: Readonly<Record<string, (ctx: ModelContext) => Promise<CommandResult>>> = { check, optimize, mark };

/** @param ctx */
export async function run(ctx: CommandContext & { deps?: Record<string, any> }) {
  const [sub, ...rest] = ctx.argv;
  const fn = Object.hasOwn(SUBCOMMANDS, sub ?? '') ? SUBCOMMANDS[sub] : null;
  if (!fn) usage(`Unknown or missing model subcommand "${String(sub ?? '').slice(0, 40)}" (expected: ${Object.keys(SUBCOMMANDS).join(', ')})`);
  return fn({ ...ctx, argv: rest });
}
