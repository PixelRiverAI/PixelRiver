// Which variant of each step a run runs, decided in one place for every place that decides it (`recipe run`, a run
// request, a fork, `recipe show`, the dry run): the one asked for (`--variant`, a request), else the preset's, else the
// first listed that is ready. A variant asked for wins over the preset's, as --variant always has. Steps that a job
// links (a service step's job input reads another step) are decided together, and so is a step whose `when` names
// another step's variants with that step (it runs, and must be ready, only in those variants); every other step alone.
//
// Ready is each step's own answer, for every step the run reaches with that choice (the steps after the money
// included), so a variant whose choice leaves a later step unable to run is not taken either:
//   - `image`: the spend door's lookup: the provider named (the step's option, else the project's
//     services.imageProvider), else an OpenAI key, else Codex (not under an out-of-credits policy of `stop`); an edit (a
//     reference image that resolves) needs OpenAI;
//   - a step type that needs something of the game: TYPE_READINESS (`model.optimize` needs glTF-Transform, the model
//     stage Playwright), from the packages' files: nothing of the game is loaded;
//   - a service step: serviceReady (its capability usable, its card shipped or approved, each `job` input from a step
//     whose variant in force is an operation of the same card);
//   - agent work that names a host tool (`"tool": "<capability id>"`): this session's host has that capability
//     registered (as `pixelriver services status` asks);
//   - in a run started part way, a variant the run would skip for want of an input (nothing feeds it) is not ready,
//     unless no variant of that step is fed: then the step is skipped and the run's own refusals speak;
//   - a step type a test stands in for (PIXELRIVER_TEST_EXECUTORS) is ready.
// Among ready variants a proven one comes before a candidate (an operation no live run proved yet, by its card's
// `status`: candidateBody, the one place that compares them); a candidate runs when nothing proven is ready. Nothing
// ready (a preset's or an asked-for variant that is not ready included: the run would stop there): `recipe-not-ready`,
// naming what each variant lacks and
// the command that sets it up. Each step that has variants says why it runs the one it runs (run-header.mts
// VARIANT_WHYS); a default that crosses the money line against the first listed (it spends where the first would not,
// or the reverse) is a `Cross`, said in the spend lines and carried in a run request.
//
// The facts readiness is read from (an OpenAI key, Codex, the game's packages, the host's tools) are looked up by the
// commands (gatherFacts) and kept in .pixelriver/recipes/ready.json (writeReadyFacts: by `recipe run` and `recipe
// show`, never refusing them), which the Home page server reads instead of looking anything up (readReadyFacts): what
// it has no fact for is `unknown`, counted as ready and shown as not checked. The file holds states and codes, never
// sentences: the words are made here.
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { accountImageShown } from '../image-choice.mts';
import { createRequire } from 'node:module';
import path from 'node:path';
import { isRecord } from '../guards.mts';
import { GLTF_TRANSFORM_INSTALL } from '../model.mts';
import { CliError } from '../output.mts';
import { linkBelowScratch } from '../paths.mts';
import { isInside, PLAYWRIGHT_INSTALL_STEPS, playwrightSearchDirs } from '../resolve-playwright.mts';
import { ensureScratch, writeJsonAtomic } from '../services/ledger.mts';
import { CODEX, paidWordsFor } from '../services/paid-words.mts';
import { parseRef, portRequired } from './check.mts';
import { contractOf, isJobPort, isServiceContract, OPERATION_REF_RE } from './contracts.mts';
import type { ContractSource, OperationLookup } from './contracts.mts';
import { isTestExecutor, SERVICE_EXECUTOR } from './executors.mts';
import type { ExecutorTable } from './executors.mts';
import type { Preset, Recipe, RecipeStep, StepBody } from './recipe-file.mts';
import type { RecipeRunSpec } from './receipts.mts';
import { bodyOf, dict, own, VARIANT_WHYS } from './run-header.mts';
import type { VariantWhy } from './run-header.mts';
import { firstHeader, refResolves } from './spend.mts';
import { runModel } from './takes.mts';
import type { RunModel } from './takes.mts';

export { VARIANT_WHYS };
export type { VariantWhy };

/** What a step lacks to run here: in a few words, and the command (or step) that gives it. */
export type Lack = { needs: string; fix: string };
/** A body's answer: ready (null), what it lacks, or `unknown` (no fact was looked up: counted as ready). */
export type Readiness = Lack | null | 'unknown';
export const isLack = (r: Readiness): r is Lack => r !== null && r !== 'unknown';

/** Each reason in the few words a line or a page shows. */
export const WHY_WORDS: Readonly<Record<VariantWhy, string>> = Object.freeze({ preset: 'preset', asked: 'asked', 'first-ready': 'first ready', 'only-ready': 'only ready', 'not-reached': 'not reached', 'not-recorded': 'not recorded' });

const KEYS_ADD_OPENAI = 'pixelriver keys add openai';
const SERVICES_STATUS = 'pixelriver services status';

// ------------------------------------------------------------------------------------------------- each step's answer

/**
 * What a step type that needs something of the game answers, looked up by the command before the run: null when ready,
 * else a code TYPE_LACKS puts in words. It reads files only: a package is THERE (loaded only when its step runs).
 */
type TypeReadiness = (ctx: { root: string; env: Readonly<Record<string, string | undefined>> }) => Promise<string | null>;

const GLTF_TRANSFORM = ['@gltf-transform/core', '@gltf-transform/functions', '@gltf-transform/extensions', 'sharp'];
const PLAYWRIGHT = [['playwright'], ['@playwright/test'], ['playwright-core']];

/**
 * Whether one of `sets` (every package of it) is in one node_modules folder a step loads its code from (the game's, the
 * CLI's, an npm global root: resolve-playwright.mts playwrightSearchDirs): each package's package.json is there, and
 * what Node would resolve for it is inside its own folder. Files only: nothing is loaded, no program is started.
 */
function packagesThere(root: string, env: Readonly<Record<string, string | undefined>>, sets: readonly (readonly string[])[]): boolean {
  const dirs = playwrightSearchDirs(root, { env: { ...env }, game: true });
  for (const d of new Set([...dirs.project, ...dirs.cli, ...dirs.global])) {
    const req = createRequire(path.join(d, '..', '__pixelriver__.js'));
    const there = (pkg: string) => {
      const dir = path.join(d, ...pkg.split('/'));
      if (!existsSync(path.join(dir, 'package.json'))) return false;
      try {
        return isInside(realpathSync(req.resolve(pkg)), realpathSync(dir));
      } catch {
        // a package.json that does not resolve to a file of its own: not there
        return false;
      }
    };
    if (sets.some((set) => set.every(there))) return true;
  }
  return false;
}

/**
 * The step types whose readiness is something of the game or the machine, by type id: a type not listed is ready
 * (`image` and service steps have answers of their own).
 */
export const TYPE_READINESS: Readonly<Record<string, TypeReadiness>> = Object.freeze({
  // the packages' files, as the step finds them (its executor loads them, and refuses one that does not load, when it runs)
  'model.optimize': async ({ root, env }) => (packagesThere(root, env, [GLTF_TRANSFORM]) ? null : 'gltf-transform-missing'),
  // the model stage: Playwright, found from the game (its Chromium is checked when the step runs)
  'model.shot': async ({ root, env }) => (packagesThere(root, env, PLAYWRIGHT) ? null : 'playwright-missing'),
  'rig.check': async ({ root, env }) => (packagesThere(root, env, PLAYWRIGHT) ? null : 'playwright-missing'),
});

/** Each code TYPE_READINESS gives, in words: what is missing and the command, run in the game folder, that adds it. */
const TYPE_LACKS: Readonly<Record<string, Lack>> = Object.freeze({
  'gltf-transform-missing': { needs: 'glTF-Transform in the game', fix: `${GLTF_TRANSFORM_INSTALL} (in the game folder)` },
  'playwright-missing': { needs: 'Playwright for this game', fix: `${PLAYWRIGHT_INSTALL_STEPS} (in the game folder)` },
});

/**
 * What a lookup found about painting a picture (the spend door's: image.mts unnamedImageProvider); `codexProblem` the
 * code of what keeps a Codex that is found from being used (codexStatus), null when it is usable or not found;
 * `codexKey`: Codex is signed in with an API key, which pays for each picture (codexBillsKey).
 */
export type ImageFacts = { openai: boolean; codex: boolean; codexKey?: boolean; codexProblem: string | null; stop: boolean; project: 'openai' | 'codex' | null };

/** What keeps a found Codex from being used, by codexStatus's code, in words (`pixelriver capabilities` says it in full). */
const CODEX_PROBLEMS: Readonly<Record<string, string>> = Object.freeze({
  'codex-windows-sandbox-missing': 'its Windows sandbox is off',
  'codex-bin-in-project': 'CODEX_BIN is inside the game folder',
});
const codexWords = (code: string) => (Object.hasOwn(CODEX_PROBLEMS, code) ? CODEX_PROBLEMS[code] : `it cannot be used here (${code})`);
const CAPABILITIES = 'pixelriver capabilities (what Codex needs)';

/**
 * An image step's answer: the provider its option names, else the project's; an edit (`edit`: a reference image is
 * sent) goes to OpenAI and Codex takes none; with none named, an OpenAI key, else Codex unless the project's
 * out-of-credits policy for OpenAI is `stop`. A Codex that is found and cannot be used says why.
 */
export function imageReady(f: ImageFacts, named: string | null, edit: boolean): Lack | null {
  const provider = named ?? f.project;
  if (edit && provider === 'codex') return { needs: 'OpenAI, not Codex: it sends a reference image, which Codex takes none of', fix: SERVICES_STATUS };
  if (provider === 'codex') return f.codex ? null : f.codexProblem !== null ? { needs: `Codex, which is found and cannot be used: ${codexWords(f.codexProblem)}`, fix: CAPABILITIES } : { needs: 'Codex', fix: SERVICES_STATUS };
  if (provider === 'openai' || edit) return f.openai ? null : { needs: edit ? 'an OpenAI key (it sends a reference image)' : 'an OpenAI key', fix: KEYS_ADD_OPENAI };
  if (f.openai || (f.codex && !f.stop)) return null;
  if (f.codex) return { needs: 'an OpenAI key (Codex is not used: the project\'s out-of-credits policy is stop)', fix: KEYS_ADD_OPENAI };
  if (f.codexProblem !== null) return { needs: `an OpenAI key, or Codex made usable (it is found and ${codexWords(f.codexProblem)})`, fix: `${KEYS_ADD_OPENAI}; ${CAPABILITIES}` };
  return { needs: 'an OpenAI key or Codex', fix: KEYS_ADD_OPENAI };
}

/**
 * A service step's question, structural: the operation (`<capability id>:<operation name>`) and its card, its
 * capability's row as `pixelriver services status` gives it (null when no card has the capability), and each `job`
 * input it needs with the step it reads and the card of that step's variant in force (null when that is no operation).
 */
export type ServiceQuery = {
  card: string; capability: string; operation: string;
  row: { state: string; approved: boolean } | null;
  jobs: ReadonlyArray<{ port: string; from: string; card: string | null }>;
};
/** The states of a services status row a step may use (services/detect.mts USABLE_STATES). */
const USABLE = new Set(['ready', 'free', 'unverified']);

/**
 * A service step's answer: its capability is on a card here, the card is shipped or approved, the capability is usable,
 * and every job it needs comes from a step done by the same card (a job id means nothing to another provider).
 */
export function serviceReady(q: ServiceQuery): Lack | null {
  if (!q.row) return { needs: `${q.capability}, which no service card here has`, fix: SERVICES_STATUS };
  if (!q.row.approved) return { needs: `the ${q.card} card approved`, fix: SERVICES_STATUS };
  if (!USABLE.has(q.row.state)) return q.row.state === 'needs-key' || q.row.state === 'invalid-key' ? { needs: `a ${q.card} key`, fix: `pixelriver keys add ${q.card}` } : { needs: `${q.capability} usable (it is ${q.row.state})`, fix: SERVICES_STATUS };
  const other = q.jobs.find((j) => j.card !== q.card);
  if (other) return { needs: `step ${other.from} done by ${q.card} too (its ${other.port} is a ${q.card} job)`, fix: `--variant ${other.from}=<its ${q.card} variant>` };
  return null;
}

/**
 * What a lookup found about a host tool agent work names (a capability), from `pixelriver services status`. `elsewhere`:
 * with no host session told (a plain terminal), where any host's registration counts, the host its server is registered
 * for (`vscode`).
 */
export type CapabilityFacts = { provider: string; state: string; approved: boolean; registered: boolean; elsewhere?: string };

/**
 * What a variant's line says of its host tool when the lookup had no host session (a plain terminal): where the server
 * is registered (`registered in VS Code`) and that this terminal is no host session. Null otherwise.
 */
export function elsewhereWords(facts: ReadyFacts, body: StepBody, hostName: (host: string) => string): string | null {
  const c = body.kind === 'agent' && body.tool !== undefined ? own(facts.capabilities, body.tool) : undefined;
  return c?.registered && c.elsewhere !== undefined ? `${body.tool} is registered in ${hostName(c.elsewhere)}; this terminal is no host session, so a session of another host may not have it` : null;
}

/** A host tool's answer: a card has it, and this session's host has it registered (as `pixelriver services status` asks). */
function toolReady(c: CapabilityFacts | undefined, tool: string): Readiness {
  if (!c) return 'unknown';
  if (c.state === 'none') return { needs: `${tool}, which no service card here has`, fix: SERVICES_STATUS };
  if (!c.registered) return { needs: `${tool} registered with this session's host`, fix: SERVICES_STATUS };
  return null;
}

/**
 * Everything readiness is read from, looked up once per command (gatherFacts) or read from the Home page's cache: states
 * and codes only, never sentences (the words are made here, by the code that reads them).
 */
export type ReadyFacts = {
  /** The step types a test stands in for (PIXELRIVER_TEST_EXECUTORS): ready whatever else holds. */
  standIns: readonly string[];
  /** Null when not looked up. */
  image: ImageFacts | null;
  /** TYPE_READINESS's answers, by type: null when ready, else a code of TYPE_LACKS; a type not here was not looked up. */
  types: Record<string, string | null>;
  /** By capability id (state `none`: no card has it); one not here was not looked up. */
  capabilities: Record<string, CapabilityFacts>;
  /** When they were looked up (ISO time), null for never. */
  at: string | null;
};
export const NO_FACTS: ReadyFacts = Object.freeze({ standIns: [], image: null, types: dict<string | null>([]), capabilities: dict<CapabilityFacts>([]), at: null });

/** A type's answer from its code: ready, its lack, or (a code this version does not know) unknown. */
const typeAnswer = (code: string | null): Readiness => (code === null ? null : Object.hasOwn(TYPE_LACKS, code) ? TYPE_LACKS[code] : 'unknown');

/** What a step's body is asked, in the variants in force. */
export type AnswerQuery = {
  step: RecipeStep; body: StepBody;
  /** The recipe of the step (a job input reads another step of it). */
  recipe: Recipe;
  /** Where a service step's contract is read: its job inputs are not known without it. */
  contracts: ContractSource;
  /** The variant of each step in force (a job comes from the step it reads, in its variant). */
  variants: Readonly<Record<string, string>>;
  /** The body's options in force: the recipe's, the preset's, --set (a reference stays one). */
  options: Readonly<Record<string, unknown>>;
  /** Whether a port of the step has a reference that resolves (before a run: one not bound to optional inputs alone). */
  refs: (port: string) => boolean;
};
export type Answer = (q: AnswerQuery) => Readiness;

/** A literal text option, or null (unset, or a reference known only in the run). */
const literal = (v: unknown) => (typeof v === 'string' && !v.startsWith('$') ? v : null);

/** The card a service body's operation is of (its reference's card id), or null for any other body. */
const cardOfBody = (body: StepBody | null | undefined) => (body?.kind === 'service' && body.type !== null ? (OPERATION_REF_RE.exec(body.type)?.[1] ?? null) : null);

/**
 * A service body's answer: serviceReady on its capability's row, with each `job` input of its contract and the card of
 * the step that input reads, in the variant in force. A capability not looked up is `unknown`.
 */
function serviceAnswer(facts: ReadyFacts, { body, recipe, variants, contracts }: AnswerQuery): Readiness {
  const ref = body.type;
  const card = cardOfBody(body);
  // a reference that names no operation is the checker's refusal, not a lack
  if (ref === null || card === null) return null;
  const capability = ref.slice(0, ref.lastIndexOf(':'));
  const row = own(facts.capabilities, capability);
  if (!row) return 'unknown';
  const contract = contractOf(body, contracts);
  const jobs = isServiceContract(contract) ? contract.inputs.filter(isJobPort).flatMap((port) => (Object.hasOwn(body.needs, port.name) ? body.needs[port.name] : []).flatMap((r) => {
    const p = parseRef(r);
    if (p?.kind !== 'step') return [];
    const s = recipe.steps.find((x) => x.id === p.step);
    return [{ port: port.name, from: p.step, card: cardOfBody(s ? bodyOf(s, variants)?.body : null) }];
  })) : [];
  return serviceReady({ card, capability, operation: ref, row: row.state === 'none' ? null : { state: row.state, approved: row.approved }, jobs });
}

/** Each body's answer from the facts. */
export function answerFrom(facts: ReadyFacts): Answer {
  return (q) => {
    const { body, options, refs } = q;
    if (body.kind === 'agent') return body.tool === undefined ? null : toolReady(own(facts.capabilities, body.tool), body.tool);
    if (body.kind === 'service') return facts.standIns.includes(SERVICE_EXECUTOR) ? null : serviceAnswer(facts, q);
    if ((body.kind !== 'tool' && body.kind !== 'check') || body.type === null) return null;
    if (facts.standIns.includes(body.type)) return null;
    if (body.type === 'image') return facts.image ? imageReady(facts.image, literal(options.provider), refs('ref')) : 'unknown';
    if (Object.hasOwn(TYPE_READINESS, body.type)) return Object.hasOwn(facts.types, body.type) ? typeAnswer(facts.types[body.type]) : 'unknown';
    return null;
  };
}

/**
 * Whether a body can spend: its contract can (a tool's or a check's type, a service step's operation, read from
 * `contracts`). The money line is drawn here alone.
 */
export function bodySpends(body: StepBody, contracts: ContractSource = {}): boolean {
  return contractOf(body, contracts)?.paid === true;
}

/**
 * Whether a body is a candidate: a variant its recipe marks so (`"candidate": true`), or a service step whose operation
 * no live run has proven yet (its card's `status`).
 */
export function candidateBody(body: StepBody, contracts: ContractSource): boolean {
  if (body.candidate === true) return true;
  const c = contractOf(body, contracts);
  return isServiceContract(c) && c.service.operation.status === 'candidate';
}

// ------------------------------------------------------------------------------------------------- the choice

export type ChooseOpts = {
  preset: Preset | null;
  /** The variant asked for, by step (--variant, a request): it wins over the preset's. */
  asked?: Readonly<Record<string, string>>;
  answer: Answer;
  /** The run's first state with the variants given (reachOf), or null before a run: every step is reached then. */
  reach?: ((variants: Readonly<Record<string, string>>) => RunModel | null) | null;
  /** Whether a body is a candidate: its operation is not proven by a live run yet (by default candidateBody). */
  candidate?: (step: RecipeStep, body: StepBody) => boolean;
  /** Where a service step's contract is read (its jobs, whether it is a candidate, whether it can spend): before a run, the cards' operations. */
  contracts?: ContractSource;
  /** Option values given beside the recipe's and the preset's (`--set`: `<step>.<option>`, as text). */
  set?: Readonly<Record<string, unknown>>;
};
/** One variant of a step as a choice saw it: ready (null when not checked), what it lacks, whether it is a candidate. */
export type VariantRow = { id: string; ready: boolean | null; lack: Lack | null; candidate: boolean };
/**
 * A step's choice: the variant in force and why, or both null when none of its variants is ready (with the steps it is
 * linked to: the run is refused, and no variant of it is in force).
 */
export type StepChoice = { step: string; variant: string | null; why: VariantWhy | null; first: string; rows: VariantRow[] };
/** A default that crosses the money line against the first listed: `spends` says whether the one that runs can spend. */
export type Cross = { step: string; variant: string; first: string; spends: boolean };
export type NotReady = { step: string; variant: string | null; lack: Lack };
export type Choice = {
  /** The variant of each step that has some and is decided (none for a step none of whose variants is ready). */
  variants: Record<string, string>;
  chosen: Record<string, VariantWhy>;
  steps: StepChoice[];
  crosses: Cross[];
  /** Null when the run can run; else what each step that stands in the way lacks. */
  refused: NotReady[] | null;
  /** Whether an answer the choice read was not checked (the Home page's cache had no fact). */
  unchecked: boolean;
};

/** The most combinations of variants a choice weighs before it gives up. */
const MAX_LEAVES = 4096;

/** Whether a port is bound to something a run would have before it starts: a reference that is not an optional recipe input alone. */
function boundBeforeRun(recipe: Recipe, body: StepBody, port: string): boolean {
  const refs = Object.hasOwn(body.needs, port) ? body.needs[port] : [];
  return refs.some((r) => !(r.startsWith('$input.') && recipe.inputs.find((i) => `$input.${i.name}` === r)?.optional === true));
}

type Eval = { reached: boolean; unfed: Lack | null; answer: Readiness };

/** The variant of each step that has some, and why, by the rule at the top of this file. Pure: every fact comes in `opts`. */
export function chooseVariants(recipe: Recipe, opts: ChooseOpts): Choice {
  const presetV = opts.preset?.variants ?? {};
  const asked = opts.asked ?? {};
  const presetSet = opts.preset?.set ?? {};
  const given = opts.set ?? {};
  const contracts = opts.contracts ?? {};
  const candidate = opts.candidate ?? ((_s: RecipeStep, b: StepBody) => candidateBody(b, contracts));
  const multi = recipe.steps.filter((s) => s.variants?.length);
  const has = (s: RecipeStep, v: string | undefined) => v !== undefined && (s.variants ?? []).some((x) => x.id === v);
  const fixedOf = (s: RecipeStep): { id: string; why: VariantWhy } | null => {
    const a = own(asked, s.id);
    if (has(s, a) && a !== undefined) return { id: a, why: 'asked' };
    const p = own(presetV, s.id);
    return has(s, p) && p !== undefined ? { id: p, why: 'preset' } : null;
  };
  // each step's variants in the order they are tried: the fixed one alone, else the proven in list order, then the candidates
  const orders = multi.map((s) => {
    const f = fixedOf(s);
    if (f) return [f.id];
    const vs = s.variants ?? [];
    return [...vs.filter((v) => !candidate(s, v)), ...vs.filter((v) => candidate(s, v))].map((v) => v.id);
  });
  const optionsOf = (s: RecipeStep, body: StepBody) => {
    const o: Record<string, unknown> = { ...body.with };
    for (const [k, v] of [...Object.entries(presetSet), ...Object.entries(given)]) if (k.startsWith(`${s.id}.`)) o[k.slice(s.id.length + 1)] = v;
    return o;
  };
  const keyOf = (a: Readonly<Record<string, string>>) => multi.map((s) => own(a, s.id) ?? '').join('\u0000');
  const models = new Map<string, RunModel | null>();
  const modelOf = (a: Readonly<Record<string, string>>) => {
    if (!opts.reach) return null;
    const k = keyOf(a);
    if (!models.has(k)) models.set(k, opts.reach(a));
    return models.get(k) ?? null;
  };
  const evals = new Map<string, Eval>();
  const evalStep = (s: RecipeStep, a: Readonly<Record<string, string>>): Eval => {
    const k = `${keyOf(a)}\u0001${s.id}`;
    const known = evals.get(k);
    if (known) return known;
    const b = bodyOf(s, a);
    let e: Eval = { reached: true, unfed: null, answer: null };
    if (b) {
      const m = modelOf(a);
      const sm = m?.steps.get(s.id);
      const refs = m ? (port: string) => refResolves(m, s.id, port) : (port: string) => boundBeforeRun(recipe, b.body, port);
      const answer = opts.answer({ step: s, body: b.body, recipe, contracts, variants: a, options: optionsOf(s, b.body), refs });
      const entry = m?.header.entry ?? null;
      let unfed: Lack | null = null;
      // a `when` on another step's variant is decided by these variants, with a run's first state or without one
      const off = s.when !== null && 'runs' in s.when && !s.when.as.includes(own(a, s.when.runs) ?? '');
      let reached = sm?.state !== 'skipped' && !off;
      if (m && sm && entry !== null && s.variants?.length) {
        // a run started part way: a variant that takes no file brought for the entry, or whose input nothing feeds
        const stray = s.id === entry ? Object.keys(m.header.brought).find((p) => !Object.hasOwn(b.body.needs, p)) : undefined;
        if (stray !== undefined) {
          // the fix names the variants that do take it, and says so when none other does
          const takers = (s.variants ?? []).filter((v) => v.id !== b.variant && Object.hasOwn(v.needs, stray)).map((v) => v.id);
          unfed = { needs: `an input ${stray}, for the file brought for it`, fix: takers.length ? takers.map((id) => `--variant ${s.id}=${id}`).join(' or ') : `bring no ${stray}: no other variant of step ${s.id} takes it` };
        }
        else if (sm.state === 'skipped' && sm.skipped === 'input') {
          const port = Object.keys(b.body.needs).find((p) => portRequired(m.recipe, b.body, p, sm.contract) && !refResolves(m, s.id, p)) ?? 'input';
          unfed = { needs: `something to read for its ${port} in a run that starts at ${entry}`, fix: s.id === entry ? `--bring ${port}=<file>` : 'start the run at an earlier step' };
        }
        if (unfed) reached = true;
      }
      e = { reached, unfed, answer };
    }
    evals.set(k, e);
    return e;
  };
  const swap = (a: Readonly<Record<string, string>>, s: RecipeStep, v: string) => ({ ...a, [s.id]: v });
  const fedSomehow = (s: RecipeStep, a: Readonly<Record<string, string>>) => (s.variants ?? []).some((v) => evalStep(s, swap(a, s, v.id)).unfed === null);
  // whether a step stands in the way of a run in these variants, and whether the run reaches it at all
  const standing = (s: RecipeStep, a: Readonly<Record<string, string>>): { reached: boolean; ok: boolean } => {
    const e = evalStep(s, a);
    if (!e.reached) return { reached: false, ok: true };
    // unfed: the person's own choice, or no variant of it is fed: the step is skipped and the run's refusals say why
    if (e.unfed) return fixedOf(s) || !fedSomehow(s, a) ? { reached: false, ok: true } : { reached: true, ok: false };
    return { reached: true, ok: !isLack(e.answer) };
  };
  // the steps a job links (a service step's job input reads another step: one card must do both) are decided together;
  // every other step alone, so the ways to weigh are each step's variants, not their product
  const link = new Map<string, string>(recipe.steps.map((s) => [s.id, s.id]));
  const rootOf = (id: string): string => {
    let r = id;
    for (let up = link.get(r); up !== undefined && up !== r; up = link.get(r)) r = up;
    return r;
  };
  for (const s of recipe.steps) {
    // a step whose `when` names another step's variant is decided with that step: whether it runs, and so whether it is
    // ready, follows the variant chosen there
    if (s.when !== null && 'runs' in s.when) {
      const named = s.when.runs;
      if (link.has(named)) link.set(rootOf(s.id), rootOf(named));
    }
    for (const b of s.body ? [s.body] : (s.variants ?? [])) {
      const c = b.kind === 'service' ? contractOf(b, contracts) : null;
      if (!isServiceContract(c)) continue;
      for (const port of c.inputs.filter(isJobPort)) {
        for (const r of own(b.needs, port.name) ?? []) {
          const p = parseRef(r);
          if (p?.kind === 'step' && link.has(p.step)) link.set(rootOf(s.id), rootOf(p.step));
        }
      }
    }
  }
  const groups = new Map<string, RecipeStep[]>();
  for (const s of recipe.steps) {
    const g = groups.get(rootOf(s.id));
    if (g) g.push(s);
    else groups.set(rootOf(s.id), [s]);
  }
  // each group in turn: the first combination of its steps' variants, in each step's order and the steps' order, every
  // step of which is ready; the search stops there. `at` holds each group's set, else its first (the other groups'
  // variants do not change a group's answers)
  const a0 = dict(multi.map((s, i) => [s.id, orders[i][0]] as const));
  const orderOf = new Map(multi.map((s, i) => [s.id, orders[i]] as const));
  const at = dict(Object.entries(a0));
  const failed: Array<{ steps: RecipeStep[]; capped: boolean }> = [];
  for (const g of groups.values()) {
    const gm = g.filter((s) => s.variants?.length);
    let leaves = 0;
    let capped = false;
    const walk = (i: number): boolean => {
      if (i === gm.length) {
        leaves += 1;
        if (leaves > MAX_LEAVES) {
          capped = true;
          return true;
        }
        return g.every((s) => standing(s, at).ok);
      }
      for (const v of orderOf.get(gm[i].id) ?? []) {
        at[gm[i].id] = v;
        if (walk(i + 1)) return true;
      }
      return false;
    };
    if (!walk(0) || capped) {
      for (const s of gm) at[s.id] = a0[s.id];
      failed.push({ steps: g, capped });
    }
  }
  const undecided = new Set(failed.flatMap((f) => f.steps.map((s) => s.id)));
  const used: Record<string, string> = at;
  let unchecked = false;
  const steps: StepChoice[] = multi.map((s) => {
    const rows = (s.variants ?? []).map((v): VariantRow => {
      const e = evalStep(s, swap(used, s, v.id));
      if (e.answer === 'unknown' && e.reached) unchecked = true;
      const lack = e.unfed ?? (isLack(e.answer) ? e.answer : null);
      return { id: v.id, ready: lack ? false : e.answer === 'unknown' ? null : true, lack, candidate: candidate(s, v) };
    });
    const first = (s.variants ?? [])[0].id;
    // a step of a group with no ready set: no variant of it is in force
    if (undecided.has(s.id)) return { step: s.id, variant: null, why: null, first, rows };
    const f = fixedOf(s);
    const variant = own(used, s.id) ?? first;
    const st = standing(s, used);
    const readyCount = (s.variants ?? []).filter((v) => {
      const x = standing(s, swap(used, s, v.id));
      return x.reached && x.ok;
    }).length;
    const why: VariantWhy = f ? f.why : !st.reached ? 'not-reached' : readyCount === 1 ? 'only-ready' : 'first-ready';
    return { step: s.id, variant, why, first, rows };
  });
  const crosses: Cross[] = [];
  for (const c of steps) {
    if ((c.why !== 'first-ready' && c.why !== 'only-ready') || c.variant === null || c.variant === c.first) continue;
    const s = multi.find((x) => x.id === c.step);
    const mine = s?.variants?.find((v) => v.id === c.variant);
    const first = s?.variants?.find((v) => v.id === c.first);
    if (mine && first && bodySpends(mine, contracts) !== bodySpends(first, contracts)) crosses.push({ step: c.step, variant: c.variant, first: c.first, spends: bodySpends(mine, contracts) });
  }
  let refused: NotReady[] | null = null;
  if (failed.length) {
    refused = [];
    for (const g of failed) {
      const before = refused.length;
      for (const s of g.steps) {
        const st = standing(s, used);
        if (!st.reached || st.ok) continue;
        const rows = steps.find((x) => x.step === s.id)?.rows ?? null;
        const e = evalStep(s, used);
        const f = fixedOf(s);
        if (rows && !f) {
          // a step free to choose stands in the way only when none of its variants is ready
          if (rows.every((r) => r.lack !== null)) for (const r of rows) if (r.lack) refused.push({ step: s.id, variant: r.id, lack: r.lack });
        } else if (e.unfed) refused.push({ step: s.id, variant: f ? f.id : null, lack: e.unfed });
        else if (isLack(e.answer)) refused.push({ step: s.id, variant: f ? f.id : null, lack: e.answer });
      }
      if (refused.length > before) continue;
      // every step of the group has a ready variant, and no set of them is ready together (or too many to try)
      const ids = g.steps.filter((s) => s.variants?.length).map((s) => s.id).join(', ');
      refused.push({ step: '', variant: null, lack: g.capped
        ? { needs: `one choice of variants for steps ${ids}, which their jobs link: there are too many ways to combine them to try each`, fix: `choose some of them yourself with --variant <step>=<variant> (pixelriver recipe show ${recipe.id} names what each variant needs)` }
        : { needs: `variants of steps ${ids}, which their jobs (or a when on their variants) link, that are ready together`, fix: `--variant <step>=<variant> (pixelriver recipe show ${recipe.id} names what each variant needs)` } });
    }
  }
  const decided = steps.flatMap((c) => (c.variant !== null && c.why !== null ? [[c.step, c.variant, c.why] as const] : []));
  return { variants: dict(decided.map(([s, v]) => [s, v] as const)), chosen: dict(decided.map(([s, , w]) => [s, w] as const)), steps, crosses, refused, unchecked };
}

/**
 * What runs now in place of a refused choice, in words for its fix: another preset (or none) whose choice is not
 * refused, or one command's variants for every step whose preset's or asked variant stands in the way, chosen together
 * as a run would choose them with those steps free. Null when nothing is.
 */
export function readyInstead(recipe: Recipe, opts: ChooseOpts, presets: readonly Preset[], choice: Choice): string | null {
  const out: string[] = [];
  if (opts.preset !== null) {
    const without = [null, ...presets.filter((p) => p.name !== opts.preset?.name)].find((p) => chooseVariants(recipe, { ...opts, preset: p }).refused === null);
    if (without !== undefined) out.push(without === null ? 'no --preset' : `--preset ${without.name}`);
  }
  // the steps with no variant in force, freed of the preset's and the asked variant: the flags for those that had one
  const free = new Set(choice.steps.filter((c) => c.variant === null).map((c) => c.step));
  const keep = (r: Readonly<Record<string, string>> | undefined) => dict(Object.entries(r ?? {}).filter(([k]) => !free.has(k)));
  const fixedHere = [...free].filter((s) => own(opts.asked ?? {}, s) !== undefined || own(opts.preset?.variants ?? {}, s) !== undefined);
  if (fixedHere.length) {
    const freed = chooseVariants(recipe, { ...opts, preset: opts.preset ? { ...opts.preset, variants: keep(opts.preset.variants) } : null, asked: keep(opts.asked) });
    const flags = fixedHere.flatMap((s) => (own(freed.variants, s) !== undefined ? [`--variant ${s}=${own(freed.variants, s)}`] : []));
    if (freed.refused === null && flags.length === fixedHere.length) out.push(flags.join(' '));
  }
  return out.length ? out.join(' or ') : null;
}

/**
 * A fork's refusal as a fork can follow it: a fix that changes the variant of a step the fork does not run again (it
 * reuses that step's take) becomes a fork at that step.
 */
export function forkRefused(refused: readonly NotReady[], rerun: readonly string[], parent: string): NotReady[] {
  return refused.map((r) => {
    const m = /^--variant ([^=\s]+)=/.exec(r.lack.fix);
    return m && !rerun.includes(m[1]) ? { ...r, lack: { needs: r.lack.needs, fix: `fork at ${m[1]} to change its variant: pixelriver recipe fork ${parent} --at ${m[1]} ${r.lack.fix}` } } : r;
  });
}

/**
 * The refusal of a run nothing of which is ready as things stand: each lack, then each command that sets one up, and
 * (`instead`, readyInstead) what runs now.
 */
export function notReadyError(recipeId: string, refused: readonly NotReady[], instead: string | null = null): CliError {
  const { lacks, fixes } = notReadyWords(refused);
  return new CliError(`recipe ${recipeId} cannot run as things stand, so no run is made: ${lacks}`, 1, { error: { code: 'recipe-not-ready', fix: `${instead !== null ? `${instead} runs now; or ` : ''}${fixes}; then run it again (pixelriver recipe show ${recipeId} names what each variant needs)` } });
}

/** What stands in the way of a run, in words: each lack, and each command that sets one up (once each). */
export function notReadyWords(refused: readonly NotReady[]): { lacks: string; fixes: string } {
  const lacks = refused.map((r) => `${r.step ? `step ${r.step}${r.variant !== null ? ` as ${r.variant}` : ''} needs ` : 'it needs '}${r.lack.needs}`).join('; ');
  return { lacks, fixes: [...new Set(refused.map((r) => r.lack.fix))].join('; ') };
}

/**
 * Why a step runs its variant, in words: the reason, and for a default listed after others, those passed over (`first
 * ready; image not ready`). Null when none of its variants is in force.
 */
export function whyWords(c: StepChoice): string | null {
  if (c.variant === null || c.why === null) return null;
  if (c.why !== 'first-ready' && c.why !== 'only-ready') return WHY_WORDS[c.why];
  const at = c.rows.findIndex((r) => r.id === c.variant);
  const mine = c.rows[at];
  const passed = c.rows.slice(0, Math.max(0, at)).map((r) => (r.ready === false ? `${r.id} not ready` : r.candidate && !mine?.candidate ? `${r.id} a candidate` : `${r.id} not ready with the steps it is linked to`));
  return passed.length ? `${WHY_WORDS[c.why]}; ${passed.join(', ')}` : WHY_WORDS[c.why];
}

/**
 * Why a step has no variant in force, in words: the preset's variant that is not ready here and the variants that are
 * (as the run's refusal names them), one ready alone and not with the steps its job links, or none ready here.
 */
export function undecidedWords(c: StepChoice, preset: Preset | null): string {
  const p = preset ? own(preset.variants, c.step) : undefined;
  const fixed = p !== undefined ? c.rows.find((r) => r.id === p) : undefined;
  const ready = c.rows.filter((r) => r.ready !== false && r.id !== fixed?.id);
  if (fixed && fixed.ready === false) return `the preset's variant ${fixed.id} is not ready here${ready.length ? `; ready here: ${ready.map((r) => `--variant ${c.step}=${r.id}`).join(', ')}` : ''}`;
  if (fixed) return `the preset's variant ${fixed.id} is ready, but not with the steps its job links`;
  return ready.length ? 'none of them ready with the steps its job links' : 'none of them ready here';
}

/**
 * The line that says which variant each step runs and why: `paint drawn (only ready; image not ready), draw strip
 * (preset)`, a step the run does not reach without a variant (`clean (not reached)`), one with none ready so; null when
 * no step has variants.
 */
export function choiceWords(c: Choice): string | null {
  return c.steps.length ? c.steps.map((s) => {
    const why = whyWords(s);
    return why === null ? `${s.step}: none ready` : s.why === 'not-reached' ? `${s.step} (not reached)` : `${s.step} ${s.variant} (${why})`;
  }).join(', ') : null;
}

/**
 * The variants line of a run as written (a fork, `recipe status`): each step's variant and why, and no why for a run made
 * before the why was recorded (`chosen` null) or a step it names none for. Null when no step has variants.
 */
export function chosenWords(variants: Readonly<Record<string, string>>, chosen: Readonly<Record<string, VariantWhy>> | null): string | null {
  const steps = Object.keys(variants);
  return steps.length ? steps.map((s) => {
    const why = chosen === null ? undefined : own(chosen, s);
    return `${s} ${variants[s]}${why !== undefined ? ` (${WHY_WORDS[why]})` : ''}`;
  }).join(', ') : null;
}

/** A crossing of the money line in words, for the spend lines. */
export function crossWords(x: Cross): string {
  return `${x.step} runs ${x.variant}, which ${x.spends ? 'can spend' : 'spends nothing'}, where ${x.first} (listed first) ${x.spends ? 'spends nothing' : 'can spend'}`;
}

/**
 * The crossings as lines: one for the steps that cross the same way (the steps a group or a list writes out, one per
 * item, are one line), naming at most three of them.
 */
export function crossLines(crosses: readonly Cross[]): string[] {
  const same = new Map<string, Cross[]>();
  for (const x of crosses) {
    const k = `${x.variant}\u0000${x.first}\u0000${x.spends}`;
    same.set(k, [...(same.get(k) ?? []), x]);
  }
  return [...same.values()].map((xs) => {
    const named = xs.length > 3 ? `${xs.slice(0, 3).map((x) => x.step).join(', ')} and ${xs.length - 3} more steps` : xs.map((x) => x.step).join(', ');
    return crossWords({ ...xs[0], step: named });
  });
}

/**
 * An option given for a step (by --set, a preset or a request) that only a variant not in force takes, in words: the
 * variants it belongs to, why the one in force runs instead (and what each of the others lacks), and the --variant that
 * asks for it. Null when the variant in force takes it, when no variant does, or when the step has no variant in force.
 */
export function optionElsewhere(step: RecipeStep, c: StepChoice | undefined, name: string, contracts: ContractSource): { message: string; fix: string } | null {
  if (!step.variants?.length || !c || c.variant === null) return null;
  const takes = (b: StepBody) => [...b.rail.basic, ...b.rail.advanced].includes(name) || Object.hasOwn(b.with, name) || (contractOf(b, contracts)?.options.some((o) => o.name === name) ?? false);
  const mine = step.variants.find((v) => v.id === c.variant);
  if (mine && takes(mine)) return null;
  const owners = step.variants.filter((v) => v.id !== c.variant && takes(v)).map((v) => v.id);
  if (!owners.length) return null;
  const lacks = owners.flatMap((id) => {
    const lack = c.rows.find((r) => r.id === id)?.lack;
    return lack ? [`${id} needs ${lack.needs}`] : [];
  });
  const why = whyWords(c);
  return {
    message: `option ${name} of step ${step.id} belongs to variant ${owners.join(' or ')}, which is not in force: step ${step.id} runs ${c.variant}${why !== null ? ` (${why})` : ''}${lacks.length ? `, and ${lacks.join('; ')}` : ''}`,
    fix: owners.map((id) => `--variant ${step.id}=${id}`).join(' or '),
  };
}

/**
 * The first state of a run made of `spec` with any variants (spend.mts firstModel's, the recipe read once): null when
 * the recipe's files do not read. `operations` gives a service step's contract (the provider cards): without it a service
 * variant's required port would not be seen as unfed.
 */
export function reachOf(spec: RecipeRunSpec, operations?: OperationLookup): (variants: Readonly<Record<string, string>>) => RunModel | null {
  const header = firstHeader({ ...spec, variants: {} }, operations);
  return (variants) => (header ? runModel({ ...header, variants: dict(Object.entries(variants)) }, []) : null);
}

// ------------------------------------------------------------------------------------------------- the facts

/**
 * Look up what the recipes' bodies need (only what one of them names): the image lookup, TYPE_READINESS of each type
 * named, the host tools agent work names and the capabilities service steps run (`pixelriver services status` as the
 * session hook runs it: no network, no child process; the image lookup asks a usable Codex once how it is signed in).
 * Stand-ins from `executors` are ready.
 */
export async function gatherFacts(root: string, recipes: readonly Recipe[], { env, home, executors = null }: { env: Readonly<Record<string, string | undefined>>; home: string; executors?: ExecutorTable | null }): Promise<ReadyFacts> {
  const bodies = recipes.flatMap((r) => r.steps.flatMap((s): StepBody[] => (s.body ? [s.body] : (s.variants ?? []))));
  const standIns = executors ? Object.keys(executors).filter((k) => isTestExecutor(executors[k])) : [];
  const types = new Set(bodies.flatMap((b) => ((b.kind === 'tool' || b.kind === 'check') && b.type !== null && !standIns.includes(b.type) ? [b.type] : [])));
  const image = types.has('image') ? await imageFacts(root, env, home) : null;
  const answers = dict<string | null>([]);
  for (const t of types) if (Object.hasOwn(TYPE_READINESS, t)) answers[t] = await TYPE_READINESS[t]({ root, env });
  // the host tools agent work names, and each service step's capability (none when a test stands in for service steps)
  const services = standIns.includes(SERVICE_EXECUTOR) ? [] : bodies.flatMap((b) => (cardOfBody(b) !== null && b.type !== null ? [b.type.slice(0, b.type.lastIndexOf(':'))] : []));
  const tools = [...new Set([...bodies.flatMap((b) => (b.kind === 'agent' && b.tool !== undefined ? [b.tool] : [])), ...services])];
  const capabilities = tools.length ? await toolFacts(root, env, home, tools) : dict<CapabilityFacts>([]);
  return { standIns, image, types: answers, capabilities, at: new Date().toISOString() };
}

/** The spend door's lookup, as facts: an OpenAI key usable (one that cannot be looked up is not), Codex, the policy, the provider chosen (the project's, else the user's for every game). */
async function imageFacts(root: string, env: Readonly<Record<string, string | undefined>>, home: string): Promise<ImageFacts> {
  const [{ chosenImageProvider, codexBillsKey, codexStatus, resolveOpenAIKey }, { outOfCreditsPolicy }] = await Promise.all([import('../image.mts'), import('../services/credit-hold.mts')]);
  let openai = false;
  try {
    openai = (await resolveOpenAIKey({ root, home, env: { ...env } })).cred !== null;
  } catch {
    // the key store or a card that does not read: no key is usable, and the image step's own lookup says why
    openai = false;
  }
  let project: ImageFacts['project'] = null;
  try {
    const p = chosenImageProvider(root, { env: { ...env }, home });
    project = p === 'openai' || p === 'codex' ? p : null;
  } catch {
    // a services.imageProvider pixelriver image does not support: the image step refuses it itself
    project = null;
  }
  const codex = codexStatus({ env: { ...env }, cwd: root });
  // a Codex found and not usable keeps the code of why (its words are made where they are read)
  const codexProblem = !codex.usable && codex.found && codex.problem !== null && CODE_RE.test(codex.problem.code) ? codex.problem.code : null;
  const codexKey = codex.usable && await codexBillsKey({ env: { ...env }, cwd: root });
  return { openai, codex: codex.usable, ...(codexKey ? { codexKey } : {}), codexProblem, stop: outOfCreditsPolicy(root, 'openai') === 'stop', project };
}

/**
 * Each host tool's row from `pixelriver services status` as that command asks it in this session (the hook's look:
 * host configs read, nothing probed; a server registered only for another host is not this session's).
 */
async function toolFacts(root: string, env: Readonly<Record<string, string | undefined>>, home: string, tools: readonly string[]): Promise<Record<string, CapabilityFacts>> {
  const [{ findCapability, loadCards }, { servicesStatus, untrustedRoots }, { sessionHost }] = await Promise.all([import('../services/cards.mts'), import('../services/detect.mts'), import('../commands/services.mts')]);
  const cards = loadCards({ home, projectRoot: root });
  const owners = [...new Set(tools.flatMap((t) => {
    const f = findCapability(cards, t);
    return f ? [f.provider] : [];
  }))];
  const host = sessionHost({ ...env });
  const { rows } = owners.length ? await servicesStatus({ cards: owners, home, projectRoot: root, env: { ...env }, hook: true, host, exclude: untrustedRoots(root) }) : { rows: [] };
  const out = dict<CapabilityFacts>([]);
  for (const t of tools) {
    const row = rows.find((r) => r.capability === t);
    // with no host session, a server registered for any host counts: where it is registered is said beside it
    const elsewhere = host === null && row?.mcp !== undefined && CODE_RE.test(row.mcp.host) ? { elsewhere: row.mcp.host } : {};
    out[t] = row ? { provider: row.provider, state: row.state, approved: row.review === 'approved', registered: row.mcp !== undefined, ...elsewhere } : { provider: '', state: 'none', approved: false, registered: false };
  }
  return out;
}

/** Where the facts last looked up are kept for the Home page server. */
export const READY_FILE = path.join('.pixelriver', 'recipes', 'ready.json');

/** The most bytes of ready.json read: a larger file is no facts. */
const MAX_READY_BYTES = 64 * 1024;
/** A code, a state or an id as the facts hold them: never a sentence. */
const CODE_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** A capability id (`blender.mcp`, `meshy.rig`). */
const CAPABILITY_RE = /^[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9._-]{0,63}$/;
/** The time the facts were looked up, as toISOString writes it. */
const AT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * The facts kept for the Home page, checked (a file changed by hand reads as what of it checks out: states, codes and
 * ids each of its own shape, a code TYPE_LACKS knows); NO_FACTS when none are, or when the file is over MAX_READY_BYTES.
 */
export function readReadyFacts(root: string): ReadyFacts {
  let raw: unknown;
  try {
    const file = path.join(root, READY_FILE);
    if (statSync(file).size > MAX_READY_BYTES) return NO_FACTS;
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return NO_FACTS;
  }
  if (!isRecord(raw)) return NO_FACTS;
  const i = raw.image;
  const named = isRecord(i) ? i.project : undefined;
  const project: ImageFacts['project'] | undefined = named === 'openai' ? 'openai' : named === 'codex' ? 'codex' : named === null ? null : undefined;
  const problem = isRecord(i) ? i.codexProblem : undefined;
  const codexProblem = problem === null ? null : typeof problem === 'string' && CODE_RE.test(problem) ? problem : undefined;
  const image = isRecord(i) && typeof i.openai === 'boolean' && typeof i.codex === 'boolean' && typeof i.stop === 'boolean' && project !== undefined && codexProblem !== undefined ? { openai: i.openai, codex: i.codex, ...(i.codexKey === true ? { codexKey: true } : {}), codexProblem, stop: i.stop, project } : null;
  const types = dict<string | null>([]);
  for (const [k, v] of Object.entries(isRecord(raw.types) ? raw.types : {})) {
    if (Object.hasOwn(TYPE_READINESS, k) && (v === null || (typeof v === 'string' && Object.hasOwn(TYPE_LACKS, v)))) types[k] = v;
  }
  const capabilities = dict<CapabilityFacts>([]);
  for (const [k, c] of Object.entries(isRecord(raw.capabilities) ? raw.capabilities : {})) {
    if (!CAPABILITY_RE.test(k) || !isRecord(c)) continue;
    const { provider, state, approved, registered, elsewhere } = c;
    const where = typeof elsewhere === 'string' && CODE_RE.test(elsewhere) ? { elsewhere } : {};
    if (typeof provider === 'string' && (provider === '' || CODE_RE.test(provider)) && typeof state === 'string' && CODE_RE.test(state) && typeof approved === 'boolean' && typeof registered === 'boolean') capabilities[k] = { provider, state, approved, registered, ...where };
  }
  return { standIns: [], image, types, capabilities, at: typeof raw.at === 'string' && AT_RE.test(raw.at) ? raw.at : null };
}

/**
 * Keep the facts a command looked up for the Home page, over those kept before (what this look did not look up stays as
 * it was); a test's stand-ins are not kept. Written through no link below .pixelriver. It never refuses the command:
 * the file is for the Home page alone, so a file that cannot be written gives the note to print (null when written).
 */
export function writeReadyFacts(root: string, facts: ReadyFacts): string | null {
  const shown = READY_FILE.split(path.sep).join('/');
  try {
    const before = readReadyFacts(root);
    const file = path.join(root, READY_FILE);
    ensureScratch(root, { noLinks: true });
    if (linkBelowScratch(file)) return `note: ${shown} goes through a symbolic link or junction below .pixelriver, so what is ready here was not kept for the Home page`;
    writeJsonAtomic(file, {
      at: facts.at ?? before.at,
      image: facts.image ?? before.image,
      types: { ...before.types, ...facts.types },
      capabilities: { ...before.capabilities, ...facts.capabilities },
    });
    return null;
  } catch (err) {
    const code = isRecord(err) && typeof err.code === 'string' ? ` (${err.code})` : '';
    return `note: ${shown} could not be written${code}, so what is ready here was not kept for the Home page`;
  }
}

/**
 * A cheap stamp of what says where a painting goes: the kept facts (size and time), the user's choice for every game and
 * what the owner's words let be paid.
 */
export function readyStamp(root: string, env?: Readonly<Record<string, string | undefined>>): string {
  const account = [accountImageShown({ env }) ?? '-', ...['openai', CODEX].map((p) => paidWordsFor(root, p, { env }, { kind: 'image-gen' }).words)].join(':');
  try {
    const st = statSync(path.join(root, READY_FILE));
    return `${st.size}:${st.mtimeMs}:${account}`;
  } catch {
    return account;
  }
}
