// The model.optimize step: `model optimize`'s own work (optimizeModel) for a recipe run, in-process, on the `model` input,
// written to the attempt's work folder. It needs glTF-Transform and sharp, found as the command finds them (the game's
// node_modules first: resolveGltfTransform). gltfTransformReady says whether a game has them, with the reason and the
// command when not, so a run can be told before it is made; a game without them fails the attempt as not ready, having
// read nothing and spent nothing. A test hands in its own lookup (modelOptimizeExecutor).
import path from 'node:path';
import { GLTF_TRANSFORM_INSTALL, GLTF_TRANSFORM_INSTALL_HINT, optimizeModel, resolveGltfTransform } from '../../model.mts';
import { errorMessage } from '../../guards.mts';
import { CliError } from '../../output.mts';
import type { Executor } from '../executors.mts';
import { booleanOption, doneResult, numberOption, requiredInput } from './common.mts';

type Lookup = typeof resolveGltfTransform;
/** What the lookup gives when glTF-Transform loads. */
type Found = Exclude<ReturnType<Lookup>, null | { error: string }>;
type NotReady = { ready: false; code: 'gltf-transform-missing' | 'gltf-transform-broken'; reason: string; command: string };
/** Whether glTF-Transform loads for a game: its version and folder, or why not, the refusal's code and the command that fixes it. */
export type GltfTransformReady = { ready: true; version: string; from: string } | NotReady;

/** What a lookup found, as readiness, with the packages when they load. */
function readinessOf(lib: ReturnType<Lookup>): { ready: true; version: string; from: string; lib: Found } | NotReady {
  if (!lib) return { ready: false, code: 'gltf-transform-missing', reason: GLTF_TRANSFORM_INSTALL_HINT, command: `${GLTF_TRANSFORM_INSTALL} (in the game folder)` };
  if (lib.error) return { ready: false, code: 'gltf-transform-broken', reason: `glTF-Transform was found but would not load (${lib.error})`, command: `reinstall it in the game folder: ${GLTF_TRANSFORM_INSTALL} (sharp needs its native binary for this platform)` };
  return { ready: true, version: String(lib.version), from: lib.from, lib };
}

/** Whether the game at `root` has glTF-Transform for model.optimize (`lookup`: a test's stand-in for the search). */
export function gltfTransformReady(root: string, lookup: Lookup = resolveGltfTransform): GltfTransformReady {
  const r = readinessOf(lookup(root));
  return r.ready ? { ready: true, version: r.version, from: r.from } : r;
}

/** The model.optimize executor, with the glTF-Transform lookup it uses (the real one unless a test gives its own). */
export function modelOptimizeExecutor({ lookup = resolveGltfTransform }: { lookup?: Lookup } = {}): Executor {
  return async (plan, ctx) => {
    const startedAt = new Date();
    const ready = readinessOf(lookup(ctx.root));
    if (!ready.ready) {
      const err = new CliError(`step ${plan.step} is not ready: ${ready.reason}`, 1, { error: { code: ready.code, fix: ready.command } });
      Object.defineProperty(err, 'notSent', { value: true, enumerable: false });
      throw err;
    }
    const { lib } = ready;
    const src = requiredInput(plan, 'model');
    const out = path.join(ctx.workDir, 'model.glb');
    const max = numberOption(plan, 'max') ?? 2048;
    const normalMax = numberOption(plan, 'normalMax') ?? max;
    const quality = numberOption(plan, 'quality') ?? 90;
    const meshopt = booleanOption(plan, 'meshopt') ?? false;
    let r;
    try {
      r = await optimizeModel({ src, out, max, normalMax, quality, meshopt, lib });
    } catch (err) {
      throw new CliError(`model optimize: ${String(errorMessage(err) ?? err)}`, 1, { error: { code: 'optimize-failed', fix: 'look at the model the step before it made (pixelriver model check), or run the step without meshopt' } });
    }
    const notes = [
      ...(r.after.bytes >= r.before.bytes ? ['the result is not smaller than the input'] : []),
      ...(r.lossyNormalsIn ? ['the input normal map was already lossy (JPEG or lossy WebP); lossless storage keeps it from getting worse but cannot repair it'] : []),
      ...(meshopt ? ['Meshopt: the game\'s GLTFLoader needs a decoder: loader.setMeshoptDecoder(MeshoptDecoder)'] : []),
    ];
    return doneResult({
      type: 'model.optimize',
      options: { max, meshopt, normalMax, quality },
      inputs: [{ name: 'model', file: src }],
      outputs: [{ name: 'model', file: out }],
      details: { before: r.before, after: r.after, gltfTransform: lib.version, lossyNormalsIn: Boolean(r.lossyNormalsIn) },
      startedAt,
    }, notes, ctx.root, plan.inputs.map((i) => i.file));
  };
}
