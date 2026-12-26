// The `image` step: pixelriver image's own work (generateImageStep) for a recipe run, in-process, with the plan's options
// and its `ref` and `markup` inputs, its files written to the attempt's work folder (image.<ext>, image-1… for several
// takes), its step record handed to the run's recorder. Each call is still logged to the spend ledger by generateImage.
//
// Its errors become outcomes by imageErrorOutcome: an error known to come before anything was sent, or to be
// unbilled, is `failed` with its code (so a retry or a person can act on it); any other error after a call went out is
// `unclear` (the call may have been billed) and is never sent again by itself. A request the service refused carries
// its ways on (refusedWays: a fork that changes what it asks), said in place of a re-roll that would be refused the
// same way. Each painted take is measured as the run's clean will read it (measureTakes). A short answer (fewer pictures than
// asked, a picture that could not be written, a Codex run that failed after earlier pictures were made) is no error:
// the pictures that came are the attempt's takes, and its details say what is short. An animated GIF's note to make its
// sheet by hand is left out where a sprite.frames step of the run makes it.
//
// Its limit (limitSeconds) is the provider's own for its plan: Codex runs once a picture (each may take
// CODEX_TIMEOUT_MS), an OpenAI request may be sent up to three times (a refused transparent background, a refused SVG
// author) after two model lists; a margin on top. On an abort the request is cancelled and a Codex run is ended
// through its own handle (image.mts).
import path from 'node:path';
import { CODEX_TIMEOUT_MS, DISCOVERY_TIMEOUT_MS, GIF_SHEET_NOTE, generateImageStep, OPENAI_TIMEOUT_MS } from '../../image.mts';
import type { FetchLike, ImageFetchInit, ImageRequest } from '../../image.mts';
import { field, isRecord } from '../../guards.mts';
import { CliError } from '../../output.mts';
import { runNow } from '../choices.mts';
import { keepingRecorder } from '../recorder.mts';
import { measureTakes, readingStep } from './sprite-clean.mts';
import type { Executor, StepPlan } from '../executors.mts';
import { booleanOption, doneResult, inputOf, inputsOf, numberOption, outcomeError, ownCode, textOption, wayLines } from './common.mts';
import type { ErrorOutcome, WayOn } from './common.mts';

/** What the step's work is given from outside the run: a test hands in a stand-in fetch, key store and home. */
export type ImageDeps = Pick<ImageRequest, 'fetch' | 'env' | 'home' | 'backends' | 'cards' | 'which' | 'now'>;

/**
 * The codes of errors that spent nothing, wherever they happen: refusals before a request (usage, the project's
 * settings, the game's budget, the key and the card, a path or host the broker refuses, a Codex that cannot be started),
 * and answers the provider does not bill (a refused key, no credits, the rate limit, a model it does not offer, an SVG
 * author it refuses).
 */
export const UNBILLED_CODES: readonly string[] = Object.freeze([
  'usage', 'project-invalid', 'image-choice-unreadable', 'image-provider-unset', 'paid-picture-unapproved', 'allowance-used', 'ref-needs-openai', 'path-not-allowed', 'host-not-allowed',
  'not-connected', 'credential-unavailable', 'provider-mismatch', 'unreviewed-card',
  'invalid-key', 'no-credits', 'rate-limited', 'model-unavailable', 'svg-author',
  'codex-not-found', 'codex-bin-relative', 'codex-bin-in-project', 'codex-batch-refused', 'codex-windows-sandbox-missing', 'codex-temp-inside-project', 'codex-start-failed', 'codex-outdated',
]);
/** A vendor error code that says the prompt itself was refused (a content or safety rule). */
const PROMPT_REFUSAL_RE = /moderation|safety|content[_-]?policy/i;

/**
 * What the step saw of its calls: whether one was sent, the last image request's answer (status, vendor code), and
 * whether that request failed before any byte of it left (`notReached`: a refused or failed connection).
 */
export type ImageCallsSeen = { sent: boolean; status: number | null; vendorCode: string | null; notReached?: boolean };
/** The codes of a connection that never carried the request: refused, a name that does not resolve, a certificate refused. */
const NOT_REACHED_RE = /^(?:ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ERR_TLS_CERT_ALTNAME_INVALID|CERT_[A-Z_]+|[A-Z_]*SELF_SIGNED[A-Z_]*|UNABLE_TO_[A-Z_]+)$/;
/** What Codex prints when it is not signed in (it then makes nothing and spends nothing). */
const CODEX_SIGNED_OUT_RE = /not (?:logged|signed) in|please (?:log|sign) in|run `?codex login/i;

/** The system code of a failed fetch: its own, its cause's, or the first of an aggregate cause's; else null. */
function connectCode(err: unknown): string | null {
  const cause = field(err, 'cause');
  const errors = field(cause, 'errors');
  for (const e of [err, cause, ...(Array.isArray(errors) ? errors : [])]) {
    const code = field(e, 'code');
    if (typeof code === 'string') return code;
  }
  return null;
}

/**
 * An error of the image step as an outcome. In order: a code of UNBILLED_CODES is `failed`; `openai-unreachable` when
 * the connection never carried the request is `failed`, and so is a Codex that made nothing because it is not signed in
 * (`codex-not-signed-in`); an error before any call was
 * sent is `failed` (a usage error with no code of its own is `usage`, any other `image-refused`); an error the command
 * gives no code to, after the provider answered the request with a refusal (4xx but 408, 409 and 429), spent nothing:
 * `failed`, `prompt-refused` when the vendor's code names a content or safety rule, else `request-refused`; anything else
 * after a call went out is `unclear`, with its own code or `image-error`.
 */
export function imageErrorOutcome(err: unknown, seen: ImageCallsSeen): ErrorOutcome {
  const own = ownCode(err);
  if (own !== null && UNBILLED_CODES.includes(own)) return { outcome: 'failed', code: own };
  // a request that never left (no connection), and a Codex that is not signed in, spent nothing
  if (own === 'openai-unreachable' && seen.notReached === true) return { outcome: 'failed', code: own };
  if (own === 'codex-no-image' && CODEX_SIGNED_OUT_RE.test(err instanceof Error ? err.message : String(err))) return { outcome: 'failed', code: 'codex-not-signed-in' };
  const usage = err instanceof CliError && err.code === 2;
  if (!seen.sent) return { outcome: 'failed', code: own ?? (usage ? 'usage' : 'image-refused') };
  const refused = seen.status !== null && seen.status >= 400 && seen.status < 500 && ![408, 409, 429].includes(seen.status);
  if (own === null && refused) return { outcome: 'failed', code: seen.vendorCode !== null && PROMPT_REFUSAL_RE.test(seen.vendorCode) ? 'prompt-refused' : 'request-refused' };
  return { outcome: 'unclear', code: own ?? 'image-error' };
}

/** The vendor's error code in an answer's text (`{ error: { code | type } }`), or null. */
function vendorCodeOf(text: string): string | null {
  try {
    const json: unknown = JSON.parse(text);
    const error = isRecord(json) && isRecord(json.error) ? json.error : null;
    const code = error ? (typeof error.code === 'string' ? error.code : typeof error.type === 'string' ? error.type : null) : null;
    return code;
  } catch {
    return null;
  }
}

/** The pictures one attempt asks for, as its plan says (the `n` option, else 1). */
const picturesOf = (n: number | undefined) => (typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 1);
/** The margin over the provider's own limits. */
const LIMIT_MARGIN_S = 60;

/**
 * How long one attempt of this plan may take: Codex runs one picture after another, each up to CODEX_TIMEOUT_MS; an
 * OpenAI request up to OPENAI_TIMEOUT_MS, sent at most three times, after at most two model lists; a step that names no
 * provider may take either; plus a margin.
 */
export function imageLimitSeconds(provider: string | undefined, n: number | undefined): number {
  const codex = picturesOf(n) * (CODEX_TIMEOUT_MS / 1000);
  const openai = 2 * (DISCOVERY_TIMEOUT_MS / 1000) + 3 * (OPENAI_TIMEOUT_MS / 1000);
  return (provider === 'codex' ? codex : provider === 'openai' ? openai : Math.max(codex, openai)) + LIMIT_MARGIN_S;
}

/**
 * The ways on a request the service refused (a 4xx answer that spent nothing): the same request would be refused again,
 * so a re-roll is no way on. A size the model refused is set anew in a fork; any other refused value is named by the
 * message and changed the same way.
 */
export function refusedWays(root: string, plan: StepPlan, err: unknown): string[] {
  const message = err instanceof Error ? err.message : String(err);
  const ways: WayOn[] = /\bsize\b|aspect ratio|\bedge\b/i.test(message)
    ? [{ option: 'size', value: '<WxH>', why: 'ask a size the model accepts (the message names its limits)' }]
    : [{ line: `change the value the service refused (the message names it): pixelriver recipe fork ${plan.run} --at ${plan.step} --set ${plan.step}.<option>=<value>` }];
  return wayLines(root, plan, ways);
}

/** The image step's executor; `deps` reach generateImage as they are (default: the process's own). */
export function imageExecutor(deps: ImageDeps = {}): Executor {
  const exec: Executor = async (plan, ctx) => {
    const prompt = textOption(plan, 'prompt');
    if (prompt === undefined) throw outcomeError(new CliError('the step gives pixelriver image no prompt option', 2), { outcome: 'failed', code: 'usage' });
    const format = textOption(plan, 'format') ?? 'png';
    const out = path.join(ctx.workDir, `image.${format === 'jpeg' ? 'jpg' : format}`);
    const markup = inputOf(plan, 'markup')?.file;
    const recorder = keepingRecorder();
    const seen: ImageCallsSeen = { sent: false, status: null, vendorCode: null };
    const base: FetchLike = deps.fetch ?? globalThis.fetch;
    // the answer of each image request, read once and handed on whole
    const fetch: FetchLike = async (url: string, init: ImageFetchInit) => {
      const post = (init.method ?? 'GET').toUpperCase() === 'POST';
      let res;
      try {
        res = await base(url, init);
      } catch (err) {
        if (post) {
          seen.status = null;
          const code = connectCode(err);
          seen.notReached = code !== null && NOT_REACHED_RE.test(code);
        }
        throw err;
      }
      if (!post) return res;
      seen.notReached = false;
      seen.status = res.status;
      let body: string;
      try {
        body = await res.text();
      } catch (err) {
        return { ok: res.ok, status: res.status, text: async () => Promise.reject(err) };
      }
      seen.vendorCode = res.ok ? null : vendorCodeOf(body);
      return { ok: res.ok, status: res.status, text: async () => body };
    };
    const run = await generateImageStep({
      ...deps, fetch, projectRoot: ctx.root, out,
      prompt,
      size: textOption(plan, 'size'), n: numberOption(plan, 'n'), transparent: booleanOption(plan, 'transparent'), format,
      purpose: textOption(plan, 'purpose'), provider: textOption(plan, 'provider'), model: textOption(plan, 'model'), fast: booleanOption(plan, 'fast'),
      quality: textOption(plan, 'quality'), complexity: textOption(plan, 'complexity'), frames: numberOption(plan, 'frames'), frameMs: numberOption(plan, 'frameMs'), svgModel: textOption(plan, 'svgModel'),
      refs: inputsOf(plan, 'ref').map((i) => i.file), ...(markup !== undefined ? { markup } : {}),
      aspect: runNow(ctx.root, plan.run)?.header.aspect ?? null, signal: ctx.signal,
    }, recorder).catch((err: unknown) => {
      const outcome = imageErrorOutcome(err, { ...seen, sent: recorder.sent().length > 0 });
      throw outcomeError(err, outcome, outcome.code === 'request-refused' ? refusedWays(ctx.root, plan, err) : []);
    });
    // a warning on what was delivered (a picture asked transparent that came opaque) goes into the run with its next step
    const spec = recorder.taken();
    // a run whose own sprite.frames step makes the GIF's sheet: the note that says to run it by hand is not this run's
    const now = runNow(ctx.root, plan.run);
    const framed = now !== null && readingStep(now.model, plan.step, 'sprite.frames') !== null;
    const notes = framed ? run.notes.filter((n) => !n.startsWith(GIF_SHEET_NOTE)) : run.notes;
    const result = doneResult(spec, [...notes, ...run.warnings.map((w) => `warning: ${w.code}: ${w.message} Fix: ${w.fix}`)], ctx.root, plan.inputs.map((i) => i.file));
    // each painted take measured as the run's clean will read it (take-art.mts); the pictures are kept whatever the measure
    // does, and a measure that could not be taken says so among the notes
    try {
      const art = spec ? measureTakes(ctx.root, plan.run, plan.step, spec.outputs) : null;
      return art?.length ? { ...result, details: { ...(result.details ?? {}), art } } : result;
    } catch (err) {
      return { ...result, notes: [...(result.notes ?? []), `the takes' art measure was not taken: ${err instanceof Error ? err.message : String(err)}`] };
    }
  };
  exec.limitSeconds = (plan) => {
    const provider = plan.options.provider;
    const n = plan.options.n;
    return imageLimitSeconds(typeof provider === 'string' ? provider : undefined, typeof n === 'number' ? n : undefined);
  };
  return exec;
}
