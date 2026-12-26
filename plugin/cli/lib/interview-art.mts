// The Studio target gallery reads this game's scratch images. Only an explicit form post can start an
// image, through the same generator, receipt, usage ledger and provenance as "pixelriver image --purpose target".
import { randomInt } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeBuild } from './game-start.mts';
import { gameBriefKit } from './game-brief.page.mjs';
import { errorCode, field, isRecord } from './guards.mts';
import { accountImageProvider, accountImageShown } from './image-choice.mts';
import type { FetchLike } from './image.mts';
import { interviewServices } from './interview-services.mts';
import { findKeyShapes } from './key-shapes.mts';
import { linkOnTheWay, toPosix } from './paths.mts';
import { pictureInfo } from './picture-info.mts';
import { REVIEW_TAGS } from './play-review.mts';
import { decodePng, encodePng } from './png.mts';
import { readProject } from './project-root.mts';
import { fileHashNow, INTERVIEW_PICTURE, pictureSrc } from './recipe-home.mts';
import { rawHash } from './recipes/hash.mts';
import { outOfCreditsPolicy } from './services/credit-hold.mts';
import { ensureScratch, spendSummary } from './services/ledger.mts';
import { homeInside } from './services/relay.mts';
import { styleById } from './styles.mts';
import { DRAFTS_DIR, MAX_MARK_NOTE, MAX_PEN_POINTS, drawMarks, markFrom, sidecarsByOutput } from './targets.mts';

type Maker = 'codex' | 'openai';
type Job = { root: string; request: string; provider: Maker; startedAt: number; done: boolean; error?: string };
export type InterviewArtHolder = { interviewArt?: Job };
type Context = { home: string; env: Record<string, string | undefined>; state: InterviewArtHolder };
const refused = (error: string) => ({ ok: false, error } as const);
const closed = refused('Target images are available in a new game before its first build.');
const bad = refused('Check the image options and try again.');
const lost = refused('This request was already received. Check your images before starting another.');
export const interviewImageKinds = Object.freeze(['gameplay', 'character', 'menu', 'environment', 'other', 'reference']);
const sizes = ['1536x864', '864x1536', '1536x1024', '1024x1536', '1024x1024'];
const targetSizes = { default: '1536x864', character: '1024x1024' };
// An environment pin or a sidecar is untrusted text. Only expose public image model IDs.
const modelLabel = (id?: string | null) => id && /^gpt-image[-a-z0-9.]{0,64}$/.test(id) && !findKeyShapes(id).length ? id : null;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const dir = toPosix(DRAFTS_DIR);
const MB = 1024 * 1024;
const POINT_LIMIT = 12;
const ONE_FRAME = new Set([1]);
const BAD_CONTROLS = /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u;
type InterviewMark = { kind: 'keep' | 'change' } &
  ({ shape: 'pin'; at: number[] } | { shape: 'box'; box: number[] } | { shape: 'pen'; points: number[][] });
export type InterviewPoint = { tags: string[]; text: string; mark: InterviewMark | null };

/** Read NoteKit's shape exactly. Reject a malformed or overlong stroke before markFrom can trim or clamp it. */
function pointMark(raw: unknown): InterviewMark | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 3) return null;
  const { kind, shape } = raw;
  if (kind !== 'keep' && kind !== 'change') return null;
  const coords = (a: unknown, size: number) => Array.isArray(a) && a.length === size &&
    a.every((n: unknown) => typeof n === 'number' && n >= 0 && n <= 1);
  if (shape === 'pen') {
    if (!Array.isArray(raw.points) || raw.points.length > MAX_PEN_POINTS || !raw.points.every((p: unknown) => coords(p, 2))) return null;
  } else if (shape === 'pin' ? !coords(raw.at, 2) : shape !== 'box' || !coords(raw.box, 4)) return null;
  const m = markFrom({ ...raw, n: 1 }, ONE_FRAME);
  if (!m) return null;
  if (shape === 'pen' && m.points) return { kind, shape, points: m.points };
  if (shape === 'pin') return { kind, shape, at: m.box.slice(0, 2) };
  return { kind, shape: 'box', box: m.box };
}

/** The saved brief and a paid edit use the same numbered points, including notes without a drawing. */
export function interviewPoints(raw: unknown): InterviewPoint[] | null {
  if (!Array.isArray(raw) || raw.length > POINT_LIMIT) return null;
  const points: InterviewPoint[] = [];
  for (const item of raw) {
    if (!isRecord(item) || Object.keys(item).some((k) => !['tags', 'text', 'mark'].includes(k))) return null;
    const { tags, text } = item;
    if (!Array.isArray(tags) || tags.length > REVIEW_TAGS.length || new Set(tags).size !== tags.length ||
        !tags.every((t: unknown): t is string => REVIEW_TAGS.some(([id]) => t === id))) return null;
    if (typeof text !== 'string' || text.length > MAX_MARK_NOTE || findKeyShapes(text).length ||
        BAD_CONTROLS.test(text.replace(/[\r\n\t]/g, ''))) return null;
    const mark = pointMark(item.mark);
    if (!mark && (item.mark != null || (!tags.length && !text.trim()))) return null;
    points.push({ tags, text: text.trim(), mark });
  }
  return points;
}

function readPoints(raw: string | null) {
  if (raw === null) return [];
  if (Buffer.byteLength(raw) > 256 * 1024) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return interviewPoints(value);
  } catch { return null; }
}

/** The edit's own annotation file lives outside the gallery. The source picture stays untouched. */
function editNotes(root: string, ref: string, points: InterviewPoint[]) {
  const marks: Parameters<typeof drawMarks>[1] = [];
  const lines = points.map(({ tags, text, mark }, i) => {
    let action = '';
    if (mark) {
      const m = markFrom({ ...mark, n: 1 }, ONE_FRAME);
      if (!m) throw new Error('Invalid target mark');
      marks.push({ ...mark, box: m.box, label: i + 1 });
      action = mark.kind + ' (' + mark.shape + ', ' + m.where + ')';
    }
    return (i + 1) + '. ' + [action, tags.join(', '), text].filter(Boolean).join(' — ');
  });
  let overlay: Buffer | undefined;
  if (marks.length) {
    const info = pictureInfo(readFileSync(path.join(root, ref)));
    if (!info || !info.width || !info.height || Math.max(info.width, info.height) > 4096 || info.width * info.height > 8 * MB) return null;
    const { width, height } = info;
    const layer = { width, height, data: new Uint8Array(width * height * 4) };
    overlay = encodePng(drawMarks(layer, marks), { level: 1 });
  }
  const legend = marks.length ? ' Green marks show what to keep and red marks show what to change. Leave the annotations out of the result.' : '';
  return { overlay, words: '\n\nApply the following notes to the reference image.' + legend + '\n' + lines.join('\n') };
}

export const interviewLabel = (label: unknown): label is string =>
  typeof label === 'string' && label.length <= 60 && !BAD_CONTROLS.test(label) && !findKeyShapes(label).length;
const labelPath = (name: string) => '.pixelriver/drafts/labels/' + name + '.txt';
const titlePath = (name: string) => '.pixelriver/drafts/labels/' + name + '.title.txt';
const uiPath = (name: string) => '.pixelriver/drafts/labels/' + name + '.ui.txt';
const stylePath = (id: string) => '.pixelriver/drafts/labels/' + id + '.style.txt';
const validStyleId = (id: string) => !!styleById(id);
const { options } = gameBriefKit();
const validUiMode = (mode: string) => options.uiMode.includes(mode);
const validTitle = (title: string) => title.length <= 160 && !BAD_CONTROLS.test(title) && !findKeyShapes(title).length;
function caption(root: string, file: string, valid: (s: string) => boolean) {
  try {
    if (linkOnTheWay(root, file)) return;
    const full = path.join(root, file);
    const st = lstatSync(full, { throwIfNoEntry: false });
    if (!st?.isFile() || st.nlink !== 1 || st.size > 640) return;
    const value = readFileSync(full, 'utf8').trim();
    if (valid(value)) return value;
  } catch { /* A legacy or unavailable caption leaves the image usable. */ }
}

function writeDraft(root: string, file: string, data: string | Buffer) {
  if (linkOnTheWay(root, file)) throw new Error('Linked target directory');
  const full = path.join(root, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, data, { flag: 'wx', mode: 0o600 });
}

// A host can leave an unfinished or rejected preview in the gallery. Only a checked reply
// makes those exact bytes eligible as a gameplay target, even after the chat is closed.
const previewReceipt = (id: string) => '.pixelriver/drafts/.preview-' + id;
function checkedPreview(root: string, id: string) {
  const receipt = previewReceipt(id);
  if (linkOnTheWay(root, receipt)) return false;
  const st = lstatSync(path.join(root, receipt), { throwIfNoEntry: false });
  return st?.isFile() && st.nlink === 1 && st.size === 0;
}
export function recordInterviewPreview(root: string, id: string, uiMode?: string, styleId?: string) {
  if (!/^[0-9a-f]{24}$/.test(id)) throw new Error('Invalid preview ID');
  if (styleId !== undefined) {
    if (!validStyleId(styleId)) throw new Error('Invalid gallery style');
    if (caption(root, stylePath(id), validStyleId) !== styleId) writeDraft(root, stylePath(id), styleId);
  }
  if (uiMode !== undefined) {
    if (!validUiMode(uiMode)) throw new Error('Invalid UI mode');
    if (caption(root, uiPath(id), validUiMode) !== uiMode) writeDraft(root, uiPath(id), uiMode);
  }
  if (!checkedPreview(root, id)) writeDraft(root, previewReceipt(id), '');
}

function available(root: string | null, ctx: Context): root is string {
  return !!root && beforeBuild(root, readProject(root)) && !homeInside(ctx.home, [root]) &&
    !linkOnTheWay(root, dir) && !linkOnTheWay(root, '.pixelriver/images-meta');
}

/**
 * Whether the ChatGPT plan makes pictures here with nobody having chosen it: there is no OpenAI key, Codex is signed in
 * with ChatGPT (an API key in Codex is billed apart from the plan) and the game does not stop when credits run out, as
 * `pixelriver image` goes to Codex by itself. A choice for every game that cannot be read is not taken for none.
 */
async function planByDefault(root: string, ctx: Context): Promise<boolean> {
  try {
    if (accountImageProvider({ home: ctx.home }) !== undefined || outOfCreditsPolicy(root, 'openai') === 'stop') return false;
  } catch {
    return false;
  }
  const { codexSignIn, codexStatus } = await import('./image.mts');
  return codexStatus({ env: ctx.env, cwd: root }).usable && await codexSignIn({ env: ctx.env, cwd: root }) === 'chatgpt';
}

/** The owner's rule for the whole game, as the project holds it: nothing paid (services.paid=free-only). */
const noPaidCalls = (root: string) => field(readProject(root).services, 'paid') === 'free-only';

/**
 * What can make a picture here: `codex` where the game or the user chose their ChatGPT plan, or by default with no key
 * (no reference picture, no charge), `openai` with a connected key. A game that names Codex pays for none. Reads
 * metadata, never a key or an API.
 */
async function providers(root: string, ctx: Context): Promise<Maker[]> {
  const services: unknown = readProject(root).services;
  const selected = field(services, 'imageProvider');
  const allowance = field(field(services, 'openai'), 'allowance');
  const key = (await interviewServices(root, ctx)).providers.find((p) => p.id === 'openai')?.state;
  if (!selected && key === 'missing' && await planByDefault(root, ctx)) return ['codex'];
  const plan: Maker[] = [];
  if ((selected ?? accountImageShown({ home: ctx.home })) === 'codex') {
    const { codexStatus } = await import('./image.mts');
    if (codexStatus({ env: ctx.env, cwd: root }).usable) plan.push('codex');
  }
  if ((selected && selected !== 'openai') || noPaidCalls(root) || field(allowance, 'mode') === 'free-only') return plan;
  if (field(allowance, 'mode') === 'budget') {
    if (linkOnTheWay(root, '.pixelriver/spend.jsonl')) return plan;
    const spent = spendSummary(root, {}).byProvider.openai;
    for (const unit of ['usd', 'credits'] as const) {
      const cap = field(allowance, unit);
      if (typeof cap === 'number' && (spent?.[unit] ?? 0) >= cap) return plan;
    }
  }
  return key === 'configured' || key === 'verified' ? [...plan, 'openai'] : plan;
}

/** Only a raster file in the draft directory. IDs bind both the name and the bytes so a replacement cannot be sent
 * as a previously selected reference. The image server rechecks the current path, size and hash on every read. */
function draft(root: string, name: string) {
  const file = dir + '/' + name;
  if (!INTERVIEW_PICTURE.test(file) || findKeyShapes(name).length || linkOnTheWay(root, file)) return null;
  const full = path.join(root, file);
  const st = lstatSync(full, { throwIfNoEntry: false });
  if (!st?.isFile() || st.nlink !== 1 || st.size > 20 * MB) return null;
  const fd = openSync(full, 'r');
  const head = Buffer.alloc(128);
  try {
    const info = pictureInfo(head.subarray(0, readSync(fd, head)));
    if (!info || info.format !== path.extname(name).toLowerCase().slice(1).replace(/^jpg$/, 'jpeg')) return null;
  } finally { closeSync(fd); }
  const hash = fileHashNow(full);
  const src = hash && pictureSrc(root, { kind: 'draft', path: file, hash, bytes: st.size });
  if (!hash || !src) return null;
  const id = rawHash(file + '\n' + hash).slice(7, 31);
  const ours = /^(upload-)?([a-z]+)-\d{13}-\d{8}\.png$/.exec(name);
  const preview = /^style-[0-9a-f]{24}\.png$/.test(name) && checkedPreview(root, id);
  const source = ours ? (ours[1] ? 'upload' : 'generated') : preview ? 'generated' : 'draft';
  const kind = interviewImageKinds.find((k) => ours ? ours[2] === k : name.toLowerCase().includes(k)) ?? 'gameplay';
  const label = ours && caption(root, labelPath(name), interviewLabel);
  const menuTitle = kind === 'menu' && source === 'generated' ? caption(root, titlePath(name), validTitle) : undefined;
  // Host previews are accepted by content ID. A paid image has a unique filename before its bytes arrive.
  const uiMode = source === 'generated' ? caption(root, uiPath(preview ? id : name), validUiMode) : undefined;
  // Gallery targets remain paired after the request has left the short chat history.
  const styleId = preview ? caption(root, stylePath(id), validStyleId) : undefined;
  return { id, src, file, kind, source, hash, time: st.mtimeMs, ...(label ? { label } : {}),
    ...(uiMode ? { uiMode } : {}), ...(styleId ? { styleId } : {}),
    ...(menuTitle !== undefined ? { menuTitle } : {}) };
}

function drafts(root: string, only?: string) {
  if (linkOnTheWay(root, dir) || linkOnTheWay(root, '.pixelriver/images-meta')) return [];
  const base = path.join(root, dir);
  if (!lstatSync(base, { throwIfNoEntry: false })?.isDirectory()) return [];
  const meta = sidecarsByOutput(root);
  const names = only && INTERVIEW_PICTURE.test(only) ? [path.basename(only)] : readdirSync(base);
  return names.flatMap((name) => {
    try {
      const record = meta.get(dir + '/' + name);
      if (record?.purpose === 'asset') return [];
      const image = draft(root, name);
      const model = record?.purpose === 'target' && modelLabel(record.model);
      return image && (!only || image.id === only || image.file === only) ? [{ ...image, ...(model ? { model } : {}) }] : [];
    } catch {
      return []; // a draft being replaced does not hide its neighbours
    }
  }).sort((a, b) => b.time - a.time).map(({ time, ...image }) => image);
}

/** Recheck a saved choice by its relative file, or a reference by its ID. Never accept a caller-supplied path. */
export function interviewImage(root: string, idOrFile: string) {
  if (!INTERVIEW_PICTURE.test(idOrFile) && !/^[0-9a-f]{24}$/.test(idOrFile)) return null;
  try { return drafts(root, idOrFile)[0] ?? null; } catch { return null; }
}

const marker = (root: string, request: string) => path.join(root, '.pixelriver', 'drafts', '.interview-' + request);
const pending = (request: string) => ({ ok: true, pending: true, request } as const);
function status(root: string, request: string, job?: Job) {
  if (!uuid.test(request)) return bad;
  if (job?.root === root && job.request === request) {
    if (!job.done) return pending(request);
    if (job.error) return refused(job.error);
  }
  const file = marker(root, request);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.nlink !== 1 || stat.size > 200) return lost;
  const image = interviewImage(root, readFileSync(file, 'utf8'));
  return image ? { ok: true, image } as const : lost;
}

export async function interviewArt(root: string | null, query: URLSearchParams, ctx: Context) {
  try {
    if (!available(root, ctx)) return closed;
    const job = ctx.state.interviewArt;
    const request = query.get('request');
    if (request !== null) return status(root, request, job);
    const pin = ctx.env.PIXELRIVER_IMAGE_MODEL?.trim();
    const active = job?.root === root && !job.done ? job : null;
    return { ok: true, images: drafts(root), providers: await providers(root, ctx), ...(noPaidCalls(root) ? { noPaid: true } : {}),
      targetSizes, model: pin ? modelLabel(pin) || 'Configured model' : 'GPT Image (automatic)',
      pending: active?.request ?? null, pendingSince: active?.startedAt ?? null, pendingWith: active?.provider ?? null } as const;
  } catch {
    return refused('Could not open the target gallery. Check the project folder.');
  }
}

function uploadBytes(raw: string) {
  const body = raw.replace(/^data:image\/png;base64,/, '');
  if (!body || body.length > 4 * Math.ceil(8 * MB / 3)) return null;
  const bytes = Buffer.from(body, 'base64');
  if (bytes.length > 8 * MB || bytes.toString('base64') !== body) return null;
  const info = pictureInfo(bytes);
  if (info?.format !== 'png' || Math.max(info.width, info.height) > 4096 || info.width * info.height > 8 * MB) return null;
  try {
    // Save only the decoded pixels. A reference may later go to a provider. Never include the source file's metadata.
    const pixels = encodePng(decodePng(bytes));
    return pixels.length <= 20 * MB ? pixels : null;
  } catch { return null; }
}

function generationError(err: unknown, provider: Maker) {
  const code = field(field(field(err, 'details'), 'error'), 'code');
  if (provider === 'codex') {
    return code === 'codex-timeout' ? 'Codex took too long to make this image. Try again in a moment.'
      : 'Codex could not make this image. Check that it is signed in with ChatGPT and has usage left, then try again.';
  }
  if (code === 'no-credits') return 'OpenAI has no credits left. Check your balance or upload an image.';
  if (code === 'rate-limited') return 'OpenAI is busy. Wait a moment before making another image.';
  if (code === 'model-unavailable') return 'The image model is unavailable. Check your OpenAI model access.';
  if (code === 'invalid-key' || code === 'not-connected') return 'Check your OpenAI connection before generating.';
  return 'The image could not be completed. Check your gallery and OpenAI connection before trying again.';
}

/** The authenticated POST returns as soon as generation starts. Studio serializes posts, so waiting for OpenAI here
 * would also stop Agent chat. The exclusive marker records one click before the provider sees it, even across reloads. */
export async function interviewArtAction(root: string | null, form: URLSearchParams, ctx: Context, fetch?: FetchLike) {
  try {
    if (!available(root, ctx)) return closed;
    const action = form.get('action');
    const kind = form.get('kind');
    const upload = action === 'interview-upload';
    const label = (form.get('label') ?? '').trim();
    const allowed = ['token', 'action', 'kind', 'label', ...(upload ? ['image'] :
      ['prompt', 'provider', 'size', 'reference', 'lead', 'menuTitle', 'uiMode', 'points', 'request', 'confirm'])];
    if (!kind || !interviewImageKinds.includes(kind) || !interviewLabel(label) ||
        [...form.keys()].some((key) => !allowed.includes(key) || form.getAll(key).length !== 1)) return bad;
    const file = dir + '/' + (upload ? 'upload-' : '') + kind + '-' + Date.now() + '-' + randomInt(10000000, 100000000) + '.png';
    const out = path.join(root, file);
    if (upload) {
      const bytes = uploadBytes(form.get('image') ?? '');
      if (!bytes) return refused('Choose a PNG up to 8 MB and 8 megapixels, with neither side over 4096 pixels.');
      ensureScratch(root, { noLinks: true });
      if (label) writeDraft(root, labelPath(path.basename(file)), label);
      writeDraft(root, file, bytes);
      const image = interviewImage(root, file);
      return image ? { ok: true, image } as const : refused('The uploaded image could not be opened.');
    }

    const request = form.get('request');
    const prompt = form.get('prompt')?.trim();
    const size = form.get('size') ?? (kind === 'character' ? targetSizes.character : targetSizes.default);
    const ref = form.get('reference');
    const lead = form.get('lead');
    const menuTitle = form.get('menuTitle')?.trim();
    const uiMode = form.get('uiMode');
    const points = readPoints(form.get('points'));
    const maker = form.get('provider');
    const provider = maker === 'openai' || maker === 'codex' ? maker : null;
    if (action !== 'interview-generate' || form.get('confirm') !== 'generate' || !provider || (provider === 'codex' && ref) ||
        !request || !uuid.test(request) || !prompt || prompt.length > 4000 || findKeyShapes(prompt).length ||
        BAD_CONTROLS.test(prompt.replace(/[\r\n\t]/g, '')) || !points || (points.length && !ref) ||
        (menuTitle !== undefined && (kind !== 'menu' || !validTitle(menuTitle))) ||
        (uiMode !== null && (!['gameplay', 'menu', 'other'].includes(kind) || !validUiMode(uiMode))) ||
        (lead && (!ref || kind === 'gameplay' || !/^[0-9a-f]{24}$/.test(lead))) ||
        !sizes.includes(size) || kind === 'reference' || (ref && !/^[0-9a-f]{24}$/.test(ref))) return bad;

    if (lstatSync(marker(root, request), { throwIfNoEntry: false })) return status(root, request, ctx.state.interviewArt);
    if (!(await providers(root, ctx)).includes(provider)) return refused(provider === 'codex' ? 'Your ChatGPT plan is not available here. Check OpenAI in Settings.' : 'Check your OpenAI connection and project spending settings.');
    const { generateImage } = await import('./image.mts');
    if (!available(root, ctx)) return closed;
    const previous = ctx.state.interviewArt;
    if (previous?.root === root && !previous.done) {
      return previous.request === request ? pending(request) : refused('Wait for your current image before generating another.');
    }
    const reference = ref ? interviewImage(root, ref) : null;
    if (ref && !reference) return refused('The reference has changed. Choose it again.');
    // Markup applies to the first image. Only a revision of that same subject can
    // include a generated gameplay lead as the second visual reference.
    const main = lead ? interviewImage(root, lead) : null;
    if (lead && (main?.source !== 'generated' || main.kind !== 'gameplay' || main.label ||
      reference?.source !== 'generated' || reference.kind !== kind || (reference.label || '') !== label))
      return refused('Check your main image and the version you want to revise.');
    const refs = reference ? [reference.file] : [];
    if (main) refs.push(main.file);
    const notes = reference && points.length ? editNotes(root, reference.file, points) : { words: '', overlay: undefined };
    if (!notes) return refused('Mark up a picture up to 8 megapixels, with neither side over 4096 pixels.');
    ensureScratch(root, { noLinks: true });
    mkdirSync(path.dirname(out), { recursive: true });
    for (const part of ['assets-meta', 'spend.jsonl', 'services-state.json', 'recipes', 'recipes/runs']) {
      const rel = '.pixelriver/' + part;
      if (linkOnTheWay(root, rel)) return refused('Check the project scratch folder for links.');
      const stat = lstatSync(path.join(root, rel), { throwIfNoEntry: false });
      if (stat?.isFile() && stat.nlink !== 1) return refused('Check the project scratch folder for links.');
    }
    if (lstatSync(out, { throwIfNoEntry: false })) return bad;
    try {
      writeFileSync(marker(root, request), file, { flag: 'wx', mode: 0o600 });
    } catch (err) {
      if (errorCode(err) === 'EEXIST') return status(root, request, previous);
      throw err;
    }
    const markup = notes.overlay && '.pixelriver/drafts/markup/' + path.basename(file);
    if (markup && notes.overlay) writeDraft(root, markup, notes.overlay);
    if (label) writeDraft(root, labelPath(path.basename(file)), label);
    if (menuTitle !== undefined) writeDraft(root, titlePath(path.basename(file)), menuTitle);
    if (uiMode) writeDraft(root, uiPath(path.basename(file)), uiMode);
    const job: Job = { root, request, provider, startedAt: Date.now(), done: false };
    ctx.state.interviewArt = job;
    void generateImage({
      projectRoot: root, home: ctx.home, env: ctx.env, provider, ownerClicked: true, purpose: 'target', n: 1, size,
      prompt: prompt + notes.words, out, refs, markup, fetch,
    }).catch((err: unknown) => { job.error = generationError(err, provider); }).finally(() => { job.done = true; });
    return pending(request);
  } catch {
    return refused('The target image could not be saved. Check the game folder.');
  }
}
