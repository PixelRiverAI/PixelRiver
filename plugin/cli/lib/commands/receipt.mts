// `pixelriver receipt show <run id | asset path> [--json]`: one receipt in words: the command and who ran it, every
// option value, the files it read and wrote with their content hashes and measured facts, the provider and its job
// id, and where the copies it kept are. An asset path shows the asset's newest receipt and says how many older ones it
// has, and the receipts it was made from; a file derived from another (pixelriver provenance derive) with no receipt of
// its own shows its source's, after the line that says so; an outside file is named by its base name alone.
// A recipe run is shown step by step in the order of its recipe (each stage and step with its state, every attempt
// with its cause and outcome, the takes with their fingerprints and facts, picks and approvals with who and why, and
// what the run waits on); --json adds its computed state (`computed`).
// `pixelriver receipt verify [<run id>…] [--json]`: every run (or the ones named) checked as ../recipes/receipts.mts
// verifyRun checks it (its header; that no line of its log was changed, removed or added after its end, each line
// carrying a fingerprint of the one before; every kept copy; that a one-step run was finished), and the fingerprint of
// the whole log each provenance record names compared with the log's own (`digest-mismatch`): the lines cannot cover a
// log's own last line, so an edit to it shows here, from outside the log. A record whose run is not on this machine (a
// clone, a cleared .pixelriver/) is listed, and is not a problem; a record that cannot be read, or whose receipt link
// is damaged, is. A run this machine has only as its committed copy (pixelriver/receipts/<run id>/, values only) is
// checked for its chain and its fingerprint, and its kept copies are said to be not on this machine, never missing.
// Exit 1 when anything is wrong.
import path from 'node:path';
import { errorCode, isRecord } from '../guards.mts';
import { AGENT_OUTPUT_BUDGET, CliError, count, escapeLine, usage } from '../output.mts';
import { foldCase } from '../paths.mts';
import { libraryData, recordLink, runProblems, shortHash, stepTypeOf, unreadableRecords } from '../recipes/library.mts';
import type { LibraryAsset, LibraryProblem } from '../recipes/library.mts';
import { committedRunDir } from '../recipes/committed.mts';
import { listCommittedOnly, listRuns, readRun, RUN_ID_RE, RUNS_DIR, verifyRun } from '../recipes/receipts.mts';
import type { ReusedTake, RunEvent, RunState } from '../recipes/receipts.mts';
import type { RunView, WaitsOn } from '../recipes/run-state.mts';
import { isRefusalMeasure, refusalWords } from '../recipes/run-events.mts';
import { bodyOf, pinnedRecipe, skipAsker, skipWho } from '../recipes/run-header.mts';
import type { RecipeRunHeader } from '../recipes/run-header.mts';
import { askedSkip, checkName } from '../recipes/takes.mts';
import { readAllAssetMeta } from '../services/provenance.mts';
import { commandWords, gameRoot, noReceiptWords } from './library.mts';
import type { CommandContext } from './index.mts';

const USAGE = 'usage: pixelriver receipt show <run id | asset path> [--json] | pixelriver receipt verify [<run id>…] [--json]';
/** The longest option value the text shows whole (--json has every value whole). */
const MAX_VALUE = 400;
const LIBRARY_FIX = 'pixelriver library names each asset\'s newest run (a run id looks like 20261204t101502123z-a1b2c3); --json lists every run';
const WHO: Readonly<Record<string, string>> = Object.freeze({ cli: 'the PixelRiver command line', agent: 'the agent', person: 'you' });

const notFound = (message: string, fix: string = LIBRARY_FIX) => new CliError(message, 1, { error: { code: 'receipt-not-found', fix } });
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const codeText = (err: unknown) => String(errorCode(err) ?? (err instanceof Error ? err.message : err));
const runsFolder = RUNS_DIR.split(path.sep).join('/');

/** A run id as typed (any case), or null when the word is not one. */
const runIdOf = (word: string) => (RUN_ID_RE.test(word.toLowerCase()) ? word.toLowerCase() : null);

/** A value on one line, cut at MAX_VALUE characters. */
function valueText(v: unknown): string {
  const s = JSON.stringify(v) ?? String(v);
  return s.length > MAX_VALUE ? `${s.slice(0, MAX_VALUE)}… (${s.length} characters; --json has it whole)` : s;
}

/** A file's place: its project path, or its base name outside the project. */
const placeText = (f: Record<string, unknown>) => (typeof f.path === 'string' ? f.path : `${String(f.file)} (outside the project)`);
const nameText = (f: Record<string, unknown>) => `${String(f.name)}${typeof f.index === 'number' ? ` ${f.index}` : ''}`;

/** An output's facts on one line: kind and format, then each measured fact. */
function factsText(facts: unknown): string {
  if (!isRecord(facts)) return 'no facts';
  return Object.entries(facts).filter(([k]) => k !== 'kind').map(([k, v]) => {
    if (Array.isArray(v)) return `${k} ${v.length > 10 ? `${v.slice(0, 10).join(', ')}, …` : v.join(', ') || 'none'}`;
    return `${k} ${String(v)}`;
  }).reduce((line, part) => `${line}, ${part}`, String(facts.kind ?? 'file'));
}

/** One step attempt of a run, as `receipt show --json` gives it. */
type AttemptView = {
  step: string; attempt: number; type: string | null; command: string | null; who: string | null; outcome: string | null;
  options: unknown; inputs: unknown[]; outputs: unknown[]; provider: unknown; cost: unknown; details: unknown; notes: unknown[];
  startedAt: string | null; finishedAt: string | null;
};

function attemptsOf(run: RunState): AttemptView[] {
  const contract = run.header?.step?.contract ?? null;
  return run.steps.flatMap((s) => s.attempts.map((a) => {
    const started: RunEvent | null = a.started;
    const finished: RunEvent | null = a.finished;
    const type = stepTypeOf(run, started);
    return {
      step: s.id,
      attempt: a.attempt,
      type,
      command: contract && contract.id === type ? contract.command : null,
      who: str(started?.who),
      outcome: str(finished?.outcome),
      // a recipe run's finish holds the options as the command used them; a one-step receipt's start does
      options: isRecord(finished?.resolved) ? finished.resolved : (started?.options ?? null),
      inputs: Array.isArray(started?.inputs) ? started.inputs : [],
      outputs: Array.isArray(finished?.outputs) ? finished.outputs : [],
      provider: finished?.provider ?? null,
      cost: finished?.cost ?? null,
      details: finished?.details ?? null,
      notes: Array.isArray(finished?.notes) ? finished.notes : [],
      startedAt: str(finished?.startedAt) ?? started?.at ?? null,
      finishedAt: str(finished?.finishedAt),
    };
  }));
}

/** The text of one step attempt. */
function attemptText(a: AttemptView, optionOrder: readonly string[]): string[] {
  const who = a.who ? (WHO[a.who] ?? a.who) : 'unknown';
  const lines = [`made by: ${a.command ?? `pixelriver ${commandWords(a.type)}`}, run by ${who}, ${a.startedAt ?? '?'} to ${a.finishedAt ?? 'not finished'}${a.outcome ? ` (${a.outcome})` : ''}`];
  const p = isRecord(a.provider) ? a.provider : null;
  if (p) {
    const parts = [str(p.id), str(p.capability), p.model ? `model ${String(p.model)}` : null, p.taskId ? `job ${String(p.taskId)}` : null, p.plan ? `plan ${String(p.plan)}` : null, p.credential ? `key ${String(p.credential)}` : null];
    lines.push(`provider: ${parts.filter(Boolean).join(', ')}`);
  } else lines.push('provider: none (it called no service)');
  if (isRecord(a.cost)) lines.push(`cost: ${valueText(a.cost)}`);
  const options = isRecord(a.options) ? a.options : {};
  const names = [...optionOrder.filter((n) => n in options), ...Object.keys(options).filter((n) => !optionOrder.includes(n))];
  const unset = names.filter((n) => options[n] === null);
  const set = names.filter((n) => options[n] !== null);
  lines.push(set.length ? 'options:' : 'options: none set');
  for (const n of set) lines.push(`  ${n}: ${valueText(options[n])}`);
  if (unset.length) lines.push(`  unset: ${unset.join(', ')}`);
  lines.push(a.inputs.length ? 'files it read:' : 'files it read: none');
  for (const f of a.inputs) if (isRecord(f)) lines.push(`  ${nameText(f)}: ${placeText(f)} ${String(f.hash)} (${count(Number(f.bytes), 'byte')})`);
  lines.push(a.outputs.length ? 'files it wrote:' : 'files it wrote: none');
  for (const f of a.outputs) {
    if (!isRecord(f)) continue;
    lines.push(`  ${nameText(f)}: ${placeText(f)} ${String(f.hash)} (${count(Number(f.bytes), 'byte')}); ${factsText(f.facts)}`);
    lines.push(`    kept copy: ${String(f.take)}`);
  }
  for (const n of a.notes) lines.push(`note: ${escapeLine(n)}`);
  if (a.details !== null) lines.push(`details: ${valueText(a.details)}`);
  return lines;
}

/** What a recipe run waits on, in words. */
function waitsText(w: WaitsOn): string {
  if (w === null) return 'nothing';
  switch (w.kind) {
    case 'agent': return `the agent's work at step ${w.step}`;
    case 'pick': return `a pick among the takes of step ${w.step}`;
    case 'unclear': return `a word on step ${w.step}: its paid call may have been billed and its result is not known`;
    case 'failed': return `a word on step ${w.step}, which failed`;
    case 'approval': return `the approval of result ${w.result}${w.checkFailed ? ` by the person: ${checkName(w.check ?? '')} failed on it` : ''}`;
    default: return `a path for result ${w.result} in the game`;
  }
}

/** An open recipe run's standing in words: working (on what), waiting (on what), stuck (why), cancelled, or done but for its seal. */
function openRunText(view: RunView): string {
  switch (view.status) {
    case 'working': return `open, working: ${view.next.length ? `step ${view.next.join(', ')} can run` : view.ship.length ? `result ${view.ship.join(', ')} is to be shipped` : 'a step is running'}`;
    case 'waiting': return `open, waiting on ${waitsText(view.waitsOn)}`;
    case 'cancelled': return 'cancelled, not sealed yet';
    case 'stuck': return `open and stuck: ${view.stuck.map((s) => `step ${s.step}: ${s.why}`).join('; ') || 'nothing can go on'}`;
    default: return 'open, every step done: only its seal is left';
  }
}

/** A take named on one line: its output and index, its attempt, its step, and the run that holds it when another does. */
const takeText = (t: Record<string, unknown>) => `${e(t.output)}${typeof t.index === 'number' ? ` ${t.index}` : ''} of attempt ${e(t.attempt)} of ${e(t.step)}${typeof t.run === 'string' ? ` (run ${e(t.run)})` : ''}`;
/** Text read from a log or a header, on one line (a line feed in it can never start a line of its own). */
const e = (v: unknown) => escapeLine(v);

/** The operation a service step runs in a run (`<capability id>:<operation>`, its body's in the variant in force), or null. */
function operationOf(header: RecipeRunHeader, step: string): string | null {
  const s = pinnedRecipe(header.recipe)?.steps.find((x) => x.id === step);
  const b = s ? bodyOf(s, header.variants) : null;
  return b?.body.kind === 'service' ? b.body.type : null;
}

/**
 * What ran a reused step's attempt itself: the provider its own record names (a fork's reuse line carries it per
 * attempt), else the provider the attempt in the run it came from finished with; null for a step that called no
 * service (a local step, an agent's work); undefined when neither is on this machine (a clone of an older fork).
 */
function reusedRanBy(root: string, ev: RunEvent): Record<string, unknown> | null | undefined {
  const from = isRecord(ev.from) ? ev.from : null;
  const records = Array.isArray(ev.records) ? ev.records.filter(isRecord) : [];
  const rec = records.find((r) => r.attempt === from?.attempt) ?? records.at(-1);
  if (rec && Object.hasOwn(rec, 'provider')) return isRecord(rec.provider) && str(rec.provider.id) ? rec.provider : null;
  const other = from && typeof from.run === 'string' && RUN_ID_RE.test(from.run) ? readRun(root, from.run) : null;
  const a = other?.steps.find((s) => s.id === from?.step)?.attempts.find((x) => x.attempt === from?.attempt);
  if (!a?.finished) return undefined;
  const p = a.finished.provider;
  return isRecord(p) && str(p.id) ? p : null;
}

/** A recipe run step by step, in the order of its recipe: each step's state and attempts, the takes, picks, approvals and what it waits on. */
function recipeRunText(root: string, run: RunState): string[] {
  const header = run.header;
  const view = run.computed;
  if (!header || header.kind !== 'recipe' || !view) return [];
  const lines = [`recipe ${e(header.recipe.id)} revision ${header.recipe.revision} (${header.recipe.source}), its files' fingerprint ${shortHash(header.recipe.hash)}${header.preset ? `, preset ${e(header.preset)}` : ''}${header.purpose ? `, ${header.purpose}` : ''}${header.aspect ? `, aspect ${e(header.aspect)}` : ''}${header.batch ? `, batch ${e(header.batch)}` : ''}`];
  const inputs = Object.entries(header.inputs).map(([k, v]) => `${e(k)} ${isRecord(v) && typeof v.kept === 'string' ? `${e(placeText(v))} ${shortHash(String(v.hash))}` : e(valueText(v))}`);
  lines.push(inputs.length ? `inputs: ${inputs.join('; ')}` : 'inputs: none');
  if (header.entry) lines.push(`started at step ${e(header.entry)}${Object.keys(header.brought).length ? `, brought: ${Object.entries(header.brought).map(([k, f]) => `${e(k)} ${e(placeText(f))} ${shortHash(f.hash)}`).join('; ')}` : ''}`);
  if (header.stopAt) lines.push(`stops at step ${e(header.stopAt)}`);
  if (header.skip?.length) lines.push(`skips step ${header.skip.map((x) => e(x)).join(', ')}: ${e(skipWho(skipAsker(header)))}, never run`);
  if (header.parent) lines.push(`forked from run ${e(header.parent.run)} at step ${e(header.parent.step)}`);
  let stage: string | null = null;
  for (const s of view.steps) {
    if (s.stage !== stage) {
      stage = s.stage;
      lines.push(`stage ${e(s.stage)}:`);
    }
    const what = s.kind === 'agent' ? 'agent work' : s.kind === 'choose' ? 'choose' : `${s.kind ?? '?'} ${e(s.stepType ?? (s.kind === 'service' ? operationOf(header, s.id) : null) ?? '?')}`;
    lines.push(`  step ${e(s.id)} (${what}${s.variant ? `, variant ${e(s.variant)}` : ''}): ${askedSkip(s.skipped) ? `${e(skipWho(skipAsker(header)))}, never run` : `${s.state}${s.skipped ? ` (${s.skipped})` : ''}`}${s.retryDue ? ', a retry is due' : ''}${s.reused ? ', reused from the parent run' : ''}`);
    const attempts = run.steps.find((x) => x.id === s.id)?.attempts ?? [];
    for (const a of attempts) {
      const f = a.finished;
      const stale = s.live.includes(a.attempt) ? '' : ', stale (work upstream came after it)';
      const err = isRecord(f?.error) ? `: ${e(f.error.code)}: ${e(f.error.message)}${isRefusalMeasure(f.error.measured) ? ` (measured: ${refusalWords(f.error.measured)})` : ''}` : '';
      lines.push(`    attempt ${a.attempt} (${e(a.started?.cause ?? '?')}${stale}): ${f ? `${e(f.outcome)}${err}` : 'not finished'}, ${e(a.started?.at ?? '?')}${f ? ` to ${e(f.finishedAt)}` : ''}`);
      const p = isRecord(f?.provider) ? f.provider : null;
      if (p) lines.push(`      provider: ${e([str(p.id), str(p.capability), p.model ? `model ${String(p.model)}` : null, p.taskId ? `job ${String(p.taskId)}` : null].filter(Boolean).join(', '))}`);
      if (isRecord(f?.cost)) lines.push(`      cost: ${e(valueText(f.cost))}`);
      const opts = isRecord(f?.resolved) ? f.resolved : a.started?.options;
      if (isRecord(opts) && Object.keys(opts).length) lines.push(`      options: ${Object.entries(opts).filter(([, v]) => v !== null).map(([k, v]) => `${e(k)} ${e(valueText(v))}`).join('; ') || 'none set'}`);
      if (isRecord(f?.measured)) lines.push(`      measured: ${e(valueText(f.measured))}`);
      for (const o of Array.isArray(f?.outputs) ? f.outputs : []) if (isRecord(o)) lines.push(`      ${e(nameText(o))}: ${e(o.take)} ${shortHash(String(o.hash))} (${count(Number(o.bytes), 'byte')}); ${e(factsText(o.facts))}`);
      for (const n of Array.isArray(f?.notes) ? f.notes : []) lines.push(`      note: ${e(n)}`);
    }
    for (const ev of run.events) {
      if (ev.step !== s.id) continue;
      if (ev.type === 'picked' && isRecord(ev.take)) lines.push(`    picked: ${takeText(ev.take)}, by ${e(ev.by)} via ${e(ev.via)}${typeof ev.why === 'string' ? `: ${e(ev.why)}` : ''}`);
      if (ev.type === 'step-reused' && isRecord(ev.from)) {
        lines.push(`    reused from run ${e(ev.from.run)}, step ${e(ev.from.step)} attempt ${e(ev.from.attempt)}`);
        // the reused step's own record, as the fork's line carries it (whole without the run it came from). The line's
        // provider is the one its takes were made by, walked back (a clean of a painted take carries the painter's):
        // the step line names what ran the step itself
        const p = isRecord(ev.provider) ? ev.provider : null;
        const words = (x: Record<string, unknown>) => e([str(x.id), str(x.capability), x.model ? `model ${String(x.model)}` : null].filter(Boolean).join(', '));
        const ran = reusedRanBy(root, ev);
        if (ran === undefined) {
          if (p) lines.push(`      made from the takes of: ${words(p)} (what ran this step itself is not on this machine)`);
        } else if (ran !== null) lines.push(`      provider: ${words(ran)}`);
        else {
          const rec = (Array.isArray(ev.records) ? ev.records.filter(isRecord) : []).find((r) => isRecord(ev.from) && r.attempt === ev.from.attempt);
          lines.push(`      ran by: ${rec?.who === 'agent' ? 'the agent' : 'PixelRiver on this machine'}, calling no service${p ? `; what it read was made by ${words(p)}` : ''}`);
        }
        for (const r of Array.isArray(ev.records) ? ev.records.filter(isRecord) : []) {
          lines.push(`      attempt ${e(r.attempt)} there: ${e(r.outcome ?? '?')}, by ${e(r.who)}, ${e(r.startedAt)}${typeof r.finishedAt === 'string' ? ` to ${e(r.finishedAt)}` : ''}`);
          if (isRecord(r.cost)) lines.push(`        cost: ${e(valueText(r.cost))}`);
          const opts = isRecord(r.resolved) ? r.resolved : r.options;
          if (isRecord(opts) && Object.keys(opts).length) lines.push(`        options: ${Object.entries(opts).filter(([, v]) => v !== null).map(([k, v]) => `${e(k)} ${e(valueText(v))}`).join('; ') || 'none set'}`);
          for (const n of Array.isArray(r.notes) ? r.notes : []) lines.push(`        note: ${e(n)}`);
        }
      }
      if (ev.type === 'pick-reused' && isRecord(ev.take) && isRecord(ev.from)) lines.push(`    pick reused from run ${e(ev.from.run)}: ${e(ev.take.name)}${typeof ev.take.index === 'number' ? ` ${ev.take.index}` : ''} of attempt ${e(ev.take.attempt)} of ${e(ev.take.step)}${typeof ev.by === 'string' ? `, picked there by ${e(ev.by)}${typeof ev.via === 'string' ? ` via ${e(ev.via)}` : ''}${typeof ev.why === 'string' ? `: ${e(ev.why)}` : ''}` : ''}`);
      if (ev.type === 'handed') lines.push(`    handed to the ${e(ev.to)}: ${e(ev.what)}`);
    }
  }
  for (const r of view.results) {
    const verdict = r.setAside ? `set aside by ${r.setAside.by}${r.setAside.why ? `: ${e(r.setAside.why)}` : ''}` : r.approved ? `approved by ${r.approved.by} via ${r.approved.via}${r.approved.rule ? ` under "${e(r.approved.rule)}"` : ''}${r.approved.why ? `: ${e(r.approved.why)}` : ''}` : 'not approved';
    const take = r.take ? `${takeText(r.take)} ${shortHash(r.take.hash)}` : 'no take yet';
    const failed = `${r.failedChecks.length ? `; ${r.failedChecks.map(checkName).join(', ')} failed on it` : ''}${r.skippedChecks.length ? `; not checked: step ${r.skippedChecks.map((x) => e(x)).join(', ')} ${e(skipWho(skipAsker(header)))}, never run` : ''}`;
    const parts = r.parts.length ? `; its part${r.parts.length === 1 ? '' : 's'} ${r.parts.map((p) => `${p.name}${p.shipped ? ` shipped to ${e(p.shipped.path)}` : ''}`).join(', ')}` : '';
    lines.push(`result ${e(r.name)}: ${take}; ${verdict}${failed}${r.shipped ? `; shipped to ${e(r.shipped.path)}` : r.out ? `; to ship to ${e(r.out)}` : ''}${parts}`);
  }
  if (view.outside.length) lines.push(`not this run's: result ${view.outside.map(e).join(', ')} (it runs none of the steps they come from or that read them)`);
  if (view.cancelled) lines.push(`cancelled${run.events.filter((x) => x.type === 'cancelled').map((x) => (typeof x.why === 'string' ? `: ${e(x.why)}` : '')).join('')}`);
  for (const p of view.problems) lines.push(`note: ${e(p)}`);
  return lines;
}

/** Why an asset has no receipt here, and what applies to it (never to make it again: a paid call would be paid twice). */
function noReceipt(a: LibraryAsset): CliError {
  const record = 'its provenance record (in pixelriver/provenance/) is what this machine has of how it was made';
  if (a.matches === 'receipt not on this machine') {
    const changed = a.recordMatches === false ? '; the file has changed since its record' : '';
    return notFound(`${a.path} has no receipt on this machine: its provenance record names run ${a.missingRun}, which was made on another machine or cleared from .pixelriver/${changed}`, record);
  }
  const why = noReceiptWords(a);
  if (a.record?.derivedFrom) return notFound(`${a.path} has no receipt here: it was derived from ${a.record.derivedFrom.asset}, which has no receipt on this machine`, record);
  if (a.record?.byHand) return notFound(`${a.path} has no receipt: it was recorded by hand (pixelriver provenance add), so no PixelRiver command made it`, 'its provenance record (in pixelriver/provenance/) says how it was made');
  if (why === 'recorded without a receipt') return notFound(`${a.path} has no receipt: it was recorded without one (its receipt could not be written when it was made, or it was recorded by hand)`, record);
  return notFound(`${a.path} has no receipt: it was made before PixelRiver kept receipts`, record);
}

/** The lines that name the receipts an asset was made from, one level. */
function madeFromLines(a: LibraryAsset | null): string[] {
  if (!a) return [];
  return a.madeFrom.filter((m) => m.via === 'input').map((m) => `made from ${m.path ?? 'a file outside the project'}: run ${m.run} (pixelriver receipt show ${m.run})`);
}

/** `receipt show`: the run named, or the newest receipt of the asset named. */
function show(root: string, cwd: string, words: string[]) {
  const word = words.length === 1 ? words[0] : '';
  if (!word) usage(`pixelriver receipt show takes one run id or asset path. ${USAGE}`);
  let id = runIdOf(word);
  let asset: LibraryAsset | null = null;
  let named: string | null = null;
  let older: string[] = [];
  let derived: { asset: string; processing: string; run: string; path: string | null } | null = null;
  if (!id) {
    const paths = [...new Set([path.relative(root, path.resolve(cwd, word)), word].map((p) => p.split(path.sep).join('/').replace(/^(\.\/)+/, '')))];
    // an outside file is named by its base name alone: a word with a folder part names a project path
    const bare = !/[\\/]/.test(word);
    const lib = libraryData(root, { only: { paths, name: bare ? word : null } });
    const keys = paths.map((p) => foldCase(p));
    asset = lib.assets.find((a) => keys.includes(foldCase(a.path)) && a.state !== 'retired') ?? lib.assets[0] ?? null;
    const out = asset ? null : lib.outside[0] ?? null;
    if (!asset && !out) throw notFound(`"${word}" is no run id, and no receipt or provenance record names it as an asset`);
    const receipts = asset ? asset.receipts : out ? out.receipts : [];
    const source = asset?.matches === 'receipt of its source' ? asset.madeFrom.find((m) => m.via === 'derived') : undefined;
    named = asset ? asset.path : out ? out.file : null;
    if (asset && source) {
      // derived from a file whose receipt is here: that receipt, after the line that says how the file was made from it
      derived = { asset: asset.record?.derivedFrom?.asset ?? source.path ?? '?', processing: asset.record?.derivedFrom?.processing ?? '', run: source.run, path: source.path };
      id = source.run;
    } else {
      if (asset && !receipts.length) throw noReceipt(asset);
      id = receipts[0].id;
      older = receipts.slice(1).map((r) => r.id);
    }
  }
  // as its files are now: the receipt's problems are what verify says
  const run = readRun(root, id, { fresh: true });
  if (!run) throw notFound(`there is no run ${id} in ${runsFolder}`);
  const problems = runProblems(run);
  const attempts = attemptsOf(run);
  const data = {
    id: run.id,
    dir: run.dir,
    asset: named,
    derivedFrom: derived,
    madeFrom: asset ? asset.madeFrom : [],
    older: older.length,
    olderRuns: older,
    kind: run.header?.kind ?? null,
    createdAt: run.header?.createdAt ?? null,
    by: run.header?.by ?? null,
    sealed: run.sealed,
    state: run.state,
    digest: run.digest,
    steps: attempts,
    /** A recipe run's computed state: each step's state, the results, what it waits on. */
    computed: run.computed,
    problems,
  };
  const optionOrder = run.header?.step?.contract.options.map((o) => o.name) ?? [];
  const status = run.sealed === null ? 'could not be read' : run.sealed ? `finished (${run.state ?? 'no valid state'}), its log's fingerprint ${shortHash(data.digest)}` : run.computed ? openRunText(run.computed) : 'never finished';
  const of = derived ? (derived.path ?? derived.asset) : named;
  const body = [
    ...(derived ? [`${named} has no receipt of its own: it was derived from ${derived.asset} by: ${derived.processing || 'no words recorded'}`] : []),
    `receipt ${run.id}${of ? ` of ${of}` : ''}: ${status}`,
  ];
  if (run.header?.kind === 'recipe') body.push(...recipeRunText(root, run));
  else {
    for (const a of attempts) body.push(...attemptText(a, optionOrder));
    if (!attempts.length) body.push('its log holds no step');
  }
  body.push(run.committed ? `a committed copy of the receipt (${run.dir}), its values only: its kept copies are not on this machine` : `kept copies in ${run.dir}/steps/`);
  const tail = [...problems.map((p) => `problem: ${p.code}: ${p.message}`), ...madeFromLines(asset)];
  if (older.length) tail.push(`older receipts of ${named}: ${older.length} (${older.slice(0, 3).join(', ')}${older.length > 3 ? ', …' : ''})`);
  tail.push(`next: pixelriver receipt verify ${run.id} checks its log and kept copies${older.length ? '; pixelriver receipt show <run id> shows an older one' : ''}`);
  const cut = `… the rest is cut (the text stops near ${AGENT_OUTPUT_BUDGET} characters): pixelriver receipt show ${run.id} --json has it whole`;
  const room = AGENT_OUTPUT_BUDGET - tail.reduce((s, l) => s + l.length + 1, 0) - cut.length - 1;
  let text = body.join('\n');
  if (text.length > room) text = `${text.slice(0, room)}\n${cut}`;
  return { data, text: [text, ...tail].join('\n') };
}

type VerifyProblem = { code: string; message: string; line?: number; take?: string; asset?: string };
type VerifiedRun = { id: string; ok: boolean; committed: boolean; notHere: number; reused?: ReusedTake[]; sealed: boolean | null; state: string | null; digest: string | null; problems: VerifyProblem[] };

/** A verify problem in a person's words. */
const VERIFY_WORDS: Readonly<Record<string, string>> = Object.freeze({ 'cut-tail': 'harmless: the next write removes it', 'no-final-newline': 'harmless: the next write adds it' });

/** `receipt verify`: every run (or those named), and the receipts the provenance records name. */
function verify(root: string, words: string[]) {
  const named = words.map((w) => {
    const id = runIdOf(w);
    if (!id) throw notFound(`"${w}" is not a run id`);
    return id;
  });
  const problems: LibraryProblem[] = [];
  let local = new Set<string>();
  try {
    local = new Set(listRuns(root));
  } catch (err) {
    if (named.length) throw err;
    problems.push({ code: 'runs-unreadable', message: err instanceof Error ? err.message : codeText(err) });
  }
  // a run this machine does not have is checked from its committed copy
  for (const id of listCommittedOnly(root)) local.add(id);
  for (const id of named) if (!local.has(id)) throw notFound(`there is no run ${id} in ${runsFolder} or pixelriver/receipts`);
  const ids = named.length ? [...new Set(named)] : [...local];
  const runs: VerifiedRun[] = ids.map((id) => {
    let v;
    try {
      v = verifyRun(root, id);
    } catch (err) {
      return { id, ok: false, committed: false, notHere: 0, sealed: null, state: null, digest: null, problems: [{ code: 'log-unreadable', message: `the run could not be read (${codeText(err)})` }] };
    }
    if (!v) return { id, ok: false, committed: false, notHere: 0, sealed: null, state: null, digest: null, problems: [{ code: 'log-unreadable', message: 'the run could not be read' }] };
    // one cause once: a damaged or missing header is not also reported as changed
    const headerDamaged = v.problems.some((p) => p.code === 'header-damaged');
    const own: VerifyProblem[] = v.problems.filter((p) => !(headerDamaged && p.code === 'header-changed')).map((p) => ({ ...p }));
    // a run this machine has whose committed copy is there too: the copy is checked as well, and must be the run's
    const extra: VerifyProblem[] = [];
    if (!v.committed && committedRunDir(root, id)) {
      const copy = verifyRun(root, id, { committed: true });
      for (const p of copy?.problems ?? []) if (p.code !== 'cut-tail' && p.code !== 'no-final-newline') extra.push({ ...p, code: `committed-${p.code}`, message: `its committed copy in pixelriver/receipts/${id}: ${p.message}` });
      if (copy && copy.digest !== v.digest) extra.push({ code: 'committed-differs', message: `its committed copy in pixelriver/receipts/${id} is not the run on this machine (fingerprint ${shortHash(copy.digest)}, the run's ${shortHash(v.digest)}); pixelriver recipe advance ${id} commits the run again while a record names it` });
    }
    return { ...v, ok: v.ok && !extra.length, problems: [...own, ...extra] };
  });
  const byId = new Map(runs.map((r) => [r.id, r]));
  const notOnThisMachine: Array<{ asset: string; run: string }> = [];
  let pinned = 0;
  let records: unknown[] = [];
  try {
    records = readAllAssetMeta(root);
  } catch (err) {
    problems.push({ code: 'records-unreadable', file: 'pixelriver/provenance', message: `could not be read (${codeText(err)})` });
  }
  if (!named.length) problems.push(...unreadableRecords(root));
  for (const rec of records) {
    if (!isRecord(rec) || typeof rec.asset !== 'string' || rec.legacy === true) continue;
    const { link, damaged } = recordLink(rec);
    if (damaged && !named.length) problems.push({ asset: rec.asset, code: 'link-damaged', message: 'its provenance record names a receipt in a form PixelRiver cannot read, so nothing is checked against it' });
    if (!link) continue;
    if (!local.has(link.run)) {
      if (!named.length) notOnThisMachine.push({ asset: rec.asset, run: link.run });
      continue;
    }
    const v = byId.get(link.run);
    if (!v) continue;
    pinned++;
    if (v.digest === link.digest) continue;
    v.ok = false;
    v.problems.push({ code: 'digest-mismatch', asset: rec.asset, message: `${rec.asset}'s provenance record names its log's fingerprint as ${shortHash(link.digest)}, and the log's is ${v.digest ? shortHash(v.digest) : 'none (it was never finished)'}` });
  }
  const failed = runs.filter((r) => !r.ok);
  const ok = failed.length === 0 && problems.length === 0;
  const data = { ok, checked: runs.length, failed: failed.length, pinned, runs, problems, notOnThisMachine };
  const exitCode = ok ? 0 : 1;
  const lines: string[] = [];
  const rows = runs.filter((r) => r.problems.length).flatMap((r) => r.problems.map((p) => `run ${r.id}: ${p.code}: ${p.message}${VERIFY_WORDS[p.code] ? ` (${VERIFY_WORDS[p.code]})` : ''}`));
  rows.push(...problems.map((p) => `problem: ${p.asset ? `${p.asset}: ` : p.file ? `${p.file}: ` : ''}${p.code}: ${p.message}`));
  const tail: string[] = [];
  if (!runs.length) tail.push(`no receipts on this machine${problems.some((p) => p.code === 'runs-unreadable') ? ' could be read' : ` yet: ${runsFolder}/ is empty (a command that makes or changes an asset writes one)`}`);
  else tail.push(`checked ${count(runs.length, 'run')}: ${failed.length ? `${runs.length - failed.length} sound, ${failed.length} with problems` : runs.length === 1 ? 'sound' : 'all sound'}${pinned ? `; ${count(pinned, 'provenance record')} ${pinned === 1 ? 'names' : 'name'} ${runs.length === 1 ? 'it' : 'one of them'}` : ''}`);
  const copies = runs.filter((r) => r.committed);
  if (copies.length) tail.push(`${count(copies.length, 'run')} checked from ${copies.length === 1 ? 'its' : 'their'} committed copy in pixelriver/receipts/ (values only): ${copies.slice(0, 5).map((r) => `${r.id}${r.notHere ? ` (${count(r.notHere, 'kept copy', 'kept copies')} not on this machine)` : ''}`).join(', ')}${copies.length > 5 ? ', …' : ''}`);
  // a fork's reused takes are kept in the run that made them
  for (const r of runs.filter((x) => x.reused?.length)) {
    const kept = r.reused ?? [];
    const away = kept.filter((k) => k.at !== 'sound');
    const holders = [...new Set(kept.map((k) => k.run))];
    tail.push(`run ${r.id} reuses ${count(kept.length, 'take')} kept in run ${holders.join(', ')}: ${away.length ? `${away.length} not on this machine (step ${[...new Set(away.map((k) => k.step))].join(', ')})` : 'all there and sound'}`);
  }
  if (notOnThisMachine.length) {
    const some = notOnThisMachine.slice(0, 10).map((r) => `${r.asset} (run ${r.run})`).join(', ');
    tail.push(`${count(notOnThisMachine.length, 'provenance record')} ${notOnThisMachine.length === 1 ? 'names' : 'name'} a run not on this machine (made on another machine, or .pixelriver/ was cleared): ${some}${notOnThisMachine.length > 10 ? `, and ${notOnThisMachine.length - 10} more` : ''}`);
  }
  if (failed.length) tail.push(`next: a receipt is never repaired, and the asset itself is not touched: pixelriver receipt show ${failed[0].id} shows what the run recorded`);
  const more = (k: number) => `… and ${k} more problems not shown (the text stops near ${AGENT_OUTPUT_BUDGET} characters); --json lists every one`;
  const room = AGENT_OUTPUT_BUDGET - tail.reduce((s, l) => s + l.length + 1, 0) - more(1e9).length - 1;
  let size = 0;
  for (const row of rows) {
    if (size + row.length + 1 > room) break;
    lines.push(row);
    size += row.length + 1;
  }
  if (rows.length > lines.length) lines.push(more(rows.length - lines.length));
  return { data, text: [...lines, ...tail].join('\n'), exitCode };
}

export async function run({ argv, cwd }: CommandContext) {
  const [sub, ...words] = argv;
  if (sub !== 'show' && sub !== 'verify') usage(`Unknown or missing receipt subcommand "${String(sub ?? '').slice(0, 40)}" (expected: show, verify)`);
  const root = gameRoot(cwd);
  return sub === 'show' ? show(root, cwd, words) : verify(root, words);
}
