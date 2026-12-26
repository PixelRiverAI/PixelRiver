// `pixelriver image`: OpenAI Images API or Codex native image generation.
//   - The OpenAI key comes from the services vault (the `openai` credential, or the one pixelriver/project.json names)
//     and, with nothing recorded, from OPENAI_API_KEY (the provider card's implicit credential), as before.
//   - The model is never taken from memory: PIXELRIVER_IMAGE_MODEL, then --model, then the newest `gpt-image-*` in
//     GET /v1/models (cached 24 h in .pixelriver/services-state.json). DEFAULT_MODEL/FAST_MODEL are last-resort constants.
//   - Every OpenAI call is logged to .pixelriver/spend.jsonl, a successful one with an estimated usd (the answer's usage
//     and the card's cost note); provenance (with the whole prompt) goes to pixelriver/provenance/ (committed; a .pixelriver/
//     draft's to the git-ignored .pixelriver/assets-meta/) and, as before, to a sidecar in <project>/.pixelriver/images-meta/<name>.json
//     (never next to the image).
//   - Out of credits (402, or OpenAI's 429 insufficient_quota) is `no-credits` and starts the same hold `pixelriver http`
//     uses (credit-hold.mts); a refused key (401/403) is `invalid-key`, as there. Under
//     `services.onOutOfCredits: "stop"` (`services.openai.onOutOfCredits` wins when set) both fixes say stop the
//     build. With a provider policy (--provider, `services.imageProvider`, or "stop") a key that cannot be used never
//     becomes Codex by itself; `pixelriver capabilities` mirrors it.
//   - A paid picture needs the owner's words on record (paidPicture). Without them, a usable key and a usable Codex wait
//     for the owner's choice (image-provider-unset); where nobody is there to choose, Codex makes the picture and the
//     output says so, or it is refused (paid-picture-unapproved). pictureMaker is that rule for every caller. --model is
//     no choice of a provider: an agent can name one. A Codex signed in with an API key (codexBillsKey) bills that key for
//     each picture, so it is held to the same words.
//   - --transparent is checked on each file delivered, never taken from the request (a model may ignore or refuse it):
//     the sidecar's outputs and each provenance record say deliveredBackground (transparent, opaque or not checked; in
//     the record beside its request, so a file derived from it never inherits it), and an opaque file is a
//     not-transparent warning with the next step. The sidecar's transparent and backgroundAsked are the request.
//   - Codex runs sandboxed: `codex exec --sandbox workspace-write` (never the bypass flag) in a fresh OS temp folder
//     outside the project (so no project AGENTS.md or config is loaded), with an allowlisted environment (no API keys,
//     no PIXELRIVER_*; PATH without project folders; TEMP/TMP/TMPDIR set to that folder): it signs in with the user's own
//     Codex login and plan. The user's config.toml and command rules are not loaded (only its Windows sandbox mode is
//     carried over), and the sandbox is pinned so its commands may write only that folder, with no network, no
//     AGENTS.md from the folders above it, no apps, plugins, hooks, web search, computer or browser use or sub-agents.
//     On Windows Codex is never started without its Windows sandbox, and a CODEX_BIN inside the project is refused.
//     The PNG it saves there is checked and copied into place, and the folder is removed whatever happens.
import { createHash } from 'node:crypto';
import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CliError, count as countOf } from './output.mts';
import { errorMessage, field, isFiniteNumber, isRecord } from './guards.mts';
import { isoDateTime } from './dates.mts';
import { decodeGif } from './gif.mts';
import { decodePng, encodePng } from './png.mts';
import { isInsideRel, toPosix } from './paths.mts';
import { PROJECT_FILE, readProject } from './project.mts';
import { accountImageProvider } from './image-choice.mts';
import type { Account } from './image-choice.mts';
import type { ChildProcess } from 'node:child_process';
import { runProcess } from './proc.mts';
import { findCapability, hostAllowed, loadCards } from './services/cards.mts';
import { clearNoCredits, holdNoCredits, isOutOfCredits, noCreditsHold, outOfCreditsPolicy, outOfCreditsSetting } from './services/credit-hold.mts';
import { credentialForProvider, fingerprint, readCredentials, resolveCredentialWithReason, setCredentialMeta } from './services/credentials.mts';
import { insideAnyOf, isAbsoluteFor, pathLookup, untrustedRoots } from './services/detect.mts';
import { pixelriverHome } from './services/home.mts';
import { allowanceFailure, allowanceUncounted, credentialFailure, heldNoCredits, invalidKeyFailure, licenseFor, noCreditsFailure, pathGuard } from './services/http.mts';
import { commandBackend, envBackend, osBackend } from './services/keystore.mts';
import { allowanceOver, appendSpend, readState, redactDeep, updateState } from './services/ledger.mts';
import { CODEX, paidWordsFor, recordYes, unpaidWhy, whenSaid } from './services/paid-words.mts';
import type { PaidWords } from './services/paid-words.mts';
import { estimateCost, noteRates } from './services/pricing.mts';
import type { SpendUnit } from './services/pricing.mts';
import { scrubUrl, writeAssetMeta } from './services/provenance.mts';
import type { DeliveredBackground, ReceiptLink } from './services/provenance.mts';
import { hashBytes } from './recipes/hash.mts';
import { recordStep } from './recipes/recorder.mts';
import type { StepRecorder } from './recipes/recorder.mts';
import type { CostRef, StepFile } from './recipes/receipts.mts';
import { makeRedactor } from './services/redact.mts';
import { programFor } from './services/run.mts';
import type { Backends, ResolvedCredential } from './services/credentials.mts';

type Env = Record<string, string | undefined>;
type ImageFormat = 'png' | 'webp' | 'jpeg' | 'gif' | 'svg';
type Cards = Pick<ReturnType<typeof loadCards>, 'providers'>;
type Redact = (t: unknown) => string;
/** The request pixelriver image sends: GET /models, and the image POST (JSON, or multipart for an edit). */
export type ImageFetchInit = Pick<RequestInit, 'method' | 'headers' | 'body' | 'redirect' | 'signal'>;
/** What the Images API calls need of a fetch (global fetch by default; a test passes a stand-in): the status and the text of the answer. */
export type FetchLike = (url: string, init: ImageFetchInit) => Promise<Pick<Response, 'ok' | 'status' | 'text'>>;
type ModelEntry = { id: string; created?: number };
/** A reference image (or the markup layer) read from the project. */
type Reference = { shown: string; name: string; type: string; bytes: Buffer<ArrayBuffer>; sha256: string };
/** What the Images API options of one call come to (see checkApiOptions). */
type ImageApiOptions = { format: string; quality?: string; complexity?: string; frames?: number; frameMs?: number; svgModel?: string };
/**
 * What one OpenAI or Codex run hands back. `background` is what was asked of the background (OpenAI: the API parameter
 * as sent, 'omitted' when the model refused 'transparent'; Codex: what its prompt asked), never what the file has: the
 * sidecar keeps it as `backgroundAsked`.
 */
type ImageResult = { model: string; requestedModel: string | null; modelSource: 'env' | 'flag' | 'cache' | 'discovery' | 'last-resort' | undefined; notes: string[]; background: 'transparent' | 'auto' | 'omitted'; base: string | undefined; svgModel?: string | undefined; alpha: string | null; cost?: CostRef | null;
  /** The pictures written, in the order of the files asked for, each with the bytes written (the receipt pins their hashes). */
  made: Array<{ file: string; bytes: Buffer }>;
  /** Why fewer pictures were written than asked (the error that stopped them), or null when every one was. */
  short: unknown;
};
/** The background of a delivered image as its file shows it (see deliveredBackground). */
export type { DeliveredBackground };
/** A warning on what `pixelriver image` delivered: the command prints it and --json carries it. */
export type ImageWarning = { code: 'not-transparent'; files: string[]; message: string; fix: string };
/** What generateImage is asked (see it for each field). */
export type ImageRequest = {
  prompt: string; out: string; size?: string; transparent?: boolean; provider?: string; n?: number;
  env?: Record<string, string | undefined>; purpose?: string; model?: string; fast?: boolean;
  fetch?: FetchLike; projectRoot?: string; now?: Date; timeoutMs?: number; which?: (n: string) => string | null;
  home?: string; cards?: { providers: Map<string, any> }; backends?: Backends; removeTemp?: (dir: string) => string | null;
  format?: string; quality?: string; complexity?: string; frames?: number; frameMs?: number; markup?: string;
  svgModel?: string; refs?: string | string[];
  /** The options the person gave (the receipt's `asked`): the command says which; absent, the receipt says nothing of it. */
  asked?: string[];
  /** The owner asked for this picture with their own click in Studio: their yes to it. No command or recipe sets it. */
  ownerClicked?: true;
  /** The aspect the picture is for (null: none), where the caller knows it: the owner may have chosen its provider. */
  aspect?: string | null;
  /** Aborted to stop the work: a request in flight is cancelled, a Codex run is ended through its own handle. */
  signal?: AbortSignal;
};
/** What generateImage hands back; `meta` (the sidecar) is null for a step recorded into a recipe run. */
export type ImageRun<Meta extends string | null> = { files: string[]; provider: string; capability: string; model: string; meta: Meta; provenance: string[]; receipt: string | null; notes: string[]; warnings: ImageWarning[]; delivered?: Array<{ file: string; background: DeliveredBackground }> };

/**
 * The last-resort model, asked for only when model discovery (GET /v1/models) fails (a note says so, and a refusal of
 * it tells the user to pin one). Nothing else may rely on this name: models are discovered.
 */
export const DEFAULT_MODEL = 'gpt-image-2.6-sunburst';
/** See DEFAULT_MODEL: the last-resort `--fast` model when discovery fails. */
export const FAST_MODEL = 'gpt-image-2.6-flare';
/** What the Images API writes, by the extension of --out (an --out without one is a PNG). */
export const FORMAT_BY_EXT: Readonly<Record<string, ImageFormat>> = Object.freeze({ '.png': 'png', '.webp': 'webp', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.gif': 'gif', '.svg': 'svg' });
export const FORMATS = Object.freeze(['png', 'webp', 'jpeg', 'gif', 'svg']);
/** A --quality or --complexity value: a lower-case word, checked by the API (its levels change with the models). */
const LEVEL_RE = /^[a-z]{2,16}$/;
export const PURPOSES = ['target', 'asset'];
export const PROVIDERS: readonly unknown[] = ['openai', 'codex'];
export const SCOPE_REFUSAL = 'Asset generation is disabled in this environment (PIXELRIVER_IMAGE_SCOPE=targets). Build in-game art in code instead.';
/** The spend-ledger `purpose` of every OpenAI image call. */
export const SPEND_PURPOSE = 'pixelriver image';
/** How long a discovered model list is trusted. */
export const MODEL_CACHE_TTL_MS = 24 * 3600 * 1000;
/** What `pixelriver capabilities` shows as the model while nothing has been discovered yet (it makes no network call). */
export const MODEL_UNDISCOVERED = 'discovered on first use';
/** What a hint says when the Codex CLI is missing: the user decides, never an install command for the agent to run. */
export const CODEX_ASK = 'ask the user whether they want to install and sign in to the Codex CLI (images then come from their Codex plan)';

const SIZE_RE = /^(\d{2,5}x\d{2,5}|auto)$/;
const OPENAI_BASE = 'https://api.openai.com/v1';
/** How long an Images API call and a Codex run may take when the caller names no timeout. */
export const OPENAI_TIMEOUT_MS = 300_000;
export const CODEX_TIMEOUT_MS = 15 * 60 * 1000;
/** The start of the note an animated GIF gets: a recipe run whose own step makes its sheet leaves the note out. */
export const GIF_SHEET_NOTE = 'animated GIF: a game plays a sprite sheet, so';
/** The only hosts a vault key is ever sent to by `pixelriver image` (the openai card's auth.apiHosts). */
const OPENAI_API_HOSTS = Object.freeze(['api.openai.com']);
const IMAGE_MODEL_RE = /^gpt-image/;
// Known limitations: model discovery always gets 20 s (the call's own timeout does not shorten it) and a failed
// discovery is not remembered, so the next call tries again.
export const DISCOVERY_TIMEOUT_MS = 20_000;

/** Folder names compared ignoring case where the disk does by default (Windows, macOS). */
const foldCase = (s: string) => (process.platform === 'win32' || process.platform === 'darwin' ? s.toLowerCase() : s);

/** Is `out` (and its real path, as far as it exists) under the project's `.pixelriver/` or `pixelriver/wiki/art/targets/`? */
function draftOrTargetPath(root: string, out: string) {
  const inside = (p: string) => {
    const rel = foldCase(path.relative(root, p).split(path.sep).join('/'));
    return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel) && (rel.startsWith('.pixelriver/') || rel.startsWith('pixelriver/wiki/art/targets/'));
  };
  const file = path.resolve(root, out);
  if (!inside(file)) return false;
  // the nearest existing folder on the way, through links and junctions
  let dir = path.dirname(file);
  while (!existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
  let real;
  try {
    real = path.join(realpathSync(dir), path.relative(dir, file));
  } catch {
    return false;
  }
  let realRoot = root;
  try {
    realRoot = realpathSync(root);
  } catch {
    // keep the path as given
  }
  const rel = foldCase(path.relative(realRoot, real).split(path.sep).join('/'));
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel) && (rel.startsWith('.pixelriver/') || rel.startsWith('pixelriver/wiki/art/targets/'));
}

/**
 * The output format of `out`: from its extension (.png .webp .jpg/.jpeg .gif .svg; none is png), or `format`, which
 * must agree with the extension when there is one.
 */
export function outputFormat(out: string, format?: string | null): 'png' | 'webp' | 'jpeg' | 'gif' | 'svg' {
  const ext = path.extname(String(out)).toLowerCase();
  const byExt = FORMAT_BY_EXT[ext];
  if (format !== undefined && format !== null && format !== '') {
    const f = String(format).toLowerCase() === 'jpg' ? 'jpeg' : String(format).toLowerCase();
    if (!FORMATS.includes(f)) throw new CliError(`--format must be one of: ${FORMATS.join(', ')}`, 2);
    if (ext && byExt !== f) throw new CliError(`--format ${f} does not match --out ${path.basename(String(out))}: name the file .${f === 'jpeg' ? 'jpg' : f}`, 2);
    return f as ImageFormat;
  }
  // no extension, or one that names no format (hero.tmp, art.v2): a PNG
  return byExt ?? 'png';
}

/** 'targets' when PIXELRIVER_IMAGE_SCOPE=targets, else 'any'. */
export function imageScope(env = process.env) {
  return String(env.PIXELRIVER_IMAGE_SCOPE ?? '').trim().toLowerCase() === 'targets' ? 'targets' : 'any';
}

/**
 *   `home`, `cards` and `backends` are the vault's inputs (default: the PixelRiver home of `env`, the loaded provider
 *   cards, the OS key store / env / secret manager backends). `removeTemp` removes a Codex temp folder and returns
 *   the error message or null (tests). `format` (else the extension of `out`): png, webp, jpeg, gif (animated: `frames`,
 *   `frameMs`) or svg (generations only, n=1; `svgModel` is the model that writes the SVG, discovered when not given).
 *   `quality` and `complexity` are passed to the API as given. `markup`: a transparent PNG annotation layer over the
 *   first `refs` image (same size), marking where the edit goes. All of these need the OpenAI Images API.
 *   With `transparent`, each file delivered is checked (deliveredBackground): `delivered` lists what each one is, and
 *   an opaque one is a not-transparent entry in `warnings` (empty otherwise), with the next step.
 */
export async function generateImage(o: ImageRequest): Promise<ImageRun<string>> {
  const r = await generate(o);
  const { meta } = r;
  // a sidecar is written whenever no recorder is passed
  if (meta === null) throw new CliError('pixelriver image wrote no sidecar for an image made outside a recipe run', 1);
  return { ...r, meta };
}

/**
 * generateImage for a step of a recipe run: the step record, its provider with the licence record, goes to `recorder`,
 * and no one-step receipt, provenance record or sidecar is written (`meta` is null); the recorder is told before each
 * call is sent.
 */
export async function generateImageStep(o: ImageRequest, recorder: StepRecorder): Promise<ImageRun<null>> {
  const r = await generate(o, recorder);
  return { ...r, meta: null };
}

/** The size a picture is asked at when none is given. */
export const DEFAULT_IMAGE_SIZE = '1536x1024';

/** The work of generateImage and generateImageStep: with `recorder` the step is recorded into it, else as its own receipt. */
async function generate({
  prompt,
  out,
  size = DEFAULT_IMAGE_SIZE,
  transparent = false,
  provider,
  n = 1,
  env = process.env,
  purpose = 'target',
  model,
  fast = false,
  fetch: fetchImpl = globalThis.fetch,
  projectRoot,
  now = new Date(),
  timeoutMs,
  which,
  home,
  cards,
  backends,
  refs = [],
  removeTemp,
  format,
  quality,
  complexity,
  frames,
  frameMs,
  markup,
  svgModel,
  signal,
  asked,
  ownerClicked,
  aspect,
}: ImageRequest, recorder?: StepRecorder): Promise<ImageRun<string | null>> {
  // the receipt's clock: the injected `now` when this generation's work starts, plus the real time elapsed since
  const begun = Date.now();
  const clockNow = () => new Date(now.getTime() + (Date.now() - begun));
  const text = String(prompt ?? '').trim();
  if (!text) throw new CliError('Image prompt is empty', 2);
  if (!out) throw new CliError('--out <file> is required', 2);
  const refList = (Array.isArray(refs) ? refs : [refs]).filter((r) => typeof r === 'string' && r.trim());
  if (refList.length > MAX_REFS) throw new CliError(`at most ${MAX_REFS} --ref images per call`, 2);
  if (refList.length && provider === 'codex') throw new CliError('--ref needs the OpenAI Images API (its edits endpoint): leave out --provider codex', 2);
  const fmt = outputFormat(out, format);
  const opts26 = checkApiOptions({ fmt, quality, complexity, frames, frameMs, markup, svgModel, n, transparent, refs: refList });
  if (opts26.flags.length && provider === 'codex') throw new CliError(`${opts26.flags.join(', ')} need${opts26.flags.length === 1 ? 's' : ''} the OpenAI Images API: leave out --provider codex`, 2);
  if (!PURPOSES.includes(purpose)) throw new CliError(`--purpose must be one of: ${PURPOSES.join(', ')}`, 2);
  if (!SIZE_RE.test(String(size))) throw new CliError('--size must look like 1536x1024, 1024x1024, 1024x1536 or auto', 2);
  if (!Number.isInteger(n) || n < 1 || n > 10) throw new CliError('--n must be an integer from 1 to 10', 2);
  if (imageScope(env) === 'targets' && purpose === 'asset') throw new CliError(SCOPE_REFUSAL, 1);
  // a target frame under the scope goes to a draft or the targets folder, never into the game (by the path as typed
  // and by its real path)
  if (imageScope(env) === 'targets' && !draftOrTargetPath(path.resolve(projectRoot ?? process.cwd()), out)) throw new CliError(`${SCOPE_REFUSAL} A target frame goes to .pixelriver/drafts/images/ or pixelriver/wiki/art/targets/.`, 1);
  if (provider !== undefined && !PROVIDERS.includes(provider)) throw new CliError(`Provider "${provider}" is not supported by pixelriver image (use: ${PROVIDERS.join(', ')})`, 2);

  const root = path.resolve(projectRoot ?? process.cwd());
  const homeDir = home ?? pixelriverHome(env);
  // Programs come from PATH only, never from a directory inside the project (a cloned repo could plant one).
  const lookup = which ?? pathLookup({ env, exclude: untrustedRoots(root) });

  // reference images (and the markup layer): read (and checked) before any key is resolved or anything is sent
  const references = refList.map((r) => readReference(root, r, { home: homeDir, env }));
  const markupRef = markup ? readMarkup(root, markup, references[0], { home: homeDir, env }) : null;

  // --provider wins over the project's services.imageProvider, which wins over the user's choice for every game
  // (image-choice.mts). Any of them means no automatic switch, and so does
  // an OpenAI policy of "stop" (services.openai.onOutOfCredits, else services.onOutOfCredits: the project stops rather
  // than falling back). Reference images, and the Images API options (GIF, SVG, quality, complexity, markup), need OpenAI.
  const account: Account = { env, ...(home ? { home } : {}) };
  const ofGame = provider ?? gameImageProvider(root, account);
  const needsKey = references.length > 0 || opts26.flags.length > 0;
  const preferred = ofGame ?? chosenImageProvider(root, account);
  if (needsKey && preferred === 'codex') {
    const what = references.length ? '--ref' : opts26.flags.join(', ');
    throw new CliError(`${what} need${references.length || opts26.flags.length === 1 ? 's' : ''} the OpenAI Images API${references.length ? ' (its edits endpoint)' : ''}, but ${ofGame === undefined ? 'the user chose their ChatGPT plan (Codex) for pictures in every game' : 'pixelriver/project.json services.imageProvider is codex'}`, 2, {
      error: { code: 'ref-needs-openai', fix: `generate without ${what}, or ask the user before ${ofGame === undefined ? 'paying for this picture with their OpenAI key (--provider openai)' : 'switching services.imageProvider to openai'}` },
    });
  }
  const named = needsKey ? 'openai' : preferred;
  // the OpenAI policy: services.openai.onOutOfCredits wins over services.onOutOfCredits; `key` is the one that decided
  const policy = outOfCreditsPolicy(root, 'openai');
  const policyKey = outOfCreditsSetting(root, 'openai').key;
  const vault = named === 'codex' ? null : await resolveOpenAIKey({ root, home: homeDir, env, cards, backends });
  const notes: string[] = [];
  let chosen = named;
  // whether a Codex picture would be billed to an API key: asked only where Codex could make it (their click is their yes)
  const billsKey = async () => !ownerClicked && !needsKey && await codexBillsKey({ env, cwd: root, which });
  let codexKey = false;
  // a usable key is paid with only on the owner's words; else they choose, Codex makes it, or it is refused
  if (vault?.cred) {
    const codex = codexUsable({ env, which: lookup, cwd: root });
    const words = paidPicture(root, account, { aspect });
    codexKey = codex && provider === undefined && words.words !== 'yes' && await billsKey();
    const maker = ownerClicked ? 'openai' : pictureMaker(root, { openai: true, codex, codexKey }, account, { provider, needsKey, aspect });
    if (maker === 'ask') throw imageChoiceError(codexKey);
    if (maker === 'unpaid') throw paidPictureError(root, account, { codexKey, aspect, without: codex && !codexKey && !await codexBillsKey({ env, cwd: root, which }) ? [...(references.length ? ['--ref'] : []), ...opts26.flags, ...(provider === 'openai' ? ['--provider openai'] : [])].join(', ') : null });
    if (maker === 'codex') notes.push(`the owner's OpenAI key was not used: ${unpaidWhy(words, 'picture')}. Codex made this${codexKey ? '' : ' on their ChatGPT plan'}${model ? '; it picks its own model, so --model was not used' : ''}.`);
    chosen = maker ?? named;
  } else if ((named === 'codex' || (named === undefined && policy !== 'stop')) && codexUsable({ env, which: lookup, cwd: root })) {
    codexKey = await billsKey();
    if (codexKey && pictureMaker(root, { openai: false, codex: true, codexKey }, account, { provider, needsKey, aspect }) === 'unpaid') throw paidPictureError(root, account, { codexKey, aspect });
  }
  // nothing named, and no usable key (one was settled above): vault is null only when named is 'codex'
  if (chosen === undefined) {
    if (policy === 'stop') throw noFallbackError(vault!, policyKey);
    else if (!resolveCodex({ env, which: lookup, cwd: root })) throw noProviderError(vault!);
    else if (!codexSandboxReady(env)) throw noProviderError(vault!, CODEX_SANDBOX_OFF); // code-made art, never an unsandboxed Codex
    else {
      chosen = 'codex';
      if (vault!.recorded) notes.push(`the OpenAI key could not be used (${keyProblem(vault!)}), so Codex was used.`);
    }
  }
  if (chosen === 'codex' && codexKey) notes.push('Codex is signed in with an API key, so this picture is billed to that key, not to a ChatGPT plan.');
  // below, chosen is 'openai' only when named was (so vault was resolved) or was undefined (resolved too)
  const paidBy = chosen === 'openai' ? (vault?.cred ?? null) : null;
  // options only the Images API has, and no key: say which, and that Codex makes PNGs only (it was never asked)
  if (chosen === 'openai' && !vault!.cred && opts26.flags.length && !references.length) {
    const base = keyUnavailable(vault!);
    throw new CliError(`${opts26.flags.join(', ')} need${opts26.flags.length === 1 ? 's' : ''} the OpenAI Images API, and ${base.message.replace(/^pixelriver image has /, 'there is ')}${['webp', 'jpeg'].includes(fmt) ? ' Codex makes PNG images only: name the --out file .png to use it.' : ''}`, base.code, base.details);
  }
  if (chosen === 'openai' && !vault!.cred) throw keyUnavailable(vault!);

  const secrets = redactionSecrets(vault?.cred, env);
  const redactor = makeRedactor(secrets);
  const redact: Redact = (t) => redactor.redact(String(t ?? ''));

  const outAbs = path.resolve(out);
  const planned = plannedFiles(outAbs, n, `.${fmt === 'jpeg' ? 'jpg' : fmt}`);
  for (const f of planned) mkdirSync(path.dirname(f), { recursive: true });

  // an animated GIF's frames are held to the card's size limits as one sheet (gifFrameSize): a frame size whose sheet
  // would not fit is asked smaller, and recorded as sent
  let sent = size;
  const framed = /^(\d+)x(\d+)$/.exec(String(size));
  if (chosen === 'openai' && opts26.api.frames !== undefined && framed) {
    const capability = references.length ? 'openai.image-edit' : 'openai.image-gen';
    const [w, h] = [Number(framed[1]), Number(framed[2])];
    const g = gifFrameSize([w, h], opts26.api.frames, sizeLimitsOf(vault?.cards ?? cards ?? safeCards(homeDir, root), capability));
    if (g.size[0] !== w || g.size[1] !== h) {
      sent = `${g.size[0]}x${g.size[1]}`;
      notes.push(`the GIF's frames were asked at ${sent}, not ${size}: the service lays ${opts26.api.frames} frames out as a sheet ${g.grid[0]} across and ${g.grid[1]} down, which at ${size} is ${g.grid[0] * w}x${g.grid[1] * h}, over the model's limits on its card (${capability}: limits.size); at ${sent} it is ${g.sheet[0]}x${g.sheet[1]}`);
    }
  }
  // vault as UsableVault: chosen 'openai' with no vault.cred threw above (image.mts:254)
  const sending = (what: string) => recorder?.sending?.(what);
  const result = chosen === 'openai'
    ? await viaOpenAI({ prompt: text, files: planned, size: sent, n, transparent, env, model, fast, fetchImpl, timeoutMs, vault: vault as UsableVault, root, now, redact, notes, home: homeDir, policy, policyKey, references, markupRef, api: opts26.api, sending, signal })
    : await viaCodex({ prompt: text, files: planned, size, transparent, env, which: lookup, timeoutMs, redact, notes, root, removeTemp, sending, signal });
  // a short answer (fewer pictures than asked, or one that could not be written): the pictures that came are written
  // already. By hand the command still ends with the error, naming them; in a recipe run they are the attempt's takes
  if (result.short !== null && (!recorder || !result.made.length)) throw withWritten(result.short, result.made.map((m) => displayPath(root, m.file)));
  const files = result.made.map((m) => m.file);
  if (chosen === 'openai' && fmt === 'gif') {
    notes.push(`${GIF_SHEET_NOTE} run \`pixelriver sprite frames ${toPosix(path.relative(root, files[0]) || files[0])} --out <sheet.png>\` (it writes the frames as one PNG and their timing as JSON, with provenance).`);
  }
  // --transparent is decided from the files delivered, never from the request: a model may ignore or refuse it
  const delivered = transparent ? files.map((f) => ({ file: displayPath(root, f), ...deliveredBackground(f, fmt) })) : null;
  const warnings: ImageWarning[] = [];
  if (delivered) {
    for (const d of delivered) if (d.background === 'not checked') notes.push(`${d.file}: its background was not checked (${d.why}): look at it before using it as transparent.`);
    const opaque = delivered.filter((d) => d.background === 'opaque').map((d) => d.file);
    if (opaque.length) warnings.push(notTransparent(opaque, result.background === 'omitted' ? { model: result.model, pinned: result.modelSource === 'env' } : null));
  }

  const refSummary = references.map((r) => r.shown);
  // what the request asked for beyond the basics (the provenance summary and the sidecar keep it)
  const extra = {
    ...(fmt !== 'png' ? { format: fmt } : {}),
    ...opts26.summary,
    ...(markupRef ? { markup: markupRef.shown } : {}),
    ...(result.svgModel ? { svgModel: result.svgModel } : {}),
    ...(result.alpha ? { alpha: result.alpha } : {}),
  };
  // the receipt first (from the files written), then the provenance records that name it
  const openai = chosen === 'openai';
  const inputs: StepFile[] = [
    ...references.map((r) => ({ name: 'ref', file: path.resolve(root, r.shown), hash: hashBytes(r.bytes, r.name), bytes: r.bytes.length })),
    ...(markupRef ? [{ name: 'markup', file: path.resolve(root, markupRef.shown), hash: hashBytes(markupRef.bytes, markupRef.name), bytes: markupRef.bytes.length }] : []),
  ];
  const capabilityId = openai ? (references.length ? 'openai.image-edit' : 'openai.image-gen') : 'codex-native-image.cli';
  const providerRef = { id: openai ? 'openai' : 'codex-native-image', capability: capabilityId, model: openai ? result.model : null, credential: paidBy?.name ?? null, plan: paidBy?.plan ?? null };
  const receipt = recordStep(root, {
    type: 'image',
    ...(asked ? { asked } : {}),
    // the whole option object; for Codex what it never received (a model, --fast) is null
    options: {
      prompt: text, size: sent, n, transparent, format: fmt, frames: opts26.api.frames ?? null, purpose, provider: openai ? 'openai' : 'codex',
      model: openai ? result.model : null, fast: openai ? fast : null, quality: opts26.api.quality ?? null, complexity: opts26.api.complexity ?? null,
      frameMs: opts26.api.frameMs ?? null, svgModel: result.svgModel ?? null,
    },
    inputs,
    // the bytes written: a file another command wrote meanwhile is never receipted as this one's
    outputs: result.made.map((m) => ({ name: 'image', file: m.file, hash: hashBytes(m.bytes, m.file), bytes: m.bytes.length })),
    // in a recipe run the provider carries the licence record a provenance record would, so shipping has it
    provider: recorder ? { ...providerRef, license: licenseRecord(vault?.cards ?? cards ?? safeCards(homeDir, root), capabilityId, paidBy?.plan ?? null) } : providerRef,
    cost: result.cost ?? null,
    details: {
      // how the call was made: its timeout, and an API base other than OpenAI's own (host and path only)
      timeout: timeoutMs ?? (openai ? OPENAI_TIMEOUT_MS : CODEX_TIMEOUT_MS),
      ...(openai && result.base && result.base !== OPENAI_BASE ? { base: scrubUrl(result.base) } : {}),
      modelSource: result.modelSource ?? null,
      ...(openai ? {} : { modelReported: result.model }),
      backgroundAsked: result.background,
      delivered: delivered ? delivered.map((d) => d.background) : null,
      alpha: result.alpha,
      // fewer pictures came than were asked (a recipe run keeps those that came)
      ...(result.short !== null ? { short: { asked: planned.length, came: files.length, why: redact(errorMessage(result.short) ?? String(result.short)) } } : {}),
    },
    startedAt: now,
  }, { redact, now: clockNow() }, recorder);
  if (receipt.note) notes.push(receipt.note);
  // a recipe run holds the whole record: no provenance record and no sidecar of the step's own
  if (recorder) return { files, provider: chosen, capability: capabilityId, model: result.model, meta: null, provenance: [], receipt: null, notes, warnings, ...(delivered ? { delivered: delivered.map((d) => ({ file: d.file, background: d.background })) } : {}) };
  const provenance = writeProvenance({
    root, files, chosen, cards: vault?.cards ?? cards, cred: paidBy, model: chosen === 'openai' ? result.model : undefined,
    base: result.base, prompt: text, size: sent, n, purpose, transparent, now, redact, notes, home: homeDir, refs: refSummary, extra,
    delivered: delivered ? delivered.map((d) => d.background) : [], receiptFor: receipt.linkFor,
  });
  const meta = writeSidecar(root, outAbs, redactDeep({
    prompt: text,
    provider: chosen,
    capability: capabilityId,
    model: result.model,
    requestedModel: result.requestedModel,
    modelSource: result.modelSource,
    size: sent,
    n,
    purpose,
    transparent,
    ...(references.length ? { refs: references.map((r) => ({ path: r.shown, sha256: r.sha256, bytes: r.bytes.length })) } : {}),
    ...extra,
    ...(markupRef ? { markup: { path: markupRef.shown, sha256: markupRef.sha256, bytes: markupRef.bytes.length } } : {}),
    // what was asked of the background (the API parameter as sent, or Codex's prompt); each output says what it has
    backgroundAsked: result.background,
    outputs: files.map((f, i) => {
      const buf = readFileSync(f);
      return { path: displayPath(root, f), sha256: createHash('sha256').update(buf).digest('hex'), bytes: buf.length, ...(delivered ? { deliveredBackground: delivered[i].background } : {}) };
    }),
    created: isoDateTime(now),
    notes,
  }, redact));
  return { files, provider: chosen, capability: capabilityId, model: result.model, meta, provenance, receipt: receipt.run, notes, warnings, ...(delivered ? { delivered: delivered.map((d) => ({ file: d.file, background: d.background })) } : {}) };
}

/**
 * The background of a delivered image, read from its file: 'transparent' when a pixel is see-through (alpha below
 * ALPHA_CAP_FLOOR, the line solidifyAlpha draws between see-through and opaque), 'opaque' when none is (a PNG without an
 * alpha channel or tRNS chunk, and a WebP whose header shows no alpha, are opaque by their header), else 'not checked'
 * with the reason: a WebP with alpha (its pixels are not decoded here), an SVG, or a file that does not read or decode.
 */
export function deliveredBackground(file: string, fmt: string): { background: 'transparent' | 'opaque' } | { background: 'not checked'; why: string } {
  if (fmt !== 'png' && fmt !== 'gif' && fmt !== 'webp') return { background: 'not checked', why: `pixelriver image reads PNG, GIF and WebP files only, not ${fmt === 'svg' ? 'an SVG' : `a .${fmt} file`}` };
  let frames: Uint8Array[];
  try {
    const bytes = readFileSync(file);
    if (fmt === 'webp') return webpBackground(bytes);
    const pngHeader = bytes.length >= 26 && bytes.subarray(0, 8).equals(PNG_SIGNATURE) && bytes.toString('latin1', 12, 16) === 'IHDR';
    if (fmt === 'png' && pngHeader && bytes[25] !== 4 && bytes[25] !== 6 && !hasChunk(bytes, 'tRNS')) return { background: 'opaque' };
    frames = fmt === 'png' ? [decodePng(bytes).data] : decodeGif(bytes).frames.map((f) => f.data);
  } catch (err) {
    return { background: 'not checked', why: `it does not read as a ${fmt.toUpperCase()}: ${errorMessage(err) ?? String(err)}` };
  }
  for (const d of frames) for (let i = 3; i < d.length; i += 4) if (d[i] < ALPHA_CAP_FLOOR) return { background: 'transparent' };
  return { background: 'opaque' };
}

/**
 * A WebP's background as its RIFF header shows it. A simple lossy file (first chunk VP8) has no alpha; an extended one
 * (VP8X) sets its alpha flag (0x10) when any frame has alpha; a lossless one (VP8L) sets its alpha_is_used bit (bit 28
 * of the 4 bytes after its 0x2f signature). No alpha is 'opaque'; alpha is 'not checked', since the pixels are not
 * decoded here and may all be opaque.
 */
function webpBackground(bytes: Buffer): { background: 'opaque' } | { background: 'not checked'; why: string } {
  const notWebp = (what: string) => ({ background: 'not checked' as const, why: `it does not read as a WebP: ${what}` });
  if (bytes.length < 16 || bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WEBP') return notWebp('no RIFF WEBP header');
  const chunk = bytes.toString('latin1', 12, 16);
  let alpha: boolean;
  if (chunk === 'VP8 ') alpha = false;
  else if (chunk === 'VP8X' && bytes.length >= 21) alpha = (bytes[20] & 0x10) !== 0;
  else if (chunk === 'VP8L' && bytes.length >= 25 && bytes[20] === 0x2f) alpha = ((bytes.readUInt32LE(21) >>> 28) & 1) === 1;
  else return notWebp(`its first chunk is ${JSON.stringify(chunk)}${['VP8X', 'VP8L'].includes(chunk) ? ', with a short or malformed header' : ''}`);
  return alpha ? { background: 'not checked', why: 'the WebP has an alpha channel, and pixelriver image does not decode WebP pixels' } : { background: 'opaque' };
}

/**
 * The not-transparent warning: `files` (project paths) came back opaque although --transparent was asked. `refused`
 * names the OpenAI model that refused a transparent background (the call was sent again without it) and whether
 * PIXELRIVER_IMAGE_MODEL pinned it (the pin beats --model, so only the user can change it); null when none refused.
 */
function notTransparent(files: string[], refused: { model: string; pinned: boolean } | null): ImageWarning {
  const one = files.length === 1;
  const again = !refused
    ? 'ask again (pixelriver image --transparent, the prompt naming the transparent background)'
    : refused.pinned
      ? `${refused.model} (pinned by PIXELRIVER_IMAGE_MODEL) does not take a transparent background: ask the user to pin a gpt-image model that does, or to unset the pin`
      : `${refused.model} does not take a transparent background: ask again with --model <a gpt-image model that does>`;
  return {
    code: 'not-transparent',
    files,
    message: `${files.join(', ')} ${one ? 'has' : 'have'} no see-through pixel: --transparent was asked, but the image${one ? '' : 's'} delivered ${one ? 'is' : 'are'} opaque.`,
    fix: `${again}; or cut the background out: for pixel art on a flat background, pixelriver sprite clean ${one ? `"${files[0]}"` : '"<each file>"'} --out <new.png> --fit <WxH, the sprite size> trims to the subject and makes that background transparent.`,
  };
}

/** Most reference images one `pixelriver image --ref` call sends (the Images API edits endpoint takes up to 16). */
export const MAX_REFS = 16;
/** Largest reference image (the API's per-image limit). */
const MAX_REF_BYTES = 50 * 1024 * 1024;
const REF_TYPES: Readonly<Record<string, string>> = Object.freeze({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' });

/** The first bytes each reference type must start with (a renamed file is refused). */
const REF_MAGIC: Readonly<Record<string, (b: Buffer) => boolean>> = Object.freeze({
  'image/png': (b) => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/webp': (b) => b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP',
});

/**
 * A reference image for `--ref`: a PNG, JPEG or WebP file of at most 50 MB inside the project, by real path (the
 * broker's file rule: never outside the project, never the PixelRiver home, never through a link out of it), whose bytes
 * are that type. A picture from elsewhere is copied into the project first. Its path is recorded relative to the project.
 */
function readReference(root: string, ref: string, { home, env }: { home: string; env: Record<string, string | undefined> }, flag = '--ref'): Reference {
  const abs = path.resolve(root, ref);
  const type = REF_TYPES[path.extname(abs).toLowerCase()];
  if (!type) throw new CliError(`${flag} ${path.basename(abs)}: a reference image is a PNG, JPEG or WebP file`, 2);
  let real;
  try {
    // the lexical checks (UNC, outside the project) run before any filesystem call
    real = pathGuard({ projectRoot: root, home, env }).read(abs);
  } catch (err) {
    if (field(field(field(err, 'details'), 'error'), 'code') === 'file-unreadable') throw new CliError(`${flag} ${toPosix(ref)}: no such file`, 2);
    throw new CliError(`${flag} ${toPosix(ref)} is not a file inside the project, so it is not sent: copy the picture into the project first (for example .pixelriver/refs/)`, 2, {
      error: { code: 'path-not-allowed', fix: 'copy the reference image into the project, then pass that path' },
    });
  }
  const st = statSync(real);
  if (!st.isFile()) throw new CliError(`${flag} ${toPosix(ref)} is not a file`, 2);
  if (st.size > MAX_REF_BYTES) throw new CliError(`${flag} ${path.basename(abs)} is larger than 50 MB`, 2);
  const bytes = readFileSync(real);
  if (!REF_MAGIC[type](bytes)) throw new CliError(`${flag} ${path.basename(abs)} is not a ${type.slice(6).toUpperCase()} image (its bytes say otherwise)`, 2);
  return { shown: toPosix(path.relative(root, abs)), name: path.basename(abs), type, bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
}

/** out for n=1; out-1.png, out-2.png… for n>1. */
export function plannedFiles(outAbs: string, n: number, defaultExt = '.png') {
  const ext = path.extname(outAbs) || defaultExt;
  const base = path.extname(outAbs) ? outAbs.slice(0, -ext.length) : outAbs;
  if (n === 1) return [base + ext];
  return Array.from({ length: n }, (_, i) => `${base}-${i + 1}${ext}`);
}

const given = (v: unknown) => v !== undefined && v !== null && v !== '' && v !== false;

/**
 * The Images API options of one call, checked before anything is sent: `flags` names each one in use (they need
 * OpenAI), `api` goes into the request, `summary` into the provenance. Levels and counts are passed as given (the
 * API checks them against the model: GIF frame_count 2-16 and frame_duration_ms 20-2000 on gpt-image-2.6).
 */
export function checkApiOptions({ fmt, quality, complexity, frames, frameMs, markup, svgModel, n = 1, transparent = false, refs = [] }: { fmt: string; quality?: unknown; complexity?: unknown; frames?: unknown; frameMs?: unknown; markup?: unknown; svgModel?: unknown; n?: number; transparent?: boolean; refs?: readonly unknown[] }): { flags: string[]; api: ImageApiOptions; summary: Record<string, unknown> } {
  const flags: string[] = [];
  const api: ImageApiOptions & Record<string, unknown> = { format: fmt };
  if (fmt !== 'png') flags.push(`a .${fmt === 'jpeg' ? 'jpg' : fmt} --out`);
  const level = (v: unknown, name: string) => {
    if (!given(v)) return undefined;
    const s = String(v).trim().toLowerCase();
    if (!LEVEL_RE.test(s)) throw new CliError(`--${name} is a level such as low, medium or high`, 2);
    flags.push(`--${name}`);
    return s;
  };
  const whole = (v: unknown, name: string, min: number) => {
    if (!given(v)) return undefined;
    const x = Number(v);
    if (!Number.isInteger(x) || x < min) throw new CliError(`--${name} must be a whole number of at least ${min}`, 2);
    flags.push(`--${name}`);
    return x;
  };
  const q = level(quality, 'quality');
  const c = level(complexity, 'complexity');
  const fr = whole(frames, 'frames', 2);
  const ms = whole(frameMs, 'frame-ms', 20);
  if ((fr !== undefined || ms !== undefined) && fmt !== 'gif') throw new CliError('--frames and --frame-ms are for an animated GIF: name the --out file .gif', 2);
  if (fmt === 'svg' && n !== 1) throw new CliError('an SVG is made one at a time: leave out --n', 2);
  if (fmt === 'svg' && refs.length) throw new CliError('an SVG comes from a prompt only (the edits endpoint does not write SVG): leave out --ref', 2);
  if (transparent && fmt === 'jpeg') throw new CliError('a JPEG has no transparency: name the --out file .png or .webp', 2);
  if (given(svgModel)) {
    if (fmt !== 'svg') throw new CliError('--svg-model goes with a .svg --out', 2);
    api.svgModel = String(svgModel).trim();
    flags.push('--svg-model');
  }
  if (given(markup)) {
    if (!refs.length) throw new CliError('--markup marks up the first --ref image: pass the image to edit as --ref', 2);
    if (fmt === 'svg') throw new CliError('--markup is an edit, and an edit does not write SVG', 2);
    flags.push('--markup');
  }
  const summary: Record<string, unknown> = {};
  for (const [k, v] of [['quality', q], ['complexity', c], ['frames', fr], ['frameMs', ms]] satisfies [string, string | number | undefined][]) {
    if (v !== undefined) {
      api[k] = v;
      summary[k] = v;
    }
  }
  return { flags, api, summary };
}

/** Width, height and whether a PNG (checked by its signature already) can hold transparency. */
function pngInfo(bytes: Buffer, flag: string) {
  // signature (8) + IHDR length and type (8) + the IHDR fields up to the colour type (10)
  if (bytes.length < 26 || bytes.toString('latin1', 12, 16) !== 'IHDR') throw new CliError(`${flag} is not a complete PNG (no IHDR header)`, 2);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), alpha: bytes[25] === 4 || bytes[25] === 6 || hasChunk(bytes, 'tRNS') };
}

/** Whether a PNG holds a chunk of this type (walking the chunks, so bytes inside compressed data never count). */
function hasChunk(bytes: Buffer, type: string) {
  for (let p = 8; p + 8 <= bytes.length;) {
    const len = bytes.readUInt32BE(p);
    const t = bytes.toString('latin1', p + 4, p + 8);
    if (t === type) return true;
    if (t === 'IDAT' || t === 'IEND') return false; // tRNS comes before the image data
    p += 12 + len;
  }
  return false;
}

/**
 * The --markup layer: a PNG inside the project (the --ref file rules) that can hold transparency and, when the first
 * --ref is a PNG, has its size (the API also checks it against a JPEG or WebP first image).
 */
function readMarkup(root: string, markup: string, first: Reference | undefined, where: { home: string; env: Record<string, string | undefined> }) {
  const m = readReference(root, markup, where, '--markup');
  if (m.type !== 'image/png') throw new CliError(`--markup ${m.name}: the markup layer is a PNG, transparent except for the marks`, 2);
  const info = pngInfo(m.bytes, `--markup ${m.name}`);
  if (!info.alpha) throw new CliError(`--markup ${m.name} has no transparency: draw the marks on a transparent PNG the size of the image (never flatten them onto the image)`, 2);
  if (first?.type === 'image/png') {
    const f = pngInfo(first.bytes, `--ref ${first.shown}`);
    if (f.width !== info.width || f.height !== info.height) throw new CliError(`--markup ${m.name} is ${info.width}x${info.height} but ${first.shown} is ${f.width}x${f.height}: the markup layer is the size of the first --ref`, 2);
  }
  return m;
}

/** Alpha at or above this, on an image capped below 255, is opaque. */
const ALPHA_CAP_FLOOR = 250;
export const ALPHA_RAISED = `raised: almost no pixel was fully opaque (the model capped alpha below 255), so alpha ${ALPHA_CAP_FLOOR} and over became 255 and the rest was scaled by 255/${ALPHA_CAP_FLOOR}`;

/**
 * OpenAI's transparent PNGs barely reach alpha 255: the subject's opaque pixels come back at 250-254 (gpt-image-2.5 and
 * 2.6, and Codex's image tool, seen 2026-11-08), so a sprite is faintly see-through and fails `pixelriver sprite check`.
 * When under 5% of a PNG's visible pixels are at alpha 255 and at least half are at 250 or more, alpha is raised: 250 and over become 255,
 * the rest scale by 255/250 (soft edges keep their shape). Returns ALPHA_RAISED when the file was rewritten, else null.
 */
export function solidifyAlpha(file: string) {
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch {
    return null;
  }
  const raised = raisedAlpha(bytes);
  if (!raised) return null;
  writeFileSync(file, raised);
  return ALPHA_RAISED;
}

/** A PNG's bytes with its capped alpha raised by solidifyAlpha's rule, or null when they are kept as they are. */
function raisedAlpha(bytes: Buffer): Buffer | null {
  let frame;
  try {
    frame = decodePng(bytes);
  } catch {
    return null;
  }
  const d = frame.data;
  let visible = 0;
  let high = 0;
  let full = 0;
  for (let i = 3; i < d.length; i += 4) {
    const a = d[i];
    if (a === 255) full++;
    if (a) {
      visible++;
      if (a >= ALPHA_CAP_FLOOR) high++;
    }
  }
  // a real opaque image has many alpha-255 pixels; the capped ones have none or a stray few (Codex: 665 of 321,000)
  if (!visible || full * 20 >= visible || high * 2 < visible) return null;
  for (let i = 3; i < d.length; i += 4) {
    const a = d[i];
    if (a) d[i] = a >= ALPHA_CAP_FLOOR ? 255 : Math.round((a * 255) / ALPHA_CAP_FLOOR);
  }
  return encodePng(frame);
}

/**
 * Write an image's bytes, with capped alpha raised first when `solidify` (solidifyAlpha's rule); returns the bytes
 * written and whether alpha was raised.
 */
function writeImage(file: string, bytes: Buffer, solidify: boolean): { bytes: Buffer; raised: boolean } {
  const raised = solidify ? raisedAlpha(bytes) : null;
  const out = raised ?? bytes;
  writeFileSync(file, out);
  return { bytes: out, raised: raised !== null };
}

/**
 * The path as recorded in the sidecar: relative to the project (forward slashes) when the file is inside it,
 * else the absolute path.
 * @param [api] path implementation (tests pass `path.win32`)
 */
export function displayPath(root: string, file: string, api: typeof path.posix = path) {
  const rel = api.relative(root, file);
  return isInsideRel(rel, api) ? rel.split(api.sep).join('/') : toPosix(file);
}

function writeSidecar(root: string, outAbs: string, record: unknown) {
  const local = path.join(root, '.pixelriver');
  const dir = path.join(local, 'images-meta');
  mkdirSync(dir, { recursive: true });
  const ignore = path.join(local, '.gitignore');
  if (!existsSync(ignore)) writeFileSync(ignore, '*\n');
  const name = path.parse(outAbs).name || 'image';
  let file = path.join(dir, `${name}.json`);
  for (let i = 2; existsSync(file); i++) file = path.join(dir, `${name}-${i}.json`);
  writeFileSync(file, JSON.stringify(record, null, 2) + '\n');
  return file;
}

// --- the key ---------------------------------------------------------------------------------------

/**
 * Resolve the OpenAI key through the vault (`pixelriver capabilities` uses this too, so both agree on what is usable): the credential pixelriver/project.json names for `openai` (else `openai`),
 * recorded in the key store, or, with nothing recorded, the OPENAI_API_KEY env var (the card's implicit
 * credential). `expectProvider: 'openai'` is required: the key is about to go to OpenAI, and a cloned project's
 * project.json must not be able to route another provider's key there (or this one elsewhere).
 */
export async function resolveOpenAIKey({ root, home, env, cards, backends }: { root: string; home: string; env: Env; cards?: Cards; backends?: Backends }) {
  const name = credentialForProvider(root, 'openai');
  const loaded = cards ?? loadCards({ home, projectRoot: existsSync(path.join(root, PROJECT_FILE)) ? root : null });
  const be = backends ?? { os: osBackend({ env, home }), env: envBackend({ env }), command: commandBackend({ env }) };
  const res = await resolveCredentialWithReason({ name, cards: loaded, home, env, backends: be, expectProvider: 'openai' });
  const cred = res.resolved;
  const raw = cred ? (typeof cred.values.key === 'string' ? cred.values.key : Object.values(cred.values).find((v) => typeof v === 'string')) : '';
  const key = String(raw ?? '').trim();
  const relay = { home, env, projectRoot: root }; // what the user's absolute keys add command is built from
  if (cred && key) return { cred, key, cards: loaded, name, res, recorded: !cred.implicit, relay };
  const recorded = Object.hasOwn(readCredentials(home), name);
  return { cred: null, key: '', cards: loaded, name, res: cred ? { resolved: null, reason: 'value-missing' } : res, recorded, relay };
}

type OpenAIVault = Awaited<ReturnType<typeof resolveOpenAIKey>>;
/** A vault that holds a usable key. */
type UsableVault = Extract<OpenAIVault, { cred: ResolvedCredential }>;

/** One line on why a recorded OpenAI credential could not be used. */
function keyProblem(vault: OpenAIVault) {
  const f = credentialFailure(openaiCard(vault), vault.name, vault.res, vault.recorded, vault.relay);
  return f.message;
}

const openaiCard = (vault: OpenAIVault) => vault.cards?.providers?.get?.('openai') ?? { id: 'openai', name: 'OpenAI', layer: 'seed' as const, file: '', capabilities: [], auth: { fields: [{ name: 'key', env: 'OPENAI_API_KEY' }] } };

/** The message and fix of a credential failure, in one text (the fix is always the user's absolute keys add openai command or its variant). */
function failureText(vault: OpenAIVault) {
  const f = credentialFailure(openaiCard(vault), vault.name, vault.res, vault.recorded, vault.relay);
  const fix = f.details?.error?.fix;
  return { code: f.details?.error?.code ?? 'not-connected', text: `${f.message}${fix ? `. Fix: ${fix}` : ''}` };
}

function keyUnavailable(vault: OpenAIVault) {
  const { code, text } = failureText(vault);
  const message = `pixelriver image has no usable OpenAI key: ${text}. See "pixelriver capabilities".`;
  return new CliError(message, 1, { error: { code, message } });
}

/**
 * Neither provider can be used. `codexWhy`: why a Codex that was found cannot be used (its Windows sandbox is off);
 * without it, Codex is not installed.
 */
function noProviderError(vault: OpenAIVault, codexWhy: string | null = null) {
  const { code, text } = failureText(vault);
  const codex = codexWhy ? `found, but ${codexWhy}` : `the Codex CLI is not on PATH; ${CODEX_ASK}`;
  const message = `No image provider available. OpenAI: ${text}. Codex: ${codex}. Until then, make the art in code (the default path). See "pixelriver capabilities".`;
  return new CliError(message, 1, { error: { code, message } });
}

/** No usable OpenAI key under a "stop" policy (`key`: the setting that decided): refused, never a silent switch to Codex. */
function noFallbackError(vault: OpenAIVault, key = 'services.onOutOfCredits') {
  const { code, text } = failureText(vault);
  const message = `pixelriver image has no usable OpenAI key: ${text}. Codex was not used: pixelriver/project.json ${key} is "stop", so pixelriver image never switches providers by itself (only the user chooses Codex: --provider codex or services.imageProvider=codex). See "pixelriver capabilities".`;
  return new CliError(message, 1, { error: { code, message } });
}

/** Whether the owner's words let a picture be paid here, with their OpenAI key or (`codex`) the API key Codex is signed in with: the one rule (services/paid-words.mts). */
export const paidPicture = (root: string, account: Account = {}, { codex = false, aspect }: { codex?: boolean; aspect?: string | null | undefined } = {}): PaidWords =>
  paidWordsFor(root, codex ? CODEX : 'openai', account, { kind: 'image-gen', aspect });

/**
 * What makes a picture here, by what is usable: the one rule `pixelriver image`, `pixelriver capabilities` and a recipe
 * run's spend door follow. `usable.codexKey`: Codex is signed in with an API key, so it is paid too. `provider` is the
 * call's own --provider; `needsKey` a call only the OpenAI API can make (a reference image, an Images API option);
 * `aspect` the aspect it is for. `ask`: a key and Codex are both usable and the owner has not chosen
 * (image-provider-unset). `unpaid`: what can make it may not be paid (paid-picture-unapproved). null: the
 * provider that would make it cannot be used. In an attended build with no words on record, --provider openai and a
 * machine where only the key works go on: the agent asked in chat.
 */
export function pictureMaker(root: string, usable: { openai: boolean; codex: boolean; codexKey?: boolean }, account: Account, { provider, needsKey = false, aspect }: { provider?: string | undefined; needsKey?: boolean; aspect?: string | null | undefined } = {}): 'openai' | 'codex' | 'ask' | 'unpaid' | null {
  const chosen = provider ?? chosenImageProvider(root, account);
  const codex = !usable.codex || needsKey ? null : usable.codexKey && paidPicture(root, account, { codex: true, aspect }).words === 'no' ? 'unpaid' : 'codex';
  if (chosen === 'codex') return codex;
  if (!usable.openai) return chosen === undefined && outOfCreditsPolicy(root, 'openai') !== 'stop' ? codex : null;
  const { words } = paidPicture(root, account, { aspect });
  if (words === 'yes') return 'openai';
  // a folder with no game has nowhere to keep an answer: nothing waits for one there
  if (words === 'ask') return usable.codex && chosen === undefined && existsSync(path.join(root, PROJECT_FILE)) ? 'ask' : 'openai';
  return provider === undefined && codex === 'codex' ? 'codex' : 'unpaid';
}

/**
 * pictureMaker for a generation that names no provider in a game that names none, looked up as the call would: a
 * recipe run's spend door asks it before the run. `account`: the user chose Codex for every game, which stands as if the
 * game named it. `codex-unpaid`: Codex, though a key is usable, since the key may not pay: a step only the key can make
 * is refused. null: neither can be told. `codexKey`: codexBillsKey's answer. Sends nothing; reads the key store as
 * `pixelriver capabilities` does.
 */
export async function unnamedImageProvider({ root, home, env, codexKey, aspect }: { root: string; home: string; env: Env; codexKey: boolean; aspect?: string | null }): Promise<'openai' | 'codex' | 'account' | 'ask' | 'codex-unpaid' | 'unpaid' | null> {
  try {
    if (accountImageProvider({ env, home }) === 'codex') return 'account';
    const openai = (await resolveOpenAIKey({ root, home, env })).cred !== null;
    const maker = pictureMaker(root, { openai, codex: codexStatus({ env, cwd: root }).usable, codexKey }, { env, home }, { aspect });
    return maker === 'codex' && openai ? 'codex-unpaid' : maker;
  } catch {
    return null;
  }
}

/** Whether pixelriver image could use Codex here (found, and on Windows with its sandbox on); a bad CODEX_BIN is not. */
function codexUsable({ env, which, cwd }: { env: Env; which: (name: string) => string | null; cwd: string }): boolean {
  try {
    return Boolean(resolveCodex({ env, which, cwd })) && codexSandboxReady(env);
  } catch {
    return false;
  }
}

/** The assignments that record the owner's yes to a paid picture, by what stands in its way (paid-words.mts recordYes). `codexKey`: Codex would make it and bill its API key. */
export const pictureYes = (said: PaidWords, codexKey = false): string =>
  recordYes(said, codexKey ? { id: CODEX, name: 'Codex on its API key', unit: 'usd', pick: 'codex' } : { id: 'openai', name: 'OpenAI', unit: 'usd', pick: 'openai' });

/**
 * The refusal of a picture that may not be paid (pictureMaker `unpaid`): nothing was sent. `without`: what the call can
 * leave out so that Codex, usable here on their plan, makes it. `codexKey`: Codex would make it and bill its API key.
 */
export function paidPictureError(root: string, account: Account, { without = null, codexKey = false, aspect }: { without?: string | null; codexKey?: boolean; aspect?: string | null | undefined } = {}): CliError {
  const said = paidPicture(root, account, { codex: codexKey, aspect });
  const message = codexKey
    ? `nothing was sent: Codex is signed in with an API key, so this picture would be billed to a key of the owner's, and ${unpaidWhy(said, 'picture')}`
    : `nothing was sent: this picture would be paid with the owner's OpenAI key, and ${unpaidWhy(said, 'picture')}`;
  const free = codexKey ? 'ask them to run codex login and choose ChatGPT (Codex then makes pictures on their plan), or '
    : without ? `leave out ${without} (Codex then makes it on their ChatGPT plan), or ` : '';
  return new CliError(message, 1, {
    error: {
      code: 'paid-picture-unapproved',
      message,
      fix: `${whenSaid(said, codexKey ? 'Codex on its API key by name' : 'OpenAI with a sum, or OpenAI or one of its image models by name for the pictures')} record it and run the same command again: pixelriver project set with ${pictureYes(said, codexKey)}. Never record words they did not say. Else ${free}make it in code`,
    },
  });
}

/** The refusal of a picture whose provider is the user's to choose (pictureMaker `ask`): nothing was sent. `codexKey`: Codex bills an API key too. */
export function imageChoiceError(codexKey = false): CliError {
  const message = `an OpenAI key (paid per picture) and Codex (${codexKey ? 'signed in with an API key, which pays per picture too' : 'on the user\'s ChatGPT plan, nothing spent here'}) can both make this picture, and this game has not said which to use, so nothing was sent`;
  return new CliError(message, 1, {
    error: {
      code: 'image-provider-unset',
      message,
      fix: `if the user's request already names one of them, or an OpenAI image model, that is their choice: record it and go on without asking. Else ask the user once which makes this game's pictures, never pick for them: the OpenAI key (each picture is paid; reference images, GIF, SVG and the other Images API options) or Codex (${codexKey ? 'billed to its API key until they run codex login and choose ChatGPT' : 'no charge here'}; PNG only, no reference images). Record the answer: pixelriver project set services.imageProvider=openai (or codex). To answer once for every game, the user picks either one under OpenAI in Studio > Settings (pixelriver home) instead. Then run the same command again`,
    },
  });
}

/**
 * The project's image provider, `services.imageProvider` in pixelriver/project.json (openai or codex), or undefined. An
 * unreadable project.json gives undefined here (resolving the OpenAI credential reports it); a value pixelriver image does
 * not support throws `project-invalid`.
 */
export function projectImageProvider(root: string) {
  if (!existsSync(path.join(root, PROJECT_FILE))) return undefined;
  let services;
  try {
    services = readProject(root)?.services;
  } catch {
    return undefined;
  }
  const value = isRecord(services) ? services.imageProvider : undefined;
  if (value === undefined || value === null) return undefined;
  if (!PROVIDERS.includes(value)) {
    throw new CliError(`services.imageProvider in pixelriver/project.json is ${JSON.stringify(value)}; pixelriver image supports: ${PROVIDERS.join(', ')}`, 1, {
      error: { code: 'project-invalid', fix: 'run `pixelriver project set services.imageProvider=openai` (or codex), or remove it' },
    });
  }
  return value as string;
}

/** The game's own choice (projectImageProvider) as it stands: their OpenAI key gives way where their words do not let it pay. */
export function gameImageProvider(root: string, account: Account) {
  const game = projectImageProvider(root);
  return game === 'openai' && paidPicture(root, account).words === 'no' ? undefined : game;
}

/**
 * What makes this game's pictures when a call names nothing: the game's own choice, else the user's for every game (their
 * key, named by either, gives way where their words do not let it pay, as in a game they said is free only).
 */
export function chosenImageProvider(root: string, account: Account) {
  const game = gameImageProvider(root, account);
  if (game !== undefined) return game;
  const everywhere = accountImageProvider(account);
  return everywhere === 'openai' && paidPicture(root, account).words === 'no' ? undefined : everywhere;
}

/** Every secret this call can hold: the resolved credential's values and the env key (codex never gets it, but its output is redacted all the same). */
function redactionSecrets(cred: ResolvedCredential | null | undefined, env: Env) {
  const out: { name: string; value: string }[] = [];
  const add = (name: string, value: unknown) => {
    if (typeof value !== 'string' || !value) return;
    for (const v of new Set([value, value.trim()])) if (v) out.push({ name, value: v });
  };
  if (cred) {
    const fields = Object.entries(cred.values);
    for (const [field, value] of fields) add(fields.length === 1 ? 'openai' : `openai.${field}`, value);
  }
  add('OPENAI_API_KEY', env.OPENAI_API_KEY);
  return out;
}

/**
 * The API base URL. A vault key goes only to OpenAI's API host over https: OPENAI_BASE_URL is honored for it
 * only when it names that host, because an agent controls its environment and the vault exists so that it
 * never holds the key. A key already in the environment (implicit credential) keeps the old behavior.
 */
function openaiBase(env: Env, cred: { implicit?: boolean }) {
  const raw = String(env.OPENAI_BASE_URL ?? '').trim();
  if (!raw) return OPENAI_BASE;
  const base = raw.replace(/\/+$/, '');
  if (cred.implicit) return base;
  let url = null;
  try {
    url = new URL(base);
  } catch {
    url = null;
  }
  if (!url || url.protocol !== 'https:' || !hostAllowed(url, OPENAI_API_HOSTS)) {
    throw new CliError(
      `OPENAI_BASE_URL points somewhere other than ${OPENAI_API_HOSTS.join(', ')}, so the stored OpenAI key is not sent there. Unset OPENAI_BASE_URL (or use OPENAI_API_KEY instead of a stored key).`,
      1,
      { error: { code: 'host-not-allowed', message: 'OPENAI_BASE_URL is not an OpenAI API host' } },
    );
  }
  return base;
}

// --- model discovery -------------------------------------------------------------------------------

const created = (m: ModelEntry | null | undefined) => (isFiniteNumber(m?.created) ? m.created : 0);

/** Is `a` a better pick than `b`: newer `created`, then the shorter id (the alias over a dated snapshot), then the smaller id. */
function better(a: ModelEntry, b: ModelEntry) {
  if (created(a) !== created(b)) return created(a) > created(b);
  if (a.id.length !== b.id.length) return a.id.length < b.id.length;
  return a.id < b.id;
}

/** A fast variant (cheaper, lower quality): the default pick avoids these. */
const isFastModel = (id: string) => id.includes('-flare') || id.includes('-mini');

/**
 * The image model to use from a model list: ids matching /^gpt-image/ (not `chatgpt-image-*`). Without `fast`
 * the default is never a fast variant (ids containing `-flare` or `-mini` are left out) unless nothing else is
 * listed; among the rest, the newest by `created`, ties to the shorter id. With `fast`, the fast variants come
 * first (newest of those), and with none of them it is the overall newest. `null` when the list holds no
 * gpt-image model.
 */
export function pickImageModel(models: Array<{ id: string; created?: number }>, { fast = false }: { fast?: boolean } = {}): string | null {
  const usable = (Array.isArray(models) ? models : []).filter((m) => typeof m?.id === 'string' && IMAGE_MODEL_RE.test(m.id));
  const newest = (list: ModelEntry[]) => list.reduce<ModelEntry | null>((best, m) => (best === null || better(m, best) ? m : best), null)?.id ?? null;
  const quick = usable.filter((m) => isFastModel(m.id));
  if (fast) return quick.length > 0 ? newest(quick) : newest(usable);
  const regular = usable.filter((m) => !isFastModel(m.id));
  return newest(regular.length > 0 ? regular : usable);
}

/** A general GPT text model id (gpt-6.1-terra, gpt-5.5): the kind that can write an SVG. */
const SVG_AUTHOR_RE = /^gpt-\d+(?:\.\d+)?(?:-[a-z]+)?$/;
/** Specialised, small or premium variants are never the default SVG author. */
const SVG_AUTHOR_AVOID = /-(?:mini|nano|pro|audio|realtime|transcribe|tts|search|image|codex|chat|preview|instruct|oss)$/;

/**
 * The model that writes an SVG by default: the newest general GPT text model in a model list (`gpt-<n>[.<m>][-<name>]`,
 * not a dated snapshot or a mini, nano, pro, audio, realtime, search, codex or chat variant); ties to the shorter id.
 */
export function pickSvgAuthor(models: Array<{ id: string; created?: number }>): string | null {
  const usable = (Array.isArray(models) ? models : []).filter((m) => typeof m?.id === 'string' && SVG_AUTHOR_RE.test(m.id) && !SVG_AUTHOR_AVOID.test(m.id));
  return usable.reduce<ModelEntry | null>((best, m) => (best === null || better(m, best) ? m : best), null)?.id ?? null;
}

/**
 * GET {base}/models once: the gpt-image-* models and the general GPT text models (SVG authors), each as `{ id, created }`.
 * Throws when the call fails; either list may be empty.
 */
export async function discoverModelLists({ base, key, fetchImpl, timeoutMs = DISCOVERY_TIMEOUT_MS }: { base: string; key: string; fetchImpl: FetchLike; timeoutMs?: number }): Promise<{ image: Array<{ id: string; created: number }>; text: Array<{ id: string; created: number }> }> {
  let res;
  try {
    res = await fetchImpl(`${base}/models`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new Error(`could not reach GET /v1/models: ${errorMessage(err) ?? err}`);
  }
  let raw;
  try {
    raw = await res.text();
  } catch (err) {
    throw new Error(`could not read the GET /v1/models response (status ${res.status}): ${errorMessage(err) ?? err}`);
  }
  let json = null;
  try {
    json = JSON.parse(raw);
  } catch {
    json = null;
  }
  if (!res.ok) throw new Error(`GET /v1/models answered ${res.status}${typeof json?.error?.message === 'string' ? `: ${json.error.message}` : ''}`);
  const byId = new Map();
  const textById = new Map();
  for (const m of Array.isArray(json?.data) ? json.data : []) {
    if (typeof m?.id !== 'string') continue;
    const into = IMAGE_MODEL_RE.test(m.id) ? byId : SVG_AUTHOR_RE.test(m.id) && !SVG_AUTHOR_AVOID.test(m.id) ? textById : null;
    if (!into) continue;
    const entry = { id: m.id, created: Number.isFinite(m.created) ? m.created : 0 };
    const prior = into.get(m.id);
    if (!prior || entry.created > prior.created) into.set(m.id, entry);
  }
  return { image: [...byId.values()], text: [...textById.values()] };
}

/** The cached model list for this key and base URL, or null (missing, for another key, or older than the TTL). */
function readModelCache(root: string, { base, fp, nowMs }: { base: string; fp: string; nowMs: number }) {
  const entry = readState(root).modelCache?.openai;
  if (!isRecord(entry) || entry.base !== base || entry.keyFingerprint !== fp || !Array.isArray(entry.image)) return null;
  // fetchedAt: writeModelCache's ISO time, not checked here (Date.parse reads any other value as text; NaN fails below)
  const at = Date.parse(entry.fetchedAt as string);
  if (!Number.isFinite(at) || nowMs - at >= MODEL_CACHE_TTL_MS || at - nowMs > 60_000) return null;
  const models = entry.image.filter((m) => typeof m?.id === 'string' && Number.isFinite(m.created));
  return models.length > 0 ? models : null;
}

/**
 * The models a call would use according to the cache only (no network, no writes): `{ model, fastModel }`, or
 * null when nothing usable is cached for this key and base URL.
 *   `vault` is what resolveOpenAIKey returned.
 */
export function cachedImageModels({ root, env = process.env, vault, now = new Date() }: { root: string; env?: Record<string, string | undefined>; vault: OpenAIVault | null; now?: Date }): { model: string; fastModel: string } | null {
  try {
    if (!vault?.cred || !vault.key) return null;
    const models = readModelCache(root, { base: openaiBase(env, vault.cred), fp: fingerprint(vault.key), nowMs: now.getTime() });
    const model = models ? pickImageModel(models) : null;
    return model ? { model, fastModel: pickImageModel(models!, { fast: true }) ?? model } : null; // a model came from models
  } catch {
    return null;
  }
}

/** Other state keys, and other providers' caches, are kept (updateState only changes what the callback changes). */
function updateModelCache(root: string, change: (cache: Record<string, unknown>) => void) {
  try {
    updateState(root, (state) => {
      const cache = isRecord(state.modelCache) ? { ...state.modelCache } : {};
      change(cache);
      state.modelCache = cache;
    });
  } catch {
    // a cache that cannot be written only costs one more GET /v1/models
  }
}

const writeModelCache = (root: string, { base, fp, models, text, now }: { base: string; fp: string; models: ModelEntry[]; text?: ModelEntry[]; now: Date }) =>
  updateModelCache(root, (cache) => {
    cache.openai = { fetchedAt: isoDateTime(now), base, keyFingerprint: fp, image: models, ...(Array.isArray(text) ? { text } : {}) };
  });

/** The cached SVG-author candidates for this key and base URL (same rules as readModelCache; [] when the list had none), or null. */
function readTextCache(root: string, { base, fp, nowMs }: { base: string; fp: string; nowMs: number }) {
  if (!readModelCache(root, { base, fp, nowMs })) return null;
  const entry = readState(root).modelCache?.openai;
  const models = Array.isArray(entry?.text) ? entry.text.filter((m: unknown) => typeof field(m, 'id') === 'string' && Number.isFinite(field(m, 'created'))) : [];
  return Array.isArray(entry?.text) ? models : null;
}

/**
 * The model that writes an SVG (`svg.model`): PIXELRIVER_SVG_MODEL, then --svg-model, then pickSvgAuthor over the
 * cached or freshly listed models; null when none is known (the request then goes without svg.model, which a project
 * without SVG model selection needs anyway).
 */
async function chooseSvgAuthor({ env, flagModel, key, base, fetchImpl, root, now, redact, notes }: { env: Env; flagModel?: string; key: string; base: string; fetchImpl: FetchLike; root: string; now: Date; redact: Redact; notes: string[] }): Promise<{ id: string; source: string } | null> {
  const pinned = String(env.PIXELRIVER_SVG_MODEL ?? '').trim();
  if (pinned) return { id: pinned, source: 'env' };
  const flag = String(flagModel ?? '').trim();
  if (flag) return { id: flag, source: 'flag' };
  const fp = fingerprint(key);
  const cached = readTextCache(root, { base, fp, nowMs: now.getTime() });
  // a fresh cache that lists no author is an answer too: no second GET /v1/models for every SVG
  if (cached) {
    const cachedId = pickSvgAuthor(cached);
    return cachedId ? { id: cachedId, source: 'cache' } : null;
  }
  try {
    const lists = await discoverModelLists({ base, key, fetchImpl });
    if (lists.image.length) writeModelCache(root, { base, fp, models: lists.image, text: lists.text, now });
    const id = pickSvgAuthor(lists.text);
    return id ? { id, source: 'discovery' } : null;
  } catch (err) {
    notes.push(`finding a model to write the SVG failed (${redact(errorMessage(err) ?? err)}); the request goes without svg.model.`);
    return null;
  }
}

const clearModelCache = (root: string) =>
  updateModelCache(root, (cache) => {
    delete cache.openai;
  });

/**
 * Which model to ask for, and where that choice came from. PIXELRIVER_IMAGE_MODEL (the operator's pin, as an unattended
 * run (CI, automation) sets it) wins over --model, which wins over discovery; DEFAULT_MODEL/FAST_MODEL only when
 * discovery fails.
 */
async function chooseModel({ env, flagModel, fast, key, base, fetchImpl, root, now, redact, notes }: { env: Env; flagModel?: string; fast: boolean; key: string; base: string; fetchImpl: FetchLike; root: string; now: Date; redact: Redact; notes: string[] }): Promise<{ id: string; source: 'env' | 'flag' | 'cache' | 'discovery' | 'last-resort' }> {
  const pinned = String(env.PIXELRIVER_IMAGE_MODEL ?? '').trim();
  if (pinned) return { id: pinned, source: 'env' };
  const flag = String(flagModel ?? '').trim();
  if (flag) return { id: flag, source: 'flag' };
  const fp = fingerprint(key);
  const cached = readModelCache(root, { base, fp, nowMs: now.getTime() });
  const cachedId = cached ? pickImageModel(cached, { fast }) : null; // a hand-edited cache with no gpt-image id is ignored
  if (cachedId) return { id: cachedId, source: 'cache' };
  try {
    const lists = await discoverModelLists({ base, key, fetchImpl });
    if (lists.image.length === 0) throw new Error('GET /v1/models lists no gpt-image-* model for this key');
    writeModelCache(root, { base, fp, models: lists.image, text: lists.text, now });
    // lists.image is non-empty (the throw above) and holds only gpt-image ids (discoverModelLists, image.mts:714), so a model is picked
    return { id: pickImageModel(lists.image, { fast })!, source: 'discovery' };
  } catch (err) {
    const fallback = fast ? FAST_MODEL : DEFAULT_MODEL;
    notes.push(`model discovery failed (${redact(errorMessage(err) ?? err)}); using the last-resort model ${fallback}.`);
    return { id: fallback, source: 'last-resort' };
  }
}

// --- OpenAI -------------------------------------------------------------------------------------

/**
 * The estimated USD cost of a successful image call, priced the way `pixelriver http` prices it (services/pricing.mts): with
 * the Images API's usage, output tokens at the note's output rate (text output tokens at the image rate when the note
 * has no text output rate: the higher estimate) and input tokens at the note's input rates (image input tokens, the
 * reference images of an edit, at the image input rate; the prompt at the text input rate; tokens with no rate are
 * named in the basis as not counted); else a per-image price in the note times `count`; else null. Never a price from
 * memory.
 * @param opts `model`: the model that ran (scopes the
 *   note's rates when it names models)
 */
export function estimateImageCost({ usage, note, count, model }: { usage?: any; note?: unknown; count: number; model?: string }): { usd: number; basis: string } | null {
  const est = estimateCost({ note: typeof note === 'string' ? note : '', usage, images: count > 0 ? count : undefined, ...(typeof model === 'string' && model ? { model } : {}) });
  return est && typeof est.usd === 'number' ? { usd: est.usd, basis: est.basis } : null;
}

/** A capability's cost note (default openai.image-gen) from the loaded cards, or undefined. */
function costNote(vault: OpenAIVault, capabilityId = 'openai.image-gen') {
  try {
    return findCapability(vault.cards ?? { providers: new Map() }, capabilityId)?.capability?.cost?.note;
  } catch {
    return undefined;
  }
}

/** The SVG author's token counts, for the spend ledger (they are billed at the author model's text rates). */
function svgTokens(svgUsage: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  if (typeof svgUsage.model === 'string') out.svgModel = svgUsage.model;
  for (const [from, to] of [['input_tokens', 'svgInputTokens'], ['output_tokens', 'svgOutputTokens']]) {
    const v = svgUsage[from];
    if (typeof v === 'number' && Number.isFinite(v)) out[to] = v;
  }
  return out;
}

/** The token counts of the Images API's `usage`, as ledger fields. */
function usageTokens(usage: unknown) {
  const out: Record<string, unknown> = {};
  for (const [from, to] of [['input_tokens', 'inputTokens'], ['output_tokens', 'outputTokens'], ['total_tokens', 'totalTokens']]) {
    const v = field(usage, from);
    if (typeof v === 'number' && Number.isFinite(v)) out[to] = v;
  }
  return out;
}

function isModelError(status: number, message: string, code: unknown) {
  if (status === 404 || code === 'model_not_found') return true;
  if (status !== 400 && status !== 403) return false;
  return /model/i.test(message) && /(does not exist|not found|unsupported|not supported|invalid|do not have access|must be verified|not available|unknown)/i.test(message);
}

/** What to do about a model the API refused, by where the model came from. */
function modelHint(source: string | undefined) {
  switch (source) {
    case 'env':
      return 'PIXELRIVER_IMAGE_MODEL pins it: unset it to use the newest gpt-image-* model, or pin another id from GET /v1/models.';
    case 'flag':
      return 'Leave out --model to use the newest gpt-image-* model, or pass another id from GET /v1/models.';
    case 'last-resort':
      return 'Model discovery failed and this built-in last-resort model is not available: pin one with PIXELRIVER_IMAGE_MODEL (or --model) from GET /v1/models, e.g. `pixelriver http openai GET https://api.openai.com/v1/models`.';
    default:
      return 'The cached model list was cleared: run the command again to discover the models this key can use.';
  }
}

async function viaOpenAI({ prompt, files, size, n, transparent, env, model: flagModel, fast, fetchImpl, timeoutMs, vault, root, now, redact, notes, home, policy, policyKey, references = [], markupRef = null, api = { format: 'png' }, sending = () => {}, signal }: {
  prompt: string; files: string[]; size: string; n: number; transparent: boolean; env: Env; model?: string; fast: boolean; fetchImpl: FetchLike; timeoutMs?: number;
  vault: UsableVault; root: string; now: Date; redact: Redact; notes: string[]; home: string; policy: 'stop' | 'fallback'; policyKey: string;
  references?: Reference[]; markupRef?: Reference | null; api?: ImageApiOptions;
  /** Told right before each image request is sent. */
  sending?: (what: string) => void;
  signal?: AbortSignal;
}): Promise<ImageResult> {
  if (typeof fetchImpl !== 'function') throw new CliError('fetch is not available (Node >= 18 required)', 1);
  const key = vault.key;
  const base = openaiBase(env, vault.cred);
  const card = openaiCard(vault);
  // reference images go to the edits endpoint (multipart, one image[] part each); otherwise generations (JSON)
  const edit = references.length > 0;
  const capabilityId = edit ? 'openai.image-edit' : 'openai.image-gen';
  // hold times follow the call: `now` (injectable) plus the real time elapsed since the call began
  const startedAt = Date.now();
  const clock = () => now.getTime() + (Date.now() - startedAt);
  // the no-credits hold `pixelriver http openai` uses too: while it is on nothing is sent (model discovery neither); and
  // the game's openai budget allowance, as for `pixelriver http openai`: once it is used up nothing is sent either. Each
  // picture is counted in dollars where the card's cost note gives a dollar rate per token or per picture
  // (estimateImageCost); without one the budget could not count it, and it is sent with a note that says so
  const counted: SpendUnit[] = [costNote(vault, capabilityId), costNote(vault)].some((note) => noteRates(note).some((r) => r.usd !== undefined && (r.unit === 'tokens' || r.unit === 'image'))) ? ['usd'] : [];
  let uncounted = false;
  const heldNow = () => {
    const hold = noCreditsHold(home, 'openai', vault.name, clock());
    if (hold) throw heldNoCredits(card, vault.name, hold, clock(), policy, { key: policyKey });
    const over = allowanceOver(root, 'openai', { counted });
    if (over?.why === 'unpriced') {
      if (!uncounted) notes.push(allowanceUncounted('openai', over, { capability: capabilityId }));
      uncounted = true;
    } else if (over) throw allowanceFailure('openai', over, { capability: capabilityId, alternative: 'Codex makes pictures on the user\'s ChatGPT plan and spends nothing here: pixelriver image --provider codex' });
  };
  heldNow();
  const picked = await chooseModel({ env, flagModel, fast, key, base, fetchImpl, root, now, redact, notes });
  const m = picked.id;
  const url = `${base}/images/${edit ? 'edits' : 'generations'}`;
  // an SVG is written by a text model from a reference image: svg.model names it (when the project chooses it)
  const svg = api.format === 'svg';
  const author = svg ? await chooseSvgAuthor({ env, flagModel: api.svgModel, key, base, fetchImpl, root, now, redact, notes }) : null;
  let sendAuthor = Boolean(author); // true only while author is set (it only ever turns false): author! below
  let spendWarned = false;
  /** Log the call in the spend ledger; the line's cost fields (usd, estimated, usage) when it was written, else null. */
  const record = (status: number | undefined, count: number, { usage, cost, svgUsage }: { usage?: unknown; cost?: { usd: number; basis: string } | null; svgUsage?: Record<string, unknown> | null } = {}): CostRef | null => {
    const used = { model: m, count, ...usageTokens(usage), ...(svgUsage ? svgTokens(svgUsage) : {}) };
    try {
      appendSpend(root, {
        provider: 'openai',
        capability: capabilityId,
        method: 'POST',
        path: new URL(url).pathname,
        status,
        usage: used,
        ...(cost ? { usd: cost.usd, estimated: true, basis: cost.basis } : {}),
        purpose: SPEND_PURPOSE,
        // what fixes its price beside the path and the model, so a later dry run quotes only a call like it
        call: { size, ...(api.quality ? { quality: api.quality } : {}), asked: n, inputs: references.length + (markupRef ? 1 : 0), ...(api.frames !== undefined ? { frames: api.frames } : {}) },
      }, { redact, now });
      return { ...(cost ? { usd: cost.usd, estimated: true } : {}), usage: used };
    } catch (err) {
      if (!spendWarned) notes.push(`the spend ledger (.pixelriver/spend.jsonl) was not updated: ${redact(errorMessage(err) ?? err)}`);
      spendWarned = true;
      return null;
    }
  };

  let background: 'transparent' | 'auto' | null = transparent ? 'transparent' : 'auto';
  for (;;) {
    const fields: Record<string, unknown> = { model: m, prompt, size, n, output_format: api.format };
    if (background !== null) fields.background = background;
    if (api.quality) fields.quality = api.quality;
    if (api.complexity) fields.complexity = api.complexity;
    if (api.frames !== undefined) fields.frame_count = api.frames;
    if (api.frameMs !== undefined) fields.frame_duration_ms = api.frameMs;
    let body;
    let headers: Record<string, string> = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
    if (edit) {
      body = new FormData();
      for (const [k, v] of Object.entries(fields)) body.append(k, String(v));
      for (const r of references) body.append('image[]', new Blob([r.bytes], { type: r.type }), r.name);
      if (markupRef) body.append('markup', new Blob([markupRef.bytes], { type: 'image/png' }), markupRef.name);
      headers = { Authorization: `Bearer ${key}` }; // fetch sets the multipart boundary itself
    } else {
      if (sendAuthor) fields.svg = { model: author!.id };
      body = JSON.stringify(fields);
    }
    heldNow();
    const sentAt = clock();
    sending(`POST ${new URL(url).pathname}`);
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers,
        body,
        redirect: 'error',
        signal: signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs ?? OPENAI_TIMEOUT_MS), signal]) : AbortSignal.timeout(timeoutMs ?? OPENAI_TIMEOUT_MS),
      });
    } catch (err) {
      record(undefined, 0);
      const text = redact(`Could not reach the OpenAI Images API: ${errorMessage(err) ?? err}`);
      throw new CliError(text, 1, { error: { code: 'openai-unreachable', message: text } });
    }
    let raw;
    try {
      raw = await res.text();
    } catch (err) {
      record(res.status, 0);
      throw new CliError(redact(`Could not read the OpenAI Images API response (status ${res.status}): ${errorMessage(err) ?? err}`), 1);
    }
    let json = null;
    try {
      json = JSON.parse(raw);
    } catch {
      json = null;
    }
    if (res.ok) {
      const items: unknown[] = Array.isArray(json?.data) ? json.data : [];
      // the pictures that came, written before anything else that can throw: they are paid for
      const pictures = items.map((d) => field(d, 'b64_json')).filter((b): b is string => typeof b === 'string').slice(0, files.length);
      const solidify = api.format === 'png' && background === 'transparent';
      const made: Array<{ file: string; bytes: Buffer }> = [];
      let raisedAny = false;
      let short: unknown = null;
      for (const [i, b64] of pictures.entries()) {
        try {
          // the bytes as written (alpha raised where it was capped), which the receipt pins
          const w = writeImage(files[i], Buffer.from(b64, 'base64'), solidify);
          made.push({ file: files[i], bytes: w.bytes });
          raisedAny ||= w.raised;
        } catch (err) {
          short ??= err;
        }
      }
      if (pictures.length < files.length) short = new CliError(`OpenAI Images API returned ${countOf(pictures.length, 'image')} with b64_json (expected ${files.length})`, 1);
      // an edit is billed like a generation: its own cost note, else the image-generation one (the same models)
      const cost = (edit ? estimateImageCost({ usage: json?.usage, note: costNote(vault, 'openai.image-edit'), count: pictures.length, model: m }) : null)
        ?? estimateImageCost({ usage: json?.usage, note: costNote(vault), count: pictures.length, model: m });
      const svgUsage = isRecord(json?.svg_usage) ? json.svg_usage : null;
      const spent = record(res.status, pictures.length, { usage: json?.usage, cost, svgUsage });
      // a paid call sent after a hold began (another process got the refusal meanwhile) that succeeded ends it
      try {
        const began = noCreditsHold(home, 'openai', vault.name, clock());
        if (began && Date.parse(began.at) <= sentAt) clearNoCredits(home, 'openai', vault.name);
      } catch (err) {
        notes.push(`the no-credits hold could not be read or ended: ${redact(errorMessage(err) ?? err)}`);
      }
      if (!made.length) throw short ?? new CliError(`OpenAI Images API returned no image (expected ${files.length})`, 1);
      const alpha = raisedAny ? ALPHA_RAISED : null;
      if (alpha) notes.push(`alpha ${alpha}.`);
      if (svg && made[0].file === files[0]) {
        const head = made[0].bytes.toString('utf8', 0, 512);
        if (!/<svg[\s>]/i.test(head)) notes.push('the SVG answer does not start with an <svg> element: open it and check it before use.');
        if (svgUsage) notes.push(`the SVG was written by ${svgUsage.model ?? author?.id ?? 'a text model'} (${svgUsage.input_tokens ?? '?'} input, ${svgUsage.output_tokens ?? '?'} output tokens): they are billed at that model's text rates and are not in the usd estimate (https://developers.openai.com/api/docs/pricing).`);
      }
      const svgModel = svg ? (typeof svgUsage?.model === 'string' ? svgUsage.model : sendAuthor ? author!.id : undefined) : undefined;
      return { model: m, requestedModel: m, modelSource: picked.source, notes, background: background ?? 'omitted', base, svgModel, alpha, cost: spent, made, short };
    }
    record(res.status, 0);
    const message = redact(json?.error?.message ?? raw.slice(0, 300));
    const code = json?.error?.code ?? null;
    const said = message ? `: ${message.replace(/\s+/g, ' ').trim()}` : '';
    if (isOutOfCredits(res.status, json ?? undefined, raw, { provider: 'openai' })) {
      holdNoCredits(home, 'openai', vault.name, clock(), res.status);
      throw noCreditsFailure(card, vault.name, res.status, said, policy, { key: policyKey });
    }
    if (res.status === 429) {
      const text = `OpenAI Images API error 429 (model ${m}): ${message}`;
      throw new CliError(text, 1, { error: { code: 'rate-limited', status: 429, message: text, fix: 'wait, then retry' } });
    }
    if (background === 'transparent' && res.status === 400 && /transparent/i.test(message)) {
      notes.push(`${m}: transparent background not supported; sent again once without background.`);
      background = null;
      continue;
    }
    // SVG authoring: a project without SVG model selection refuses svg.model (sent again once without it); a refused
    // or missing author is the user's to pin
    const param = String(json?.error?.param ?? '');
    if (svg && res.status === 400 && (param.startsWith('svg') || /svg\.model/i.test(message))) {
      if (sendAuthor && author!.source !== 'env' && author!.source !== 'flag' && /unknown|unrecognized|not (?:enabled|allowed|available|supported)|disabled/i.test(message)) {
        notes.push(`svg.model ${author!.id} was refused (${message.replace(/\s+/g, ' ').trim()}); sent again without it.`);
        sendAuthor = false;
        continue;
      }
      throw new CliError(`OpenAI Images API error 400 (SVG${sendAuthor ? `, written by ${author!.id}` : ''}): ${message}. Name the model that writes the SVG with --svg-model <a GPT text model from GET /v1/models> (or PIXELRIVER_SVG_MODEL).`, 1, {
        error: { code: 'svg-author', fix: 'pass --svg-model <model id>, e.g. the newest gpt-* text model listed by pixelriver http openai GET https://api.openai.com/v1/models' },
      });
    }
    if (isModelError(res.status, message, code)) {
      if (picked.source === 'cache' || picked.source === 'discovery') clearModelCache(root);
      const text = `OpenAI image model "${m}" is not available (${res.status}: ${message}). ${modelHint(picked.source)}`;
      throw new CliError(text, 1, { error: { code: 'model-unavailable', status: res.status, message: text } });
    }
    // the key itself was refused: `invalid-key` as in pixelriver http, which also marks a stored credential invalid
    if (res.status === 401 || res.status === 403) {
      markInvalid(home, vault, clock());
      throw invalidKeyFailure(card, vault.cred, res.status, said, vault.relay, policy, { key: policyKey });
    }
    throw new CliError(`OpenAI Images API error ${res.status} (model ${m}): ${message}${res.status === 400 && /\bsize\b|aspect ratio|edge/i.test(message) ? `. ${SIZE_REFUSED_HINT}` : ''}`, 1);
  }
}

/**
 * Said when the model refuses a --size (each model has its own longest edge and widest ratio, and they change): a wide
 * panorama or a tall strip is made inside the limits, not by retrying sizes (one agent tried 4096x1024, then 3840x1024).
 */
export const SIZE_REFUSED_HINT = 'The model sets its own limits (the message above names them): use the widest size it accepts (e.g. 3072x1024 at 3:1), then for a wider panorama make overlapping tiles with the previous tile as --ref and join them, or extend the image with an edit; never retry sizes one by one';

/** A stored credential the API refused is marked invalid (an env key is never written). Bookkeeping: never throws. */
function markInvalid(home: string, vault: UsableVault, nowMs: number) {
  if (vault.cred.implicit) return;
  try {
    setCredentialMeta(home, vault.name, { state: 'invalid', checkedAt: isoDateTime(new Date(nowMs)) }, { knownValues: Object.values(vault.cred.values) });
  } catch {
    // the refusal stands
  }
}

// --- provenance ---------------------------------------------------------------------------------

/**
 * One `pixelriver/provenance/<relpath>.json` per output inside the project (committed, so license checks work on any
 * clone); a draft under `.pixelriver/` gets its record in the git-ignored `.pixelriver/assets-meta/` instead (so `pixelriver provenance
 * derive` carries the license, model and prompt to its shipped copy). The record keeps the whole prompt (made safe
 * to commit by writeAssetMeta). A file outside the project gets a note. A refusal (a linked folder, say) is a note:
 * the image has been paid for and written already. `delivered[i]` is what `files[i]` turned out to have
 * (deliveredBackground): its record says so beside the request, never in it, so a file derived from it does not inherit it.
 * `receiptFor(file)` is the receipt link each record names (commandReceipt).
 * @returns the records written
 */
function writeProvenance({ root, files, chosen, cards, cred, model, base, prompt, size, n, purpose, transparent, now, redact, notes, home, refs = [], extra = {}, delivered = [], receiptFor = () => null }: {
  root: string; files: string[]; chosen: string | undefined; cards: Cards | undefined; cred: ResolvedCredential | null; model: string | undefined; base: string | undefined;
  prompt: string; size: string; n: number; purpose: string; transparent: boolean; now: Date; redact: Redact; notes: string[]; home: string;
  refs?: string[]; extra?: Record<string, unknown>; delivered?: DeliveredBackground[]; receiptFor?: (file: string) => ReceiptLink | null;
}): string[] {
  const openai = chosen === 'openai';
  const edit = openai && refs.length > 0;
  const capabilityId = openai ? (edit ? 'openai.image-edit' : 'openai.image-gen') : 'codex-native-image.cli';
  const loaded = cards ?? safeCards(home, root);
  const meta = {
    provider: openai ? 'openai' : 'codex-native-image',
    capability: capabilityId,
    credential: cred?.name,
    plan: cred?.plan ?? undefined,
    license: licenseRecord(loaded, capabilityId, cred?.plan ?? null) ?? undefined,
    model,
    request: {
      method: openai ? 'POST' : undefined,
      url: openai ? `${base}/images/${edit ? 'edits' : 'generations'}` : undefined,
      summary: { purpose, prompt, size, n, transparent, ...(edit ? { refs } : {}), ...extra },
    },
    createdAt: isoDateTime(now),
  };
  const written: string[] = [];
  let outside = false;
  for (const [i, f] of files.entries()) {
    const rel = path.relative(root, f);
    if (!isInsideRel(rel)) {
      outside = true;
      continue;
    }
    const own = { ...meta, ...(delivered[i] ? { deliveredBackground: delivered[i] } : {}), receipt: receiptFor(f) };
    try {
      written.push(writeAssetMeta(root, f, own, { redact, now }));
    } catch (err) {
      notes.push(`no provenance record was written for ${displayPath(root, f)}: ${redact(errorMessage(err) ?? err)}`);
    }
  }
  if (outside) notes.push('an image is outside the project, so it has no provenance record in pixelriver/provenance/ (only the sidecar in .pixelriver/images-meta/).');
  return written;
}

/** A capability's size limits as its card gives them (`limits.size`: from the vendor's docs), each null when not given. */
export type SizeLimits = { edge: number | null; multiple: number | null; pixels: [number, number] | null };

/** The size limits of a capability in the loaded cards, or null when its card gives none. */
export function sizeLimitsOf(cards: Cards, capabilityId: string): SizeLimits | null {
  const s = findCapability(cards, capabilityId)?.capability.limits?.size;
  if (!isRecord(s)) return null;
  const whole = (v: unknown) => (Number.isInteger(v) && Number(v) >= 1 ? Number(v) : null);
  const px = Array.isArray(s.pixels) && s.pixels.length === 2 && s.pixels.every((n) => Number.isInteger(n)) ? [Number(s.pixels[0]), Number(s.pixels[1])] as [number, number] : null;
  return { edge: whole(s.edge), multiple: whole(s.multiple), pixels: px };
}

/**
 * The frame size an animated GIF asks for, so that its frames fit the card's limits. The service lays the frames out as
 * one sheet a power-of-two number of frames across (its answer to 6 frames of 1024x1024 names a 4096x2048 sheet: 4
 * across, 2 down) and holds that sheet to the model's longest edge and pixel count. A size whose sheet does not fit is
 * made smaller by one share both ways, each edge rounded down to the card's multiple; one that fits, or a card that
 * gives no limits, is kept. `grid` is the sheet's frames across and down, `sheet` its size at the frame size returned.
 */
export function gifFrameSize(size: [number, number], frames: number, limits: SizeLimits | null): { size: [number, number]; grid: [number, number]; sheet: [number, number] } {
  const across = 2 ** Math.ceil(Math.log2(Math.max(1, Math.ceil(Math.sqrt(frames)))));
  const down = Math.ceil(frames / across);
  const [w, h] = size;
  const share = Math.min(1,
    limits?.edge ? limits.edge / (across * w) : 1,
    limits?.edge ? limits.edge / (down * h) : 1,
    limits?.pixels ? Math.sqrt(limits.pixels[1] / (across * down * w * h)) : 1);
  const step = limits?.multiple ?? 1;
  const fit = (v: number) => (share >= 1 ? v : Math.max(step, Math.floor((v * share) / step) * step));
  const made: [number, number] = [fit(w), fit(h)];
  return { size: made, grid: [across, down], sheet: [across * made[0], down * made[1]] };
}

/** The licence record a provenance record of this capability carries (its card's licence on the plan), or null when no card names it. */
function licenseRecord(cards: Cards, capabilityId: string, plan: string | null) {
  const found = findCapability(cards, capabilityId);
  const lic = found ? licenseFor(found.capability, plan) : null;
  return lic ? { commercial: lic.commercial, summary: lic.summary, obligations: lic.obligations, source: lic.source, checked: lic.checked, plan: lic.plan, planKnown: lic.planKnown } : null;
}

function safeCards(home: string, root: string) {
  try {
    return loadCards({ home, projectRoot: existsSync(path.join(root, PROJECT_FILE)) ? root : null });
  } catch {
    return { providers: new Map() };
  }
}

// --- Codex ----------------------------------------------------------------------------------------

/** A short answer's error, its message naming the pictures that came and were written (when any did). */
function withWritten(err: unknown, written: string[]) {
  if (!written.length) return err;
  const extra = `; the ${countOf(written.length, 'picture')} that came ${written.length === 1 ? 'was' : 'were'} written: ${written.join(', ')}`;
  if (err instanceof Error) {
    err.message += extra;
    if (err instanceof CliError && isRecord(err.details?.error) && typeof err.details.error.message === 'string') err.details.error.message += extra;
    return err;
  }
  return new CliError(`${String(err)}${extra}`, 1);
}

/** Never start a program by a bare name (Windows would look in the current directory first). */
function absoluteProgram(program: { cmd: string; args: string[] }) {
  if (!path.isAbsolute(program.cmd)) throw new CliError('pixelriver image will not start a program by a bare name', 1);
  return program;
}

function codexProgram(file: string, env: Env) {
  try {
    return absoluteProgram(programFor(file, { env }));
  } catch (err) {
    if (err instanceof CliError && err.details?.error?.code === 'batch-refused') {
      throw new CliError(`${path.basename(file)} is a batch file that is not an npm shim, and PixelRiver will not start it. Put the real codex program earlier on PATH, or set CODEX_BIN to its absolute path.`, 1, {
        error: { code: 'codex-batch-refused', fix: 'set CODEX_BIN to the codex .exe or .js, or fix PATH' },
      });
    }
    throw err;
  }
}

/** The fix of a CODEX_BIN inside the game folder (`codex-bin-in-project`). */
export const CODEX_BIN_IN_PROJECT_FIX = 'set CODEX_BIN to a codex outside the game folder, or unset it';

/**
 * Is CODEX_BIN (an absolute path) inside the project or one of its git work trees (`untrustedRoots(cwd)`), by the path
 * as given and by its real path? A cloned repo could ship a `codex` there, and a CODEX_BIN the agent set could point at it.
 */
export function codexBinInProject(bin: string, cwd: string) {
  return insideAnyOf(untrustedRoots(cwd))(bin);
}

/**
 * { cmd, args } to run Codex without a shell (`cmd` is always an absolute path), or null when it is not
 * installed. `CODEX_BIN`, when set, must be an absolute path (a relative one is refused, so it cannot resolve
 * against a project folder) outside the project and its git work trees (`codex-bin-in-project`); otherwise `codex` is
 * found on PATH, skipping directories inside the project and its git work trees (a cloned repo could plant a program
 * there). An npm `.cmd` shim runs its JS under node.
 *   `cwd`: the project (or a folder in it)
 */
export function resolveCodex({ env = process.env, which, cwd = process.cwd() }: { env?: Record<string, string | undefined>; which?: (name: string) => string | null; cwd?: string } = {}) {
  const override = String(env.CODEX_BIN ?? '').trim();
  if (override) {
    if (!isAbsoluteFor(process.platform, override)) {
      throw new CliError('CODEX_BIN must be an absolute path to the codex program (a relative path would resolve against the current folder).', 1, {
        error: { code: 'codex-bin-relative', fix: 'set CODEX_BIN to the full path of codex (for example the one `where codex` / `which codex` prints), or unset it to use codex from PATH' },
      });
    }
    if (codexBinInProject(override, cwd)) {
      throw new CliError(`CODEX_BIN points inside the game folder (${override}), so PixelRiver will not start it: a program in the project is not trusted.`, 1, {
        error: { code: 'codex-bin-in-project', fix: CODEX_BIN_IN_PROJECT_FIX },
      });
    }
    return existsSync(override) ? codexProgram(override, env) : null;
  }
  const lookup = which ?? pathLookup({ env, exclude: untrustedRoots(cwd) });
  const found = lookup('codex');
  if (!found) return null;
  if (/\.(cmd|bat)$/i.test(found)) {
    const direct = path.join(path.dirname(found), 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (existsSync(direct)) return { cmd: process.execPath, args: [direct] };
  }
  return codexProgram(found, env);
}

/**
 * Whether `pixelriver image` could use Codex here, checked without starting it (`pixelriver capabilities`). `found`: CODEX_BIN when
 * set (an absolute path to an existing file; a relative one is not found, and PATH is then not consulted), else `codex`
 * on PATH outside the project. `problem`: why a found Codex cannot be used: a CODEX_BIN inside the game folder
 * (`codex-bin-in-project`), or on Windows no Codex Windows sandbox (`codex-windows-sandbox-missing`); else null.
 * Never throws.
 *   `lookup`: the PATH lookup (default: PATH without the project's folders)
 * The default lookup's answer is kept for this process while everything it reads is as it was (codexStatusKey).
 */
export function codexStatus({ env = process.env, cwd = process.cwd(), lookup, platform = process.platform }: { env?: Record<string, string | undefined>; cwd?: string; lookup?: (name: string) => string | null; platform?: string } = {}): CodexStatus {
  if (lookup) return codexStatusNow({ env, cwd, lookup, platform });
  const key = codexStatusKey(env, cwd, platform);
  const had = codexKept.get(key);
  const status = had ?? codexStatusNow({ env, cwd, platform });
  if (!had) {
    if (codexKept.size >= 32) codexKept.clear();
    codexKept.set(key, status);
  }
  return { ...status, problem: status.problem && { ...status.problem } };
}

type CodexStatus = { found: boolean; usable: boolean; problem: null | { code: string; why: string; fix: string } };
/** codexStatus's answers in this process, by codexStatusKey: a search of PATH reads every folder on it. */
const codexKept = new Map<string, CodexStatus>();

/**
 * Everything codexStatus's answer follows: the platform, the folder it is asked from and the project's folders the search
 * leaves out, the environment's say (PATH, PATHEXT, CODEX_BIN, where Codex's config is), the stat of every folder on
 * PATH (a program added or removed changes its folder's), of CODEX_BIN and of Codex's config.toml.
 */
function codexStatusKey(env: Record<string, string | undefined>, cwd: string, platform: string): string {
  const stat = (p: string) => {
    try {
      const st = statSync(p, { bigint: true });
      return `${st.size}:${st.mtimeNs}:${st.ctimeNs}:${st.ino}`;
    } catch {
      return '-';
    }
  };
  const NAMES = ['PATH', 'PATHEXT', 'CODEX_BIN', 'CODEX_HOME', 'USERPROFILE', 'HOME'];
  const said = Object.keys(env).filter((k) => NAMES.includes(k.toUpperCase())).sort().map((k) => `${k}=${env[k] ?? ''}`);
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH');
  const dirs = String(pathKey === undefined ? '' : env[pathKey] ?? '').split(platform === 'win32' ? ';' : ':').map((d) => d.trim().replace(/^"(.*)"$/, '$1')).filter((d) => isAbsoluteFor(platform, d));
  const bin = String(env.CODEX_BIN ?? '').trim();
  const homes = ['CODEX_HOME', 'USERPROFILE', 'HOME'].flatMap((n) => Object.keys(env).filter((k) => k.toUpperCase() === n).map((k) => String(env[k] ?? '').trim()));
  // config.toml under CODEX_HOME, or under .codex of a home (codexWindowsSandbox)
  const configs = [...homes.flatMap((h) => [path.join(h, 'config.toml'), path.join(h, '.codex', 'config.toml')]), path.join(os.homedir(), '.codex', 'config.toml')];
  return [platform, path.resolve(cwd), os.homedir(), ...said, `roots:${untrustedRoots(cwd).join('|')}`, ...dirs.map((d) => `${d}:${stat(d)}`), `bin:${bin ? stat(bin) : ''}`, ...configs.map((c) => `${c}:${stat(c)}`)].join('\n');
}

/** codexStatus, worked out now. */
function codexStatusNow({ env, cwd, lookup, platform }: { env: Record<string, string | undefined>; cwd: string; lookup?: (name: string) => string | null; platform: string }): CodexStatus {
  let found = false;
  let problem: { code: string; why: string; fix: string } | null = null;
  const bin = String(env.CODEX_BIN ?? '').trim();
  if (bin) {
    found = isAbsoluteFor(platform, bin) && existsSync(bin);
    if (found && codexBinInProject(bin, cwd)) problem = { code: 'codex-bin-in-project', why: 'CODEX_BIN is inside the game folder', fix: CODEX_BIN_IN_PROJECT_FIX };
  } else {
    try {
      found = Boolean((lookup ?? pathLookup({ env, exclude: untrustedRoots(cwd) }))('codex'));
    } catch {
      found = false;
    }
  }
  if (found && !problem && !codexSandboxReady(env, { platform })) {
    problem = { code: 'codex-windows-sandbox-missing', why: "Codex's Windows sandbox is off", fix: CODEX_SANDBOX_FIX };
  }
  return { found, usable: found && !problem, problem };
}

/**
 * How the Codex a picture call starts is signed in, as `codex login status` says it in that call's environment (no API
 * key is in it): a ChatGPT plan, an API key kept by Codex (billed apart from the plan), signed out, or not known. Its
 * output is never passed on: it can show part of a key.
 */
export async function codexSignIn({ env, cwd, which, timeoutMs = 10_000 }: { env: Env; cwd: string; which?: ((name: string) => string | null) | undefined; timeoutMs?: number }): Promise<'chatgpt' | 'api-key' | 'signed-out' | 'unknown'> {
  try {
    const exclude = untrustedRoots(cwd);
    const codex = resolveCodex({ env, which: which ?? pathLookup({ env, exclude }), cwd });
    if (!codex) return 'unknown';
    const r = await runProcess({ cmd: codex.cmd, args: [...codex.args, 'login', 'status'], cwd: os.tmpdir(), env: codexImageEnv(env, { exclude }), timeoutMs });
    const said = `${r.stdout}\n${r.stderr}`;
    return /not logged in/i.test(said) ? 'signed-out' : /using ChatGPT/i.test(said) ? 'chatgpt' : /using an? (?:API|access) (?:key|token)/i.test(said) ? 'api-key' : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** codexBillsKey's answers in this process, by what they follow. */
const billsKept = new Map<string, Promise<boolean>>();

/**
 * Whether each picture Codex makes here is billed to an API key: it is signed in with one, not with a ChatGPT plan. A
 * sign-in that cannot be told is not taken for one. Codex is asked once in this process, and again once its login file
 * changed; every time where a caller looks programs up its own way (`which`).
 */
export function codexBillsKey({ env, cwd, which }: { env: Env; cwd: string; which?: ((name: string) => string | null) | undefined }): Promise<boolean> {
  const ask = async () => await codexSignIn({ env, cwd, which }) === 'api-key';
  if (which) return ask();
  const home = String(env.CODEX_HOME ?? '').trim() || path.join(String(env.USERPROFILE ?? env.HOME ?? '').trim() || os.homedir(), '.codex');
  let login = '-';
  try {
    const st = statSync(path.join(home, 'auth.json'), { bigint: true });
    login = `${st.size}:${st.mtimeNs}`;
  } catch {
    // no login file: the operating system's key store may hold it
  }
  const key = `${codexStatusKey(env, cwd, process.platform)}\nlogin:${login}`;
  let kept = billsKept.get(key);
  if (!kept) {
    if (billsKept.size >= 32) billsKept.clear();
    kept = ask();
    billsKept.set(key, kept);
  }
  return kept;
}

/** The name Codex is asked to save the image under, in its temp folder. */
export const CODEX_IMAGE_FILE = 'image.png';
/** Largest image Codex may hand back (the Images API's per-image limit; a real one is a few MB). */
const MAX_CODEX_IMAGE_BYTES = 50 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * The environment names (matched case-insensitively) a Codex image call passes on, besides `LC_*`: what Codex needs
 * to start and to sign in with the user's own Codex login (the OS basics, the user's folders, `CODEX_HOME`), and the
 * proxy and certificate settings corporate networks need. Never an API key or another secret: `OPENAI_API_KEY`,
 * `PIXELRIVER_*`, `NODE_OPTIONS` and every other variable stay out. (The bake-off's session judges also pass the host's own
 * API-key login; this call never does, so it runs on the Codex login alone.)
 */
export const CODEX_IMAGE_ENV = Object.freeze([
  // OS and Windows basics
  'PATH', 'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'OS', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'COMPUTERNAME',
  'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'PROGRAMDATA', 'COMMONPROGRAMFILES', 'COMMONPROGRAMFILES(X86)', 'COMMONPROGRAMW6432',
  'TEMP', 'TMP', 'TMPDIR',
  // the user, their folders, and Codex's home (its login and config)
  'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'USER', 'USERNAME', 'USERDOMAIN', 'LOGNAME', 'SHELL',
  'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR', 'CODEX_HOME',
  // language and terminal
  'LANG', 'LANGUAGE', 'TERM', 'TZ',
  // proxies and certificates (corporate networks)
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS', 'REQUESTS_CA_BUNDLE',
]);
const CODEX_IMAGE_ENV_SET = new Set(CODEX_IMAGE_ENV);

/**
 * The environment of a Codex image call: only the CODEX_IMAGE_ENV names (any case, kept as given) and `LC_*`, string
 * values. PATH (any case) keeps only absolute local folders outside `exclude` (the project and its git work trees, as
 * `pathLookup` skips them), so a command the image agent runs cannot pick up a program planted in the project (an npm
 * script's `node_modules/.bin`).
 */
export function codexImageEnv(env: Record<string, string | undefined>, { exclude = [], platform = process.platform }: { exclude?: string[]; platform?: string } = {}): Record<string, string> {
  return Object.fromEntries(
    Object.entries(isRecord(env) ? env : {})
      .filter(([k, v]) => typeof v === 'string' && (CODEX_IMAGE_ENV_SET.has(k.toUpperCase()) || /^LC_[A-Z0-9_]+$/i.test(k)))
      .map(([k, v]) => (k.toUpperCase() === 'PATH' ? [k, trustedPath(v, { exclude, platform })] : [k, v])),
  ) as Record<string, string>;
}

/**
 * A PATH value with only absolute local folders outside `exclude` (the project and its git work trees, as `pathLookup`
 * skips them): relative, UNC and excluded entries are dropped, so a command a Codex or judge session runs cannot pick up
 * a program planted in the project (an npm script's `node_modules/.bin`). Kept entries are unchanged (quotes too).
 */
export function trustedPath(value: string | undefined, { exclude = [], platform = process.platform }: { exclude?: string[]; platform?: string } = {}) {
  const sep = platform === 'win32' ? ';' : ':';
  const excluded = insideAnyOf(exclude, platform);
  const keep = (entry: string) => {
    const d = entry.trim().replace(/^"(.*)"$/, '$1');
    return isAbsoluteFor(platform, d) && !excluded(d);
  };
  return String(value ?? '').split(sep).filter(keep).join(sep);
}

/**
 * The `-c` pins every Codex session PixelRiver starts carries whatever its sandbox (an image run, and a bake-off's codex
 * judge in `read-only`; command-line settings override Codex's config files, and the user's config.toml is not loaded
 * at all): never ask; no project-root walk (Codex otherwise loads every AGENTS.md from the folders above its folder when
 * there is no git root); no web search; and none of the features whose tools act outside the sandbox, start more
 * agents or install things: apps (connectors), plugins (local and remote), hooks, computer use, the browser tools (and
 * their full CDP access), the in-app browser and local automation, sub-agents, installing a skill's MCP dependencies,
 * and tool suggestions. The feature names are the ones `codex features list` shows (Codex 0.153.1, where each of these
 * is on by default); Codex ignores a name it does not know rather than failing.
 */
export const CODEX_LOCKDOWN_CONFIG = Object.freeze([
  'approval_policy=never',
  'project_root_markers=[]',
  'web_search="disabled"',
  'features.apps=false',
  'features.plugins=false',
  'features.remote_plugin=false',
  'features.hooks=false',
  'features.computer_use=false',
  'features.browser_use=false',
  'features.browser_use_external=false',
  'features.browser_use_full_cdp_access=false',
  'features.in_app_browser=false',
  'features.in_app_local_automation=false',
  'features.multi_agent=false',
  'features.skill_mcp_dependency_install=false',
  'features.tool_suggest=false',
]);

/**
 * The `-c` settings every Codex image call pins: CODEX_LOCKDOWN_CONFIG, and the `workspace-write` limits. Checked with
 * `codex debug prompt-input` and `codex sandbox` (Codex 0.153.1, Windows): by default `workspace-write` also makes the
 * whole OS temp folder (`:tmpdir`) and `/tmp` writable, and a user config can add writable roots and network access.
 * So: no extra writable roots; no network for its commands; neither temp root (TEMP, TMP and TMPDIR also point at its
 * folder).
 */
export const CODEX_IMAGE_CONFIG = Object.freeze([
  'sandbox_workspace_write.writable_roots=[]',
  'sandbox_workspace_write.network_access=false',
  'sandbox_workspace_write.exclude_slash_tmp=true',
  'sandbox_workspace_write.exclude_tmpdir_env_var=true',
  ...CODEX_LOCKDOWN_CONFIG,
]);
const WINDOWS_SANDBOX_MODES = new Set(['elevated', 'unelevated']);

/** `-c windows.sandbox="<mode>"` for a known Windows sandbox mode (elevated or unelevated), else nothing. */
export function windowsSandboxArgs(mode: string | null | undefined) {
  return WINDOWS_SANDBOX_MODES.has(mode ?? '') ? ['-c', `windows.sandbox="${mode}"`] : [];
}

/**
 * argv after the codex program for one image: a non-interactive, sandboxed run (`workspace-write`, pinned by
 * CODEX_IMAGE_CONFIG so its commands may write only its folder), no session files kept, the user's config.toml not
 * loaded (`--ignore-user-config`: its MCP servers, plugins, profiles and sandbox widenings stay out; the login in
 * CODEX_HOME is still used) except its Windows sandbox mode (`windowsSandbox`, elevated or unelevated: without one,
 * Codex on Windows cannot write in `workspace-write`), nor the user's or a project's command rules (`--ignore-rules`:
 * an `allow` rule runs a matching command outside the sandbox), the temp folder as its working root, and the prompt on
 * stdin.
 * @param dir the fresh temp folder
 */
export function codexImageArgs(dir: string, { windowsSandbox = null }: { windowsSandbox?: string | null } = {}) {
  return [
    'exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--sandbox', 'workspace-write',
    ...CODEX_IMAGE_CONFIG.flatMap((c) => ['-c', c]),
    ...windowsSandboxArgs(windowsSandbox),
    '-C', dir, '-',
  ];
}

/**
 * The Windows sandbox mode a Codex config.toml sets (`[windows]` `sandbox = "elevated" | "unelevated"`, also as
 * `windows.sandbox = …` or `windows = { sandbox = … }` at the top level), or null. A line scan, not a TOML parser:
 * only those two values are ever passed on.
 */
export function windowsSandboxMode(text: string): 'elevated' | 'unelevated' | null {
  let table = '';
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    const header = /^\[\s*([^\[\]]+?)\s*\]\s*(?:#.*)?$/.exec(line);
    if (header) {
      table = header[1].replace(/\s*\.\s*/g, '.');
      continue;
    }
    if (line.startsWith('[')) {
      table = '\u0000'; // an array of tables: never [windows]
      continue;
    }
    const value = table === 'windows'
      ? /^sandbox\s*=\s*(["'])([a-z]+)\1\s*(?:#.*)?$/.exec(line)?.[2]
      : table === ''
        ? (/^windows\s*\.\s*sandbox\s*=\s*(["'])([a-z]+)\1\s*(?:#.*)?$/.exec(line) ?? /^windows\s*=\s*\{[^}]*\bsandbox\s*=\s*(["'])([a-z]+)\1/.exec(line))?.[2]
        : undefined;
    if (value !== undefined) return WINDOWS_SANDBOX_MODES.has(value) ? (value as 'elevated' | 'unelevated') : null;
  }
  return null;
}

/**
 * Codex's Windows sandbox on this machine: off Windows `{ needed: false, mode: null }` (Codex sandboxes without a
 * setting there); on Windows `{ needed: true, mode }`, the mode the user's Codex config.toml sets (CODEX_HOME, else
 * ~/.codex; elevated or unelevated), or null when it sets none. PixelRiver never starts Codex on Windows without one: Codex
 * would not run its commands in a sandbox. Never throws.
 */
export function codexWindowsSandbox(env: Record<string, string | undefined>, { platform = process.platform }: { platform?: string } = {}): { needed: boolean; mode: 'elevated' | 'unelevated' | null } {
  if (platform !== 'win32') return { needed: false, mode: null };
  const get = (name: string) => {
    const key = Object.keys(env ?? {}).find((k) => k.toUpperCase() === name);
    const v = key === undefined ? '' : String(env[key] ?? '').trim();
    return v && isAbsoluteFor(platform, v) ? v : '';
  };
  const home = get('CODEX_HOME') || path.join(get('USERPROFILE') || get('HOME') || os.homedir(), '.codex');
  try {
    const file = path.join(home, 'config.toml');
    if (statSync(file).size > 1024 * 1024) return { needed: true, mode: null };
    return { needed: true, mode: windowsSandboxMode(readFileSync(file, 'utf8')) };
  } catch {
    return { needed: true, mode: null };
  }
}

/** May Codex run here as far as its sandbox goes: not on Windows, or on Windows with its Windows sandbox set up. */
export function codexSandboxReady(env: Env, { platform = process.platform }: { platform?: string } = {}) {
  const s = codexWindowsSandbox(env, { platform });
  return !s.needed || s.mode !== null;
}

/** Why Codex cannot be used on Windows without its sandbox, as the rest of a sentence ("Codex: found, but …"). */
export const CODEX_SANDBOX_OFF = 'Codex\'s Windows sandbox is off (no [windows] sandbox = "elevated" or "unelevated" in its config.toml), and PixelRiver runs Codex only inside its sandbox';
/** The fix of `codex-windows-sandbox-missing`. */
export const CODEX_SANDBOX_FIX = 'turn on Codex\'s Windows sandbox ([windows] sandbox = "elevated" or "unelevated" in ~/.codex/config.toml; see OpenAI\'s Codex docs for Windows), or connect an OpenAI key';

/** The refusal of a Codex image on Windows without Codex's Windows sandbox (before Codex starts). */
function windowsSandboxMissing() {
  const message = `pixelriver image did not start Codex: ${CODEX_SANDBOX_OFF}.`;
  return new CliError(message, 1, { error: { code: 'codex-windows-sandbox-missing', message, fix: CODEX_SANDBOX_FIX } });
}

/**
 * The option a CLI stopped on because it does not know it, or not the value given to it (an older Claude Code or
 * Codex than PixelRiver's lockdown needs), from its error output; else null. commander (claude): `unknown option '--x'` and
 * `option '--x <v>' argument 'y' is invalid`; clap (codex): `unexpected argument '--x' found` and
 * `invalid value 'y' for '--x <V>'`.
 * @returns `value`: the option is known but the value is not
 */
export function unknownOption(text: string): { option: string; value: boolean } | null {
  const s = String(text ?? '');
  const flag = /(?:unknown option|unexpected argument)\s+'(--?[A-Za-z][\w-]*)/i.exec(s);
  if (flag) return { option: flag[1], value: false };
  const value = /option '(--[A-Za-z][\w-]*)[^']*' argument '[^']*' is invalid/i.exec(s) ?? /invalid value '[^']*' for '(--[A-Za-z][\w-]*)/i.exec(s);
  return value ? { option: value[1], value: true } : null;
}

/** The failure of a Codex too old for an option of the image run's lockdown (it stopped before doing anything). */
function codexOutdated({ option, value }: { option: string; value: boolean }) {
  const message = `codex does not ${value ? `accept the value PixelRiver gives ${option}` : `know ${option}`}, an option PixelRiver locks its image run down with, so no image was made.`;
  return new CliError(message, 1, { error: { code: 'codex-outdated', message, fix: 'update the Codex CLI, then run pixelriver image again' } });
}

export function codexPrompt(file: string, prompt: string, { size, transparent }: { size?: string; transparent?: boolean }) {
  return [
    `Use your image generation tool to create this image and save it as ${file}`,
    `Requirements: one PNG image${size && size !== 'auto' ? ` at ${size} pixels` : ''}${transparent ? ' with a transparent background' : ''}. Save exactly that file (if the tool saves the image somewhere else first, copy it to that path); do not create or modify any other files.`,
    'Image description:',
    prompt,
    '',
  ].join('\n');
}

/** Is `p` inside `root` (or `root` itself), by the paths as given and by their real paths. */
function insideOrSame(root: string, p: string) {
  const real = (x: string) => {
    try {
      return realpathSync(x);
    } catch {
      return path.resolve(x);
    }
  };
  const within = (r: string, x: string) => {
    const rel = path.relative(r, x);
    return rel === '' || isInsideRel(rel);
  };
  return within(path.resolve(root), path.resolve(p)) || within(real(root), real(p));
}

/** Remove a temp folder (a file Windows still holds for a moment is retried). Returns the error message, or null. */
function removeDir(dir: string) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    return null;
  } catch (err) {
    return errorMessage(err) ?? String(err);
  }
}

/**
 * A fresh folder under the OS temp folder for one Codex image. Refused (and removed) when it is inside the project:
 * Codex would then load the project's AGENTS.md and config, which a cloned repo controls.
 * @param root the project
 */
function codexTempDir(root: string) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pixelriver-codex-image-'));
  if (insideOrSame(root, dir)) {
    removeDir(dir);
    throw new CliError(`The OS temp folder (${os.tmpdir()}) is inside the project, so Codex would load the project's own instructions there; pixelriver image did not start it.`, 1, {
      error: { code: 'codex-temp-inside-project', fix: 'point TEMP and TMP (TMPDIR on macOS and Linux) at a folder outside the project, then run it again' },
    });
  }
  return dir;
}

/**
 * The image Codex saved, read through one handle: a regular file (a link or a folder is never followed, so nothing
 * from elsewhere on the disk is handed back), at most 50 MB, that is a PNG (its signature and IHDR chunk).
 */
function readCodexImage(file: string): { bytes?: Buffer; missing?: true; problem?: string; code?: string } {
  let st;
  try {
    st = lstatSync(file, { bigint: true });
  } catch {
    return { missing: true };
  }
  if (!st.isFile()) return { problem: 'is not a regular file (a link or a folder is never followed)', code: 'codex-image-not-file' };
  if (st.size > BigInt(MAX_CODEX_IMAGE_BYTES)) return { problem: 'is larger than 50 MB', code: 'codex-image-too-large' };
  let fd;
  try {
    fd = openSync(file, 'r');
    const opened = fstatSync(fd, { bigint: true });
    // the file opened is the one checked, not swapped for a link in between (Windows reports dev 0 from lstat)
    const same = opened.ino === st.ino && (opened.dev === st.dev || opened.dev === 0n || st.dev === 0n);
    if (!opened.isFile() || !same || opened.size > BigInt(MAX_CODEX_IMAGE_BYTES)) return { problem: 'changed while it was being read', code: 'codex-image-not-file' };
    const bytes = Buffer.alloc(Number(opened.size));
    let off = 0;
    while (off < bytes.length) {
      const n = readSync(fd, bytes, off, bytes.length - off, off);
      if (n <= 0) break;
      off += n;
    }
    const png = bytes.subarray(0, off);
    const ok = png.length >= 33 && png.subarray(0, 8).equals(PNG_SIGNATURE) && png.toString('latin1', 12, 16) === 'IHDR';
    return ok ? { bytes: png } : { problem: 'is not a PNG image (its bytes say otherwise)', code: 'codex-image-not-png' };
  } catch (err) {
    return { problem: `could not be read (${errorMessage(err) ?? err})`, code: 'codex-image-unreadable' };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Append ` The temp folder … could not be removed: …` to a failure on its way out (its message and its details' message). */
function withLeftoverDir(err: unknown, dir: string, problem: unknown) {
  const extra = ` The temp folder ${dir} could not be removed: ${problem}.`;
  if (err instanceof Error) {
    err.message += extra;
    if (err instanceof CliError && isRecord(err.details?.error) && typeof err.details.error.message === 'string') err.details.error.message += extra;
    return err;
  }
  return new CliError(`${String(err)}${extra}`, 1);
}

/** A Codex run that failed, with its code (a batch stops on it: the next item would fail the same way). */
const codexFailure = (code: string, message: string, more = {}) => new CliError(message, 1, { error: { code, message, ...more } });

async function viaCodex({ prompt, files, size, transparent, env, which, timeoutMs, redact, notes, root, removeTemp = removeDir, sending = () => {}, signal }: {
  prompt: string; files: string[]; size: string; transparent: boolean; env: Env; which: (name: string) => string | null; timeoutMs?: number;
  redact: Redact; notes: string[]; root: string; removeTemp?: (dir: string) => unknown;
  /** Told right before each Codex run starts. */
  sending?: (what: string) => void;
  /** Aborted to stop: the running codex exec is ended through its own handle, and no further picture is started. */
  signal?: AbortSignal;
}): Promise<ImageResult> {
  const codex = resolveCodex({ env, which, cwd: root });
  if (!codex) {
    const bin = String(env.CODEX_BIN ?? '').trim();
    const text = bin ? `CODEX_BIN points at ${bin}, which does not exist. Fix the path or unset it. See "pixelriver capabilities".` : `Codex CLI not found on PATH (directories inside the project are skipped). If it is installed elsewhere, set CODEX_BIN to its absolute path; otherwise ${CODEX_ASK}. See "pixelriver capabilities".`;
    throw new CliError(text, 1, { error: { code: 'codex-not-found', message: text } });
  }
  // on Windows, never without Codex's Windows sandbox (refused before anything is started or made)
  const { needed, mode: windowsSandbox } = codexWindowsSandbox(env);
  if (needed && !windowsSandbox) throw windowsSandboxMissing();
  const allowed = codexImageEnv(env, { exclude: untrustedRoots(root) });
  for (const k of Object.keys(allowed)) if (/^(TEMP|TMP|TMPDIR)$/i.test(k)) delete allowed[k];
  let alpha: string | null = null;
  const made: Array<{ file: string; bytes: Buffer }> = [];
  // a picture that fails after earlier ones were made ends the run of pictures: those made are kept (a short answer)
  const stop = (err: unknown): ImageResult | never => {
    if (!made.length) throw err;
    if (alpha) notes.push(`alpha ${alpha}.`);
    return { model: 'codex', requestedModel: null, modelSource: undefined, notes, background: transparent ? 'transparent' : 'auto', base: undefined, alpha, made, short: err };
  };
  const aborted = () => codexFailure('codex-aborted', 'the step was stopped (its time limit passed), so codex exec was ended');
  for (const file of files) {
    if (signal?.aborted) return stop(aborted());
    // one fresh folder per image: nothing left by another call can pass for this one
    let dir: string;
    try {
      dir = codexTempDir(root);
    } catch (err) {
      return stop(err);
    }
    // its temp roots are its own folder too (a Windows sandbox makes TEMP and TMP writable otherwise)
    const childEnv = { ...allowed, TEMP: dir, TMP: dir, TMPDIR: dir };
    let failure = null;
    // an abort ends the running codex through its own handle, never by a bare pid
    let child: ChildProcess | null = null;
    const end = () => {
      if (child && child.exitCode === null && child.signalCode === null) child.kill();
    };
    signal?.addEventListener('abort', end, { once: true });
    try {
      const saved = path.join(dir, CODEX_IMAGE_FILE);
      sending('codex exec');
      const r = await runProcess({ cmd: codex.cmd, args: [...codex.args, ...codexImageArgs(dir, { windowsSandbox })], cwd: dir, env: childEnv, input: codexPrompt(saved, prompt, { size, transparent }), timeoutMs: timeoutMs ?? CODEX_TIMEOUT_MS, onSpawn: (c) => {
        child = c;
        if (signal?.aborted) end();
      } });
      if (signal?.aborted) throw aborted();
      const tail = redact(`${r.stdout}\n${r.stderr}`.trim().slice(-600));
      if (r.error) throw codexFailure('codex-start-failed', `Could not start codex: ${redact(r.error)}`);
      if (r.timedOut) throw codexFailure('codex-timeout', `codex exec timed out after ${Math.round(r.durationMs / 1000)}s (process tree killed)`);
      const got = readCodexImage(saved);
      const outdated = got.missing && r.code !== 0 ? unknownOption(r.stderr) : null;
      if (outdated) throw codexOutdated(outdated);
      if (got.missing) throw codexFailure('codex-no-image', `codex exec finished (exit ${r.code}) but did not create ${file}.${tail ? ` Last output: ${tail}` : ''}`, { exit: r.code });
      if (!got.bytes) {
        const message = `codex exec finished (exit ${r.code}) but the file it saved ${got.problem}, so ${file} was not written.`;
        throw new CliError(message, 1, { error: { code: got.code, message } });
      }
      // Codex's image tool caps alpha below 255 as the Images API does
      const w = writeImage(file, got.bytes, transparent);
      made.push({ file, bytes: w.bytes });
      if (w.raised) alpha = ALPHA_RAISED;
    } catch (err) {
      failure = { err };
    } finally {
      signal?.removeEventListener('abort', end);
    }
    const problem = removeTemp(dir);
    if (failure) return stop(problem ? withLeftoverDir(failure.err, dir, redact(problem)) : failure.err);
    if (problem) notes.push(`the temp folder ${dir} could not be removed: ${redact(problem)}`);
  }
  if (alpha) notes.push(`alpha ${alpha}.`);
  return { model: 'codex', requestedModel: null, modelSource: undefined, notes, background: transparent ? 'transparent' : 'auto', base: undefined, alpha, made, short: null };
}
