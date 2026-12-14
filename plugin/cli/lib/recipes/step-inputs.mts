// The inputs of one attempt of a recipe run's step, resolved and measured. Each port's references resolve by the recipe's rules:
// the first that resolves for a single port, every one for a list port; a take by its kept copy, a recipe input or a
// brought file by the run's copy; a take another run holds (a fork's reused step) by its kept copy there, else by the
// shipped file in the game with its hash (take-files.mts). A port with no reference that resolves is a problem when the
// step needs it.
//
// Before a step runs, each resolved input is measured against what its port needs (the facts its pinned contract's
// `needs` names): a fact the step that made the take promised, and kept, is taken as promised; every other fact is
// measured from the file (measureFacts) beside what this run's checks measured of the same file (by its hash). An input
// that misses is unfit: the stepper finishes the attempt failed (`input-unfit`) before anything is sent.
import path from 'node:path';
import { field, isRecord } from '../guards.mts';
import { factMeets, parseRef, portRequired, promisedValue } from './check.mts';
import { isJobPort, isServiceContract } from './contracts.mts';
import type { PlanInput } from './executors.mts';
import { factOf, measureFacts } from './facts.mts';
import { hashFile } from './hash.mts';
import { toPosix } from '../paths.mts';
import { RUNS_DIR } from './receipts.mts';
import type { TakeRef } from './run-events.mts';
import { own, askedSkips } from './run-header.mts';
import type { KeptFile, RecipeRunHeader } from './run-header.mts';
import type { FactValue } from './step-types.mts';
import { heldTakeFile, lineageOf } from './take-files.mts';
import { broughtFor, currentTake, madeBy, takesOf, throughRef } from './takes.mts';
import type { RunModel, Take } from './takes.mts';

/** A file the run keeps (an input, a brought file), absolute. */
export const keptPath = (root: string, run: string, kept: string) => path.join(root, RUNS_DIR, run, ...kept.split('/'));
export const isKept = (v: unknown): v is KeptFile => isRecord(v) && typeof v.kept === 'string' && typeof v.hash === 'string';
/** A take as an event names it. */
export const takeRef = (t: Take): TakeRef => ({ step: t.step, attempt: t.attempt, output: t.output, ...(t.index !== undefined ? { index: t.index } : {}), ...(t.run !== null ? { run: t.run } : {}) });
const isFact = (v: unknown): v is FactValue => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));

/** A reference's file (through the pass-through of a step the owner skipped), or null when it does not resolve. */
export function resolveRef(root: string, header: RecipeRunHeader, model: RunModel, given: string): { file: string; from: PlanInput['from'] } | null {
  const ref = throughRef(model.recipe, askedSkips(header), given);
  const r = parseRef(ref);
  if (!r) return null;
  if (r.kind === 'input') {
    const v = own(header.inputs, r.name);
    return isKept(v) ? { file: keptPath(root, header.id, v.kept), from: { input: r.name } } : null;
  }
  const target = model.steps.get(r.step);
  if (!target || target.state === 'skipped') return null;
  const output = r.output ?? (target.body?.kind === 'choose' ? null : (madeBy(target)[0] ?? null));
  const t = currentTake(model, r.step, output);
  if (!t) return null;
  // a take another run holds (a fork's reused step): its kept copy there, else the shipped file with its hash
  const held = t.run !== null ? heldTakeFile(root, { run: t.run, take: t.take, hash: t.hash, path: t.path }, lineageOf(root, header)) : null;
  return { file: held?.file ?? path.join(root, RUNS_DIR, t.run ?? header.id, ...t.take.split('/')), from: { take: takeRef(t) } };
}

/** A port of a step: its name, whether it takes a list, and whether the step needs a file for it. */
export type Port = { name: string; list: boolean; required: boolean };

/**
 * The file ports a step binds: a tool's or a check's typed by its pinned contract, agent work's by its needs (never a
 * list). A service step's job input reads no file (stepJobs).
 */
export function portsOf(model: RunModel, step: string): Port[] {
  const m = model.steps.get(step);
  const body = m?.body;
  if (!m || !body) return [];
  return Object.keys(body.needs).filter((name) => !isJobPort(m.contract?.inputs.find((p) => p.name === name))).map((name) => ({ name, list: m.contract?.inputs.find((p) => p.name === name)?.list === true, required: portRequired(model.recipe, body, name, m.contract) }));
}

/** A job a service step made at the provider, as a later step reads it: its id there and, when known, until when it is kept. */
export type JobRef = { job: string; step: string; keptUntil: string | null };

/**
 * The job a reference to a service step reads (`$step.<id>`): the job its current take's attempt made at the provider
 * (its finish's `provider.taskId`, the last job the operation made; when that is kept, from its `details.jobs`), or a
 * reused step's (its provider's); null when the step has no take, or its attempt names no job.
 */
export function jobOf(model: RunModel, ref: string): JobRef | null {
  const r = parseRef(ref);
  if (r?.kind !== 'step' || r.output !== null) return null;
  const target = model.steps.get(r.step);
  if (!target || target.state === 'skipped') return null;
  // until when the provider keeps it: the job's own word, else the operation's keptDays from the attempt's finish
  const keptDays = isServiceContract(target.contract) ? target.contract.service.operation.keptDays : undefined;
  const byDays = (finishedAt: unknown) => {
    const t = typeof finishedAt === 'string' ? Date.parse(finishedAt) : NaN;
    return keptDays !== undefined && Number.isFinite(t) ? new Date(t + keptDays * 86_400_000).toISOString() : null;
  };
  if (target.reused) {
    const id = field(target.reused.provider, 'taskId');
    const records = target.reused.records;
    return typeof id === 'string' && id ? { job: id, step: r.step, keptUntil: byDays(Array.isArray(records) ? field(records.at(-1), 'finishedAt') : undefined) } : null;
  }
  const t = currentTake(model, r.step, madeBy(target)[0] ?? null);
  const finished = t && t.run === null ? target.attempts.find((a) => a.attempt === t.attempt)?.finished : undefined;
  const id = field(finished?.provider, 'taskId');
  if (typeof id !== 'string' || !id) return null;
  const jobs = field(finished?.details, 'jobs');
  const kept = Array.isArray(jobs) ? jobs.filter((j) => field(j, 'job') === id).map((j) => field(j, 'keptUntil')).find((k) => typeof k === 'string') : undefined;
  return { job: id, step: r.step, keptUntil: typeof kept === 'string' ? kept : byDays(finished?.finishedAt) };
}

/**
 * The job each job input of a service step sends (its port's first reference that reads one), or the first such input
 * the step needs that reads none.
 */
export function stepJobs(model: RunModel, step: string): { jobs: Record<string, JobRef> } | { problem: string } {
  const m = model.steps.get(step);
  const jobs: Record<string, JobRef> = {};
  if (!m?.body || !m.contract) return { jobs };
  for (const port of m.contract.inputs) {
    if (!isJobPort(port)) continue;
    const refs = Object.hasOwn(m.body.needs, port.name) ? m.body.needs[port.name] : [];
    const found = refs.map((ref) => jobOf(model, ref)).find((j) => j !== null);
    if (found) jobs[port.name] = found;
    else if (!port.optional) return { problem: `step ${step}'s input ${port.name} reads no job: the service step it names made none that this run holds` };
  }
  return { jobs };
}

/** The resolved inputs of one attempt of a step, or the first port it needs that resolves to no file. */
export function stepInputs(root: string, header: RecipeRunHeader, model: RunModel, step: string): { inputs: PlanInput[] } | { problem: string } {
  const body = model.steps.get(step)?.body;
  if (!body) return { problem: `step ${step} has no body this run can read` };
  const inputs: PlanInput[] = [];
  for (const port of portsOf(model, step)) {
    const listed = Object.hasOwn(body.needs, port.name) ? body.needs[port.name] : [];
    // at the entry step a file brought for a port is what that port reads, whatever its references name
    const brought = header.entry === step ? own(header.brought, port.name) : undefined;
    // a check of the output a brought file stands for (the entry binds the same reference) reads the brought file
    const standsFor = (ref: string) => {
      const p = body.kind === 'check' ? broughtFor(model, ref) : null;
      const b = p !== null ? own(header.brought, p) : undefined;
      return p !== null && b ? { file: keptPath(root, header.id, b.kept), from: { brought: p } } : null;
    };
    const got = brought ? [{ file: keptPath(root, header.id, brought.kept), from: { brought: port.name } }] : listed.map((ref) => resolveRef(root, header, model, ref) ?? standsFor(ref)).filter((x) => x !== null);
    const used = port.list ? got : got.slice(0, 1);
    if (!used.length && port.required) return { problem: `step ${step}'s input ${port.name} resolves to no file` };
    used.forEach((u, i) => inputs.push({ name: port.name, ...(port.list ? { index: i + 1 } : {}), file: u.file, from: u.from }));
  }
  return { inputs };
}

/** The hash and size the run recorded for an input's file: its take's, or the kept copy's in the header; null when none is known. */
export function recordedOf(header: RecipeRunHeader, model: RunModel, input: PlanInput): { hash: string; bytes: number; name: string } | null {
  const from = input.from;
  if ('take' in from) {
    const t = takesOf(model, from.take.step, from.take.output).find((x) => x.attempt === from.take.attempt && (x.index ?? null) === (from.take.index ?? null) && x.run === (from.take.run ?? null));
    return t ? { hash: t.hash, bytes: t.bytes, name: t.path ?? t.take } : null;
  }
  const kept = 'input' in from ? own(header.inputs, from.input) : own(header.brought, from.brought);
  return isKept(kept) ? { hash: kept.hash, bytes: kept.bytes, name: kept.path ?? kept.file ?? kept.kept } : null;
}

/** What inputsNow finds: each input's hash now (null: unreadable), the files changed since recorded, the files missing. */
export type InputsNow = { hashes: Array<{ hash: string; bytes: number } | null>; changed: string[]; missing: string[] };

/**
 * Each input's file hashed now, beside what the run recorded for it: `changed` names the files (project-relative) whose
 * hash is not the recorded one (a kept take or input changed after it was measured), `missing` those that cannot be read.
 */
export function inputsNow(root: string, header: RecipeRunHeader, model: RunModel, inputs: readonly PlanInput[]): InputsNow {
  const out: InputsNow = { hashes: [], changed: [], missing: [] };
  for (const i of inputs) {
    const want = recordedOf(header, model, i);
    let now: { hash: string; bytes: number } | null = null;
    try {
      now = hashFile(i.file, want?.name ?? i.file);
    } catch {
      now = null;
    }
    out.hashes.push(now);
    const shown = toPosix(path.relative(root, i.file));
    if (!now) out.missing.push(shown);
    else if (want && want.hash !== now.hash) out.changed.push(shown);
  }
  return out;
}

/** The facts a fact map misses, each in words ("format "png", measured "jpeg""); none when every one is met. */
export function factsMissed(needs: Readonly<Record<string, FactValue>>, facts: Readonly<Record<string, unknown>>): string[] {
  return Object.entries(needs).flatMap(([fact, need]) => {
    const have = factOf(facts, fact);
    if (isFact(have) && factMeets(fact, need, have)) return [];
    return [`${fact} ${JSON.stringify(need)}, measured ${have === undefined || have === null ? `none (it reads as ${typeof facts.kind === 'string' ? `a ${facts.kind} file` : 'no known kind of file'})` : JSON.stringify(have)}`];
  });
}

/** What the attempt that made a take of this run promised of one fact, as its options gave it; null when it promised nothing. */
function promisedOf(model: RunModel, t: Take, fact: string): FactValue | null {
  if (t.run !== null) return null;
  const s = model.steps.get(t.step);
  const a = s?.attempts.find((x) => x.attempt === t.attempt);
  const ports = s?.contract ? s.contract.outputs : s?.body?.kind === 'agent' ? (s.body.outputs ?? []) : [];
  const promises = ports.find((o) => o.name === t.output)?.promises;
  const v = promises && Object.hasOwn(promises, fact) ? promises[fact] : undefined;
  if (v === undefined || !a) return null;
  const used = isRecord(a.finished?.resolved) ? a.finished.resolved : isRecord(a.started.options) ? a.started.options : {};
  return promisedValue(v, used, model.header.inputs);
}

/** The fact values this run's finished checks measured of a file with this hash. */
function checkedFacts(model: RunModel, hash: string): Record<string, FactValue> {
  const out: Record<string, FactValue> = {};
  for (const s of model.steps.values()) {
    if (s.kind !== 'check') continue;
    for (const a of s.attempts) {
      const inputs = a.started.inputs;
      if (a.stale || (a.outcome !== 'pass' && a.outcome !== 'fail') || !Array.isArray(inputs) || !inputs.some((i) => isRecord(i) && i.hash === hash)) continue;
      const measured = a.finished?.measured;
      if (isRecord(measured)) for (const [k, v] of Object.entries(measured)) if (isFact(v)) out[k] = v;
    }
  }
  return out;
}

/** An input that does not have what its port needs: the port (and index), the facts needed, what was measured and what missed. */
export type UnfitInput = { name: string; index?: number; needs: Record<string, FactValue>; measured: Record<string, unknown>; missed: string[] };

/**
 * The inputs of a planned attempt that miss what their ports need (none: every one fits). A fact the take's own step
 * promised (and the store held it to) is not measured again; the rest are measured from the file, beside what this run's
 * checks measured of it.
 */
export function unfitInputs(model: RunModel, step: string, inputs: readonly PlanInput[]): UnfitInput[] {
  const m = model.steps.get(step);
  const out: UnfitInput[] = [];
  for (const i of inputs) {
    const needs = m?.contract?.inputs.find((p) => p.name === i.name)?.needs ?? {};
    if (!Object.keys(needs).length) continue;
    const from = i.from;
    const take = 'take' in from ? (takesOf(model, from.take.step, from.take.output).find((t) => t.attempt === from.take.attempt && (t.index ?? null) === (from.take.index ?? null) && t.run === (from.take.run ?? null)) ?? null) : null;
    const open: Record<string, FactValue> = {};
    for (const [fact, need] of Object.entries(needs)) {
      const promised = take ? promisedOf(model, take, fact) : null;
      if (promised === null || !factMeets(fact, need, promised)) open[fact] = need;
    }
    if (!Object.keys(open).length) continue;
    const measured: Record<string, unknown> = { ...(take ? checkedFacts(model, take.hash) : {}), ...measureFacts(i.file, take ? (take.path ?? take.take) : i.file) };
    const missed = factsMissed(open, measured);
    if (missed.length) out.push({ name: i.name, ...(i.index !== undefined ? { index: i.index } : {}), needs: { ...needs }, measured, missed });
  }
  return out;
}

/** Unfit inputs in one line: "input image needs format "png", measured "jpeg"". */
export function unfitWords(unfit: readonly UnfitInput[]): string {
  return unfit.map((u) => `input ${u.name}${u.index !== undefined ? ` ${u.index}` : ''} needs ${u.missed.join('; ')}`).join('; ');
}
