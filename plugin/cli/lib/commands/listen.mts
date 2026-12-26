// `pixelriver listen <clip…> --prompt "<what to check>" [--prompt …] [--runs 3] [--capability <id>]`: an
// audio-understanding model (the bake-off's audio judge: the card's request template, the broker with the stored key,
// its model from the vendor's model list) hears up to 4 clips and scores each check from 0 to 10. It listens several
// times with the clips in a different order each run (labelled A, B, … in the order given), and the result is the
// median and spread per check plus each clip's notes. On a 5xx, a timeout or an unusable answer it retries once, then
// tries the next-newest model the card's list names, then the next ready audio judge. Every call is logged and priced
// under the audio-understanding capability in .pixelriver/spend.jsonl.
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { collectRepeated } from '../args.mts';
import { median } from '../audio-levels.mts';
import { ensureLocalDir } from '../build-cache.mts';
import { stampForPath } from '../dates.mts';
import { field, isRecord } from '../guards.mts';
import { CliError, count as countOf, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import {
  MAX_JUDGE_BODY_BYTES, MAX_JUDGE_MEDIA_BYTES, MEDIA_PER_CANDIDATE, clean, inside, judgePath, judgePlan, parseVerdictText, pickListedModel, renderTemplate,
} from '../services/bakeoff-judges.mts';
import { loadCards } from '../services/cards.mts';
import { envRedactor } from '../services/connect.mts';
import { servicesStatus, untrustedRoots } from '../services/detect.mts';
import { projectRootOf } from '../services/extend.mts';
import { pixelriverHome } from '../services/home.mts';
import type { Backends } from '../services/credentials.mts';
import { brokerHttp as realBrokerHttp } from '../services/http.mts';
import { commandBackend, envBackend, osBackend } from '../services/keystore.mts';
import { appendSpend } from '../services/ledger.mts';
import { pageFileType } from '../services/pages.mts';
import type { CommandContext } from './index.mts';

const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);
const VALUE_FLAGS = Object.freeze(['prompt', 'runs', 'capability']);
const DEFAULT_RUNS = 3;
export const MAX_RUNS = 9;
const MAX_QUESTIONS = 8;
/** The judge plan's kind: audio, so only audio-understanding capabilities with request templates count. */
const LISTEN_KIND = 'sfx-gen';
const RETRYABLE = new Set<unknown>(['timeout', 'network-error', 'listen-answer-invalid']);

type Env = Record<string, string | undefined>;
/** Why a judge was set aside: a refusal before any call (a clip it cannot take) or the code of its failure. */
type Misfit = { code: unknown; error?: string; fix?: string };
/** A model judge of the plan (judgePlan keeps only cards with request and response objects), with why it was set aside. */
type ModelJudge = Extract<ReturnType<typeof judgePlan>[number], { type: 'model' }> & { misfit?: Misfit };
/** A clip as the command reads it from the project. */
type Clip = { abs: string; rel: string; type: string; size: number };
type Media = { url: string; data: string; mimeType: string; format: string };
type LoadedClip = Clip & { media: Media };
/** A failed attempt (or a clip a judge could not take: run 0) as the result lists it. */
type Failure = { judge: string; model?: string | null; run: number; code: unknown; status?: unknown; error?: string; fix?: string };
type Answer = { score: number | null; answer: string };
type ListenAnswer = { answers: Answer[]; clips: Record<string, string> };
type Answered = ListenAnswer & { labels: string[]; durationMs: number; judge: string; provider: string; model: string | null };
type RunRecord = Answered & { run: number; order: string[] };
type Summary = {
  questions: Array<{ question: string; median: number | null; spread: number | null; scores: number[]; answers: Array<{ run: number; score: number | null; answer: string }> }>;
  clips: Record<string, string[]>;
};
type ListenOutput = {
  clips: string[]; runsAsked: number;
  runs: Array<{ run: number; order: string[]; judge: string; provider: string; model: string | null; durationMs: number; answers: Answer[]; notes: Record<string, string> }>;
  summary: Summary; failures: Failure[]; saved: string | null;
};
/** A judge's model state: the vendor's model list (once), the model in use and the models tried. */
type ModelState = { json: unknown; model: string | null; tried: string[] };
/** What a call needs from the command: the project, the key stores and the broker. */
type CallCtx = {
  root: string; cards: ReturnType<typeof loadCards>; home: string; env: Env; log: (line: string) => void; redact: (text: string) => string;
  backends: Backends | undefined; brokerHttp: typeof realBrokerHttp; fetch?: typeof fetch; timeoutMs?: number;
};
type ListenRequest = { method: string; url: string; body?: unknown; headers?: Record<string, string>; purpose: string; resend?: boolean };

/**
 * A typing aid for the judge plan: for an audio kind judgePlan returns model judges only (no fresh-session judge, no
 * null), so filtering with this drops nothing. It goes once services/bakeoff-judges.mts types judgePlan's result by kind.
 */
const isModelJudge = (j: { type: string; id: string } | null): j is ModelJudge => j !== null && j.type === 'model';

const listenError = (message: string, code: string, fix?: string, exit = 1) => new CliError(message, exit, { error: { code, ...(fix ? { fix } : {}) } });
/** A sandbox (Codex) refused the connection: say how to listen anyway. */
const blockedError = (err: unknown) => listenError(clean(field(err, 'message'), 300), 'network-blocked', 'run pixelriver listen with sandbox escalation: the listen call needs the network');
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sizeText = (bytes: number) => (bytes >= 1024 ** 2 ? `${Math.round((bytes / 1024 ** 2) * 100) / 100} MiB` : `${Math.ceil(bytes / 1024)} KiB`);

/** A judge's request cap: its card's maxRequestBytes, within the bake-off's cap for any model judge. */
function requestCap(judge: ModelJudge) {
  const cardCap = judge.capability.maxRequestBytes;
  return Math.min(MAX_JUDGE_BODY_BYTES, typeof cardCap === 'number' && Number.isSafeInteger(cardCap) && cardCap > 0 ? cardCap : Infinity);
}

/**
 * The clip order of each run, as indices: forward, reversed, then each rotation and its reverse, so with three or more
 * clips every run hears a new order and every clip comes first in turn; two clips alternate.
 * @param n clips
 */
export function listenOrders(n: number, runs: number) {
  const f = Array.from({ length: n }, (_, i) => i);
  const seen = new Map<string, number[]>();
  for (let r = 0; r < Math.max(1, n); r++) {
    const rot = [...f.slice(r), ...f.slice(0, r)];
    for (const o of [rot, [...rot].reverse()]) if (!seen.has(o.join(','))) seen.set(o.join(','), o);
  }
  const uniq = [...seen.values()];
  return Array.from({ length: runs }, (_, k) => uniq[k % uniq.length]);
}

/** Labels for one run: A, B, C… in the order the clips are given. */
const labelsFor = (order: number[]) => order.map((_, i) => String.fromCharCode(65 + i));

/** What the listener is told: the clips by label, the checks, and the JSON to answer with. No path or project name. */
export function listenInstructions(questions: string[], labels: string[]) {
  return [
    'You are an independent listener checking audio from a video game. You made none of these clips: judge only what you hear.',
    `Clips, in the order they are given: ${labels.join(', ')}. Each clip follows its label. Listen to every clip before you answer.`,
    'Checks (score each from 0 to 10: 10 = fully true, no problem heard; 0 = not at all, or a severe problem):',
    ...questions.map((q, i) => `${i + 1}. ${q}`),
    '',
    'Answer with one JSON object and nothing else:',
    '{"answers": [{"score": <0-10>, "answer": "<one to three sentences on what you heard, naming clips by label>"}], "clips": {"<label>": "<one sentence about that clip>"}}',
    `Give one answers entry per check, in order (${questions.length} in all), and use exactly the labels ${labels.join(', ')}.`,
  ].join('\n');
}

/** A 0-10 score from an answer (a number or a numeric string), else null. */
function scoreOf(v: unknown) {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 && n <= 10 ? n : null;
}

/**
 * One run's answer: a score and an answer per check, and a note per label. Throws listen-answer-invalid when the text
 * holds no JSON or no check has a score (a refusal, an empty answer, a description with no scores).
 * @param count the number of checks
 */
export function parseListenAnswer(text: unknown, labels: string[], count: number): ListenAnswer {
  const v = parseVerdictText(text);
  if (!isRecord(v)) throw listenError(`the listener did not answer with the JSON object (it said: ${clean(text, 160) || 'nothing'})`, 'listen-answer-invalid');
  const given = v.answers;
  const raw: unknown[] = Array.isArray(given) ? given : isRecord(given) ? Object.keys(given).sort((a, b) => Number(a) - Number(b) || a.localeCompare(b)).map((k) => given[k]) : [];
  const answers = Array.from({ length: count }, (_, i): Answer => {
    const a = raw[i];
    if (isRecord(a)) return { score: scoreOf(a.score), answer: clean(a.answer ?? a.text ?? '', 600) };
    return { score: scoreOf(a), answer: '' };
  });
  if (!answers.some((a) => a.score !== null)) throw listenError('the listener answered without a score for any check', 'listen-answer-invalid');
  const clips: Record<string, string> = {};
  if (isRecord(v.clips)) {
    for (const [k, note] of Object.entries(v.clips)) {
      const m = /^\s*(?:clip\s+|candidate\s+)?([A-Za-z])\s*$/i.exec(k);
      const label = m ? m[1].toUpperCase() : null;
      if (label && labels.includes(label) && clean(note, 300)) clips[label] = clean(note, 300);
    }
  }
  return { answers, clips };
}

/** The clips as a judge sends them: `{ url, data, mimeType, format }`, read once. */
function loadClip(abs: string): Media {
  const t = pageFileType(abs)!; // !: every clip passed run's pageFileType test (an audio type) before it is loaded
  const data = readFileSync(abs).toString('base64');
  return { url: `data:${t.type};base64,${data}`, data, mimeType: t.type, format: t.ext.slice(1) };
}

/** Why a judge cannot take these clips (its accepts list, its request cap), or null. */
function judgeMisfit(judge: ModelJudge, clips: LoadedClip[] | Clip[]): { code: string; error: string; fix: string } | null {
  const accepted = judge.capability.accepts;
  const accepts = Array.isArray(accepted) ? accepted.filter((t) => typeof t === 'string').map((t) => t.toLowerCase()) : null;
  const off = accepts ? clips.filter((c) => !accepts.includes(c.type)) : [];
  if (accepts && off.length) {
    return {
      code: 'listen-clip-type',
      error: `${judge.id} takes ${accepts.join(', ')}, not ${[...new Set(off.map((c) => c.type))].join(', ')} (${off.map((c) => c.rel).join(', ')})`,
      fix: `convert them first (ffmpeg -i clip.ogg clip.wav, or the game's .mp3 copy), then listen again`,
    };
  }
  // an estimate from the clip sizes, before any call; listenOnce checks the rendered body against the same cap
  const cap = requestCap(judge);
  const bytes = clips.reduce((n, c) => n + Math.ceil(c.size / 3) * 4, 0);
  if (bytes > cap) return { code: 'listen-too-large', error: `the clips would make a request of about ${sizeText(bytes)}, over ${judge.id}'s ${sizeText(cap)} cap`, fix: 'use shorter clips' };
  return null;
}

/** The broker's refusal of a call the owner's words do not let be paid. */
const UNPAID = 'paid-call-unapproved';
/** A broker failure's code and HTTP status. */
const codeOf = (err: unknown) => field(field(field(err, 'details'), 'error'), 'code') ?? field(err, 'code') ?? 'error';
const statusOf = (err: unknown) => field(field(field(err, 'details'), 'error'), 'status');
const retryable = (err: unknown) => RETRYABLE.has(codeOf(err)) || (codeOf(err) === 'http-error' && Number(statusOf(err)) >= 500);
/** A failed attempt as `failures` records it. */
const failureOf = (err: unknown, judge: ModelJudge, model: string | null, run: number): Failure => ({
  judge: judge.id, ...(model ? { model } : {}), run, code: codeOf(err), ...(statusOf(err) ? { status: statusOf(err) } : {}), error: clean(field(err, 'message'), 300),
  // a paid listener nobody's words let be paid (services/paid-words.mts): its way on, which the listen ends with
  ...(codeOf(err) === UNPAID ? { fix: clean(field(field(field(err, 'details'), 'error'), 'fix'), 600) } : {}),
});

/**
 * One call through the broker; `read(res)` turns the answer into the result. Every attempt leaves one spend-ledger
 * line: the broker's for a call the vendor answered, otherwise one written here (a call the broker refused before
 * sending is no call).
 */
async function listenCall<T>(ctx: CallCtx, judge: ModelJudge, { method, url, body, headers, purpose, resend = false }: ListenRequest, read: (res: Awaited<ReturnType<typeof realBrokerHttp>>) => T): Promise<T> {
  const started = Date.now();
  let outcome = 'error';
  let logged = false;
  try {
    const res = await ctx.brokerHttp({
      target: judge.row.provider, method, url, ...(body !== undefined ? { body } : {}), ...(headers ? { headers } : {}), capability: judge.id, purpose,
      projectRoot: ctx.root, cwd: ctx.root, cards: ctx.cards, home: ctx.home, env: ctx.env, backends: ctx.backends, ...(ctx.fetch ? { fetch: ctx.fetch } : {}), ...(ctx.timeoutMs ? { timeout: ctx.timeoutMs } : {}), ...(resend ? { resend: true } : {}),
    });
    logged = res?.spendLogged === true;
    outcome = 'invalid';
    const out = read(res);
    outcome = 'ok';
    return out;
  } catch (err) {
    if (codeOf(err) === 'timeout') outcome = 'timeout';
    if (field(err, 'notSent') === true) outcome = 'refused';
    logged ||= field(err, 'spendLogged') === true;
    throw err;
  } finally {
    if (!logged && outcome !== 'refused') {
      let pathname: string | undefined;
      try {
        pathname = new URL(url, 'https://listen.invalid').pathname;
      } catch {
        pathname = undefined;
      }
      try {
        appendSpend(ctx.root, { provider: judge.row.provider, capability: judge.id, method, path: pathname, usage: { outcome, durationMs: Date.now() - started }, purpose }, { redact: ctx.redact });
      } catch {
        // the ledger is bookkeeping: the answer stands
      }
    }
  }
}

/** A judge's model state: the vendor's model list (once), the model in use and the models tried. */
async function modelState(ctx: CallCtx, judge: ModelJudge): Promise<ModelState> {
  const spec = judge.capability.modelFrom;
  if (!isRecord(spec)) return { json: null, model: null, tried: [] };
  if (typeof spec.list !== 'string' || !spec.list) throw listenError(`the card's modelFrom for ${judge.id} has no list URL`, 'listen-judge-failed', 'add modelFrom.list: the GET that lists the models');
  const json = await listenCall(ctx, judge, { method: 'GET', url: spec.list, purpose: `listen: model discovery for ${judge.id}` }, (res) => res?.json);
  const model = pickListedModel(json, spec);
  ctx.log(`listen: ${judge.id} uses the model ${model} (the newest GET ${clean(spec.list, 120)} lists for ${clean(spec.match, 60)})`);
  return { json, model, tried: [model] };
}

/** The next-newest model the list names that was not tried yet, or null. */
function nextModel(judge: ModelJudge, state: ModelState) {
  const spec = judge.capability.modelFrom;
  if (!state.json || !isRecord(spec)) return null;
  try {
    return pickListedModel(state.json, { ...spec, match: `^(?!(?:${state.tried.map(escapeRe).join('|')})$)(?:${spec.match})` });
  } catch {
    return null;
  }
}

/** One run with one judge and model: the request from the card's template, the answer parsed. */
async function listenOnce(ctx: CallCtx, judge: ModelJudge, model: string | null, { order, questions, clips, run, of, resend = false }: { order: number[]; questions: string[]; clips: LoadedClip[]; run: number; of: number; resend?: boolean }) {
  const labels = labelsFor(order);
  const candidates = order.map((ci, position) => ({ label: labels[position], position, image: null, images: [], audio: clips[ci].media.url, clips: [clips[ci].media] }));
  const instructions = listenInstructions(questions, labels);
  const vars = {
    aspect: 'listen', kind: LISTEN_KIND, brief: questions.join('; '), criteria: questions, labels, images: candidates.map(() => null), target: null, targets: [], candidates,
    direction: '', instructions, ...(model ? { model } : {}),
  };
  const { request, response } = judge.capability;
  const textPath = response?.textPath;
  if (typeof textPath !== 'string') throw listenError(`${judge.id}'s card maps no answer text (response.textPath), so it cannot answer a listen`, 'listen-judge-unusable');
  const url = renderTemplate(request.url, vars);
  if (typeof url !== 'string' || !url) throw listenError(`the card's request template for ${judge.id} has no url`, 'listen-judge-unusable');
  // as object: a record template renders to an object or a list (the isRecord test on the line below)
  const headers = isRecord(request.headers) ? Object.fromEntries(Object.entries(renderTemplate(request.headers, vars) as object).map(([k, v]) => [k, String(v)])) : undefined;
  const body = request.body === undefined ? undefined : renderTemplate(request.body, vars);
  // the body as sent (clips, instructions, labels, JSON), as the bake-off judge measures it: never sent over the cap
  const cap = requestCap(judge);
  const bodyBytes = body === undefined ? 0 : Buffer.byteLength(JSON.stringify(body) ?? '');
  if (bodyBytes > cap) throw listenError(`the request to ${judge.id} would be about ${sizeText(bodyBytes)}, over its ${sizeText(cap)} cap`, 'listen-too-large', 'use shorter clips, or fewer per listen');
  const method = typeof request.method === 'string' ? request.method.toUpperCase() : 'POST';
  const purpose = `listen: run ${run} of ${of} (order ${order.map((ci) => clips[ci].rel).join(', ')})`.slice(0, 300);
  const started = Date.now();
  const parsed = await listenCall(ctx, judge, { method, url, body, headers, purpose, resend }, (res) => parseListenAnswer(judgePath(res?.json, textPath), labels, questions.length));
  return { ...parsed, labels, durationMs: Date.now() - started };
}

/**
 * Every run, with the fallbacks: a retryable failure (5xx, timeout, network error, unusable answer) is retried once with
 * the same model, then with the next-newest listed model, then the next judge; any other failure goes to the next judge
 * at once (the model-list GET is retried once too). A sandbox's network-blocked ends the listen with the escalation fix.
 * A judge that answered stays (with its model) for the later runs. A run no judge could answer ends the listen.
 */
async function runListen(plan: ModelJudge[], ctx: CallCtx, { questions, clips, runs }: { questions: string[]; clips: LoadedClip[]; runs: number }) {
  const failures: Failure[] = [];
  const done: RunRecord[] = [];
  const orders = listenOrders(clips.length, runs);
  const states = new Map<string, ModelState>();
  let at = 0; // the judge in use
  for (let k = 0; k < runs; k++) {
    const order = orders[k];
    let answered: Answered | null = null;
    for (let j = at; j < plan.length && !answered; j++) {
      const judge = plan[j];
      if (judge.misfit) continue;
      let state = states.get(judge.id);
      // the model list (once per judge): a retryable failure is tried once more, as a listen call is
      for (let attempt = 1; !state; attempt++) {
        try {
          state = await modelState(ctx, judge);
          states.set(judge.id, state);
        } catch (err) {
          failures.push(failureOf(err, judge, null, k + 1));
          if (codeOf(err) === 'network-blocked') throw blockedError(err);
          if (attempt >= 2 || !retryable(err)) break;
        }
      }
      if (!state) {
        // the loop above leaves no state only after a failure it pushed, so the list is not empty here
        judge.misfit = { code: failures.at(-1)!.code };
        continue;
      }
      let retried = false;
      let switched = false;
      // the one retry repeats the request as it was: the broker sends an identical paid call again only when told to
      let resend = false;
      for (;;) {
        try {
          const r = await listenOnce(ctx, judge, state.model, { order, questions, clips, run: k + 1, of: runs, resend });
          answered = { ...r, judge: judge.id, provider: judge.row.provider, model: state.model };
          at = j;
          break;
        } catch (err) {
          failures.push(failureOf(err, judge, state.model, k + 1));
          if (codeOf(err) === 'network-blocked') throw blockedError(err);
          if (!retryable(err)) {
            judge.misfit = { code: codeOf(err) };
            break;
          }
          if (!retried) {
            retried = true;
            resend = true;
            continue;
          }
          const next = switched ? null : nextModel(judge, state);
          if (next) {
            switched = true;
            state.tried.push(next);
            ctx.log(`listen: ${judge.id} failed twice with ${state.model}; trying ${next}`);
            state.model = next;
            resend = false;
            continue;
          }
          break;
        }
      }
    }
    if (!answered) break;
    done.push({ run: k + 1, order: order.map((ci) => clips[ci].rel), ...answered });
  }
  return { runs: done, failures };
}

/** Median, spread and every run's answer per check; each clip's notes over the runs. */
export function summarizeListen(questions: string[], clips: Array<{ rel: string }>, runs: Array<{ run: number; order: string[]; labels: string[]; clips: Record<string, string>; answers: Array<{ score?: number | null; answer?: string }> }>): Summary {
  const perQuestion = questions.map((question, i) => {
    const scores = runs.map((r) => r.answers[i]?.score).filter((s) => s !== null && s !== undefined);
    return {
      question,
      median: scores.length ? median(scores) : null,
      spread: scores.length ? Math.max(...scores) - Math.min(...scores) : null,
      scores,
      answers: runs.map((r) => ({ run: r.run, score: r.answers[i]?.score ?? null, answer: r.answers[i]?.answer ?? '' })),
    };
  });
  const notes: Record<string, string[]> = Object.fromEntries(clips.map((c): [string, string[]] => [c.rel, []]));
  for (const r of runs) {
    for (const [label, note] of Object.entries(r.clips)) {
      const rel = r.order[r.labels.indexOf(label)];
      if (rel) notes[rel].push(note);
    }
  }
  return { questions: perQuestion, clips: notes };
}

function listenText(out: ListenOutput) {
  const by = [...new Set(out.runs.map((r) => `${r.judge}${r.model ? ` (model ${r.model})` : ''}`))].join(', ');
  const lines = [`listen: ${countOf(out.clips.length, 'clip')}, ${out.runs.length} of ${countOf(out.runsAsked, 'run')} by ${by || 'no judge'}`];
  out.summary.questions.forEach((q, i) => {
    lines.push(`${i + 1}. ${q.question}: ${q.median === null ? 'no score' : `median ${q.median} of 10 (spread ${q.spread}; runs ${q.scores.join(', ')})`}`);
    for (const a of q.answers) if (a.answer) lines.push(`     run ${a.run}: ${clean(a.answer, 300)}`);
  });
  const notes = Object.entries(out.summary.clips).filter(([, n]) => n.length);
  if (notes.length) {
    lines.push('clips:');
    for (const [rel, n] of notes) lines.push(`  ${rel}: ${n.map((x) => clean(x, 200)).join(' / ')}`);
  }
  if (out.runs.length < out.runsAsked) lines.push(`only ${out.runs.length} of ${out.runsAsked} runs answered: a median of fewer runs is noisier`);
  for (const f of out.failures) lines.push(`failed: ${f.judge}${f.model ? ` (${f.model})` : ''} run ${f.run}: ${f.code}: ${f.error}`);
  if (out.saved) lines.push(`saved: ${out.saved}`);
  lines.push('spend: every call is logged under its audio-understanding capability (pixelriver services spend)');
  return lines.join('\n');
}

/** @param ctx */
export async function run(ctx: CommandContext & { env?: Record<string, string | undefined>; deps?: Record<string, any> }) {
  const { flags } = ctx;
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (!VALUE_FLAGS.includes(name)) usage(`pixelriver listen does not take --${String(name).slice(0, 40)} (it takes --prompt, --runs, --capability and --json)`);
    if (typeof value !== 'string' || value.trim() === '') usage(`--${name} needs a value`);
  }
  // --prompt repeats (parseArgs keeps only the last one)
  const repeated = collectRepeated(ctx.rawArgv ?? [], 'prompt');
  const questions = (repeated.length ? repeated : typeof flags.prompt === 'string' ? [flags.prompt] : []).map((q) => clean(q, 500)).filter(Boolean);
  if (!questions.length) usage('say what to check: pixelriver listen <clip…> --prompt "<what to check>" (repeat --prompt for several checks)');
  if (questions.length > MAX_QUESTIONS) usage(`at most ${MAX_QUESTIONS} --prompt checks per listen`);
  const runs = flags.runs === undefined ? DEFAULT_RUNS : Number(flags.runs);
  if (!Number.isInteger(runs) || runs < 1 || runs > MAX_RUNS) usage(`--runs takes a whole number from 1 to ${MAX_RUNS}`);
  if (!ctx.argv.length) usage('name the clips to listen to: pixelriver listen <clip…> --prompt "<what to check>"');
  if (ctx.argv.length > MEDIA_PER_CANDIDATE) usage(`at most ${MEDIA_PER_CANDIDATE} clips per listen (an audio judge's limit): split them over several listens`);

  const root = projectRootOf(ctx.cwd);
  if (!root) throw new CliError('this is not a PixelRiver project (no pixelriver/project.json)', 1, { error: { code: 'not-a-project', fix: 'run it inside the game project (pixelriver init creates pixelriver/project.json)' } });
  const clips = ctx.argv.map((p): Clip => {
    const abs = path.resolve(ctx.cwd, p);
    const rel = toPosix(path.relative(root, abs));
    const t = pageFileType(abs);
    if (!t || t.media !== 'audio') usage(`${p}: a clip is a .wav, .mp3 or .ogg file`);
    let st;
    try {
      st = statSync(abs);
    } catch {
      usage(`${p}: not found`);
    }
    if (!st.isFile()) usage(`${p}: not a file (a clip is one .wav, .mp3 or .ogg file)`);
    const size = st.size;
    if (size === 0) usage(`${p}: the file is empty`);
    // a clip goes to a vendor: only the project's own files, never any file elsewhere on the disk
    if (!inside(abs, root)) usage(`${p}: a clip must be inside the project (copy it into .pixelriver/listen/ first)`);
    if (size > MAX_JUDGE_MEDIA_BYTES) usage(`${p}: ${Math.ceil(size / 1024 ** 2)} MB, over the 8 MB a judge takes per clip: trim it (ffmpeg -t 60 -i in.wav out.wav)`);
    return { abs, rel, type: t.type, size };
  });

  const env = ctx.env ?? process.env;
  const deps = ctx.deps ?? {};
  const home = pixelriverHome(env);
  const cards = deps.cards ?? loadCards({ home, projectRoot: root });
  const rows = deps.rows ?? (await servicesStatus({ cards, home, projectRoot: root, env, exclude: untrustedRoots(ctx.cwd), need: 'audio-understanding' })).rows;
  let plan: ModelJudge[];
  try {
    // the filter is a typing aid (isModelJudge): it drops nothing
    plan = judgePlan({ agentJudge: typeof flags.capability === 'string' ? flags.capability : 'auto', rows, cards, kind: LISTEN_KIND }).filter(isModelJudge);
  } catch (err) {
    if (codeOf(err) !== 'bakeoff-judge-unavailable') throw err;
    throw listenError(`"${clean(flags.capability, 80)}" is not a ready audio-understanding capability with a request template`, 'listen-no-judge', 'leave --capability out to use every ready audio judge (pixelriver services status --need audio-understanding lists them)');
  }
  if (!plan.length) {
    throw listenError('no audio-understanding service is ready, so nothing can listen', 'listen-no-judge', 'pixelriver services status --need audio-understanding shows what is missing (an OpenAI or Gemini key: pixelriver keys add openai)');
  }
  const misfits: Array<{ judge: string; run: number; code: string; error: string; fix: string }> = [];
  for (const judge of plan) {
    const why = judgeMisfit(judge, clips);
    if (why) {
      judge.misfit = why;
      misfits.push({ judge: judge.id, run: 0, ...why });
    }
  }
  // every judge set aside: no judge is left to lead
  const lead = plan.find((j) => !j.misfit);
  if (!lead) {
    const first = misfits[0];
    throw listenError(`no ready audio judge can take these clips: ${misfits.map((m) => m.error).join('; ')}`, first.code, first.fix);
  }
  const log = (line: string) => ctx.stderr.write(`${line}\n`);
  const cost = isRecord(lead.capability.cost) && typeof lead.capability.cost.note === 'string' ? clean(lead.capability.cost.note, 160) : null;
  log(`listen: ${lead.id}: ${runs} call${runs === 1 ? '' : 's'}${isRecord(lead.capability.modelFrom) ? ' and 1 model-list GET' : ''}, more only on a retry (${cost ? `cost: ${cost}` : 'the card lists no cost'})`);
  const heard: LoadedClip[] = clips.map((c) => ({ ...c, media: loadClip(c.abs) }));
  const redact = envRedactor({ env, cards }).redact;
  const callCtx = {
    root, cards, home, env, log, redact,
    backends: deps.backends ?? { os: osBackend({ env, home }), env: envBackend({ env }), command: commandBackend({ env }) },
    brokerHttp: deps.brokerHttp ?? realBrokerHttp,
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    ...(deps.timeoutMs ? { timeoutMs: deps.timeoutMs } : {}),
  };
  const result = await runListen(plan, callCtx, { questions, clips: heard, runs });
  const failures = [...misfits, ...result.failures];
  const out: ListenOutput = {
    clips: clips.map((c) => c.rel), runsAsked: runs, runs: result.runs.map(({ answers, clips: notes, labels, ...r }) => ({ ...r, answers, notes })),
    summary: summarizeListen(questions, clips, result.runs), failures, saved: null,
  };
  if (result.runs.length) {
    try {
      const now = deps.date ?? new Date();
      mkdirSync(path.join(ensureLocalDir(root), 'listen'), { recursive: true }); // .pixelriver/ stays git-ignored
      const body = `${JSON.stringify({ at: now.toISOString(), questions, ...out }, null, 2)}\n`;
      // two listens in the same second keep both files: <stamp>.json, then <stamp>-2.json, …
      for (let k = 1; ; k++) {
        const rel = toPosix(path.join('.pixelriver', 'listen', `${stampForPath(now)}${k > 1 ? `-${k}` : ''}.json`));
        try {
          writeFileSync(path.join(root, rel), body, { flag: 'wx' });
        } catch (err) {
          if (field(err, 'code') === 'EEXIST' && k < 100) continue;
          throw err;
        }
        out.saved = rel;
        break;
      }
    } catch {
      // the answer is still printed
    }
  }
  if (!result.runs.length) {
    // a judge their words let run leads, whatever kept it from answering; a missing yes only where that is all there is
    const last = result.failures.findLast((f) => f.code !== UNPAID) ?? misfits.at(-1);
    const unpaid = result.failures.every((f) => f.code === UNPAID) ? result.failures[0] : undefined;
    if (unpaid) throw new CliError(`no audio judge answered: ${failures.map((f) => `${f.judge}: ${f.code}`).join('; ')}. ${unpaid.error}`, 1, { error: { code: UNPAID, fix: unpaid.fix }, failures });
    throw new CliError(`no audio judge answered: ${failures.map((f) => `${f.judge}: ${f.code}`).join('; ')}`, 1, { error: { code: 'listen-failed', fix: last?.code === 'no-credits' || last?.code === 'invalid-key' ? 'pixelriver services status shows the key state; pixelriver services balance <provider>' : 'run it again later, or name another judge: --capability <id> (pixelriver services status --need audio-understanding)' }, failures });
  }
  return { data: out, text: listenText(out) };
}
