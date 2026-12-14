// The provider jobs of a run's service steps, as its log holds them (run-events.mts: `create-sent` before each create
// may go out, `job` once a create answered with a job, before its first poll). From these lines alone the stepper knows
// what an attempt whose worker stopped left at the provider:
//   - `job`: a logged job and no create out after it: the job is polled again (never made again), at the stage of the
//     newest job line, with the earlier stages' jobs;
//   - `lost`: a create went out and no job line follows it: its answer was never logged, so it may have made a job. It is
//     sent again only under the same idempotency value, where the operation declares an idempotency header (the vendor
//     answers the same job); elsewhere it stays unclear until a person or an agent attaches the job by its id (`recipe
//     advance --attach <step>=<id>`), or resends knowing it can pay again;
//   - `none`: no create went out (only uploads, which are free), so the attempt runs again whole.
// A create the provider refused (its attempt failed, not billed) left no job, so it is no lost answer (`lostOf`). A
// worker that stops at a logged job without finishing its attempt (its time limit, a card not approved now, a result
// link on a host the card does not list, a job the provider does not know) writes why (`job-held`): the job stays open
// and collectable, and `heldWords` says why and what goes on, the same in the stepper, status and advance.
// Status and the Workshop read the jobs here too: each job, when it was made, until when the provider keeps its result,
// and when it last answered (the newest answer file in the attempt's work folder). `recentTasks` lists the provider's
// recent jobs for an attempt whose create answer was lost, where the card names a task listing for that create, and
// `answeredJob` names the job a lost create's kept answer holds (a worker that read it and stopped before logging it).
// Both read keys through the same backends as every paid call, and attach nothing.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { isoDateTime } from '../dates.mts';
import { field } from '../guards.mts';
import { toPosix } from '../paths.mts';
import type { Backends } from '../services/credentials.mts';
import type { CardOperation, LoadedCard } from '../services/cards.mts';
import type { RunNow } from './choices.mts';
import { isServiceContract } from './contracts.mts';
import type { ServicePin } from './contracts.mts';
import { RUNS_DIR } from './receipts.mts';
import { JOB_ID_RE } from './run-events.mts';
import type { Attempt, RunModel } from './takes.mts';

/** Where a service call picks up again: the stage and job to poll, until when it is kept, and the earlier stages' jobs. */
export type JobResume = { stage: string; job: string; keptUntil: string | null; jobs: Record<string, string> };
/** What an attempt's service call left at the provider, by its log. */
export type JobState = { at: 'job'; resume: JobResume } | { at: 'lost'; stage: string; sentAt: string; resume: JobResume | null } | { at: 'none' };

/** How many times a lost create is sent again under the same idempotency value before the attempt is left unclear. */
export const MAX_SAME_KEY_SENDS = 3;

/** The job lines of an attempt as a resume at its newest one (null when it has none). */
function resumeOf(a: Attempt): JobResume | null {
  const last = a.jobs.at(-1);
  if (!last || typeof last.stage !== 'string' || typeof last.job !== 'string') return null;
  const jobs: Record<string, string> = {};
  for (const j of a.jobs) if (typeof j.stage === 'string' && typeof j.job === 'string') jobs[j.stage] = j.job;
  return { stage: last.stage, job: last.job, keptUntil: typeof last.keptUntil === 'string' ? last.keptUntil : null, jobs };
}

/** What an attempt's service call left at the provider: a job to poll again, a create whose answer was lost, or nothing sent. */
export function jobState(a: Attempt): JobState {
  const job = a.jobs.at(-1);
  const sent = a.creates.at(-1);
  const resume = resumeOf(a);
  if (sent && (!job || sent.n > job.n)) return { at: 'lost', stage: String(sent.stage), sentAt: sent.at, resume };
  if (resume) return { at: 'job', resume };
  return { at: 'none' };
}

/** How many creates of a lost stage went out since its attempt's newest job (each send under the same value counts). */
export function sendsSinceJob(a: Attempt): number {
  const after = a.jobs.at(-1)?.n ?? 0;
  return a.creates.filter((c) => c.n > after).length;
}

/** The pinned operation of a service step, or null. */
export function pinOf(model: RunModel, step: string): ServicePin | null {
  const c = model.steps.get(step)?.contract;
  return isServiceContract(c) ? c.service : null;
}

/** The stage a job id attached by hand stands for: the stage whose create answer was lost (it must make a job). */
export function attachStage(a: Attempt, op: CardOperation): string | null {
  const st = jobState(a);
  // an attached job not followed to its end yet may be named again (a wrong id corrected)
  const stage = st.at === 'lost' ? st.stage : st.at === 'job' && a.jobs.at(-1)?.attached === true ? st.resume.stage : null;
  return stage !== null && op.stages.some((s) => s.name === stage && s.poll) ? stage : null;
}

/**
 * Why a worker leaves a logged job open (run-events.mts JOB_HELD_CODES), from the error that ended its look at the job:
 * its time limit, a card not approved now, a result link off the card's download hosts, a job the provider does not
 * know (a 404 or 410 before its keeping ends: also an id attached by hand that is no job), else a look that failed.
 */
export function heldCode(error: string, status: unknown, timedOut: boolean): string {
  if (timedOut) return 'time-limit';
  if (error === 'host-not-allowed') return 'host-not-listed';
  if (error === 'unreviewed-card') return 'card-not-approved';
  if (status === 404 || status === 410) return 'job-unknown';
  return 'look-failed';
}

/**
 * Why the newest worker of an attempt left its logged job open, or null (none did, or a worker took it up since).
 * `message`: what the error that held it said (guarded as the store guards free text), or null in a line written before
 * it was kept.
 */
export type JobHeld = { stage: string; job: string; code: string; error: string; message: string | null; host: string | null; at: string };
export function heldOf(a: Attempt): JobHeld | null {
  const h = a.held.at(-1);
  const job = a.jobs.at(-1);
  // only the newest worker's word stands, about the job logged now
  if (!h || h.n < a.callN || (job && job.n > h.n) || a.finished) return null;
  return { stage: String(h.stage), job: String(h.job), code: String(h.code), error: String(h.error), message: typeof h.message === 'string' && h.message ? h.message : null, host: typeof h.host === 'string' ? h.host : null, at: h.at };
}

/** The most of an error's message a `job-held` line keeps, on one line. */
export const HELD_MESSAGE_MAX = 300;
/** An error's message as a `job-held` line keeps it: one line, at most HELD_MESSAGE_MAX characters, or null when empty. */
export function heldMessage(message: string): string | null {
  const line = message.replace(/\s+/g, ' ').trim();
  return line ? (line.length > HELD_MESSAGE_MAX ? `${line.slice(0, HELD_MESSAGE_MAX - 1)}…` : line) : null;
}

/**
 * A held job in words: why it waits at the provider, and the command that goes on (status, advance and the stepper's
 * stop say the same). `keptUntil`: until when the provider keeps its result, where the log says.
 */
export function heldWords(h: JobHeld, card: string, run: string, step: string, keptUntil: string | null, attached = false): { why: string; next: string } {
  const kept = keptUntil !== null ? `, and the provider keeps its result until ${keptUntil}` : '';
  const advance = `pixelriver recipe advance ${run}`;
  switch (h.code) {
    case 'time-limit':
      return { why: `its worker stopped at the step's time limit while the ${h.stage} job ${h.job} ran at the provider${kept}`, next: `${advance} asks about the job again and collects it; nothing is made again` };
    case 'card-not-approved':
      return { why: `the ${card} card is not approved now, so nothing asks the provider about the ${h.stage} job ${h.job}${kept}`, next: `pixelriver services approve ${card} (once the owner has looked at the card), then ${advance} collects it; nothing is made again` };
    case 'host-not-listed':
      return { why: `the ${h.stage} job ${h.job} was made and billed; its result link is on ${h.host ?? 'a host'}, which the ${card} card's download hosts do not list, so nothing was fetched${kept}`, next: `add ${h.host ?? 'that host'} to the download hosts of the ${card} card and approve it (pixelriver services approve ${card}), then ${advance} collects it; nothing is made again` };
    case 'job-unknown':
      return { why: `the provider knows no job ${h.job}${attached ? ' (it was attached by id: the id may be wrong)' : ''}`, next: attached ? `pixelriver recipe status ${run} lists the provider's recent jobs where it can: ${advance} --attach ${step}=<job id> attaches the right one` : `${advance} asks again; nothing is made again` };
    default:
      return { why: `a look at the ${h.stage} job ${h.job} failed (${h.error}${h.message ? `: ${h.message}` : ''})${kept}`, next: `${advance} asks about it again; nothing is made again` };
  }
}

/**
 * A create that went out and whose answer was never logged, or null: a create the provider refused (the attempt
 * finished failed and not billed: a 402, a 429, a 400) made no job, so it is no lost answer.
 */
export function lostOf(a: Attempt): { stage: string; sentAt: string } | null {
  const st = jobState(a);
  if (st.at !== 'lost') return null;
  if (a.outcome === 'failed' && field(a.finished?.details, 'billed') === false) return null;
  return { stage: st.stage, sentAt: st.sentAt };
}

/** One job of a service attempt, as status and the Workshop show it. */
export type JobRow = { stage: string; job: string; madeAt: string; keptUntil: string | null; attached: boolean };
/** A service step's latest attempt at the provider: its jobs, when one last answered, until when its result is kept, a lost create. */
export type StepJobs = {
  step: string; attempt: number; jobs: JobRow[];
  /** When the provider last answered this attempt (its newest answer file; its finish once its work folder is gone), or null. */
  lastAnswered: string | null;
  /** Until when the newest job's result is kept, or null. */
  keptUntil: string | null;
  /** A create that went out and whose answer was never logged: its stage and when it was sent. */
  lost: { stage: string; sentAt: string } | null;
  /** Why its newest worker left its logged job open at the provider (the job was made, and billed), or null. */
  held: JobHeld | null;
};

/** The newest modification time of the files in an attempt's answers folder, or null. */
function newestAnswer(dir: string): string | null {
  let newest = 0;
  try {
    for (const name of readdirSync(dir)) {
      const t = statSync(path.join(dir, name)).mtimeMs;
      if (t > newest) newest = t;
    }
  } catch {
    return null;
  }
  return newest > 0 ? isoDateTime(new Date(newest)) : null;
}

/** An attempt's provider job in short (the Workshop's row of an attempt): its newest job, when it last answered, a lost create. */
export type AttemptJob = { stage: string; job: string | null; keptUntil: string | null; lastAnswered: string | null; lost: boolean };

/** The short form of an attempt's provider job, or null for an attempt that sent no create. */
export function attemptJobOf(projectRoot: string, run: string, a: Attempt): AttemptJob | null {
  if (!a.jobs.length && !a.creates.length) return null;
  const st = jobState(a);
  const last = a.jobs.at(-1);
  const answers = path.join(path.resolve(projectRoot), RUNS_DIR, run, 'work', `${a.step}-${a.attempt}`, '.answers');
  return {
    stage: st.at === 'lost' ? st.stage : String(last?.stage ?? ''),
    job: typeof last?.job === 'string' ? last.job : null,
    keptUntil: typeof last?.keptUntil === 'string' ? last.keptUntil : null,
    lastAnswered: newestAnswer(answers) ?? (a.finished && a.outcome !== 'unclear' ? a.finished.at : null),
    lost: lostOf(a) !== null,
  };
}

/** The provider jobs of each service step's latest attempt of a run (steps whose attempt sent no create are left out). */
export function serviceJobsOf(projectRoot: string, cur: Pick<RunNow, 'header' | 'model'>): StepJobs[] {
  const root = path.resolve(projectRoot);
  const out: StepJobs[] = [];
  for (const id of cur.model.order) {
    const m = cur.model.steps.get(id);
    if (m?.body?.kind !== 'service') continue;
    const a = m.attempts.filter((x) => !x.stale).at(-1);
    if (!a || (!a.jobs.length && !a.creates.length)) continue;
    const jobs = a.jobs.map((j) => ({ stage: String(j.stage), job: String(j.job), madeAt: j.at, keptUntil: typeof j.keptUntil === 'string' ? j.keptUntil : null, attached: j.attached === true }));
    out.push({
      step: id, attempt: a.attempt, jobs,
      lastAnswered: attemptJobOf(root, cur.header.id, a)?.lastAnswered ?? null,
      keptUntil: jobs.at(-1)?.keptUntil ?? null,
      lost: lostOf(a),
      held: heldOf(a),
    });
  }
  return out;
}

/** The provider's recent jobs for a lost create, or why they cannot be listed. */
export type RecentTasks = { step: string; stage: string; listed: true; tasks: Array<{ id: string; createdAt: string | null }> } | { step: string; stage: string; listed: false; why: string };

/**
 * The provider's jobs made since a lost create was sent, through the task listing the card names for that create (a
 * GET, which spends nothing): none are adopted, they are shown so a person or an agent can attach the right one.
 * `listed: false` says why not (the card names no listing for it, its path carries values, the listing failed).
 */
export async function recentTasks(projectRoot: string, cur: Pick<RunNow, 'header' | 'model'>, step: string, lost: { stage: string; sentAt: string }, deps: { cards: { providers: Map<string, LoadedCard> }; home: string; env?: Record<string, string | undefined>; backends?: Backends; fetch?: typeof fetch }): Promise<RecentTasks> {
  const no = (why: string): RecentTasks => ({ step, stage: lost.stage, listed: false, why });
  // the broker is loaded only here: the stepper reads the job lines without it
  const [{ taskListing, listPath, inFlightJobs }, { answerGuard, brokerHttp }, { extractPath }] = await Promise.all([import('../services/retry-guard.mts'), import('../services/http.mts'), import('../services/card-requests.mts')]);
  const pin = pinOf(cur.model, step);
  if (!pin) return no('the step runs no pinned operation');
  const card = deps.cards.providers.get(pin.card);
  const cap = card?.capabilities.find((c) => c.id === pin.capability);
  const create = pin.operation.stages.find((s) => s.name === lost.stage)?.create;
  if (!card || !cap || !create) return no(`the card ${pin.card} is not loaded with its capability ${pin.capability}`);
  let pathname: string;
  try {
    pathname = new URL(create.url, 'https://listing.invalid/').pathname;
  } catch {
    return no('the create\'s address cannot be read');
  }
  const listing = /\{\{/.test(create.url) ? null : taskListing(cap, create.method, pathname);
  if (!listing) return no(`the ${card.id} card names no task listing for this create, so its recent jobs cannot be listed here: look in the ${card.id} dashboard or history for a job made after ${lost.sentAt}`);
  let json: unknown;
  let redact: (text: string) => string;
  try {
    const backends = deps.backends ?? await keyBackends(deps.env ?? process.env, deps.home, projectRoot);
    redact = (await answerGuard({ target: card.id, cards: deps.cards, home: deps.home, env: deps.env, backends, projectRoot })).redact;
    const res = await brokerHttp({ target: card.id, capability: pin.capability, method: 'GET', url: listPath(listing), requireApproved: true, projectRoot, cwd: projectRoot, cards: deps.cards, home: deps.home, env: deps.env, backends, fetch: deps.fetch, purpose: `the recent jobs of ${card.id}, listed for an unclear recipe step` });
    json = res.json;
  } catch (err) {
    const code = field(field(field(err, 'details'), 'error'), 'code');
    return no(`the ${card.id} task listing could not be read (${typeof code === 'string' ? code : 'error'}): look in the ${card.id} dashboard or history for a job made after ${lost.sentAt}`);
  }
  const found = inFlightJobs({ listing, json, body: {}, sentAtMs: Date.parse(lost.sentAt), known: () => false, at: extractPath });
  if (!found.ok) return no(`the ${card.id} task listing holds no list of jobs where its card says`);
  // a job id is vendor text read with the key: kept only when it shows whole and looks like a job id
  const tasks = found.jobs.slice(0, 10).filter((j) => redact(j.id) === j.id && JOB_ID_RE.test(j.id));
  return { step, stage: lost.stage, listed: true, tasks };
}

/** The key backends every paid call reads keys through: the OS key store, the environment, a command. */
async function keyBackends(env: Record<string, string | undefined>, home: string, cwd: string): Promise<Backends> {
  const { commandBackend, envBackend, osBackend } = await import('../services/keystore.mts');
  return { os: osBackend({ env, home }), env: envBackend({ env }), command: commandBackend({ env, cwd }) };
}

/** The job a lost create's kept answer names: its id (shown only whole, with no part of the key), else the answer file. */
export type AnsweredJob = { step: string; stage: string; job: string; file: string } | { step: string; stage: string; job: null; file: string };

/**
 * The job id the kept answer of a lost create holds: a worker that read the create's answer and stopped before it logged
 * the job left the answer in the attempt's work folder (`.answers/<stage>-create.json`). Read where the card's create
 * says the job is; shown only when it is a job id and holds no part of the key (read to tell), else the file is named.
 * Null when no such answer was kept. It attaches nothing: `recipe advance --attach` does, when a person or an agent says so.
 */
export async function answeredJob(projectRoot: string, cur: Pick<RunNow, 'header' | 'model'>, step: string, attempt: number, stage: string, deps: { cards: { providers: Map<string, LoadedCard> }; home: string; env?: Record<string, string | undefined>; backends?: Backends }): Promise<AnsweredJob | null> {
  const root = path.resolve(projectRoot);
  const pin = pinOf(cur.model, step);
  const at = pin?.operation.stages.find((s) => s.name === stage)?.job;
  if (!pin || !at) return null;
  const rel = `${toPosix(RUNS_DIR)}/${cur.header.id}/work/${step}-${attempt}/.answers/${stage}-create.json`;
  let text: string;
  try {
    const file = path.join(root, RUNS_DIR, cur.header.id, 'work', `${step}-${attempt}`, '.answers', `${stage}-create.json`);
    if (statSync(file).size > MAX_ANSWER_BYTES) return { step, stage, job: null, file: rel };
    text = readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const [{ extractPath }, { answerGuard }] = await Promise.all([import('../services/card-requests.mts'), import('../services/http.mts')]);
  let id: unknown;
  try {
    id = extractPath(JSON.parse(text), at);
  } catch {
    return { step, stage, job: null, file: rel };
  }
  const job = typeof id === 'number' && Number.isSafeInteger(id) && id >= 0 ? String(id) : id;
  if (typeof job !== 'string' || !JOB_ID_RE.test(job)) return { step, stage, job: null, file: rel };
  try {
    const backends = deps.backends ?? await keyBackends(deps.env ?? process.env, deps.home, root);
    const { redact } = await answerGuard({ target: pin.card, cards: deps.cards, home: deps.home, env: deps.env, backends, projectRoot: root });
    return redact(job) === job ? { step, stage, job, file: rel } : { step, stage, job: null, file: rel };
  } catch {
    return { step, stage, job: null, file: rel };
  }
}
/** The most of a kept create answer read for its job id. */
const MAX_ANSWER_BYTES = 1024 * 1024;
