// Where the kept file of a take that another run holds is on this machine (a fork reuses the takes of the run it was
// forked from, and of that run's own parent), found by its hash: the kept copy in the holding run's folder when it has
// the hash recorded; else a file in the game with that hash that the holding run or a run the fork descends from shipped
// (the shipped result on a clone, where takes that were never approved are not); else none ("not on this machine", or
// changed: `changed` says the holding run's copy is there with another hash).
//
// A take word (`<run>:<step>[.<output>][:<attempt>[:<index>]]`, what `recipe run --bring` and a run request name) is
// read against what the input it is brought for wants: resolveTakeWord.
import { lstatSync } from 'node:fs';
import path from 'node:path';
import { isInt, isRecord } from '../guards.mts';
import { toPosix } from '../paths.mts';
import { runNow } from './choices.mts';
import { measureFacts } from './facts.mts';
import { hashFile } from './hash.mts';
import { readRun, RUNS_DIR } from './receipts.mts';
import { isProjectPath, RUN_ID_RE } from './run-events.mts';
import type { TakeOrigin } from './run-header.mts';
import { factsMissed } from './step-inputs.mts';
import type { FactMap, PortKind } from './step-types.mts';
import { currentTake, madeBy, takesOf } from './takes.mts';

/** A take as a fork names it: the run that holds it, its kept copy there (run-relative), its hash and its output's path. */
export type HeldTake = { run: string; take: string; hash: string; path: string | null };
/** Where a held take's file is: its kept copy in the holding run, or a shipped file in the game with its hash. */
export type TakeFile = { file: string; at: 'run' | 'game'; path: string };

/** The most runs a fork's line of parents is followed through. */
const MAX_LINEAGE = 32;

/**
 * The runs a run descends from, nearest first: its parent, that run's parent, and on (each read from this machine or
 * its committed copy); none for a run that is no fork.
 */
export function lineageOf(projectRoot: string, header: { id: string; parent: { run: string } | null }): string[] {
  const root = path.resolve(projectRoot);
  const out: string[] = [];
  let next = header.parent?.run ?? null;
  while (next !== null && RUN_ID_RE.test(next) && next !== header.id && !out.includes(next) && out.length < MAX_LINEAGE) {
    out.push(next);
    // as its files are now (readRun fresh): where a reused take's file is found follows this line
    const h = readRun(root, next, { fresh: true })?.header;
    next = h?.kind === 'recipe' ? (h.parent?.run ?? null) : null;
  }
  return out;
}

/** Whether a path is an ordinary file (never through a link at its end). */
function isFile(file: string): boolean {
  try {
    return lstatSync(file).isFile();
  } catch {
    return false;
  }
}

let previewHashes: Map<string, string> | undefined;

/**
 * One synchronous, read-only pass over the dock's options can ask about the same large mesh at every step.
 * Share the reads within that pass only. A later request needs the bytes again, even when the size and both
 * timestamps match: two in-place writes can fall in the same filesystem tick.
 */
export function withPreviewHashes<T>(read: () => T): T {
  const previous = previewHashes;
  previewHashes = new Map();
  try {
    return read();
  } finally {
    previewHashes = previous;
  }
}

/** A file's hash read by `name`'s extension, or null when it cannot be read. */
function hashOf(file: string, name: string): string | null {
  const key = `${file}\u0000${name}`;
  const had = previewHashes?.get(key);
  if (had !== undefined) return had;
  try {
    const hash = hashFile(file, name).hash;
    previewHashes?.set(key, hash);
    return hash;
  } catch {
    return null;
  }
}

/** Whether the holding run's kept copy of a take is there with another hash than the one recorded. */
export function heldTakeChanged(projectRoot: string, take: HeldTake): boolean {
  const kept = keptCopy(path.resolve(projectRoot), take);
  return kept !== null && isFile(kept) && hashOf(kept, take.path ?? take.take) !== take.hash;
}

/** The holding run's kept copy of a take, or null for a name that is not one. */
function keptCopy(root: string, take: HeldTake): string | null {
  return RUN_ID_RE.test(take.run) && !take.take.split('/').some((s) => s === '..' || s === '.' || s === '') ? path.join(root, RUNS_DIR, take.run, ...take.take.split('/')) : null;
}

/**
 * The file of a take another run holds, by its hash: its kept copy in that run when it has the hash recorded; else a
 * file in the game with that hash that the holding run or one of `runs` shipped (a `shipped` line); null when neither
 * is on this machine.
 */
export function heldTakeFile(projectRoot: string, take: HeldTake, runs: readonly string[]): TakeFile | null {
  const root = path.resolve(projectRoot);
  const kept = keptCopy(root, take);
  if (kept !== null && isFile(kept) && hashOf(kept, take.path ?? take.take) === take.hash) return { file: kept, at: 'run', path: toPosix(path.relative(root, kept)) };
  const seen = new Set<string>();
  for (const id of [take.run, ...runs]) {
    if (seen.has(id)) continue;
    seen.add(id);
    for (const e of readRun(root, id, { fresh: true })?.events ?? []) {
      if (e.type !== 'shipped' || e.hash !== take.hash || !isProjectPath(e.path)) continue;
      const abs = path.join(root, ...e.path.split('/'));
      if (isFile(abs) && hashOf(abs, e.path) === take.hash) return { file: abs, at: 'game', path: e.path };
    }
  }
  return null;
}

// ------------------------------------------------------------------------------------------------- take words

/** A take word: `<run id>:<step>[.<output>][:<attempt>[:<index>]]`. */
export const TAKE_WORD_RE = /^(\d{8}t\d{9}z-[0-9a-f]{6}):([a-z][a-z0-9-]{0,31})(?:\.([A-Za-z][A-Za-z0-9_-]{0,39}))?(?::([1-9]\d{0,5})(?::([1-9]\d{0,5}))?)?$/;
/** Where a run keeps a take: `steps/<step>/<attempt>/<file>`. */
const KEPT_TAKE_RE = /^steps\/[^/\\]+\/[1-9]\d*\/[^/\\]+$/;

/** A take word's parts; the output, the attempt and the index may be left out. */
export type TakeWordParts = { run: string; step: string; output?: string; attempt?: number; index?: number };
/** A take word, parsed; null when it is none. */
export function parseTakeWord(word: unknown): TakeWordParts | null {
  const m = typeof word === 'string' ? TAKE_WORD_RE.exec(word) : null;
  if (!m) return null;
  return { run: m[1], step: m[2], ...(m[3] !== undefined ? { output: m[3] } : {}), ...(m[4] !== undefined ? { attempt: Number(m[4]) } : {}), ...(m[5] !== undefined ? { index: Number(m[5]) } : {}) };
}
/** The word of a take, its output always named: one `--bring` takes as it is. */
export const takeWordFor = (t: TakeOrigin) => `${t.run}:${t.step}.${t.output}:${t.attempt}${t.index !== undefined ? `:${t.index}` : ''}`;

/** What an input wants of the file brought for it: its kind (`any`: whatever it is) and the facts it needs. */
export type InputWants = { kind: PortKind; needs: FactMap };
/** A take a word names, resolved: its kept file (checked against its recorded hash), the name its kind is read by, and the take. */
export type ResolvedTake = { file: string; name: string; hash: string; from: TakeOrigin; word: string };
/**
 * Why a take word names no take that can be brought: `word` (not a take word), `run` (no such run), `step` (the run has
 * no such step), `output` (the step makes no such output), `take` (no such take, or no one current take), `several`
 * (several outputs fit the input, or the attempt made several takes of one: `outputs` names them), `record` (the run's
 * record of the take does not read), `changed` (its kept file is missing or not the one recorded), `unfit` (it is not
 * what the input wants).
 */
export type TakeRefusal = { code: 'word' | 'run' | 'step' | 'output' | 'take' | 'several' | 'record' | 'changed' | 'unfit'; why: string; fix: string; outputs?: string[] };

/** One take as a word may name it: the run that holds its kept copy, the copy, hash and the output's path. */
type Found = { run: string; step: string; attempt: number; output: string; index?: number; take: string; hash: string; path: string | null };

/** The ways a file misses what an input wants: its kind, then each fact it needs (none: it fits). */
export function wantsMissed(wants: InputWants | null, file: string, name: string): string[] {
  if (!wants) return [];
  const facts = measureFacts(file, name);
  if (wants.kind !== 'any' && facts.kind !== wants.kind) return [`a file of kind ${wants.kind}, and it reads as ${facts.kind === 'file' ? 'no known kind of file' : `a ${facts.kind} file`}`];
  return factsMissed(wants.needs, facts);
}

/**
 * The take a word names, read against what the input it is brought for wants (null: anything). No attempt: the step's
 * current take (a pick step's pick); an attempt (and an index): that attempt's take. No output named: the one output of
 * the step that fits the input; several that fit are refused, naming them. The kept file is checked against the hash its
 * run recorded, and then against what the input wants.
 */
export function resolveTakeWord(projectRoot: string, word: string, wants: InputWants | null): { take: ResolvedTake } | { refused: TakeRefusal } {
  const root = path.resolve(projectRoot);
  const refused = (code: TakeRefusal['code'], why: string, fix: string, outputs?: string[]): { refused: TakeRefusal } => ({ refused: { code, why, fix, ...(outputs ? { outputs } : {}) } });
  const w = parseTakeWord(word);
  if (!w) return refused('word', `${word.slice(0, 60)} is not a take`, 'a take is written <run>:<step>[.<output>][:<attempt>[:<index>]] (pixelriver recipe status <run> lists a run\'s takes)');
  // as its files are now: the take a new run brings is decided here
  const r = readRun(root, w.run, { fresh: true });
  if (!r) return refused('run', `there is no run ${w.run}`, 'pixelriver recipe status lists the runs');
  const cur = r.header?.kind === 'recipe' ? runNow(root, w.run, { fresh: true }) : null;
  const sm = cur?.model.steps.get(w.step) ?? null;
  if (cur && !sm) return refused('step', `run ${w.run} has no step ${w.step}`, `pixelriver recipe status ${w.run} lists its steps`);
  const isChoose = sm?.body?.kind === 'choose';
  const made = sm ? madeBy(sm) : [];
  if (sm && w.output !== undefined && (isChoose || !made.includes(w.output))) return refused('output', `step ${w.step} of run ${w.run} makes no output ${w.output}`, isChoose ? `a pick step is named without an output: ${w.run}:${w.step}` : `its outputs: ${made.join(', ') || 'none'}`);
  // the takes of each output the word may mean
  const byOutput = new Map<string, Found[]>();
  const add = (f: Found) => byOutput.set(f.output, [...(byOutput.get(f.output) ?? []), f]);
  const fromTake = (t: { step: string; attempt: number; output: string; index?: number; run: string | null; take: string; hash: string; path: string | null }): Found => ({ run: t.run ?? w.run, step: t.step, attempt: t.attempt, output: t.output, ...(t.index !== undefined ? { index: t.index } : {}), take: t.take, hash: t.hash, path: t.path });
  if (w.attempt === undefined && cur && sm) {
    if (isChoose) {
      const t = currentTake(cur.model, w.step, null);
      if (t) add(fromTake(t));
      else byOutput.set('', []);
    } else {
      for (const o of w.output !== undefined ? [w.output] : made) {
        const t = currentTake(cur.model, w.step, o);
        if (t) add(fromTake(t));
        else if (takesOf(cur.model, w.step, o).length) byOutput.set(o, []);
      }
    }
  } else {
    const attempt = w.attempt ?? 1;
    const fin = r.events.find((ev) => ev.type === 'step-finished' && ev.step === w.step && ev.attempt === attempt && ev.outcome === 'done');
    for (const o of (Array.isArray(fin?.outputs) ? fin.outputs : []).filter(isRecord)) {
      if (typeof o.name !== 'string' || typeof o.take !== 'string' || typeof o.hash !== 'string') return refused('record', `run ${w.run}'s record of that take cannot be read`, `pixelriver receipt verify ${w.run} says why`);
      add({ run: w.run, step: w.step, attempt, output: o.name, ...(isInt(o.index) ? { index: o.index } : {}), take: o.take, hash: o.hash, path: typeof o.path === 'string' ? o.path : null });
    }
    // a step a fork reused: the takes its reuse carries
    if (!fin && cur && sm?.reused) for (const o of made) for (const t of takesOf(cur.model, w.step, o)) if (t.attempt === attempt) add(fromTake(t));
    if (w.output !== undefined) for (const k of [...byOutput.keys()]) if (k !== w.output) byOutput.delete(k);
    if (w.index !== undefined) for (const [k, list] of byOutput) byOutput.set(k, list.filter((f) => f.index === w.index));
  }
  const at = w.attempt !== undefined ? `attempt ${w.attempt} of step ${w.step}` : `step ${w.step}`;
  const named = (o: string) => `${w.run}:${w.step}.${o}${w.attempt !== undefined ? `:${w.attempt}` : ''}`;
  const outputs = [...byOutput.keys()];
  if (!outputs.length || outputs.every((o) => !byOutput.get(o)?.length)) {
    if (w.attempt === undefined && cur && outputs.length) return refused('take', `step ${w.step} of run ${w.run} has no one current take`, `name one: ${w.run}:${w.step}${w.output !== undefined ? `.${w.output}` : ''}:<attempt>[:<index>]`);
    return refused('take', `run ${w.run} has no such take`, `pixelriver recipe status ${w.run} lists its takes`);
  }
  // no output named and several made: the one that fits the input
  let output = outputs[0];
  if (outputs.length > 1) {
    const fits = outputs.filter((o) => {
      const f = byOutput.get(o)?.[0];
      if (!f) return false;
      const file = keptFileOf(root, f);
      return file !== null && wantsMissed(wants, file, f.path ?? f.take).length === 0;
    });
    if (fits.length !== 1) return refused(fits.length ? 'several' : 'unfit', fits.length ? `${at} of run ${w.run} made ${fits.length} outputs that fit: ${fits.join(', ')}` : `no output of ${at} of run ${w.run} is a file the input takes (${outputs.join(', ')})`, `name its output: ${(fits.length ? fits : outputs).map(named).join(' or ')}`, fits.length ? fits : outputs);
    output = fits[0];
  }
  const takes = byOutput.get(output) ?? [];
  if (takes.length !== 1) return refused('several', `${at} of run ${w.run} made ${takes.length} takes${output ? ` of ${output}` : ''}`, `name one: ${named(output)}${w.attempt === undefined ? ':<attempt>' : ''}:<index>`);
  const f = takes[0];
  const file = keptFileOf(root, f);
  if (file === null) return refused('record', `the take's kept file is not in its run's steps folder`, `pixelriver receipt verify ${f.run} says why`);
  const name = f.path ?? f.take;
  const hash = hashOf(file, name);
  if (hash !== f.hash) return refused('changed', `the take's kept file is ${hash === null ? 'missing' : 'not the one its run recorded'}`, `pixelriver receipt verify ${f.run} says what changed`);
  const from: TakeOrigin = { run: f.run, step: f.step, attempt: f.attempt, output: f.output, ...(f.index !== undefined ? { index: f.index } : {}) };
  const missed = wantsMissed(wants, file, name);
  if (missed.length) return refused('unfit', `take ${takeWordFor(from)} is not a file the input takes: it needs ${missed.join('; ')}`, 'bring a take or a file the input takes');
  return { take: { file, name, hash: f.hash, from, word: takeWordFor(from) } };
}

/** A found take's kept file, or null when its record names no place in its run's steps folder. */
function keptFileOf(root: string, f: Found): string | null {
  if (!KEPT_TAKE_RE.test(f.take) || f.take.split('/').some((s) => s === '..' || s === '.')) return null;
  return path.join(root, RUNS_DIR, f.run, ...f.take.split('/'));
}
