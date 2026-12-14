// A recipe run as a bake-off candidate (`pixelriver bakeoff add <aspect> --label <name> --run <run>`): its files are
// the takes of the run's results (each result's current take, then its parts), copied into the bake-off as a hand
// candidate's files are. The candidate records:
//   source   `recipe:<id>@<revision>`, then `/<preset>` when the run used one, then `+<step>=<variant>` for each step
//            that runs a variant, steps sorted
//   provider the provider of the step that made the first result (walking back along what it read), else `agent`
//   kind     the capability kind of that provider's capability (its card's), else the result's own kind (an image:
//            image-gen, a mesh: 3d-gen), else none
//   license  every capability the run's receipt used, and what made each file brought into the run (walked back to the
//            run that made it; not known when nothing says), each with its licence (licenses), the worst of them as the
//            candidate's licence, and flagged (commercialClear false) when any one is not cleared for commercial use or
//            none is named
//   run      `{ id, recipe: { id, revision, source }, preset, variants, results, licenses }`: each result's name, its
//            take and hash, its parts' takes and hashes, and the provider and capability that made it, so a pick can
//            check that the takes it approves are the ones the candidate stands for
// Nothing is written into the run: its header and its log stay as they are.
//
// A run is refused (each with its own code and a fix line) when it is no recipe run of this game or cannot be read,
// its aspect is not the bake-off's slug exactly, it is not a trial, it is sealed or cancelled, it stops at a step, its
// brief input is not the bake-off's brief once white space is collapsed, a choice written into it and not folded yet
// would judge it, end it or make it again (an approval, a set-aside, a cancel, a re-roll or a resend: Home's sends and
// an earlier pick's choices fold only at the run's next advance), a result of it already has a verdict, a check of a
// result failed (only the person may approve that one), a result is not ready to be judged, a take's file is not on this
// machine as the run recorded it, or it is already another label's candidate in this bake-off.
//
// The pick (services/bakeoff.mts recordDecision) reads what it does to the runs from here (pickRuns), in this order:
// first the checks, before anything is recorded (each candidate's link to its run reads; no choice of those kinds waits
// in the winning run or a losing one; each winning result's recorded take, and its parts', is still the run's current
// take and can take a verdict: recipes/choices.mts verdictMisfit; else `bakeoff-candidates-changed`);
// then the bake-off is saved as decided; then the choices go into the runs (writePickChoices): an approval of each
// winning result, and a cancel of each losing run ("lost the bake-off for <aspect>"; its receipt stays), folded at once
// so the losing run is over when the pick returns (the winner is not advanced: its approval folds at its next advance). The approval
// is the person's for a pick by the person (`human`, `both:*`); for any other pick it is the agent's or a stand-in's,
// as the game's approval rule says (recipes/approval.mts approverOf), and none where that rule sends the result to the
// person: the decision then says the result waits for them. The aspect's record names the winner's recipe
// (aspectRecipe) and, as its source, the capability that made the winning result (winnerSource).
import { statSync } from 'node:fs';
import type { renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { errorMessage, isInt, isRecord } from '../guards.mts';
import { readProject } from '../project.mts';
import { approverOf } from '../recipes/approval.mts';
import { foldChoices, runNow, unfoldedChoices, verdictMisfit, writeChoice } from '../recipes/choices.mts';
import type { RunNow } from '../recipes/choices.mts';
import { hashFile } from '../recipes/hash.mts';
import { readRun, RUNS_DIR } from '../recipes/receipts.mts';
import type { RunState } from '../recipes/receipts.mts';
import { RUN_ID_RE } from '../recipes/run-events.mts';
import type { RunEvent, TakeRef } from '../recipes/run-events.mts';
import type { RecipeRunHeader } from '../recipes/run-header.mts';
import { takeRunLock } from '../recipes/run-lock.mts';
import { CODE_DRAWN, shipAll, shippedTake, stepProvider } from '../recipes/shipping.mts';
import { isKept } from '../recipes/step-inputs.mts';
import { settleOrphans } from '../recipes/stepper.mts';
import { heldTakeFile, lineageOf } from '../recipes/take-files.mts';
import type { Take } from '../recipes/takes.mts';
import { addCandidate } from './bakeoff.mts';
import type { BakeoffData, Candidate } from './bakeoff.mts';
import { bakeoffError as fail, clean } from './bakeoff-judges.mts';
import { findCapability } from './cards.mts';
import type { rowLicense } from './detect.mts';
import { licenseOf } from './licenses.mts';
import { licenseNote } from './suggest.mts';

type Env = Record<string, string | undefined>;
type Cards = Parameters<typeof findCapability>[0];
/** A licence as a candidate carries it (a card row's licence: services/detect.mts rowLicense). */
export type LicenseRow = ReturnType<typeof rowLicense>;
/** A capability a run's receipt used: who provided it, on which plan, the steps that used it, and its licence. */
export type LicenseUse = { provider: string; capability: string | null; plan: string | null; steps: string[]; license: LicenseRow };
/** A take as an approval names it, and its hash. */
export type CandidateTake = { take: TakeRef; hash: string };
/** A result of the run the candidate stands for: its take, its parts' takes, and the provider and capability that made it. */
export type CandidateResult = CandidateTake & { name: string; parts: Array<CandidateTake & { name: string }>; provider: string | null; capability: string | null };
/** A run candidate's link to its run, in bakeoff.json (`candidates[].run`). */
export type CandidateRun = {
  id: string; recipe: { id: string; revision: number; source: string }; preset: string | null; variants: Record<string, string>;
  results: CandidateResult[]; licenses: LicenseUse[];
};
/** A file of the run a candidate copies: the file, its size, and its project path. */
export type RunFile = { real: string; bytes: number; from: string };
/** What a run gives a candidate in place of `--source` and `--files` (services/bakeoff.mts addCandidate). */
export type RunMade = { source: string; provider: string; kind: string | null; files: RunFile[]; license: LicenseRow; licenseNote: string; commercialClear: boolean; run: CandidateRun };

/** The largest file a candidate copies (as a hand candidate's). */
const MAX_FILE_BYTES = 100 * 1024 * 1024;
/** A result's own kind as the capability kind a bake-off reads. */
const KIND_OF_FACTS: Readonly<Record<string, string>> = Object.freeze({ image: 'image-gen', mesh: '3d-gen' });
/** Commercial terms from the worst to the best: the candidate's licence is its worst capability's. */
const RANK = (c: LicenseRow['commercial']) => (c === false ? 0 : c === null ? 1 : c === 'conditional' ? 2 : 3);
/** The kinds of choice that, folded, judge a run's result, end the run or make a step again: none may wait in a candidate. */
const WAITING_KINDS: readonly string[] = Object.freeze(['approve', 'set-aside', 'cancel', 'reroll', 'resend']);

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const posix = (p: string) => p.split(path.sep).join('/');

/** The candidate's source string: `recipe:<id>@<revision>[/<preset>][+<step>=<variant>…]`, steps sorted. */
export function runSource(h: Pick<RecipeRunHeader, 'recipe' | 'preset' | 'variants'>): string {
  const variants = Object.keys(h.variants).sort().map((step) => `+${step}=${h.variants[step]}`).join('');
  return `recipe:${h.recipe.id}@${h.recipe.revision}${h.preset !== null ? `/${h.preset}` : ''}${variants}`;
}

// ------------------------------------------------------------------------------------------------ licences

/** A licence record a receipt holds (services/http.mts licenseFor's shape), as a candidate's licence. */
function fromRecord(l: Record<string, unknown>): LicenseRow {
  const c = l.commercial;
  const commercial = c === true || c === false || c === 'conditional' ? c : null;
  const summary = `${str(l.summary) ?? 'no summary on the card'}${l.planKnown === false ? ' (plan unknown: most restrictive terms)' : ''}`;
  const obligations = Array.isArray(l.obligations) ? l.obligations.filter((o): o is string => typeof o === 'string') : [];
  return {
    commercial, summary,
    ...(str(l.plan) ? { plan: String(l.plan) } : {}), ...(str(l.source) ? { source: String(l.source) } : {}), ...(str(l.checked) ? { checked: String(l.checked) } : {}),
    ...(obligations.length ? { obligations } : {}),
  };
}

/**
 * The licence of a capability a step used: the one its receipt records. A step whose receipt records none (agent work,
 * a provider step from before licences were recorded) takes its card's licence for that capability and plan
 * (services/licenses.mts licenseOf, the lookup the audit's listing makes); with no card entry either, it is not known,
 * never assumed.
 */
function stepLicense(use: { capability: string | null; plan: string | null; recorded: unknown }, cards: Cards): LicenseRow {
  if (isRecord(use.recorded)) return fromRecord(use.recorded);
  const card = use.capability !== null ? licenseOf({ capability: use.capability }, use.plan, cards) : null;
  if (card?.from === 'card') {
    return fromRecord({ commercial: card.commercial, summary: card.summary, plan: card.licensePlan, planKnown: card.planKnown, obligations: card.obligations, source: card.source, checked: card.checked });
  }
  return { commercial: null, summary: `licence not known: the receipt records none${use.capability ? ` and no card names one for ${use.capability}` : ''}` };
}

/** A capability as one step used it (or as what made a file brought into the run), before the same ones are made one. */
export type FoundUse = { step: string; provider: string; capability: string | null; plan: string | null; recorded: unknown };

/** The code-drawn capability of agent work, by the kind of the first output whose facts name one (an image when none does). */
function codeDrawnOf(outputs: unknown): string {
  const made = (Array.isArray(outputs) ? outputs : []).find((o) => isRecord(o) && isRecord(o.facts));
  const kind = isRecord(made) && isRecord(made.facts) ? str(made.facts.kind) : null;
  return kind !== null && Object.hasOwn(CODE_DRAWN, kind) ? CODE_DRAWN[kind] : CODE_DRAWN.image;
}

/**
 * Every capability a run's receipt used: each done attempt's provider (a step reused from another run: the provider its
 * reuse line carries), and agent work as the code-drawn capability of what it made (a reused step among `agentSteps`,
 * the steps the run's recipe makes agent work, whose reuse line carries no provider, too). PixelRiver's own tools use
 * none. `more`: uses found elsewhere (what made the files brought into the run). The same provider, capability, plan
 * and licence used by several steps is one entry naming them all. A step whose receipt records no licence takes its
 * card's (`cards`).
 */
export function receiptLicenses(run: Pick<RunState, 'steps' | 'events'>, cards: Cards, { agentSteps = new Set<string>(), more = [] }: { agentSteps?: ReadonlySet<string>; more?: readonly FoundUse[] } = {}): LicenseUse[] {
  const uses: FoundUse[] = [];
  for (const s of run.steps) {
    for (const a of s.attempts) {
      const fin = a.finished;
      if (fin?.outcome !== 'done') continue;
      const p = fin.provider;
      if (isRecord(p) && str(p.id)) uses.push({ step: s.id, provider: String(p.id), capability: str(p.capability), plan: str(p.plan), recorded: p.license });
      else if (a.started?.kind === 'agent') uses.push({ step: s.id, provider: 'agent', capability: codeDrawnOf(fin.outputs), plan: null, recorded: undefined });
    }
  }
  for (const e of run.events) {
    if (e.type !== 'step-reused' || typeof e.step !== 'string') continue;
    const p = e.provider;
    if (isRecord(p) && str(p.id)) uses.push({ step: e.step, provider: String(p.id), capability: str(p.capability), plan: str(p.plan), recorded: p.license });
    else if (agentSteps.has(e.step)) uses.push({ step: e.step, provider: 'agent', capability: codeDrawnOf(e.outputs), plan: null, recorded: undefined });
  }
  uses.push(...more);
  const out = new Map<string, LicenseUse>();
  for (const u of uses) {
    const license = stepLicense(u, cards);
    const key = JSON.stringify([u.provider, u.capability, u.plan, license]);
    const seen = out.get(key);
    if (seen) {
      if (!seen.steps.includes(u.step)) seen.steps.push(u.step);
    } else out.set(key, { provider: u.provider, capability: u.capability, plan: u.plan, steps: [u.step], license });
  }
  return [...out.values()];
}

/**
 * The candidate's licence from every capability its run used: the worst one's licence, every one's note (each named by
 * its capability, the worst first, so a note cut short for a table still begins with what is not cleared), and whether
 * every one is cleared for commercial use. A run that names no capability is not cleared: nothing says where its result
 * came from.
 */
export function combinedLicense(uses: readonly LicenseUse[]): { license: LicenseRow; licenseNote: string; commercialClear: boolean } {
  if (uses.length === 0) {
    const license: LicenseRow = { commercial: null, summary: "licence not known: the run's receipt names no capability that made it" };
    return { license, licenseNote: licenseNote(license), commercialClear: false };
  }
  const worst = uses.reduce((w, u) => (RANK(u.license.commercial) < RANK(w.license.commercial) ? u : w));
  const ranked = [...uses].sort((a, b) => RANK(a.license.commercial) - RANK(b.license.commercial)); // a stable sort: in receipt order within a rank
  return {
    license: worst.license,
    licenseNote: ranked.map((u) => `${u.capability ?? u.provider}: ${licenseNote(u.license)}`).join('. '),
    commercialClear: uses.every((u) => u.license.commercial === true),
  };
}

/** How many steps back a brought take's walk goes before what made it counts as not known. */
const MAX_WALK = 64;

/**
 * What made each file brought into a run (its entry step's inputs): a take of another run is walked back through every
 * step behind it, across runs (what each step read: a take of another step, a step a fork reused, a take brought from
 * another run), until a start (a file input the run was given); each provider step on the way is a use, and so is agent
 * work (its code-drawn capability). Anything that cannot be followed (a file from outside any run, a run this machine
 * cannot read, a step the log does not hold) is a use whose licence is not known, never assumed cleared.
 */
export function broughtUses(root: string, h: Pick<RecipeRunHeader, 'brought'>): FoundUse[] {
  const runs = new Map<string, RunState | null>();
  const runOf = (id: string) => {
    if (!runs.has(id)) runs.set(id, readRun(root, id));
    return runs.get(id) ?? null;
  };
  return Object.entries(h.brought).flatMap(([port, b]): FoundUse[] => {
    const step = `brought ${port}`;
    const unknown = (whence: string): FoundUse => ({ step, provider: 'brought', capability: null, plan: null, recorded: { commercial: null, summary: `licence not known: the file brought for ${port} is ${whence}` } });
    const from = b.from ?? null;
    if (!from) return [unknown('a file from outside any run')];
    const out: FoundUse[] = [];
    const lost: string[] = [];
    const seen = new Set<string>();
    const visit = (r: RunState, id: string, attempt: number, depth: number): void => {
      const key = `${r.id}|${id}|${attempt}`;
      if (seen.has(key)) return;
      seen.add(key);
      if (depth > MAX_WALK) {
        lost.push(`made more than ${MAX_WALK} steps back`);
        return;
      }
      const a = r.steps.find((s) => s.id === id)?.attempts.find((x) => x.attempt === attempt);
      if (!a) {
        // a step a fork reused: walked on in the run that made it, else the provider its reuse line carries
        const reused = r.events.find((e) => e.type === 'step-reused' && e.step === id);
        const was = isRecord(reused?.from) ? reused.from : null;
        const other = was && typeof was.run === 'string' ? runOf(was.run) : null;
        if (other && was && typeof was.step === 'string' && isInt(was.attempt)) return visit(other, was.step, was.attempt, depth + 1);
        const p = reused?.provider;
        if (isRecord(p) && str(p.id)) out.push({ step, provider: String(p.id), capability: str(p.capability), plan: str(p.plan), recorded: p.license });
        else lost.push(`made by step ${id} of run ${r.id}, which this machine cannot walk back`);
        return;
      }
      const fin = a.finished;
      const p = fin?.provider;
      if (isRecord(p) && str(p.id)) out.push({ step, provider: String(p.id), capability: str(p.capability), plan: str(p.plan), recorded: p.license });
      else if (a.started?.kind === 'agent') out.push({ step, provider: 'agent', capability: codeDrawnOf(fin?.outputs), plan: null, recorded: undefined });
      // what it read: a take of another step of this run, a take a fork reused, a take brought from another run, or a
      // file input of the run (a start)
      for (const input of Array.isArray(a.started?.inputs) ? a.started.inputs : []) {
        if (!isRecord(input) || typeof input.hash !== 'string') continue;
        const hash = input.hash;
        const holds = (outputs: unknown) => (Array.isArray(outputs) ? outputs : []).some((o) => isRecord(o) && o.hash === hash);
        const by = r.events.findLast((e) => e.type === 'step-finished' && e.outcome === 'done' && e.step !== id && holds(e.outputs));
        if (by && typeof by.step === 'string' && isInt(by.attempt)) {
          visit(r, by.step, by.attempt, depth + 1);
          continue;
        }
        const reused = r.events.find((e) => e.type === 'step-reused' && e.step !== id && holds(e.outputs));
        if (reused && typeof reused.step === 'string') {
          visit(r, reused.step, 0, depth + 1); // no attempt of this run: the reuse branch above
          continue;
        }
        const header = r.header?.kind === 'recipe' ? r.header : null;
        const brought = header ? Object.values(header.brought).find((x) => x.hash === hash) : undefined;
        if (brought) {
          const other = brought.from ? runOf(brought.from.run) : null;
          if (other && brought.from) visit(other, brought.from.step, brought.from.attempt, depth + 1);
          else lost.push(brought.from ? `made from a take of run ${brought.from.run}, which this machine cannot read` : 'made from a file from outside any run');
          continue;
        }
        if (header && Object.values(header.inputs).some((v) => isKept(v) && v.hash === hash)) continue; // a start
        lost.push(`made from a file run ${r.id} does not say where it came from`);
      }
    };
    const other = runOf(from.run);
    if (other) visit(other, from.step, from.attempt, 0);
    else lost.push(`a take of run ${from.run}, which this machine cannot read`);
    if (lost.length || out.length === 0) out.push(unknown(lost[0] ?? `a take of run ${from.run} that cannot be walked back to what made it`));
    return out;
  });
}

// ------------------------------------------------------------------------------------------------ the run

/** A value as a command line takes it: as it is when plain, else in double quotes. */
const argWord = (v: string) => (/^[A-Za-z0-9_.,:/=+@-]+$/.test(v) ? v : `"${v.replace(/["\\$`]/g, '\\$&')}"`);

/**
 * The command that starts a run fit for this bake-off, as it runs when copied: run `run`'s recipe, preset, variants and
 * other inputs (a file input as the run's kept copy), the bake-off's brief, the aspect, a trial; then the add.
 */
function newRunLine(h: RecipeRunHeader, run: string, aspect: string, brief: string) {
  const flags: string[] = [];
  if (h.preset !== null) flags.push(`--preset ${argWord(h.preset)}`);
  for (const step of Object.keys(h.variants).sort()) flags.push(`--variant ${argWord(`${step}=${h.variants[step]}`)}`);
  const inputs: Array<[string, unknown]> = [['brief', brief], ...Object.entries(h.inputs).filter(([name]) => name !== 'brief')];
  for (const [name, v] of inputs) {
    const text = isKept(v) ? posix(path.join(RUNS_DIR, run, ...v.kept.split('/'))) : Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.join(',') : typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : null;
    if (text !== null) flags.push(`--input ${argWord(`${name}=${text}`)}`);
  }
  return `pixelriver recipe run ${h.recipe.id} ${flags.join(' ')} --aspect ${aspect} --trial, then add its run (pixelriver bakeoff add ${aspect} --label <name> --run <its run>)`;
}

/** The take's file on this machine, checked against the hash the run recorded; null when it is not there as recorded. */
function takeFile(root: string, cur: RunNow, t: Take): RunFile | null {
  const file = t.run !== null
    ? (heldTakeFile(root, { run: t.run, take: t.take, hash: t.hash, path: t.path }, lineageOf(root, cur.header))?.file ?? null)
    : path.join(root, RUNS_DIR, cur.header.id, ...t.take.split('/'));
  if (file === null) return null;
  try {
    if (!statSync(file).isFile() || hashFile(file, t.path ?? t.take).hash !== t.hash) return null;
    return { real: file, bytes: statSync(file).size, from: posix(path.relative(root, file)) };
  } catch {
    return null;
  }
}

/** A waiting kind of choice in words. */
const CHOICE_WORDS: Readonly<Record<string, string>> = Object.freeze({ approve: 'an approval', 'set-aside': 'a set-aside', cancel: 'a cancel', reroll: 'a re-roll', resend: 'a resend' });

/**
 * The first choice of a waiting kind (WAITING_KINDS) written into a run and not folded yet, in words ("a set-aside sent
 * from Home"), or null. A choice file that cannot be read is no choice: the advance that meets it says so.
 */
function waitingChoice(root: string, run: string, events: readonly RunEvent[]): string | null {
  const c = unfoldedChoices(root, run, events).find((x) => x.choice !== null && WAITING_KINDS.includes(x.choice.kind))?.choice;
  return c ? `${CHOICE_WORDS[c.kind]} ${c.via === 'home' ? 'sent from Home' : 'written by a command'}` : null;
}

const refOf = (t: Take): TakeRef => ({ step: t.step, attempt: t.attempt, output: t.output, ...(t.index !== undefined ? { index: t.index } : {}), ...(t.run !== null ? { run: t.run } : {}) });

/**
 * A recipe run as a candidate of a bake-off (`data`), checked: what it gives the candidate in place of `--source` and
 * `--files`, or a refusal. `label` is the candidate's label: the run may be the one that label holds already.
 */
export function runCandidate({ projectRoot, data, label, run, cards }: { projectRoot: string; data: BakeoffData; label: string; run: unknown; cards: Cards }): RunMade {
  const root = path.resolve(projectRoot);
  const aspect = data.aspect;
  const id = typeof run === 'string' ? run : '';
  const listed = 'pixelriver recipe status lists the runs of this game';
  if (!RUN_ID_RE.test(id)) throw fail(`"${clean(run, 80)}" is no run id (a run id reads like 20261205t101500000z-a1b2c3)`, 'bakeoff-run-not-found', listed);
  const state = readRun(root, id, { fresh: true });
  if (!state) throw fail(`this game has no run ${id}`, 'bakeoff-run-not-found', listed);
  const h = state.header;
  if (h?.kind !== 'recipe') throw fail(`run ${id} is ${h ? 'a one-step receipt' : 'one whose header cannot be read'}, not a recipe run`, 'bakeoff-run-not-recipe', listed);
  const cur = runNow(root, id, { fresh: true });
  if (!cur || cur.damaged.length) throw fail(`run ${id} cannot be read as it was recorded${cur ? ` (${cur.damaged[0]})` : ''}`, 'bakeoff-run-unreadable', `pixelriver recipe status ${id} says what is wrong with it`);
  const fresh = newRunLine(h, id, aspect, data.brief);
  if (h.aspect !== aspect) throw fail(`run ${id} is for ${h.aspect === null ? 'no aspect' : `the aspect "${clean(h.aspect, 80)}"`}, not this bake-off's "${aspect}"`, 'bakeoff-run-other-aspect', fresh);
  if (h.purpose !== 'trial') throw fail(`run ${id} is ${h.purpose === null ? 'not marked a trial' : 'a production run'}: a bake-off candidate is a trial`, 'bakeoff-run-not-trial', fresh);
  const view = cur.view;
  if (view.cancelled || state.state === 'cancelled') throw fail(`run ${id} was cancelled`, 'bakeoff-run-cancelled', fresh);
  if (view.sealed !== null || state.sealed) throw fail(`run ${id} is sealed (${view.sealed ?? state.state}): its results were judged already`, 'bakeoff-run-sealed', fresh);
  if (h.stopAt !== null) throw fail(`run ${id} stops at step ${h.stopAt}, so it makes no result to judge`, 'bakeoff-run-stops-early', fresh);
  const brief = clean(typeof h.inputs.brief === 'string' ? h.inputs.brief : '');
  if (brief !== data.brief) {
    throw fail(`run ${id}'s brief input ${brief ? `"${clean(brief, 120)}"` : 'is missing; it'} is not this bake-off's brief "${clean(data.brief, 120)}"`, 'bakeoff-brief-differs', fresh);
  }
  // a choice written and not folded yet (an approval or set-aside sent from Home, an earlier pick's cancel): the folded
  // view does not show it, and the run's next advance would judge, end or remake the run under the bake-off
  const waiting = waitingChoice(root, id, cur.events);
  if (waiting !== null) throw fail(`run ${id} holds ${waiting} not folded yet, so what its results come to is not known`, 'bakeoff-run-choice-waiting', `pixelriver recipe advance ${id} folds it; then pixelriver recipe status ${id} says where the run stands`);
  if (view.results.length === 0) throw fail(`run ${id} makes no result to judge`, 'bakeoff-run-not-ready', `pixelriver recipe status ${id}`);
  for (const r of view.results) {
    if (r.approved || r.setAside) throw fail(`result ${r.name} of run ${id} is ${r.approved ? 'approved' : 'set aside'} already: a candidate's result is judged by the pick`, 'bakeoff-run-has-verdict', fresh);
    if (r.failedChecks.length) throw fail(`a check of result ${r.name} of run ${id} failed (${r.failedChecks.join(', ')}): only the person may approve it, so it cannot win a pick`, 'bakeoff-run-check-failed', fresh);
    if (!r.take || !r.ready || r.parts.some((p) => p.take === null)) throw fail(`result ${r.name} of run ${id} is not ready to be judged yet`, 'bakeoff-run-not-ready', `pixelriver recipe advance ${id}, then add it again (pixelriver recipe status ${id} says what it waits on)`);
  }
  // a run is for one aspect (checked above), so the only bake-off it can be a candidate of is this one
  const holder = data.candidates.find((c) => c.run?.id === id && c.label !== label);
  if (holder) throw fail(`run ${id} is a candidate already (${holder.label} in this bake-off)`, 'bakeoff-run-taken', `pixelriver bakeoff show ${aspect} names it; a run stands for one candidate`);
  // each result's current take, then its parts', as files of the candidate
  const files: RunFile[] = [];
  const results: CandidateResult[] = [];
  const missing = (what: string) => fail(`${what} of run ${id} is not on this machine as the run recorded it`, 'bakeoff-run-take-missing', `pixelriver recipe status ${id}`);
  for (const r of view.results) {
    const main = shippedTake(cur, r.name);
    if (!main) throw missing(`the take of result ${r.name}`);
    const parts: CandidateResult['parts'] = [];
    const got = [takeFile(root, cur, main)];
    for (const p of r.parts) {
      const t = shippedTake(cur, r.name, p.name);
      if (!t) throw missing(`the take of part ${p.name} of result ${r.name}`);
      parts.push({ name: p.name, take: refOf(t), hash: t.hash });
      got.push(takeFile(root, cur, t));
    }
    for (const f of got) {
      if (f === null) throw missing(`a take of result ${r.name}`);
      if (f.bytes > MAX_FILE_BYTES) throw fail(`a take of result ${r.name} of run ${id} is larger than ${MAX_FILE_BYTES / 1024 ** 2} MB`, 'bakeoff-file-too-large', 'add a screenshot of it in the game as a hand candidate (pixelriver bakeoff add --source --files)');
      files.push(f);
    }
    const p = stepProvider(root, state, main.step, main.attempt);
    results.push({ name: r.name, take: refOf(main), hash: main.hash, parts, provider: p ? str(p.id) : null, capability: p ? str(p.capability) : null });
  }
  const first = results[0];
  const card = first.capability !== null ? findCapability(cards, first.capability) : null;
  const facts = shippedTake(cur, first.name)?.facts;
  const factsKind = isRecord(facts) ? str(facts.kind) : null;
  const kind = typeof card?.capability.kind === 'string' ? card.capability.kind : factsKind !== null && Object.hasOwn(KIND_OF_FACTS, factsKind) ? KIND_OF_FACTS[factsKind] : null;
  const agentSteps = new Set([...cur.model.steps].filter(([, m]) => m.kind === 'agent').map(([s]) => s));
  const licenses = receiptLicenses(state, cards, { agentSteps, more: broughtUses(root, h) });
  return {
    source: runSource(h), provider: first.provider ?? 'agent', kind, files, ...combinedLicense(licenses),
    run: { id, recipe: { id: h.recipe.id, revision: h.recipe.revision, source: h.recipe.source }, preset: h.preset, variants: { ...h.variants }, results, licenses },
  };
}

/**
 * Add a recipe run as a candidate of the live bake-off of `aspect` (or, for a label already there, replace it): the
 * run is checked and its takes read under the bake-off's add (services/bakeoff.mts addCandidate), `evidence` (in-game
 * screenshots) as for a hand candidate. `rename` and `remove` as addCandidate's (tests).
 */
export function addRunCandidate({ projectRoot, aspect, label, run, evidence = [], cards, home, env = process.env, cwd, now = new Date(), rename, remove }: { projectRoot: string; aspect: string; label: unknown; run: unknown; evidence?: unknown; cards: Cards; home?: string | null; env?: Env; cwd?: string; now?: Date; rename?: typeof renameSync; remove?: typeof rmSync }) {
  return addCandidate({
    projectRoot, aspect, label, source: undefined, evidence, cards, home, env, cwd, now, ...(rename ? { rename } : {}), ...(remove ? { remove } : {}),
    run: (data, checkedLabel) => runCandidate({ projectRoot, data, label: checkedLabel, run, cards }),
  });
}

// ------------------------------------------------------------------------------------------------ the pick

/** Who chooses for a run, as a choice records it. */
type ChoiceBy = 'person' | 'agent' | 'stand-in';
/** A choice a pick writes into a candidate's run (recipes/choices.mts writeChoice). */
export type PickChoice =
  | { run: string; kind: 'approve'; result: string; take: TakeRef; parts: TakeRef[]; by: ChoiceBy; why: string; rule: string | null; via: 'home' | 'cli' }
  | { run: string; kind: 'cancel'; why: string; by: 'person' | 'agent'; via: 'home' | 'cli' };
/** What a pick did to the candidates' runs, as the decision records it (bakeoff.json `decision.runs`). */
export type PickRuns = {
  /** The choices written into the runs once the decision was saved: an approval of each winning result, a cancel of each losing run. */
  choices: Array<{ run: string; kind: 'approve' | 'cancel'; result?: string; by: ChoiceBy }>;
  /** The winning results the game's approval rule leaves to the person (no approval was written), each with why. */
  waits: Array<{ run: string; result: string; why: string }>;
  /** The losing runs left as they were, each with why (over already, or holding an approval that has not shipped). */
  left: Array<{ run: string; why: string }>;
  /** The commands that come next: the one that ships the approved result; for a recipe from the PixelRiver home, the one that puts it in the game. */
  next: string[];
  /**
   * The choices that could not be written (left out of `choices`), each with why and the command that writes it by hand
   * (the decision stands; its warning and its page name them).
   */
  failed?: PickFailure[];
};
/** A choice a pick could not write into a run: the run, its kind, the result an approval names, why, and the command that writes it. */
export type PickFailure = { run: string; kind: string; result?: string; why: string; fix: string };

/** The `decidedBy` of a decision the person made (in the Home page, or relayed with `bakeoff pick --by human`). */
const PERSON_DECIDERS: readonly string[] = Object.freeze(['human', 'both:agreed', 'both:overridden']);
/** A capability kind as the code-drawn capability of agent work that makes it (a hand candidate's `agent.*` source). */
const CODE_DRAWN_OF_KIND: Readonly<Record<string, string>> = Object.freeze({ 'image-gen': CODE_DRAWN.image, '3d-gen': CODE_DRAWN.mesh });

/**
 * A run winner's source for `pixelriver/project.json aspects.<aspect>.source`: the capability of the provider step that
 * made its first result; when no provider made it, the agent's own source word, as a hand candidate made by the agent
 * names it (the code-drawn capability its receipt names, else the one for the candidate's kind).
 */
export function winnerSource(c: Pick<Candidate, 'kind'> & { run: CandidateRun }): string {
  const made = c.run.results[0]?.capability ?? null;
  if (made !== null) return made;
  const drawn = c.run.licenses.find((u) => u.provider === 'agent' && u.capability !== null)?.capability ?? null;
  return drawn ?? (c.kind !== null && Object.hasOwn(CODE_DRAWN_OF_KIND, c.kind) ? CODE_DRAWN_OF_KIND[c.kind] : CODE_DRAWN.image);
}

/** A run winner's recipe for `pixelriver/project.json aspects.<aspect>.recipe`: `preset` only when the run used one. */
export function aspectRecipe(run: CandidateRun): { id: string; revision: number; source: string; preset?: string; variants: Record<string, string> } {
  return { id: run.recipe.id, revision: run.recipe.revision, source: run.recipe.source, ...(run.preset !== null ? { preset: run.preset } : {}), variants: { ...run.variants } };
}

/** How a closed pick is asked for again, by a command that starts no judge (`--reviewer human`), and where the candidates are listed. */
const askAgain = (aspect: string) => `ask the user to pick again (pixelriver bakeoff review ${aspect} --reviewer human starts no judge; pixelriver bakeoff show ${aspect} lists the candidates)`;

/** A take as a candidate's link names it (a TakeRef). */
const isTakeRef = (t: unknown) => isRecord(t) && typeof t.step === 'string' && Number.isSafeInteger(t.attempt) && typeof t.output === 'string' && (t.index === undefined || Number.isSafeInteger(t.index)) && (t.run === undefined || typeof t.run === 'string');

/**
 * Why a candidate's link to its run (bakeoff.json `candidates[].run`, as written: a read checks only the lists) cannot
 * be read by a pick, or null: the run's id, the recipe, preset and variants the aspect's record takes, each result with
 * its take and its parts' takes, and the licences.
 */
function linkMisfit(run: unknown): string | null {
  if (!isRecord(run) || typeof run.id !== 'string' || !RUN_ID_RE.test(run.id)) return 'it names no run';
  const r = run.recipe;
  if (!isRecord(r) || typeof r.id !== 'string' || !Number.isSafeInteger(r.revision) || typeof r.source !== 'string') return 'it names no recipe';
  if ((run.preset !== null && typeof run.preset !== 'string') || !isRecord(run.variants) || !Object.values(run.variants).every((v) => typeof v === 'string')) return 'its preset or variants are not as written';
  if (!Array.isArray(run.licenses) || !run.licenses.every(isRecord)) return 'it lists no licences';
  if (!Array.isArray(run.results) || run.results.length === 0) return 'it lists no result';
  const readable = run.results.every((x) => isRecord(x) && typeof x.name === 'string' && isTakeRef(x.take) && Array.isArray(x.parts) && x.parts.every((p) => isRecord(p) && isTakeRef(p.take)));
  return readable ? null : 'a result it lists is not one a pick can read';
}

/**
 * What a pick of `label` does to the runs of the bake-off's candidates, checked before anything is recorded: the
 * approvals of the winner's results and the cancels of the losing runs. Refused with `bakeoff-candidates-changed` when a
 * candidate's link to its run cannot be read, when a choice that would judge, end or remake the winning run or a losing
 * one waits in it unfolded, and when a winning result's take or a part's take the candidate recorded is no longer the
 * run's current take or cannot take a verdict now. `reason` is the words the pick was given with. Null when no candidate
 * is a run; `winner` is the winning candidate's link, checked, or null for a hand winner.
 */
export function pickRuns({ projectRoot, data, label, decidedBy, via, reason, env }: { projectRoot: string; data: Pick<BakeoffData, 'aspect' | 'candidates'>; label: string; decidedBy: string; via: string; reason: unknown; env: Env }): { runs: PickRuns; writes: PickChoice[]; winner: CandidateRun | null } | null {
  const root = path.resolve(projectRoot);
  const aspect = data.aspect;
  const winner = data.candidates.find((c) => c.label === label);
  const losers = data.candidates.filter((c) => c.label !== label && c.run);
  if (!winner?.run && !losers.length) return null;
  // bakeoff.json as written: each link this pick reads is checked before any of it is read
  for (const c of [...(winner?.run ? [winner] : []), ...losers]) {
    const misfit = linkMisfit(c.run);
    if (misfit !== null) {
      throw fail(`candidate ${clean(c.label, 40)}'s link to its run in bakeoff.json cannot be read (${misfit}), so nothing was recorded`, 'bakeoff-candidates-changed', `add its run again (pixelriver bakeoff add ${aspect} --label ${clean(c.label, 40)} --run <run>) and ${askAgain(aspect)}`);
    }
  }
  const byPerson = PERSON_DECIDERS.includes(decidedBy);
  const chooser = via === 'page' ? 'home' : 'cli';
  const writes: PickChoice[] = [];
  const runs: PickRuns = { choices: [], waits: [], left: [], next: [] };
  const again = askAgain(aspect);
  /**
   * The refusal of a pick for candidate `c`, whose run `id` is not as it was added, with the way on by where the run
   * stands: a choice waits (`waits`): the advance that folds it; judged or over: a fork, added in its place; else the
   * run added again as it is now.
   */
  const changed = (c: string, id: string, why: string, cur: RunNow | null, waits = false) => {
    const judged = cur !== null && (cur.view.sealed !== null || cur.view.cancelled || cur.view.results.some((r) => r.approved !== null || r.setAside !== null));
    const fix = waits
      ? `pixelriver recipe advance ${id} folds it (pixelriver recipe status ${id} then says where the run stands); then ${again}`
      : judged
        ? `run ${id} is judged or over, so it stands for no candidate now: fork it (pixelriver recipe fork ${id} --at <step> --trial --aspect ${aspect}), add the fork's run in its place (pixelriver bakeoff add ${aspect} --label ${c} --run <the fork's run>) and ${again}`
        : `pixelriver recipe status ${id} says what changed; add the run again as it is now (pixelriver bakeoff add ${aspect} --label ${c} --run ${id}) and ${again}`;
    return fail(`candidate ${c} no longer stands for run ${id} as it was added (${clean(why, 300)}), so nothing was recorded`, 'bakeoff-candidates-changed', fix);
  };
  if (winner?.run) {
    const w = winner.run;
    const cur = runNow(root, w.id, { fresh: true });
    if (!cur || cur.damaged.length) throw changed(label, w.id, cur ? cur.damaged[0] : 'the run cannot be read', cur);
    const waiting = cur.view.sealed === null && !cur.view.cancelled ? waitingChoice(root, w.id, cur.events) : null;
    if (waiting !== null) throw changed(label, w.id, `it holds ${waiting} not folded yet`, cur, true);
    for (const r of w.results) {
      const misfit = verdictMisfit(cur, r.name, r.take, null, r.parts.map((p) => p.take));
      if (misfit !== null) throw changed(label, w.id, misfit, cur);
    }
    const said = clean(reason, 1000);
    const whose = byPerson ? 'the person' : decidedBy === 'agent:decide' ? 'the agent' : `the agent judge ${clean(decidedBy.slice('agent:'.length), 80)}`;
    const approved: string[] = [];
    for (const r of w.results) {
      let by: ChoiceBy = 'person';
      let rule: string | null = null;
      let why = `picked by ${whose} in the bake-off for ${aspect}${said ? `: ${said}` : ''}`;
      if (!byPerson) {
        const a = approverOf(root, cur, r.name, env);
        if ('unreadable' in a) throw fail(`pixelriver/project.json cannot be read (${clean(a.unreadable, 160)}), so who approves the winner is not known; nothing was recorded`, 'project-unreadable', 'fix pixelriver/project.json, then pick again');
        if ('invalid' in a) throw fail(`pixelriver/project.json ${clean(a.invalid, 160)}; nothing was recorded`, 'project-invalid', 'pixelriver project set art.approval.mode=<all|early|none|words>, then pick again');
        if (a.who === 'person') {
          runs.waits.push({ run: w.id, result: r.name, why: clean(a.why, 300) });
          continue;
        }
        by = a.who;
        if (a.who === 'agent') rule = a.rule;
        else why = `${why} (a stand-in for the person: ${clean(a.reason, 200)})`;
      }
      writes.push({ run: w.id, kind: 'approve', result: r.name, take: r.take, parts: r.parts.map((p) => p.take), by, why: clean(why, 2000), rule, via: chooser });
      approved.push(r.name);
    }
    // the command that ships what was approved (a result with no path yet is given one there)
    const pathless = approved.filter((name) => cur.view.results.find((x) => x.name === name)?.out === null);
    if (approved.length) runs.next.push(`pixelriver recipe advance ${w.id}${pathless.map((name) => ` --out ${name}=<path in the game>`).join('')}`);
    for (const x of runs.waits) {
      runs.next.push(`show the person result ${x.result} of run ${w.id} (pixelriver recipe status ${w.id} names its file) and relay their answer: pixelriver recipe approve ${w.id} --result ${x.result} --by person --why "<their words>", then pixelriver recipe advance ${w.id}`);
    }
    // a recipe from the PixelRiver home is not in the game: a clone of the game has it only once it is copied in, and
    // the aspect then names the game's copy
    if (w.recipe.source === 'personal') runs.next.push(`pixelriver recipe copy ${w.recipe.id}`, `pixelriver project set "aspects.${aspect}.recipe.source=game"`);
  }
  for (const c of losers) {
    const id = c.run!.id; // c.run!: losers holds only run candidates (the filter above)
    const cur = runNow(root, id, { fresh: true });
    const owed = cur?.view.results.find((r) => r.approved !== null && r.setAside === null && r.shipped === null);
    const left = !cur ? 'it cannot be read' : cur.damaged.length ? `its log is damaged (${clean(cur.damaged[0], 160)})` : cur.view.sealed !== null || cur.view.cancelled ? `it is over already (${cur.view.sealed ?? 'cancelled'})` : owed ? `result ${owed.name} was approved and has not shipped, and a cancel would drop it` : null;
    if (!cur || left !== null) {
      runs.left.push({ run: id, why: left ?? 'it cannot be read' });
      continue;
    }
    // a choice that waits would fold before the pick's cancel, which then says what it did not do
    const waiting = waitingChoice(root, id, cur.events);
    if (waiting !== null) throw changed(c.label, id, `it holds ${waiting} not folded yet`, cur, true);
    // the cancel is the decision's decider's: the person's only for a pick by the person
    writes.push({ run: id, kind: 'cancel', why: `lost the bake-off for ${aspect}`, by: byPerson ? 'person' : 'agent', via: chooser });
  }
  runs.choices = writes.map(choiceOf);
  return { runs, writes, winner: winner?.run ?? null };
}

/** A written choice as the decision lists it. */
const choiceOf = (x: PickChoice): PickRuns['choices'][number] => (x.kind === 'approve' ? { run: x.run, kind: x.kind, result: x.result, by: x.by } : { run: x.run, kind: x.kind, by: x.by });

/**
 * Fold the cancel just written into a losing run, as the run's next advance would (recipes/choices.mts foldChoices under
 * the run's lock, what a gone worker left settled first): the run is sealed cancelled and ships nothing. Null when it
 * folded, or when a worker holds the run (its own advance folds it); else why it did not.
 */
function foldCancel(root: string, run: string, env: Env): string | null {
  const taken = takeRunLock(root, run, { command: 'bakeoff pick' });
  if ('held' in taken) return null;
  try {
    settleOrphans(root, run, taken.lock);
    const folded = foldChoices(root, run, { lock: taken.lock, attempts: 'leave', env }).folded;
    if (folded.some((f) => f.as === 'cancelled')) shipAll(root, run, { lock: taken.lock, env });
    return null;
  } catch (err) {
    return clean(errorMessage(err), 200);
  } finally {
    taken.lock.release();
  }
}

/**
 * Write a pick's choices into the runs (after the decision is saved): an approval is a new choice file the winning run
 * folds at its next `pixelriver recipe advance`; a losing run's cancel is folded at once (foldCancel), so the run is over
 * when the pick returns. Returns the ones written, as the decision lists them, the ones that could not be, each with why
 * and the command that writes it by hand, and the cancels written and not folded, each with the command that folds it.
 */
export function writePickChoices(projectRoot: string, writes: readonly PickChoice[], env: Env = process.env): { written: PickRuns['choices']; failed: PickFailure[]; unfolded: PickFailure[] } {
  const root = path.resolve(projectRoot);
  const written: PickRuns['choices'] = [];
  const failed: PickFailure[] = [];
  const unfolded: PickFailure[] = [];
  for (const x of writes) {
    try {
      if (x.kind === 'approve') writeChoice(projectRoot, x.run, { kind: 'approve', result: x.result, take: x.take, ...(x.parts.length ? { parts: x.parts } : {}), by: x.by, why: x.why, ...(x.rule !== null ? { rule: x.rule } : {}), via: x.via });
      else writeChoice(projectRoot, x.run, { kind: 'cancel', why: x.why, by: x.by, via: x.via });
      written.push(choiceOf(x));
      if (x.kind === 'cancel') {
        const why = foldCancel(root, x.run, env);
        if (why !== null) unfolded.push({ run: x.run, kind: x.kind, why, fix: `pixelriver recipe advance ${x.run}` });
      }
    } catch (err) {
      const why = clean(errorMessage(err), 200);
      if (x.kind === 'approve') {
        const fix = `pixelriver recipe approve ${x.run} --result ${x.result} ${x.by === 'person' ? '--by person --why "<their words>"' : '--by agent --why "<what you checked>"'}`;
        failed.push({ run: x.run, kind: x.kind, result: x.result, why, fix });
      } else failed.push({ run: x.run, kind: x.kind, why, fix: `pixelriver recipe cancel ${x.run} --why "${x.why}"` });
    }
  }
  return { written, failed, unfolded };
}

/**
 * The note `pixelriver recipe run <id> --aspect <aspect>` prints on stderr when a bake-off decided the aspect for
 * another recipe (`pixelriver/project.json aspects.<aspect>.recipe` differs in id, revision or source); null otherwise.
 * Never a refusal: a project.json that cannot be read gives no note (the run's own checks read it and say so).
 */
export function aspectRecipeNote(projectRoot: string, aspect: string, recipe: { id: string; revision: number; source: string }): string | null {
  let project: unknown;
  try {
    project = readProject(projectRoot);
  } catch {
    return null;
  }
  const aspects = isRecord(project) && isRecord(project.aspects) ? project.aspects : null;
  const entry = aspects !== null && Object.hasOwn(aspects, aspect) ? aspects[aspect] : null;
  const rec = isRecord(entry) && isRecord(entry.recipe) ? entry.recipe : null;
  if (rec === null || (rec.id === recipe.id && rec.revision === recipe.revision && rec.source === recipe.source)) return null;
  const preset = typeof rec.preset === 'string' ? `, preset ${clean(rec.preset, 60)}` : '';
  // the game's copy of the recipe of the person's own that won: the aspect still names their own until it is told
  const copied = rec.id === recipe.id && rec.revision === recipe.revision && rec.source === 'personal' && recipe.source === 'game' ? `; for the game's copy of your recipe: pixelriver project set "aspects.${aspect}.recipe.source=game"` : '';
  return `aspect ${aspect} was decided for recipe ${clean(rec.id, 60)} revision ${clean(rec.revision, 12)} (${clean(rec.source, 20)})${preset} (pixelriver/project.json aspects.${aspect}.recipe); this run is recipe ${recipe.id} revision ${recipe.revision} (${recipe.source})${copied}`;
}
