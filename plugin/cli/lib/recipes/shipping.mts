// Shipping an approved result into the game, done by whoever holds the run's lock (the worker, or a command that folds
// the approval at once), in this order:
//   1. the result's current take is copied to its path in the game (the take stays in the run, so the run still
//      verifies); a path that already holds exactly the take's bytes is a copy a kill left behind and is kept as it is;
//   2. `shipped { result, path, hash }` is appended;
//   3. once every result is shipped or set aside, the run is sealed `approved` (`set-aside` when none shipped);
//   4. with the run's digest, each shipped file's provenance record is written: `receipt { run, step, output, index?,
//      digest }`, the recipe's id and revision, and the provider, capability and licence of the newest step with a
//      provider found by walking back along the takes the result was made from (reused steps and brought takes of other
//      runs included). A result drawn in code by agent work is recorded as code-drawn art is (`agent.code-2d` for an
//      image); one made from a brought file gets that file's own record carried on as a derived one (the record kept
//      beside its retired copy, when the result was shipped over it with --replace), and when that file has none (or nothing it was made from is known) a record of its own: provider `brought`, no capability and no
//      licence (where the file came from is not known: `pixelriver provenance add` says it), the recipe and run named.
//      A shipped result always has a record, so its receipt is always committed;
//   5. the receipt's values are committed while a record names it: `pixelriver/receipts/<run id>/header.json` and
//      `events.jsonl` (committed.mts). A fork's receipt is whole in itself (its reuse lines carry the reused steps' own
//      records and who picked); the receipts of the runs its reused steps and picks came from (committed.mts originRuns)
//      are committed with it only once they are sealed: an open run's log is never committed.
// A result with parts (other outputs of its step: a sheet's frame data; or an output of another step with a suffix of its
// own: a model's `.anim.json`) ships each part first, beside the main file at its path with the part's own extension (or
// its suffix in place of the path's extension), each copied and then logged (`shipped { result, part, path, hash }`), and the main
// file last: a result counts as shipped once its main line is logged with every part's, and each shipped file gets a
// provenance record of its own. A result that cannot ship (a path that holds another file) is said, and the next is shipped.
// Each step checks whether it is done before doing it, so a kill between any two is finished by the next advance of the
// run (finishShipped on a sealed run). The path a result ships to comes from `--out` (the header's, or an `out` line or
// an approval's given later); shipPathProblem says what it may be. A file there of other bytes is retired first (as
// `provenance retire` does) only when the approval or the path said `--replace` and it is an asset (it has a
// provenance record); otherwise the run waits with the reason. The copy is written beside the target under a temporary
// name and renamed into place. While PIXELRIVER_IMAGE_SCOPE=targets is set, a generated result is never shipped into the
// game (the scope's own reason). Once a result has shipped, no step that fed it is made again in that run (a fork redoes
// it), and an advance ships and seals before it folds any other choice. With --replace the new file is written beside
// the path first, the file there is retired as a copy, and the new one renamed over it: the path is never empty.
import { randomBytes } from 'node:crypto';
import { constants as fsConstants, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import type { PathLike } from 'node:fs';
import path from 'node:path';
import { isInt, isRecord } from '../guards.mts';
import { imageScope, SCOPE_REFUSAL } from '../image.mts';
import { count } from '../output.mts';
import { foldCase, isInsideRel, linkOnTheWay, toPosix } from '../paths.mts';
import { toolSource } from '../services/tool-source.mts';
import type { Cards, ToolLicense } from '../services/tool-source.mts';
import { deriveAssetMeta, readAllAssetMeta, readAssetMeta, retireAssets, writeAssetMeta } from '../services/provenance.mts';
import { runNow } from './choices.mts';
import type { RunNow } from './choices.mts';
import { commitRun, committedMatches, originRuns } from './committed.mts';
import { hashFile } from './hash.mts';
import { appendEvent, listRuns, readRun, RUNS_DIR, sealRun, tailSealed } from './receipts.mts';
import { takeRunLock } from './run-lock.mts';
import type { RunLock, RunState } from './receipts.mts';
import { isProjectPath } from './run-events.mts';
import type { RunEvent } from './run-events.mts';
import { resultTake } from './run-state.mts';
import { parseRef, promisedValue } from './check.mts';
import { partsOf } from './recipe-file.mts';
import type { Recipe, RecipeResult } from './recipe-file.mts';
import { agentToolOf, bodyOf } from './run-header.mts';
import { cardOperations, contractOf } from './contracts.mts';
import type { ContractSource } from './contracts.mts';
import { currentTake } from './takes.mts';
import type { Take } from './takes.mts';
import { pinnedRecipe } from './run-header.mts';
import { readMoves } from './moves.mts';
import { extensionsOf } from './facts.mts';
import { heldTakeFile, lineageOf } from './take-files.mts';

type Env = Readonly<Record<string, string | undefined>>;
/** Where a result was made from, walking back along its takes. */
type Source =
  | { kind: 'provider'; provider: Record<string, unknown>; asked: unknown }
  | { kind: 'code'; run: RunState; step: string; attempt: number; output: string | null }
  | { kind: 'file'; path: string | null; hash: string }
  | { kind: 'none' };
export type ShipResult = {
  /** The files shipped by this call (a result's main file, or one of its parts), each with its path; the files retired to make room. */
  shipped: Array<{ result: string; part?: string; path: string }>; retired: string[];
  /** The seal written by this call, or null. */
  sealed: string | null;
  /** The records written and whether the receipt was committed by this call (finishing a sealed run included). */
  records: string[]; committed: boolean;
  notes: string[];
  /** Why shipping waits (a path that holds another file, a take that changed, a link), or null. */
  blocked: string | null;
};

export const CODE_DRAWN: Readonly<Record<string, string>> = Object.freeze({ image: 'agent.code-2d', mesh: 'agent.procedural-3d', audio: 'agent.procedural-sfx' });
/** Folders a result never ships into (besides every folder whose name starts with a dot). */
const RESERVED_DIRS: readonly string[] = Object.freeze(['pixelriver', 'node_modules']);
/** Files at the project root that the project itself needs: never a shipped path. */
const ROOT_FILES: ReadonlySet<string> = new Set(['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'bun.lock', 'bun.lockb', 'deno.json', 'deno.jsonc', 'deno.lock', 'tsconfig.json', 'jsconfig.json']);
/** A Windows device name, with or without an extension. */
const DEVICE_RE = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;
/** A character no name of a shipped file holds: a control character, or one Windows refuses (`:` names a data stream). */
const BAD_CHAR_RE = /[\p{Cc}<>:"|?*\\]/u;

/** A project path as a result's path: forward slashes, relative to the root; null when it is outside the project. */
export function projectRel(root: string, file: string): string | null {
  const rel = path.relative(path.resolve(root), path.resolve(root, file));
  return isInsideRel(rel) ? toPosix(rel) : null;
}

/**
 * Why a project path cannot be where a result ships, or null. It must be a project path; not under `pixelriver/`,
 * `node_modules/` or any folder whose name starts with a dot (`.pixelriver/`, `.git/`), nor a dot file; not a file at the
 * project root the project itself needs (package.json, lock files); no part of it a Windows device name, ending in a dot
 * or a space, or holding a colon, a control character or another character Windows refuses; with the extension of the
 * result's measured `format` when it is known (a PNG ships to `.png`: any extension the facts read as that format,
 * facts.mts extensionsOf); reached through no link. While PIXELRIVER_IMAGE_SCOPE=targets is set a generated result goes
 * nowhere in the game (`generated`: the result's source is a provider's call). `what` names the file in the words (the
 * result, or a part of it).
 */
export function shipPathProblem(root: string, rel: string | null, { env = process.env, generated = false, format = null, what = 'the result' }: { env?: Env; generated?: boolean; format?: string | null; what?: string } = {}): string | null {
  if (rel === null || !isProjectPath(rel)) return 'the path is not inside the project';
  const segs = rel.split('/');
  const bad = segs.find((s) => BAD_CHAR_RE.test(s) || /[. ]$/.test(s) || DEVICE_RE.test(s));
  if (bad !== undefined) return `"${bad.replace(/\p{Cc}/gu, '?')}" is no name a shipped file may have (a Windows device name, a name ending in a dot or a space, or one holding a colon, a control character or one of < > " | ? * \\)`;
  const dot = segs.find((s) => s.startsWith('.'));
  if (dot !== undefined) return `${rel} is ${dot === segs.at(-1) ? 'a dot file' : `under ${dot}/`}, which never holds a shipped asset`;
  const reserved = RESERVED_DIRS.find((d) => segs.length > 1 && segs[0].toLowerCase() === d);
  if (reserved) return `${rel} is under ${reserved}/, which never holds a shipped asset`;
  if (segs.length === 1 && ROOT_FILES.has(segs[0].toLowerCase())) return `${rel} is a file the project itself needs, never a shipped asset`;
  // a Blender file stays in its run: nothing ships to one (fileBlock holds the same at shipping)
  if (/\.blend$/i.test(rel)) return `${rel} is a Blender file's path, and a run keeps its Blender files: ${what} ships as the GLB beside it`;
  const exts = format !== null ? extensionsOf(format) : null;
  if (exts && !exts.includes(path.posix.extname(rel).toLowerCase())) return `${what} is a ${format === 'jpeg' ? 'JPEG' : String(format).toUpperCase()} file, so its path ends in ${exts.join(' or ')}`;
  const link = linkOnTheWay(path.resolve(root), rel);
  if (link) return `${link} is a symbolic link or junction, and nothing is shipped through one`;
  if (generated && imageScope({ ...env }) === 'targets') return `${SCOPE_REFUSAL} (${rel} is in the game)`;
  return null;
}

/** The measured format of a result's current take (its facts), or null when it has none. */
export function resultFormat(cur: Pick<RunNow, 'model'>, result: string): string | null {
  const def = cur.model.recipe.results.find((x) => x.name === result);
  const take = def ? resultTake(cur.model, def.refs).take : null;
  const f = isRecord(take?.facts) ? take.facts.format : null;
  return typeof f === 'string' ? f : null;
}

/** What is at a project path now: nothing, a file with the hash it has read by its own name, or something else. */
export function pathHolds(root: string, rel: string): { at: 'none' } | { at: 'file'; hash: string } | { at: 'other' } {
  const abs = path.join(path.resolve(root), ...rel.split('/'));
  try {
    if (!lstatSync(abs).isFile()) return { at: 'other' };
    return { at: 'file', hash: hashFile(abs, rel).hash };
  } catch {
    return { at: 'none' };
  }
}

/**
 * Which of these project paths an open recipe run holds, each with its run: a result not shipped or set aside goes to
 * that path, and the file there is that very result (handed in from where it is in the game). It is handed in already,
 * and the answer to the result gives it its record. A file made again since is the run's no more.
 */
export function heldByRuns(projectRoot: string, paths: readonly string[]): Map<string, string> {
  const root = path.resolve(projectRoot);
  const asked = new Map(paths.map((p) => [foldCase(p), p]));
  const held = new Map<string, string>();
  for (const id of asked.size ? listRuns(root) : []) {
    if (tailSealed(path.join(root, RUNS_DIR, id, 'events.jsonl'))) continue;
    const cur = runNow(root, id);
    if (!cur || cur.damaged.length || cur.view.sealed !== null || cur.view.cancelled || cur.header.stopAt !== null) continue;
    for (const r of cur.view.results) {
      const at = r.out !== null && !r.shipped && !r.setAside ? asked.get(foldCase(r.out)) : undefined;
      if (at === undefined || !r.take) continue;
      const there = pathHolds(root, at);
      if (there.at === 'file' && there.hash === r.take.hash) held.set(at, id);
    }
  }
  return held;
}

/** A take's kept file in the run that holds it; for a take another run holds (a fork's), the shipped file with its hash when that run's copy is not on this machine. */
function takeFile(root: string, cur: RunNow, take: { run: string | null; take: string; hash: string; path: string | null }): string {
  const held = take.run !== null ? heldTakeFile(root, { run: take.run, take: take.take, hash: take.hash, path: take.path }, lineageOf(root, cur.header)) : null;
  return held?.file ?? path.join(path.resolve(root), RUNS_DIR, take.run ?? cur.header.id, ...take.take.split('/'));
}

// ------------------------------------------------------------------------------------------- where it came from

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);

/**
 * Whether an agent step's finished attempt handed in only an answer (every output measured as data: the Front stage's
 * named front, a written states file) and no asset. Such a step made none of the bytes of a model or a picture a later
 * step read it beside: it is a maker only of a data result traced to it.
 */
export function answerOnly(finished: RunEvent | null | undefined): boolean {
  const outs = (Array.isArray(finished?.outputs) ? finished.outputs : []).filter(isRecord);
  return outs.length > 0 && outs.every((o) => isRecord(o.facts) && o.facts.kind === 'data');
}

/** The measured kind of an output of a step's finished attempt (its facts' `kind`), or null. */
function outputKind(finished: RunEvent | null | undefined, output: string | null): string | null {
  const outs = (Array.isArray(finished?.outputs) ? finished.outputs : []).filter(isRecord);
  const o = outs.find((x) => output === null || x.name === output) ?? outs[0];
  return isRecord(o?.facts) ? str(o.facts.kind) : null;
}

/**
 * Where the take a step's attempt made came from: the step's provider, agent work, or what it read, walked back.
 * `want` is the measured kind of the file being traced (read from the first attempt when not given): an agent step that
 * handed in only an answer (answerOnly) is no source of a file that is not data, so the walk goes on through the
 * step's other inputs (a turned model is made from the model, not from the answer naming its front).
 */
function sourceOf(root: string, run: RunState, step: string, attempt: number, output: string | null, depth = 0, want: string | null | undefined = undefined): Source {
  if (depth > 32) return { kind: 'none' };
  const a = run.steps.find((s) => s.id === step)?.attempts.find((x) => x.attempt === attempt);
  const kind = want !== undefined ? want : outputKind(a?.finished, output);
  if (!a) {
    // a step reused from another run: walk on there; where that run cannot be read (a clone), the provider its reuse
    // line carries
    const reused = run.events.find((e) => e.type === 'step-reused' && e.step === step);
    const from = isRecord(reused?.from) ? reused.from : null;
    const other = from && typeof from.run === 'string' ? readRun(root, from.run) : null;
    const walked: Source = other && from && typeof from.step === 'string' && isInt(from.attempt) ? sourceOf(root, other, from.step, from.attempt, output, depth + 1, kind) : { kind: 'none' };
    return walked.kind === 'none' ? carriedSource(reused, attempt) : walked;
  }
  const fin = a.finished;
  const p = fin?.provider;
  if (isRecord(p) && str(p.id)) return { kind: 'provider', provider: p, asked: isRecord(fin?.resolved) ? fin.resolved : (a.started?.options ?? null) };
  if (a.started?.kind === 'agent') return kind !== null && kind !== 'data' && answerOnly(fin) ? { kind: 'none' } : { kind: 'code', run, step, attempt, output };
  // what it read, walked back along the steps of the run before it (never by hash alone: a step whose output has the
  // same bytes as its input would find itself)
  const before = stepsBefore(run, step);
  let file: Source | null = null;
  for (const input of Array.isArray(a.started?.inputs) ? a.started.inputs : []) {
    if (!isRecord(input) || typeof input.hash !== 'string') continue;
    const s = byHash(root, run, input.hash, depth + 1, before, kind);
    if (s.kind === 'provider' || s.kind === 'code') return s;
    if (s.kind === 'file' && file === null) file = s;
  }
  return file ?? { kind: 'none' };
}

/** The tool a run's agent step was given (run-header.mts agentToolOf), or null. */
function agentTool(run: RunState, step: string): string | null {
  const header = run.header?.kind === 'recipe' ? run.header : null;
  const recipe = header ? pinnedRecipe(header.recipe) : null;
  return header && recipe ? agentToolOf(recipe, header.inputs, header.variants, step) : null;
}

/** A local step between the call that made a file's first bytes and the file: the file it was made from, and what was done to it. */
export type BetweenStep = { asset: string; processing: string };
/**
 * A provider's call that made a submitted file's bytes: its one-step receipt and step type, the provider entry it records,
 * what it was asked, and the local steps that came after it (`between`, oldest first; empty when the call made these bytes).
 */
export type SubmittedCall = { run: string; type: string | null; provider: Record<string, unknown>; asked: unknown; between: BetweenStep[] };

/** Most derived-from links a walk to the first bytes follows. */
const MAX_DERIVED = 8;

/**
 * The bytes a file was made from, walked back along its records' derived-from links (what `pixelriver zoom --out`,
 * `sprite clean` and `provenance derive` record as their source): each hash on the way with the local steps between it
 * and the file (oldest first), the file's own hash first. A link counts only where it records its source's hash.
 */
export function derivedStages(hash: string, records: ReadonlyArray<Record<string, unknown>>): Array<{ hash: string; between: BetweenStep[] }> {
  const out = [{ hash, between: [] as BetweenStep[] }];
  const seen = new Set([hash]);
  for (let h = hash, between: BetweenStep[] = []; out.length <= MAX_DERIVED;) {
    const link = records
      .filter((r) => r.hash === h && isRecord(r.derivedFrom) && typeof r.derivedFrom.hash === 'string' && typeof r.derivedFrom.asset === 'string' && !seen.has(r.derivedFrom.hash))
      .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))[0];
    const d = isRecord(link?.derivedFrom) ? link.derivedFrom : null;
    if (!d || typeof d.hash !== 'string') break;
    between = [{ asset: String(d.asset), processing: String(d.processing ?? '') }, ...between];
    h = d.hash;
    seen.add(h);
    out.push({ hash: h, between });
  }
  return out;
}

/**
 * The call that made a file's bytes (`hash`), found by following the file's own provenance: a record that pins that hash
 * and names a sealed one-step receipt whose provider's call made it (`pixelriver image`, `pixelriver http`), the newest
 * first; else the same for the file it was made from, along its derived-from links (derivedStages), with the local steps
 * between. Null when no record leads to one: nothing says a call made these bytes.
 */
export function callFor(projectRoot: string, hash: string, records: ReadonlyArray<Record<string, unknown>> = readAllAssetMeta(projectRoot)): SubmittedCall | null {
  const root = path.resolve(projectRoot);
  for (const stage of derivedStages(hash, records)) {
    const named = records.flatMap((r) => (r.hash === stage.hash && isRecord(r.receipt) && typeof r.receipt.run === 'string' ? [r.receipt.run] : []));
    for (const id of [...new Set(named)].sort().reverse()) {
      const r = readRun(root, id);
      if (!r || r.header?.kind !== 'step' || r.sealed !== true) continue;
      const type = str(r.header.step?.type);
      for (const st of r.steps) {
        for (const a of st.attempts) {
          const fin = a.finished;
          if (fin?.outcome !== 'done' || !isRecord(fin.provider) || !str(fin.provider.id)) continue;
          if (!(Array.isArray(fin.outputs) ? fin.outputs : []).some((o) => isRecord(o) && o.hash === stage.hash)) continue;
          return { run: r.id, type, provider: fin.provider, asked: isRecord(fin.resolved) ? fin.resolved : (a.started?.options ?? null), between: stage.between };
        }
      }
    }
  }
  return null;
}

/** The local steps a call's bytes went through, in words: "; then <processing> (<from>), …", or '' when none. */
export function betweenWords(between: ReadonlyArray<BetweenStep>): string {
  return between.length ? `; then by ${between.length === 1 ? 'a local step' : `${between.length} local steps`}: ${between.map((b) => `${b.processing || 'a change no record names'} (of ${b.asset})`).join(', then ')}` : '';
}

/** The call a submission found for one of its outputs (`details.calls`, choices.mts runSubmission), or null. */
function submittedCall(details: unknown, output: string | null, index: number | null): SubmittedCall | null {
  const calls = isRecord(details) && Array.isArray(details.calls) ? details.calls.filter(isRecord) : [];
  const c = calls.find((x) => (output === null || x.output === output) && (index === null || x.index === undefined || x.index === index));
  if (!c || typeof c.run !== 'string' || !isRecord(c.provider) || !str(c.provider.id)) return null;
  const between = (Array.isArray(c.between) ? c.between : []).flatMap((b) => (isRecord(b) && typeof b.asset === 'string' ? [{ asset: b.asset, processing: String(b.processing ?? '') }] : []));
  return { run: c.run, type: str(c.type), provider: c.provider, asked: c.asked ?? null, between };
}

/** What made a file an agent step handed in, as its record says it (agentMaker). */
export type AgentMaker = {
  provider: string; capability: string | null; plan: string | null; license: ToolLicense | null;
  model: string | null; taskId: string | null; credential: string | null; summary: Record<string, unknown>;
};

/**
 * What made the file an agent step's attempt handed in (`output`: that output; null: its first that is not a script),
 * as its record says it: the one reader shipping (the provenance record), `pixelriver library` and `pixelriver audit
 * receipts` share. In order: the step's tool (agentTool) where it names a capability on a card (that card's provider and
 * licence, with the call's model where the call was that provider's); else the provider's call that made the same bytes
 * (`details.calls`), with its card's licence; else the tool's words (the provider `agent` with no capability: the
 * licence is not known); else code-drawn art where the step handed in the script that drew it (an output named
 * `script`); else the agent with no capability, and the summary says what made the file is not recorded. Null when the
 * attempt is not agent work.
 */
export function agentMaker(projectRoot: string, run: RunState, step: string, attempt: number, output: string | null, { env = process.env, cards }: { env?: Env; cards?: () => Cards } = {}): AgentMaker | null {
  const root = path.resolve(projectRoot);
  const a = run.steps.find((s) => s.id === step)?.attempts.find((x) => x.attempt === attempt);
  if (a?.started?.kind !== 'agent') return null;
  const fin = a.finished;
  const outs = (Array.isArray(fin?.outputs) ? fin.outputs : []).filter(isRecord);
  const made = outs.find((o) => (output === null ? o.name !== 'script' : o.name === output)) ?? outs[0];
  const how = isRecord(fin?.details) && Array.isArray(fin.details.how) ? fin.details.how.filter((h): h is string => typeof h === 'string' && h.trim() !== '') : [];
  const header = run.header?.kind === 'recipe' ? run.header : null;
  const where = header ? `recipe ${header.recipe.id} revision ${String(header.recipe.revision)}, run ${run.id}` : `run ${run.id}`;
  const tool = agentTool(run, step);
  const call = submittedCall(fin?.details, str(made?.name), isInt(made?.index) ? made.index : null);
  const found = tool !== null ? toolSource(root, tool, env, cards?.()) : null;
  const said = {
    ...(tool !== null ? { tool } : {}), ...(how.length ? { steps: [...how] } : {}),
    ...(call ? { call: { run: call.run, ...(call.type !== null ? { type: call.type } : {}), asked: call.asked, ...(call.between.length ? { between: call.between } : {}) } } : {}),
  };
  const none = { plan: null, license: null, model: null, taskId: null, credential: null };
  const fromCall = (p: Record<string, unknown>) => ({ model: str(p.model), taskId: str(p.taskId), credential: str(p.credential) });
  if (found) {
    const same = call && str(call.provider.id) === found.provider ? fromCall(call.provider) : { model: null, taskId: null, credential: null };
    return { provider: found.provider, capability: found.capability, plan: found.plan, license: found.license, ...same, summary: { how: `made by agent work in ${where} with ${tool}`, ...said } };
  }
  if (call) {
    const cap = str(call.provider.capability);
    const card = cap !== null ? toolSource(root, cap, env, cards?.()) : null;
    const told = tool !== null ? `; its tool, "${tool}", names no capability on a card` : '';
    return {
      provider: String(call.provider.id), capability: cap, plan: str(call.provider.plan) ?? card?.plan ?? null, license: card?.license ?? null, ...fromCall(call.provider),
      summary: { how: `made by agent work in ${where}: the call of run ${call.run}${cap !== null ? ` (${cap})` : ''} made ${call.between.length ? `the first bytes${betweenWords(call.between)}` : 'these bytes'}${told}`, ...said },
    };
  }
  if (tool !== null) return { provider: 'agent', capability: null, ...none, summary: { how: `made by agent work in ${where} with ${tool}`, ...said } };
  if (outs.some((o) => o.name === 'script')) {
    const kind = isRecord(made?.facts) ? str(made.facts.kind) : null;
    const capId = kind !== null && Object.hasOwn(CODE_DRAWN, kind) ? CODE_DRAWN[kind] : CODE_DRAWN.image;
    const card = toolSource(root, capId, env, cards?.());
    return { provider: 'agent', capability: capId, ...none, license: card?.license ?? null, summary: { how: `drawn in code by agent work in ${where}`, ...said } };
  }
  return { provider: 'agent', capability: null, ...none, summary: { how: `made by agent work in ${where}; what made it is not recorded (no tool named, no call that made these bytes, no script that drew them)`, ...said } };
}

/** An agent maker as a provider entry (id, capability, plan, model, licence), as a provider's step records one. */
export const makerEntry = (m: AgentMaker): Record<string, unknown> => ({ id: m.provider, capability: m.capability, plan: m.plan, model: m.model, ...(m.license ? { license: m.license } : {}) });

/**
 * Who made a step's take, walking back along what it read, as a provider entry: the provider of the call that made it,
 * or what made the agent work it came from (agentMaker); null for a take made from no call and no agent work.
 */
export function makerOf(projectRoot: string, run: RunState, step: string, attempt: number, output: string | null, opts: { env?: Env; cards?: () => Cards } = {}): Record<string, unknown> | null {
  const s = sourceOf(path.resolve(projectRoot), run, step, attempt, output);
  if (s.kind === 'provider') return s.provider;
  if (s.kind !== 'code') return null;
  const m = agentMaker(projectRoot, s.run, s.step, s.attempt, s.output, opts);
  return m ? makerEntry(m) : null;
}

/**
 * The provider a reuse line carries (the step that made the takes, or the one they were made from), as a source, with
 * what was asked of it from the line's own record of that attempt (its resolved options, else as asked).
 */
function carriedSource(reused: RunEvent | undefined, attempt: number | null = null): Source {
  const p = reused?.provider;
  const from = isRecord(reused?.from) ? reused.from.attempt : null;
  const records = Array.isArray(reused?.records) ? reused.records.filter(isRecord) : [];
  const rec = records.find((r) => r.attempt === (attempt ?? from)) ?? records.at(-1);
  const asked = rec ? (isRecord(rec.resolved) ? rec.resolved : (rec.options ?? null)) : null;
  return isRecord(p) && str(p.id) ? { kind: 'provider', provider: p, asked } : { kind: 'none' };
}

/**
 * The provider (with its licence) a step's latest done attempt was made by, walking back along what it read: the
 * provider a fork's reuse line carries for that step, so a clone that cannot read this run still records it. Null for
 * agent work or a step made from no provider's call.
 */
export function stepProvider(projectRoot: string, run: RunState, step: string, attempt: number): Record<string, unknown> | null {
  const s = sourceOf(path.resolve(projectRoot), run, step, attempt, null);
  return s.kind === 'provider' ? s.provider : null;
}

/** The steps of a run's recipe that come before `step`, in recipe order; null when the run's recipe does not read. */
export function stepsBefore(run: RunState, step: string): ReadonlySet<string> | null {
  const recipe = run.header?.kind === 'recipe' ? pinnedRecipe(run.header.recipe) : null;
  if (!recipe) return null;
  const at = recipe.steps.findIndex((s) => s.id === step);
  return new Set(recipe.steps.slice(0, Math.max(0, at)).map((s) => s.id));
}

/**
 * Where a file a step read came from, by its hash among what the steps before it made (`before`; every step when null):
 * a take of the run (or of the run a reuse names), a brought file, a recipe input.
 */
function byHash(root: string, run: RunState, hash: string, depth: number, before: ReadonlySet<string> | null = null, want: string | null = null): Source {
  for (const e of [...run.events].reverse()) {
    if (typeof e.step === 'string' && before !== null && !before.has(e.step)) continue;
    if (e.type === 'step-finished' && e.outcome === 'done' && typeof e.step === 'string' && isInt(e.attempt)) {
      const hit = (Array.isArray(e.outputs) ? e.outputs : []).find((o) => isRecord(o) && o.hash === hash);
      if (isRecord(hit)) return sourceOf(root, run, e.step, e.attempt, str(hit.name), depth, want);
    }
    if (e.type === 'step-reused' && isRecord(e.from)) {
      const hit = (Array.isArray(e.outputs) ? e.outputs : []).find((o) => isRecord(o) && o.hash === hash);
      const other = isRecord(hit) && typeof hit.run === 'string' ? readRun(root, hit.run) : null;
      const found = other ? byHash(root, other, hash, depth + 1, null, want) : { kind: 'none' as const };
      if (isRecord(hit)) return found.kind === 'none' ? carriedSource(e) : found;
    }
  }
  const h = run.header;
  if (h?.kind !== 'recipe') return { kind: 'none' };
  for (const b of Object.values(h.brought)) {
    if (b.hash !== hash) continue;
    const other = b.from ? readRun(root, b.from.run) : null;
    if (other && b.from) return sourceOf(root, other, b.from.step, b.from.attempt, b.from.output, depth + 1, want);
    return { kind: 'file', path: b.path, hash };
  }
  for (const v of Object.values(h.inputs)) if (isRecord(v) && v.hash === hash && typeof v.kept === 'string') return { kind: 'file', path: typeof v.path === 'string' ? v.path : null, hash };
  return { kind: 'none' };
}

/**
 * The current take of a result (`part`: of that part of it by its name: a short part's made by the same attempt, a long
 * part's its own step's current take while that step is not skipped), or null.
 */
export function shippedTake(cur: Pick<RunNow, 'model'>, result: string, part: string | null = null): Take | null {
  const r = cur.model.recipe.results.find((x) => x.name === result);
  const main = r ? resultTake(cur.model, r.refs) : null;
  if (!main?.take || main.step === null || part === null) return main?.take ?? null;
  const p = r ? partsOf(r).find((x) => x.name === part) : undefined;
  if (!p) return null;
  if (p.suffix === null) return p.step === main.step ? currentTake(cur.model, main.step, p.output) : null;
  return cur.model.steps.get(p.step)?.state === 'skipped' ? null : currentTake(cur.model, p.step, p.output);
}

/** A project path with its extension replaced by `end` (`art/hero.glb`, `.anim.json`: `art/hero.anim.json`). */
const besidePath = (rel: string, end: string) => `${rel.slice(0, rel.length - path.posix.extname(rel).length)}${end}`;

/**
 * The path a part of a result ships to: the result's path with its extension replaced by the part's suffix (a long
 * part), else by the part's own extension (by its measured format, else its kept file's); null when it has none.
 */
export function partPath(rel: string, take: Pick<Take, 'facts' | 'take'>, suffix: string | null = null): string | null {
  if (suffix !== null) return besidePath(rel, suffix);
  const f = isRecord(take.facts) ? take.facts.format : null;
  const ext = (typeof f === 'string' ? extensionsOf(f)?.[0] : undefined) ?? path.posix.extname(take.take).toLowerCase();
  if (!ext) return null;
  const base = rel.slice(0, rel.length - path.posix.extname(rel).length);
  return `${base}${ext}`;
}

/**
 * Why a result's parts cannot ship beside the path `--out` gives it, or null: each part whose step promises its format
 * (an option's default, or a value) ships at the path with that format's extension, held to the same rules; one of the
 * result's own extension is refused. A part whose format is told only by its file is checked when it ships. A long part
 * ships at the path with its suffix in place of the extension, held to the same rules (with its format when its step
 * promises one).
 */
export function partPathProblem(root: string, recipe: Recipe, variants: Readonly<Record<string, string>>, result: string, rel: string, env: Env = process.env): string | null {
  const r = recipe.results.find((x) => x.name === result);
  const main = r?.parts ? parseRef(r.from) : null;
  const s = main?.kind === 'step' ? recipe.steps.find((x) => x.id === main.step) : undefined;
  const b = s ? bodyOf(s, variants) : null;
  if (!r?.parts || !b) return null;
  // a service step's outputs are its operation's, on the provider cards as a run would pin them
  const src: ContractSource = { operations: cardOperations({ projectRoot: root, env }) };
  const long = longPartProblem(root, recipe, variants, r, rel, env, src);
  if (long) return long;
  const outputs = b.body.kind === 'agent' ? (b.body.outputs ?? []) : (contractOf(b.body, src)?.outputs ?? []);
  for (const ref of r.parts.filter((x) => x.suffix === null).map((x) => x.from)) {
    const p = parseRef(ref);
    const out = p?.kind === 'step' && p.output !== null ? outputs.find((o) => o.name === p.output) : undefined;
    const promised = out?.promises && Object.hasOwn(out.promises, 'format') ? out.promises.format : undefined;
    const f = promised === undefined ? null : promisedValue(promised, b.body.with);
    const ext = typeof f === 'string' ? extensionsOf(f)?.[0] : undefined;
    if (typeof f !== 'string' || ext === undefined || p?.kind !== 'step') continue;
    const at = `${rel.slice(0, rel.length - path.posix.extname(rel).length)}${ext}`;
    if (at === rel) return `its part ${p.output} is a ${f} file too, and would ship to the same path`;
    const problem = shipPathProblem(root, at, { env, format: f, what: `part ${p.output}` });
    if (problem) return `its part ${p.output} ships beside it at ${at}: ${problem}`;
  }
  return null;
}

/** Why a long part of a result cannot ship beside `rel` (partPathProblem), or null. */
function longPartProblem(root: string, recipe: Recipe, variants: Readonly<Record<string, string>>, r: RecipeResult, rel: string, env: Env, src: ContractSource): string | null {
  for (const p of partsOf(r)) {
    if (p.suffix === null) continue;
    const at = besidePath(rel, p.suffix);
    if (at.toLowerCase() === rel.toLowerCase()) return `its part ${p.name} ends in ${p.suffix}, as the path does, and would ship to the same path`;
    // the format its step promises, when it does: the path's extension is held to it
    const s = recipe.steps.find((x) => x.id === p.step);
    const b = s ? bodyOf(s, variants) : null;
    const made = b ? (b.body.kind === 'agent' ? (b.body.outputs ?? []) : (contractOf(b.body, src)?.outputs ?? [])) : [];
    const out = made.find((o) => o.name === p.output);
    const promised = b && out?.promises && Object.hasOwn(out.promises, 'format') ? promisedValue(out.promises.format, b.body.with) : null;
    const problem = shipPathProblem(root, at, { env, format: typeof promised === 'string' ? promised : null, what: `part ${p.name}` });
    if (problem) return `its part ${p.name} ships beside it at ${at}: ${problem}`;
  }
  return null;
}

/** The source of a result of a run as read now (`part`: of that part): its current take, walked back. */
function resultSource(root: string, run: RunState, cur: Pick<RunNow, 'model'>, result: string, part: string | null = null): Source {
  const take = shippedTake(cur, result, part);
  if (!take) return { kind: 'none' };
  const holder = take.run !== null ? readRun(root, take.run) : run;
  const found = holder ? sourceOf(root, holder, take.step, take.attempt, take.output) : { kind: 'none' as const };
  // a reused take whose run cannot be read (a clone): the provider this run's reuse line carries
  return found.kind === 'none' && take.run !== null ? sourceOf(root, run, take.step, take.attempt, take.output) : found;
}

// ------------------------------------------------------------------------------------------- shipping

/**
 * Ship one approved result: each part, then the main file (shipFile), each skipped when its line is logged already.
 * Returns why it waits instead, or null.
 */
type ShipFile = { part: string | null; take: Take; rel: string };

/** The files of an approved result with a path, the parts first and the main file last, with whether each was made by a provider's call; or why there are none. */
function filesOf(root: string, cur: RunNow, result: string): { files: ShipFile[]; generated: boolean; replace: boolean } | { why: string } {
  const r = cur.view.results.find((x) => x.name === result);
  const take = shippedTake(cur, result);
  if (!r || !take || r.out === null) return { why: `result ${result} has no take or no path` };
  const runState = readRun(root, cur.header.id);
  const generated = runState ? isGenerated(resultSource(root, runState, cur, result)) : false;
  const files: ShipFile[] = [];
  const def = cur.model.recipe.results.find((x) => x.name === result);
  const specs = def ? partsOf(def) : [];
  for (const p of r.parts) {
    const t = shippedTake(cur, result, p.name);
    // a long part ships with its suffix; two paths that differ only in case are one file where the file system folds it
    const suffix = specs.find((x) => x.name === p.name)?.suffix ?? null;
    const rel: string | null = t ? partPath(r.out, t, suffix) : null;
    if (!t || rel === null) return { why: `result ${result} is not shipped: its part ${p.name} has ${t ? 'no extension to ship with' : 'no take made with the result'}` };
    const same = (a: string) => (suffix === null ? a === rel : a.toLowerCase() === rel.toLowerCase());
    if (same(r.out) || files.some((f) => same(f.rel))) return { why: `result ${result} is not shipped: its part ${p.name} would ship to ${rel}, where another file of the result goes (each part ships with its own extension, or its suffix)` };
    files.push({ part: p.name, take: t, rel });
  }
  files.push({ part: null, take, rel: r.out });
  return { files, generated, replace: r.replace };
}

/** The newest `shipped` line of a file of a result (its main file, `part` null, or a part). */
const lineOf = (cur: RunNow, result: string, part: string | null) => cur.model.events.filter((e) => e.type === 'shipped' && e.result === result && (e.part ?? null) === part).at(-1);

/**
 * Why an approved result with a path cannot ship now, read only, or null: every file of it (each part and the main file)
 * held to the path rules, its take there as recorded, and its path free (or `--replace` of an asset). A block is said
 * before any file of it is written.
 */
export function shipBlock(projectRoot: string, cur: RunNow, result: string, env: Env = process.env): string | null {
  const root = path.resolve(projectRoot);
  const got = filesOf(root, cur, result);
  if ('why' in got) return got.why;
  for (const f of got.files) {
    const line = lineOf(cur, result, f.part);
    if (line && line.path === f.rel && line.hash === f.take.hash) continue;
    const blocked = fileBlock(root, cur, result, f, { env, generated: got.generated, replace: got.replace });
    if (blocked) return blocked;
  }
  return null;
}

/**
 * Why an approval given on a page that said it replaces the file at the result's path (`replaces`: that file's hash as
 * the page showed it, and the run that shipped it, null for a file recorded by hand) does not retire what is at `rel` and
 * beside it now, or null: the file at `rel` has that hash, and each part's path holds nothing, the part's own bytes, or
 * the file that run shipped there. The words name the file that changed.
 */
export function replacesMisfit(projectRoot: string, cur: RunNow, result: string, rel: string, replaces: { run: string | null; hash: string }): string | null {
  const root = path.resolve(projectRoot);
  const notShown = (at: string) => `the file at ${at} is not the one the page showed${replaces.run !== null ? ` (run ${replaces.run}'s)` : ''}, so it is not replaced`;
  const main = pathHolds(root, rel);
  if (main.at !== 'file' || main.hash !== replaces.hash) return notShown(rel);
  const def = cur.model.recipe.results.find((x) => x.name === result);
  const specs = def ? partsOf(def) : [];
  let theirs: RunEvent[] | null = null;
  for (const p of specs) {
    const t = shippedTake(cur, result, p.name);
    const at = t ? partPath(rel, t, p.suffix) : null;
    if (!t || at === null || shipPathProblem(root, at) !== null) continue;
    const there = pathHolds(root, at);
    if (there.at === 'none' || (there.at === 'file' && there.hash === t.hash)) continue;
    theirs ??= (replaces.run !== null ? (readRun(root, replaces.run)?.events ?? []) : []).filter((e) => e.type === 'shipped');
    const shipped = theirs.findLast((e) => typeof e.path === 'string' && e.path.toLowerCase() === at.toLowerCase());
    if (there.at !== 'file' || shipped?.hash !== there.hash) return notShown(at);
  }
  return null;
}

function shipOne(root: string, cur: RunNow, result: string, opts:{ lock: RunLock; env: Env; copy: (from: string, to: string) => void }, out: ShipResult): string | null {
  const got = filesOf(root, cur, result);
  if ('why' in got) return got.why;
  // every file of the result is checked before any is copied: a block is said before anything is written
  const blocked = shipBlock(root, cur, result, opts.env);
  if (blocked) return blocked;
  // the parts first, the main file last: the result counts as shipped once its main line is logged
  for (const f of got.files) {
    const line = lineOf(cur, result, f.part);
    if (line && line.path === f.rel && line.hash === f.take.hash) continue;
    // a part shipped to a path the result no longer goes to: taken back while it holds the take's bytes, else said. The
    // path is read from the log, so it is held to every rule a write is held to first (a removal goes only where a write
    // could have gone, and never through a link), and the file there must be this run's own: its provenance record
    // names this run and this part's output
    if (line && f.part !== null && typeof line.path === 'string' && line.path !== f.rel) {
      const where = shipPathProblem(root, line.path, { env: opts.env });
      const was = where === null ? pathHolds(root, line.path) : null;
      const rec = where === null ? readAssetMeta(root, line.path) : null;
      const own = isRecord(rec?.receipt) && rec.receipt.run === cur.header.id && rec.receipt.output === f.take.output;
      if (where !== null) out.notes.push(`part ${f.part} of result ${result}: left in place: ${line.path} is not where a result can ship (${where})`);
      else if (was?.at === 'file' && was.hash === line.hash && !own) out.notes.push(`part ${f.part} of result ${result}: left in place: ${line.path} has ${rec ? 'the provenance record of another run or file' : 'no provenance record'} naming this run's part, so it is not removed`);
      else if (was?.at === 'file' && was.hash === line.hash) {
        rmSync(path.join(root, ...line.path.split('/')), { force: true });
        out.notes.push(`part ${f.part} of result ${result} was shipped to ${line.path} before the result was given ${f.rel}: that copy is removed`);
      } else out.notes.push(`part ${f.part} of result ${result} was shipped to ${line.path} before the result was given ${f.rel}: the file there is no longer that copy, so it is left as it is`);
    }
    const failed = shipFile(root, cur, result, f, { ...opts, generated: got.generated, replace: got.replace }, out);
    if (failed) return failed;
  }
  return null;
}

/** Why one file of an approved result cannot be shipped to its path now, or null (read only). */
function fileBlock(root: string, cur: RunNow, result: string, f: ShipFile, { env, generated, replace }: { env: Env; generated: boolean; replace: boolean }): string | null {
  const run = cur.header.id;
  const { take, rel } = f;
  const what = f.part === null ? `result ${result}` : `part ${f.part} of result ${result}`;
  const format = isRecord(take.facts) && typeof take.facts.format === 'string' ? take.facts.format : null;
  // a guard behind recipe check's own refusal (result-blend): a Blender file stays in the run
  if (format === 'blend' || /\.blend$/i.test(take.take) || /\.blend$/i.test(rel)) return `${what} is not shipped: it is a Blender file, which a run keeps and never ships`;
  const problem = shipPathProblem(root, rel, { env, generated, format, what: f.part === null ? 'the result' : `part ${f.part}` });
  if (problem) return `${what} is not shipped: ${problem}`;
  let srcHash: string | null = null;
  try {
    srcHash = hashFile(takeFile(root, cur, take), take.path ?? take.take).hash;
  } catch {
    srcHash = null;
  }
  if (srcHash !== take.hash) return `${what} is not shipped: its take ${take.take} is ${srcHash === null ? 'missing' : 'not the one the run recorded'} (pixelriver receipt verify ${take.run ?? run} says what changed)`;
  const there = pathHolds(root, rel);
  if (there.at === 'other') return `${what} is not shipped: ${rel} is there and is not a file`;
  if (there.at === 'file' && there.hash !== take.hash) {
    // --replace is named only where it is taken: a file there with a provenance record (an asset)
    if (!replace) return readAssetMeta(root, rel) || retiredCopy(root, rel, there.hash)
      ? `${what} is not shipped: ${rel} holds another asset; give another path (pixelriver recipe advance ${run} --out ${result}=<path>), or --replace retires that asset`
      : `${what} is not shipped: ${rel} holds a file with no provenance record, which is never replaced; give another path (pixelriver recipe advance ${run} --out ${result}=<path>)`;
    if (!retiredCopy(root, rel, there.hash) && !readAssetMeta(root, rel)) return `${what} is not shipped: ${rel} holds a file with no provenance record, and --replace replaces only an asset; give another path (pixelriver recipe advance ${run} --out ${result}=<path>)`;
  }
  return null;
}

/**
 * Ship one file of an approved result (its main file, or a part): copy the take to its path (retiring a file of other
 * bytes there when `replace` allows it) and append `shipped`. Returns why it waits instead, or null.
 */
function shipFile(root: string, cur: RunNow, result: string, f: { part: string | null; take: Take; rel: string }, { lock, env, copy, generated, replace }: { lock: RunLock; env: Env; copy: (from: string, to: string) => void; generated: boolean; replace: boolean }, out: ShipResult): string | null {
  const run = cur.header.id;
  const { take, rel } = f;
  const what = f.part === null ? `result ${result}` : `part ${f.part} of result ${result}`;
  const format = isRecord(take.facts) && typeof take.facts.format === 'string' ? take.facts.format : null;
  const problem = shipPathProblem(root, rel, { env, generated, format, what: f.part === null ? 'the result' : `part ${f.part}` });
  if (problem) return `${what} is not shipped: ${problem}`;
  const src = takeFile(root, cur, take);
  let srcHash: string | null = null;
  try {
    srcHash = hashFile(src, take.path ?? take.take).hash;
  } catch {
    srcHash = null;
  }
  if (srcHash !== take.hash) return `${what} is not shipped: its take ${take.take} is ${srcHash === null ? 'missing' : 'not the one the run recorded'} (pixelriver receipt verify ${take.run ?? run} says what changed)`;
  const there = pathHolds(root, rel);
  if (there.at === 'other') return `${what} is not shipped: ${rel} is there and is not a file`;
  const other = there.at === 'file' && there.hash !== take.hash;
  // a file there that a stopped --replace already retired (its copy and record are under .pixelriver/retired/) is replaced
  const retiredBefore = other && retiredCopy(root, rel, there.hash);
  if (other) {
    // --replace is named only where it is taken: a file there with a provenance record (an asset)
    if (!replace) return readAssetMeta(root, rel) || retiredCopy(root, rel, there.hash)
      ? `${what} is not shipped: ${rel} holds another asset; give another path (pixelriver recipe advance ${run} --out ${result}=<path>), or --replace retires that asset`
      : `${what} is not shipped: ${rel} holds a file with no provenance record, which is never replaced; give another path (pixelriver recipe advance ${run} --out ${result}=<path>)`;
    if (!retiredBefore && !readAssetMeta(root, rel)) return `${what} is not shipped: ${rel} holds a file with no provenance record, and --replace replaces only an asset; give another path (pixelriver recipe advance ${run} --out ${result}=<path>)`;
  }
  if (there.at !== 'file' || there.hash !== take.hash) {
    // written beside the target under a temporary name first; a file there is retired as a copy (it stays at its path),
    // and the new file is renamed over it: the path is never empty and never holds a cut file, whatever is killed when
    const dest = path.join(path.resolve(root), ...rel.split('/'));
    mkdirSync(path.dirname(dest), { recursive: true });
    const temp = path.join(path.dirname(dest), `${shipTempPrefix(dest)}${randomBytes(4).toString('hex')}.tmp`);
    try {
      copy(src, temp);
      if (other && !retiredBefore) {
        const retired = retireAssets(root, [rel], { rename: copyNew });
        out.retired.push(...retired.files.map((f) => f.from));
        out.notes.push(...retired.files.map((f) => `${f.from} was retired to ${f.to} to make room`), ...retired.warnings);
      }
      // a file that came to the path meanwhile is never overwritten: the run waits, as for any file there
      if (!other && existsSync(dest)) return `${what} is not shipped: a file appeared at ${rel} while it was being copied there, and it is kept; give another path (pixelriver recipe advance ${run} --out ${result}=<path>)`;
      renameSync(temp, dest);
    } finally {
      rmSync(temp, { force: true });
    }
  }
  appendEvent(root, run, { type: 'shipped', result, ...(f.part !== null ? { part: f.part } : {}), path: rel, hash: take.hash }, { lock });
  out.shipped.push({ result, ...(f.part !== null ? { part: f.part } : {}), path: rel });
  return null;
}

/** Whether the moves log says the file of this hash at a path was retired from it already (its copy is kept there). */
function retiredCopy(root: string, rel: string, hash: string): boolean {
  return readMoves(root).moves.some((m) => m.from === rel && m.retired === true && m.hash === hash);
}

/** The provenance record kept beside the newest retired copy of the file of this hash at a path (provenance retire's), or null. */
function retiredRecord(root: string, rel: string, hash: string): Record<string, unknown> | null {
  const m = readMoves(root).moves.findLast((x) => x.from === rel && x.retired === true && x.hash === hash);
  if (!m || m.to.split('/').includes('..')) return null;
  try {
    const rec: unknown = JSON.parse(readFileSync(path.join(root, ...`${m.to}.provenance.json`.split('/')), 'utf8'));
    return isRecord(rec) && rec.asset === rel ? rec : null;
  } catch {
    return null; // no record was kept, or it does not read: the run's own record says the origin is not known
  }
}

/** Copy a file to a path that holds nothing (a file there is refused, never overwritten). */
const copyNew = (from: PathLike, to: PathLike) => copyFileSync(from, to, fsConstants.COPYFILE_EXCL);

/** The name a result's copy has beside its path before it is renamed into place: `.<name>.pixelriver-<hex>.tmp`. */
const shipTempPrefix = (dest: string) => `.${path.basename(dest)}.pixelriver-`;

/** Remove the copies a stopped shipping left beside a result's path (shipTempPrefix): no writer holds one now. */
function clearShipTemps(root: string, rel: string): void {
  const dest = path.join(path.resolve(root), ...rel.split('/'));
  let names: string[] = [];
  try {
    names = readdirSync(path.dirname(dest));
  } catch {
    return;
  }
  for (const n of names) if (n.startsWith(shipTempPrefix(dest)) && n.endsWith('.tmp')) rmSync(path.join(path.dirname(dest), n), { force: true });
}

const isGenerated = (s: Source) => s.kind === 'provider' && str(s.provider.id) !== 'agent';

/** Whether a result of a run as read now was made by a provider's call (a generated file), walking back along its takes. */
export function resultGenerated(projectRoot: string, cur: RunNow, result: string): boolean {
  const root = path.resolve(projectRoot);
  const run = readRun(root, cur.header.id);
  return run ? isGenerated(resultSource(root, run, cur, result)) : false;
}

/**
 * Ship what a run has approved and finish what shipping left: each approved result with a path is shipped, the run is
 * sealed once every result is shipped or set aside, and a run sealed `approved` gets its records and its committed
 * receipt (finishShipped). Holds `lock` for every append. A result that cannot ship is said (the first reason in
 * `blocked`, every one in the notes) and the next is shipped; the run is sealed only once every result is shipped or set aside.
 * `copy` copies a take beside its path (copyFileSync, refusing a file there, by default; a test's stand-in).
 */
export function shipAll(projectRoot: string, run: string, { lock, env = process.env, copy = copyNew }: { lock: RunLock; env?: Env; copy?: (from: string, to: string) => void }): ShipResult {
  const root = path.resolve(projectRoot);
  const out: ShipResult = { shipped: [], retired: [], sealed: null, records: [], committed: false, notes: [], blocked: null };
  let cur = runNow(root, run);
  if (!cur || cur.damaged.length) return out;
  // the copies a shipping stopped between its copy and its rename left beside a path (the result's, or a part's beside
  // it): the lock holder clears them
  const first = cur;
  for (const r of first.view.results) {
    if (r.out === null) continue;
    const out = r.out;
    const def = first.model.recipe.results.find((x) => x.name === r.name);
    const beside = (def ? partsOf(def) : []).flatMap((p) => {
      const t = shippedTake(first, r.name, p.name);
      const at = t ? partPath(out, t, p.suffix) : null;
      return at !== null ? [at] : [];
    });
    for (const at of [out, ...beside]) if (shipPathProblem(root, at, { env }) === null) clearShipTemps(root, at);
  }
  if (cur.view.sealed === null && !cur.view.cancelled) {
    for (const result of cur.view.ship) {
      const now = runNow(root, run);
      if (!now) break;
      const blocked = shipOne(root, now, result, { lock, env, copy }, out);
      if (blocked) {
        out.blocked ??= blocked;
        if (blocked !== out.blocked) out.notes.push(blocked);
      }
    }
    if (out.blocked !== null) return out;
    cur = runNow(root, run);
    if (!cur) return out;
    const v = cur.view;
    if (v.sealed === null && !v.cancelled && cur.header.stopAt === null && v.status === 'finished' && v.results.length && v.results.every((x) => x.shipped || x.setAside)) {
      const state = v.results.some((x) => x.shipped) ? 'approved' : 'set-aside';
      sealRun(root, run, { state }, { lock });
      out.sealed = state;
    }
  }
  if (runNow(root, run)?.view.sealed === 'approved') {
    const done = finishShipped(root, run, { env });
    out.records.push(...done.records);
    out.committed = done.committed;
    out.notes.push(...done.notes);
    // the runs this fork was forked from (its parent, the parent's parent and on) are closed as superseded where it
    // replaces what they left open, and the runs that reuse each commit its receipt now
    for (const c of closeSuperseded(root, run)) {
      out.notes.push(c.depth === 0
        ? `run ${c.run}, ${c.relation ?? 'a run of the same fork tree'}, stopped on a failed step and is closed: superseded by this run (cancelled, not failed)`
        : `run ${c.run}, which this run was forked from${c.depth > 1 ? ` through ${count(c.depth - 1, 'fork')} between` : ''}, is closed: superseded by this run (cancelled, not failed)`);
      finishReusers(root, c.run, { env });
    }
  }
  return out;
}

/** The most forks back a fork's chain of parents is walked to close what it supersedes. */
const MAX_CHAIN = 32;

/**
 * Close the runs a fork was made from, its parent and each run further back along the chain of parents, once the fork
 * is sealed approved and its shipped results are every result that run still had open (none shipped or set aside
 * there): each is cancelled as superseded by the fork, never as failed. A run with a paid call out or unclear stays
 * open (it may have been billed), as does one whose worker holds its lock or that is damaged; a run already sealed is
 * passed by, and the walk goes on to its parent. Then the other runs of the same fork tree (every run forked, at any
 * depth, from the oldest run of that chain) that stopped on a failed step and wait on nobody but a fork or a cancel
 * (`failed`: a step's refusal, a check's failure that holds what follows) are closed the same way where every result
 * they left open is one the fork shipped; a run that waits on a pick, an approval (a failed check's approval, which only
 * the person gives, among them), an agent's work or a call stays open. Returns the runs closed, nearest first, each with
 * how many forks back it is (1: the parent; 0: a run of the tree beside the chain, with how it is related to the fork:
 * `relation`, treeRelation). The cancel of each says how the fork is related to it.
 */
export function closeSuperseded(projectRoot: string, run: string): Array<{ run: string; depth: number; relation?: string }> {
  const root = path.resolve(projectRoot);
  const fork = runNow(root, run);
  if (!fork || fork.view.sealed !== 'approved') return [];
  const replaced = new Set(fork.view.results.filter((r) => r.shipped).map((r) => r.name));
  const closed: Array<{ run: string; depth: number; relation?: string }> = [];
  const seen = new Set([run]);
  const closable = (p: RunNow) => {
    const open = p.view.results.filter((r) => !r.shipped && !r.setAside);
    return !p.damaged.length && p.view.sealed === null && !p.view.cancelled
      && !p.view.steps.some((x) => x.state === 'calling' || x.state === 'unclear')
      && open.length > 0 && open.every((r) => replaced.has(r.name));
  };
  const close = (id: string, depth: number, how: string) => {
    const taken = takeRunLock(root, id, { command: 'recipe close superseded' });
    if (!('lock' in taken)) return;
    try {
      appendEvent(root, id, { type: 'cancelled', why: `superseded by run ${run} (${how}), whose result was approved`, supersededBy: run }, { lock: taken.lock });
      sealRun(root, id, { state: 'cancelled' }, { lock: taken.lock });
      closed.push({ run: id, depth });
    } finally {
      taken.lock.release();
    }
  };
  let oldest = run;
  let parent = fork.header.parent?.run ?? null;
  for (let depth = 1; parent !== null && depth <= MAX_CHAIN && !seen.has(parent); depth++) {
    seen.add(parent);
    const p = runNow(root, parent);
    if (!p) break;
    oldest = parent;
    const next = p.header.parent?.run ?? null;
    if (closable(p)) close(parent, depth, depth === 1 ? 'a fork of it' : `a fork of a run forked from it (${count(depth - 1, 'fork')} between)`);
    parent = next;
  }
  // the tree: each run's parent read from its header, every run whose chain of parents reaches the oldest
  const parents = new Map<string, string | null>();
  for (const id of listRuns(root)) {
    const h = readRun(root, id)?.header;
    parents.set(id, h?.kind === 'recipe' ? (h.parent?.run ?? null) : null);
  }
  const inTree = (id: string) => {
    let at: string | null = id;
    for (let i = 0; at !== null && i <= MAX_CHAIN; i++) {
      if (at === oldest) return true;
      at = parents.get(at) ?? null;
    }
    return false;
  };
  // the fork and the runs it was forked from, nearest first: where a run of the tree meets them says how the two are related
  const chain = [run, ...[...seen].filter((x) => x !== run)];
  for (const id of [...parents.keys()].filter((x) => !seen.has(x) && x !== oldest && inTree(x)).sort()) {
    const p = runNow(root, id);
    if (!p || p.view.waitsOn?.kind !== 'failed' || !closable(p)) continue;
    const rel = treeRelation(chain, parents, id);
    close(id, 0, rel.theirs);
    const last = closed.at(-1);
    if (last?.run === id) last.relation = rel.ours;
  }
  return closed;
}

/**
 * How a run of a fork tree (`id`) is related to the fork that closes it (`chain[0]`, then the runs it was forked from,
 * nearest first), in words each way: `ours` says the run as the fork sees it ("a run of the same thing, forked from the
 * same run as this one through run Y"), `theirs` says the fork as the run sees it ("a run of the same thing, forked from
 * the same run"). The runs between the run and where its parents meet the chain are named, from that meeting run down.
 */
export function treeRelation(chain: readonly string[], parents: ReadonlyMap<string, string | null>, id: string): { ours: string; theirs: string } {
  const between: string[] = [];
  let at = parents.get(id) ?? null;
  for (let i = 0; at !== null && !chain.includes(at) && i <= MAX_CHAIN; i++) {
    between.push(at);
    at = parents.get(at) ?? null;
  }
  const through = between.length ? ` through ${between.length === 1 ? 'run' : 'runs'} ${[...between].reverse().join(', ')}` : '';
  const d = at === null ? -1 : chain.indexOf(at);
  // the fork itself: the run comes from it
  if (d === 0) return { ours: `a fork of this run${through}`, theirs: `the run it was forked from${through}` };
  // the fork's parent: a sibling, or a sibling's fork
  if (d === 1) return { ours: `a run of the same thing, forked from the same run as this one${through}`, theirs: through ? `a run of the same thing, forked from run ${chain[1]}, which this run comes from${through}` : 'a run of the same thing, forked from the same run' };
  const from = at ?? 'an older run';
  return { ours: `a run of the same thing, forked from run ${from}, which this run comes from too${through}`, theirs: `a run of the same thing that comes from run ${from}, as this run does` };
}

/**
 * Once `run` is sealed, finish the shipping of the approved runs that reuse it (forks of it): each commits `run`'s
 * receipt beside its own, which it could not while `run` was open, so none is left owing it until its next advance.
 * Needs no lock (finishShipped appends nothing). Returns the runs finished.
 */
export function finishReusers(projectRoot: string, run: string, { env = process.env }: { env?: Env } = {}): string[] {
  const root = path.resolve(projectRoot);
  const done: string[] = [];
  for (const id of listRuns(root)) {
    if (id === run || readRun(root, id)?.state !== 'approved') continue;
    if (!originRuns(path.join(root, RUNS_DIR, id, 'events.jsonl')).includes(run) || !shippingOwed(root, id).length) continue;
    finishShipped(root, id, { env });
    done.push(id);
  }
  return done;
}

/** The newest `shipped` line of each file of each result: its main file and each part. */
function shippedLines(events: readonly RunEvent[]): RunEvent[] {
  const byFile = new Map<string, RunEvent>();
  for (const e of events) if (e.type === 'shipped' && typeof e.result === 'string') byFile.set(`${e.result}\u0000${typeof e.part === 'string' ? e.part : ''}`, e);
  return [...byFile.values()];
}

/** The time a run shipped to a path last, or null. */
function shippedAt(root: string, run: string, rel: string): string | null {
  const lines = (readRun(root, run)?.events ?? []).filter((e) => e.type === 'shipped' && e.path === rel);
  return lines.at(-1)?.at ?? null;
}

/**
 * The run that replaced what a run shipped to a path, or null: the path's provenance record names another run that
 * shipped there later (its own shipped line, else the record's time when that run cannot be read). Such a run is
 * superseded, not owed: it never writes the record again nor commits its receipt again.
 */
export function replacedBy(projectRoot: string, run: string, line: RunEvent): string | null {
  const root = path.resolve(projectRoot);
  const rel = String(line.path);
  const rec = readAssetMeta(root, rel);
  const other = isRecord(rec?.receipt) && typeof rec.receipt.run === 'string' ? rec.receipt.run : null;
  if (other === null || other === run) return null;
  const at = shippedAt(root, other, rel) ?? (typeof rec?.createdAt === 'string' ? rec.createdAt : null);
  if (at === null) return null;
  return at > line.at || (at === line.at && other > run) ? other : null;
}

/** Each result a sealed run shipped that a later run replaced at its path: the result, the path and that run. */
export function replacedResults(projectRoot: string, run: string): Array<{ result: string; path: string; by: string }> {
  const root = path.resolve(projectRoot);
  const r = readRun(root, run);
  if (!r || r.state !== 'approved') return [];
  return shippedLines(r.events).flatMap((line) => {
    const by = replacedBy(root, run, line);
    return by !== null ? [{ result: String(line.result), path: String(line.path), by }] : [];
  });
}

/**
 * What a run sealed `approved` on this machine still owes after shipping (a process stopped between the seal and the
 * end): each shipped file that is still the one shipped and whose record is not written though it can be, and the
 * committed receipt a record names that is not the run's. Empty when nothing is owed; `recipe advance` finishes it.
 */
export function shippingOwed(projectRoot: string, run: string): string[] {
  const root = path.resolve(projectRoot);
  const r = readRun(root, run);
  const cur = runNow(root, run);
  if (!r || r.committed || !cur || r.header?.kind !== 'recipe' || r.state !== 'approved' || r.digest === null) return [];
  const owed: string[] = [];
  let named = false;
  for (const line of shippedLines(r.events)) {
    const rel = String(line.path);
    const there = pathHolds(root, rel);
    if (there.at !== 'file' || there.hash !== line.hash) continue;
    if (replacedBy(root, run, line) !== null) continue;
    const rec = readAssetMeta(root, rel);
    if (isRecord(rec?.receipt) && rec.receipt.run === run && rec.receipt.digest === r.digest) {
      named = true;
      continue;
    }
    owed.push(`the provenance record of ${rel}`);
  }
  // a hand record in place of what it shipped names the run too, and keeps its receipt committed
  named ||= readAllAssetMeta(root).some((rec) => typeof rec.asset === 'string' && rec.asset.split('/')[0].toLowerCase() !== '.pixelriver' && isRecord(rec.replaced) && rec.replaced.receipt === run);
  if (named &&!committedMatches(root, run, path.join(root, RUNS_DIR, run))) owed.push(`its committed receipt in pixelriver/receipts/${run}/`);
  if (named) for (const o of originsOwed(root, run)) owed.push(`the committed receipt of run ${o}, which it reuses`);
  return owed;
}

/**
 * Finish a run sealed `approved` on this machine: write each shipped file's provenance record where it does not name
 * this run's receipt with its digest yet (where no record can be written, a record an earlier file left at the path is
 * retired, and said), then commit the receipt's values where the committed copy is not the run's, only while a
 * committed record names it. Each part is skipped when it is done, so it can run again after any kill. Needs no lock:
 * it appends nothing.
 */
export function finishShipped(projectRoot: string, run: string, { env = process.env }: { env?: Env } = {}): { records: string[]; committed: boolean; notes: string[] } {
  const root = path.resolve(projectRoot);
  const done = { records: [] as string[], committed: false, notes: [] as string[] };
  // the digest the records pin, read from the log as it is now
  const r = readRun(root, run, { fresh: true });
  const cur = runNow(root, run);
  if (!r || r.committed || !cur || r.header?.kind !== 'recipe' || r.state !== 'approved' || r.digest === null) return done;
  const header = r.header;
  const digest = r.digest;
  for (const line of shippedLines(r.events)) {
    const rel = String(line.path);
    const result = String(line.result);
    const part = typeof line.part === 'string' ? line.part : null;
    const there = pathHolds(root, rel);
    if (there.at !== 'file' || there.hash !== line.hash) {
      done.notes.push(`${rel} is no longer the file result ${result}${part !== null ? ` (its part ${part})` : ''} shipped, so no provenance record is written for it`);
      continue;
    }
    const by = replacedBy(root, run, line);
    if (by !== null) {
      done.notes.push(`result ${result} at ${rel} was replaced by run ${by}, which shipped there later: its record names that run, and this run owes nothing`);
      continue;
    }
    const take = shippedTake(cur, result, part);
    if (!take) continue;
    const link = { run, step: take.step, output: take.output, ...(take.index !== undefined ? { index: take.index } : {}), digest };
    const existing = readAssetMeta(root, rel);
    const named = isRecord(existing?.receipt) ? existing.receipt : null;
    if (named && named.run === run && named.digest === digest) continue;
    const recipe = { id: header.recipe.id, revision: header.recipe.revision };
    const source = resultSource(root, r, cur, result, part);
    const kept = source.kind === 'file' && source.path !== null && !readAssetMeta(root, source.path) ? retiredRecord(root, source.path, source.hash) : null;
    const createdAt = line.at;
    if (source.kind === 'provider') {
      const p = source.provider;
      writeAssetMeta(root, rel, {
        provider: String(p.id), ...(str(p.capability) ? { capability: String(p.capability) } : {}), ...(str(p.credential) ? { credential: String(p.credential) } : {}),
        ...(str(p.plan) ? { plan: String(p.plan) } : {}), license: p.license, ...(str(p.model) ? { model: String(p.model) } : {}), ...(str(p.taskId) ? { taskId: String(p.taskId) } : {}),
        request: { method: null, url: null, summary: source.asked }, createdAt, receipt: link, recipe,
      });
      done.records.push(rel);
    } else if (source.kind === 'code') {
      // agent work: what made it as agentMaker reads it (its tool, the call that made its bytes, its script), never more
      const m = agentMaker(root, source.run, source.step, source.attempt, source.output, { env });
      if (m) {
        writeAssetMeta(root, rel, {
          provider: m.provider, ...(m.capability ? { capability: m.capability } : {}), ...(m.credential ? { credential: m.credential } : {}), ...(m.plan ? { plan: m.plan } : {}),
          license: m.license ?? undefined, ...(m.model ? { model: m.model } : {}), ...(m.taskId ? { taskId: m.taskId } : {}),
          request: { method: null, url: null, summary: m.summary }, createdAt, receipt: link, recipe,
        });
        done.records.push(rel);
      }
    } else if (source.kind === 'file' && source.path !== null && readAssetMeta(root, source.path)) {
      deriveAssetMeta(root, source.path, rel, { processing: `recipe ${recipe.id} revision ${recipe.revision}, run ${run}`, receipt: link, recipe });
      done.records.push(rel);
    } else if (source.kind === 'file' && source.path !== null && kept !== null) {
      // the brought file was retired from its path to make room (the result replaced it there): its record, kept beside
      // its retired copy, says where it came from, carried on as provenance derive carries a record on
      const k = kept;
      const s =(key: string) => (str(k[key]) ? { [key]: String(k[key]) } : {});
      writeAssetMeta(root, rel, {
        provider: str(k.provider) ? String(k.provider) : 'unknown', ...s('capability'), ...s('credential'), ...s('plan'), license: k.license, ...s('model'), ...s('taskId'),
        request: { method: null, url: null, summary: isRecord(k.request) ? k.request.summary : undefined },
        derivedFrom: { asset: source.path, processing: `recipe ${recipe.id} revision ${recipe.revision}, run ${run}`, hash: source.hash, ...(isRecord(k.derivedFrom) ? { derivedFrom: k.derivedFrom } : {}) },
        createdAt, receipt: link, recipe,
      });
      done.records.push(rel);
    } else {
      // a file brought into the run with no record of its own: a record of what is known, so the receipt is committed
      const what = source.kind === 'file' ? `from the file ${source.path ?? 'brought from outside the project'}, which has no provenance record` : 'from a file no step recorded the making of';
      writeAssetMeta(root, rel, {
        provider: 'brought',
        request: { method: null, url: null, summary: { how: `finished by recipe ${recipe.id} revision ${recipe.revision}, run ${run}, ${what}: where it came from is not recorded` } }, createdAt, receipt: link, recipe,
      });
      done.records.push(rel);
      done.notes.push(`${rel} was made ${what}: its record says provider brought, with no licence; pixelriver provenance add ${rel} --source <capability> --how "<where it came from>" says where it came from (the receipt stays named)`);
    }
  }
  // the receipt is committed only while a committed record names it with its digest (one committed receipt per record),
  // or names the run as the one whose result it took the place of (a hand record written while the run was open)
  const dir = path.join(root, RUNS_DIR, run);
  const named = readAllAssetMeta(root).some((rec) => typeof rec.asset === 'string' && rec.asset.split('/')[0].toLowerCase() !== '.pixelriver' && ((isRecord(rec.receipt) && rec.receipt.run === run && rec.receipt.digest === digest) || (isRecord(rec.replaced) && rec.replaced.receipt === run)));
  if (named && !committedMatches(root, run, dir)) {
    try {
      done.committed = commitRun(root, run, dir);
    } catch (err) {
      done.notes.push(`the receipt was not committed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  // a fork's reused steps and picks: the receipts of the runs they came from go with it, as values
  if (named) {
    for (const origin of originsOwed(root, run)) {
      try {
        commitRun(root, origin, path.join(root, RUNS_DIR, origin));
      } catch (err) {
        done.notes.push(`the receipt of run ${origin}, which this run reuses, was not committed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  return done;
}

/**
 * The runs a run's reused steps and picks came from that are on this machine, sealed, and not committed as they are (an
 * open run is never committed: its log still grows, and the fork's own receipt carries what it reused).
 */
function originsOwed(root: string, run: string): string[] {
  return originRuns(path.join(root, RUNS_DIR, run, 'events.jsonl')).filter((o) => {
    const dir = path.join(root, RUNS_DIR, o);
    if (!existsSync(path.join(dir, 'header.json'))) return false;
    const r = readRun(root, o);
    return r !== null && !r.committed && r.sealed === true && !committedMatches(root, o, dir);
  });
}
