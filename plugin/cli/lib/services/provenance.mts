// Provenance: when the agent generates or downloads an asset through a service, PixelRiver records which service,
// model, plan and license produced it in `pixelriver/provenance/<relpath>.json`. That directory is COMMITTED with the
// project, so `pixelriver services licenses` gives the same answer on any clone. Two git-ignored locations are read too:
// `.pixelriver/assets-meta/` (the records of `.pixelriver/` scratch files: drafts, bake-off candidates) and
// `.pixelriver/images-meta/` (the sidecars `pixelriver image` writes for every image). A record keeps the whole prompt and request body
// (recordSummary: redacted, base64 as notes, capped). A task-creating call is remembered in the git-ignored
// `.pixelriver/tasks/` (rememberTask), so the download of its result is recorded with the task's id, model and prompt.
//
// The directory is repo-controlled input: nothing is written through a symlink or junction, symlinked
// directories are not read, and what is written is safe to publish (no URL query strings, optional redactor).
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isoDateTime } from '../dates.mts';
import { CliError } from '../output.mts';
import { generatedBy, isInsideRel } from '../paths.mts';
import { errorCode, field, isRecord } from '../guards.mts';
import { ID_RE } from './cards.mts';
import { moveWithFallback } from './fsutil.mts';
import { projectPaths } from './home.mts';
import { assertNoLinkInChain, cliErr, ensureScratch, redactDeep, stripBom, writeJsonAtomic } from './ledger.mts';
import { makeRedactor } from './redact.mts';
import { commitRun, committedMatches, committedRunDir, listCommitted, namedByCommitted, originRuns, removeCommitted } from '../recipes/committed.mts';
import { hashFile } from '../recipes/hash.mts';
import { appendMoves } from '../recipes/moves.mts';
import { HASH_RE, RUN_ID_RE } from '../recipes/run-events.mts';

/**
 * The asset's path relative to the project root, with forward slashes. Relative inputs resolve against the
 * root (callers holding a cwd-relative path pass `path.resolve(p)`). Containment is lexical: anything that
 * lands outside the root (`..`, another drive, a UNC path) or is the root itself is refused.
 * @param [api] path implementation (tests pass `path.win32`)
 */
export function assetRelPath(projectRoot: string, assetFile: string, api: typeof path.posix = path): string {
  if (typeof assetFile !== 'string') throw cliErr('the asset path must be a string', 'provenance-invalid', 'pass the path of the asset file');
  const root = api.resolve(projectRoot);
  const rel = api.relative(root, api.resolve(root, assetFile));
  if (!isInsideRel(rel, api)) {
    throw cliErr(`"${assetFile}" is outside the project, so no provenance record is written for it`, 'asset-outside-project', 'write generated assets inside the project root (for example public/assets/)');
  }
  return rel.split(api.sep).join('/');
}

/** The project folders a game ships its source assets from (asset pages list their files). */
export const SHIPPED_SOURCE_DIRS = Object.freeze(['public', 'src/assets']);
/** Every folder whose files ship: the source folders and the `dist/` build output (the license gate checks all of them). */
export const SHIPPED_DIRS = Object.freeze([...SHIPPED_SOURCE_DIRS, 'dist']);

/**
 * True when a project-relative path is under one of `dirs` (case-insensitive, forward or back slashes, an optional
 * leading `./`).
 */
export function isUnderDirs(rel: unknown, dirs: readonly string[] = SHIPPED_DIRS) {
  if (typeof rel !== 'string') return false;
  const p = rel.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
  return dirs.some((d) => p.startsWith(`${d}/`));
}

/** A project-relative (forward-slash) path under the git-ignored `.pixelriver/` scratch folder. */
export function isScratchAsset(rel: unknown) {
  return String(rel).split('/')[0].toLowerCase() === '.pixelriver';
}

/**
 * The first existing component of `segments` (walked from `root`) that is a symbolic link or junction, as a
 * forward-slash path relative to `root`; null when none is. Missing components end the walk. A component that
 * cannot be inspected is an error rather than a pass.
 */
export function symlinkInChain(root: string, segments: string[]): string | null {
  let current = root;
  const walked: string[] = [];
  for (const seg of segments) {
    current = path.join(current, seg);
    walked.push(seg);
    let st;
    try {
      st = lstatSync(current);
    } catch (err) {
      if (errorCode(err) === 'ENOENT' || errorCode(err) === 'ENOTDIR') return null;
      throw cliErr(`${walked.join('/')} could not be inspected (${errorCode(err) || 'error'})`, 'provenance-unsafe', 'check the permissions of the pixelriver/ directory');
    }
    if (st.isSymbolicLink()) return walked.join('/');
  }
  return null;
}

/**
 * The first link or junction among `.pixelriver/<segments>` (a forward-slash path from the root), or null. `.pixelriver`
 * itself may be a link (some setups keep it on another drive), so the walk starts below it; with `noLinks` (gateway
 * mode) `.pixelriver` must not be one either.
 * @param segments path components below `.pixelriver`
 */
function scratchLink(root: string, segments: string[], { noLinks = false }: { noLinks?: boolean } = {}): string | null {
  if (noLinks) return symlinkInChain(root, ['.pixelriver', ...segments]);
  const below = symlinkInChain(path.join(root, '.pixelriver'), segments);
  return below === null ? null : `.pixelriver/${below}`;
}

/** The first link or junction on the way to a project-relative path (`.pixelriver` itself may be one, as in scratchLink). */
function linkOnPath(root: string, rel: string) {
  const segs = rel.split('/');
  return segs[0] === '.pixelriver' ? scratchLink(root, segs.slice(1)) : symlinkInChain(root, segs);
}

/**
 * The first link or junction among the folders that hold the record `writeAssetMeta` writes for `rel` (committed
 * `pixelriver/provenance/…`, or `.pixelriver/assets-meta/…` for a scratch file), or null.
 */
function recordFolderLink(root: string, rel: string, { noLinks = false }: { noLinks?: boolean } = {}) {
  const dirs = rel.split('/').slice(0, -1);
  return isScratchAsset(rel) ? scratchLink(root, ['assets-meta', ...dirs.slice(1)], { noLinks }) : symlinkInChain(root, ['pixelriver', 'provenance', ...dirs]);
}

/**
 * The record file of a `.pixelriver/` scratch file: its path below `.pixelriver/`, under `.pixelriver/assets-meta/`
 * (`.pixelriver/drafts/x.png`: `.pixelriver/assets-meta/drafts/x.png.json`).
 */
const scratchRecordFile = (dir: string, rel: string) => `${path.join(dir, ...rel.split('/').slice(1))}.json`;
/**
 * Where an older PixelRiver wrote that record: the whole path again below `.pixelriver/assets-meta/`
 * (`.pixelriver/assets-meta/.pixelriver/drafts/x.png.json`). Such a record is still read (readAllAssetMeta,
 * recordFileOf), and a record written again for the same file takes its place.
 */
const doubledRecordFile = (dir: string, rel: string) => `${path.join(dir, ...rel.split('/'))}.json`;

/** The refusal for a record that would be written through `link`. */
function recordLinkError(link: string) {
  const fix = link.startsWith('.pixelriver/') ? `make ${link} an ordinary folder` : `make ${link} an ordinary folder: provenance is committed with the project`;
  return cliErr(`${link} is a symbolic link or junction, so no provenance record is written through it`, 'provenance-symlink', fix);
}

const orNull = <T,>(v: T | undefined): T | null => (v === undefined ? null : v);

/**
 * The receipt a record names: the run, the step, the output's name, its `index` when it is one of a list port's
 * alternatives (absent otherwise), and the run's digest, which pins the receipt from outside it.
 */
export type ReceiptLink = { run: string; step: string; output: string; index?: number; digest: string };

/** A receipt link as a record keeps it: its strings and, when it has one, a whole index from 1; null when one is missing. */
function receiptRecord(v: unknown): ReceiptLink | null {
  if (!isRecord(v)) return null;
  const { run, step, output, index, digest } = v;
  if (typeof run !== 'string' || typeof step !== 'string' || typeof output !== 'string' || typeof digest !== 'string') return null;
  if (index !== undefined && !(typeof index === 'number' && Number.isInteger(index) && index >= 1)) return null;
  return { run, step, output, ...(index !== undefined ? { index } : {}), digest };
}

/**
 * What a hand record took the place of at a path a recipe run shipped to: `receipt`, the run's id (its receipt), and
 * `hash`, the content hash of the result that run shipped there. Such a record never names a recipe run's `receipt` (a
 * one-step command's, at most), so nothing takes it for the run's result, and the run's committed receipt stays while
 * it is named so.
 */
export type ReplacedLink = { receipt: string; hash: string };

/** A `replaced` link as a record keeps it: a run id and a content hash; null when either is missing or malformed. */
function replacedRecord(v: unknown): ReplacedLink | null {
  if (!isRecord(v) || typeof v.receipt !== 'string' || !RUN_ID_RE.test(v.receipt) || typeof v.hash !== 'string' || !HASH_RE.test(v.hash)) return null;
  return { receipt: v.receipt, hash: v.hash };
}

/** The runs whose receipts a record names: the receipt that made its file, and the run whose result it took the place of. */
function namedRuns(rec: Record<string, unknown> | null): string[] {
  const runs = [receiptRecord(rec?.receipt)?.run, replacedRecord(rec?.replaced)?.receipt];
  return [...new Set(runs.filter((r) => r !== undefined))];
}

/**
 * The content hash (recipes/hash.mts: CRLF read as LF in a text file) of a regular file inside the project, never
 * through a link; null when it is not one or cannot be read.
 */
function contentHash(root: string, rel: string): string | null {
  const file = path.join(root, ...rel.split('/'));
  try {
    if (linkOnPath(root, rel) || !lstatSync(file).isFile()) return null;
    return hashFile(file).hash;
  } catch {
    return null;
  }
}

/**
 * A request URL without credentials, query string or fragment: committed files must not carry them. `URL`
 * objects and other non-strings are turned into text first; protocol-relative (`//user:pw@host/…`) URLs
 * lose their credentials too. Known limitation: a password holding an unencoded `/` or `?` is cut at that
 * character, so part of it can stay (the call's redactor still masks its own credential's values in the record).
 */
export function scrubUrl(url: unknown): string | null {
  if (url === undefined || url === null) return null;
  let text;
  try {
    text = url instanceof URL ? url.href : String(url);
  } catch {
    return null; // not printable: record nothing rather than guess
  }
  return text.replace(/^((?:[a-z][a-z0-9+.-]*:)?\/\/)[^/?#]*@/i, '$1').replace(/[?#][\s\S]*$/, '');
}

/**
 * The palette a cleaned sprite was snapped to, as a record keeps it: `{ source, colours }` (the palette file or page
 * as a project path, or `inline`, and its colour count), or null for a clean without a snap.
 */
function paletteRecord(palette: unknown) {
  if (!isRecord(palette)) return null;
  const colours = Number(palette.colours);
  return { source: typeof palette.source === 'string' ? palette.source.slice(0, 300) : null, colours: Number.isInteger(colours) && colours >= 0 ? colours : null };
}

/**
 * What `pixelriver image --transparent` found in the file it delivered: see-through pixels, none, or not checked (a
 * format whose pixels it does not read). A fact about that file, so a record keeps it on a move and a derived file's
 * record never gets it (deriveAssetMeta).
 */
export type DeliveredBackground = 'transparent' | 'opaque' | 'not checked';
const DELIVERED_BACKGROUNDS: ReadonlySet<unknown> = new Set(['transparent', 'opaque', 'not checked']);

/**
 * The license a record keeps. `plan` (the card entry applied) and `planKnown` (false: the plan was unknown, so the most
 * restrictive entry was applied) are kept when given, so the license report can tell a guess from the plan's own terms.
 */
function licenseRecord(license: unknown) {
  if (!isRecord(license)) return null;
  return {
    commercial: orNull(license.commercial),
    summary: orNull(license.summary),
    obligations: Array.isArray(license.obligations) ? license.obligations.filter((o) => typeof o === 'string') : [],
    source: orNull(license.source),
    checked: orNull(license.checked),
    ...(typeof license.plan === 'string' && license.plan ? { plan: license.plan } : {}),
    ...(typeof license.planKnown === 'boolean' ? { planKnown: license.planKnown } : {}),
  };
}

// ------------------------------------------------------------------------------------ request summaries

/** Longest string kept whole in a record's request summary (UTF-8 bytes); a longer one is cut, with a marker. */
export const MAX_FIELD_BYTES = 64 * 1024;
/** Largest request summary (serialized JSON bytes); over it only the purpose and the prompt are kept, with a marker. */
export const MAX_SUMMARY_BYTES = 256 * 1024;
/** A base64 value longer than this (a whole string, or a data: URL's payload) is recorded as `<base64, N bytes, sha256 HEX>`. */
const MAX_BASE64_CHARS = 256;
const MAX_SUMMARY_DEPTH = 32;
const MAX_KEY_CHARS = 200;
/** The `sk-` backstop of the redactor, applied to every summary string even when the caller has no redactor. */
const BACKSTOP = makeRedactor([]).redact;
/** A base64 data URL up to its comma (bounded parts). */
const DATA_URL_RE = /^data:([a-z0-9!#$&^_.+-]{1,127}\/[a-z0-9!#$&^_.+-]{1,127})?(?:;[a-z0-9!#$&^_.+-]{1,127}(?:=[^,;]{0,200})?){0,8};base64,/i;
/** Unbroken base64 or base64url (no whitespace: a long prompt of plain words is never mistaken for one). */
const BASE64_RE = /^[A-Za-z0-9+/_-]+={0,2}$/;
/** Words joined by `_` or `-`, all in one case (`part_1_part_2…`, `SOME_LONG_NAME`). */
const WORD_TOKEN_RE = /^(?:[a-z0-9]+(?:[_-][a-z0-9]+)+|[A-Z0-9]+(?:[_-][A-Z0-9]+)+)$/;
/** A string that is one URL (its query string and credentials are dropped, as from `request.url`). */
const WHOLE_URL_RE = /^(?:[a-z][a-z0-9+.-]*:)?\/\/\S+$/i;
/** In summary text: controls except tab and line feed, format characters (bidi, zero-width) and line/paragraph separators. */
const UNSAFE_TEXT_RE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu;
/** In a key: every control, format and separator character (line feeds too). */
const UNSAFE_KEY_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
/** A text redactor: the caller's, or the `sk-` backstop. */
type Redact = (text: string) => string;
/**
 * An invisible character as a visible `\u{200B}` escape: never deleted (that would rejoin a key split by one). Only a
 * replace of a one-character pattern (UNSAFE_TEXT_RE, UNSAFE_KEY_RE) calls it, so `c` is never empty.
 */
const escapeChar = (c: string) => `\\u{${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}}`;

/**
 * `<base64, N bytes, sha256 HEX>` (with the media type of a data: URL) for a long base64 value, else null. The hash is
 * of the decoded bytes, so a record names exactly which file was sent (an image-to-3D call's concept image).
 */
function base64Note(s: string): string | null {
  if (s.length <= MAX_BASE64_CHARS) return null;
  const m = DATA_URL_RE.exec(s);
  const payload = m ? s.slice(m[0].length) : s;
  if (payload.length <= MAX_BASE64_CHARS || !BASE64_RE.test(payload)) return null;
  // a long snake_case or kebab-case token in one case is words, not encoded bytes (a data: URL is always encoded)
  if (!m && WORD_TOKEN_RE.test(payload)) return null;
  const pad = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  const sha = createHash('sha256').update(Buffer.from(payload, 'base64')).digest('hex');
  return `<base64${m?.[1] ? ` ${m[1].toLowerCase()}` : ''}, ${Math.floor((payload.length * 3) / 4) - pad} bytes, sha256 ${sha}>`;
}

/** Text cut to MAX_FIELD_BYTES on a character boundary: `{ truncated: true, bytes, text }`, or the text when it fits. */
function capText(t: string): string | { truncated: boolean; bytes: number; text: string } {
  if (t.length * 3 <= MAX_FIELD_BYTES) return t; // a UTF-16 unit is at most 3 UTF-8 bytes
  const bytes = Buffer.byteLength(t, 'utf8');
  if (bytes <= MAX_FIELD_BYTES) return t;
  const buf = Buffer.from(t, 'utf8');
  let end = MAX_FIELD_BYTES;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end--; // never split a character
  return { truncated: true, bytes, text: buf.subarray(0, end).toString('utf8') };
}

/**
 * One summary string as it is recorded: a long base64 value becomes a note (so an upload, or a key hidden in one, never
 * reaches the record); a lone URL loses its query and credentials; the redactor runs; CR LF becomes LF and other
 * invisible characters become `\u{…}` escapes; the redactor runs again; then the length cap.
 */
function cleanText(s: string, red: Redact) {
  const note = base64Note(s);
  if (note) return note;
  const url = WHOLE_URL_RE.test(s) ? (scrubUrl(s) ?? '') : s;
  // a key split by invisible characters (zero-width space, soft hyphen) is still a key: when the text without them
  // holds a secret, the joined text is what gets redacted and recorded
  // format characters and the invisible fillers and selectors outside them (U+034F, U+115F, U+1160, U+17B4-17B5,
  // U+180B-180F, U+3164, U+FE00-FE0F, U+FFA0)
  const joined = url.replace(/[\p{Cf}\u034F\u115F\u1160\u17B4\u17B5\u180B-\u180F\u3164\uFE00-\uFE0F\uFFA0]/gu, '');
  const text = joined !== url && red(joined) !== joined ? red(joined) : url;
  return capText(red(red(text).replace(/\r\n?/g, '\n').replace(UNSAFE_TEXT_RE, escapeChar)));
}

function cleanKey(k: string, red: Redact) {
  const t = red(red(String(k)).replace(UNSAFE_KEY_RE, escapeChar));
  return t.length > MAX_KEY_CHARS ? `${t.slice(0, MAX_KEY_CHARS)}…` : t;
}

/**
 * A request summary as a provenance record keeps it: the whole prompt and body, made safe to commit. Every string
 * (keys too) passes `redact` (the caller's, built from the secrets it resolved) and the `sk-` backstop; a base64 value
 * longer than MAX_BASE64_CHARS (an image upload, a b64 field, a data: URL) becomes `<base64[ type], N bytes, sha256 HEX>`; a string
 * that is a URL loses its query string and credentials; control and invisible characters are escaped (`\u{200B}`;
 * tab and line feed stay, CR LF becomes LF); a string over MAX_FIELD_BYTES becomes `{ truncated: true, bytes, text }`
 * (its first 64 KiB); nesting deeper than 32 levels becomes `<too deep>`. A summary still over MAX_SUMMARY_BYTES is
 * replaced by `{ truncated: true, bytes, purpose?, prompt? }`. Applying it again changes nothing.
 * @returns null for null or undefined
 */
export function recordSummary(value: unknown, { redact }: { redact?: (text: string) => string } = {}): any {
  if (value === undefined || value === null) return null;
  const red = (t: string) => BACKSTOP(typeof redact === 'function' ? String(redact(t)) : t);
  const walk = (v: unknown, depth: number): unknown => {
    if (typeof v === 'string') return cleanText(v, red);
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v === 'boolean' || v === null) return v;
    if (typeof v !== 'object') return null;
    if (ArrayBuffer.isView(v)) return `<binary, ${v.byteLength} bytes>`;
    if (depth >= MAX_SUMMARY_DEPTH) return '<too deep>';
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    const entries = [];
    for (const [k, x] of Object.entries(v)) {
      if (x === undefined || typeof x === 'function' || typeof x === 'symbol') continue;
      entries.push([cleanKey(k, red), walk(x, depth + 1)]);
    }
    return Object.fromEntries(entries); // own keys, `__proto__` included
  };
  const out = walk(value, 0);
  let bytes;
  try {
    bytes = Buffer.byteLength(JSON.stringify(out) ?? '');
  } catch {
    bytes = Infinity;
  }
  if (bytes <= MAX_SUMMARY_BYTES) return out;
  const kept: { truncated: boolean; bytes: number; purpose?: string; prompt?: unknown } = { truncated: true, bytes };
  if (isRecord(out) && typeof out.purpose === 'string') kept.purpose = out.purpose;
  const prompt = promptFields(out).find((f) => f.name === 'prompt');
  if (prompt) kept.prompt = prompt.value;
  return kept;
}

const PROMPT_KEYS = ['prompt', 'text', 'input'];
/** One prompt a request summary holds (promptFields). */
export type PromptField = { name: string; text: string; value: unknown; truncated?: boolean; bytes?: unknown; task?: string };
const MAX_TASK_CHAIN = 3;
/** A prompt value as text: a string, or the text of a `{ truncated, bytes, text }` marker. */
const textOf = (v: unknown): string | undefined => (typeof v === 'string' ? v : isRecord(v) && v.truncated === true && typeof v.text === 'string' ? v.text : undefined);

/**
 * The prompts a request summary holds, main prompt first: `{ name, text, value, truncated?, bytes?, task? }`. Looked up
 * in the summary itself (a `pixelriver image` summary; a legacy summary that is the prompt), its JSON `body` and its `form`
 * fields, then the request that created the task (`task`, from rememberTask) and that task's own `parent` chain. The
 * main prompt is a `prompt`, `text` or `input` string (named `prompt`); other string fields whose name holds `prompt`
 * (`texture_prompt`, `negative_prompt`, …) follow under their own names. `task` names the task a prompt came from.
 */
export function promptFields(summary: unknown): PromptField[] {
  const main: PromptField[] = [];
  const extra: PromptField[] = [];
  const seen = new Set();
  const add = (list: PromptField[], name: string, value: unknown, task: string | undefined) => {
    const text = textOf(value);
    if (text === undefined || !text.trim() || seen.has(text)) return;
    seen.add(text);
    list.push({ name, text, value, ...(isRecord(value) ? { truncated: true, bytes: value.bytes } : {}), ...(task ? { task } : {}) });
  };
  const visit = (s: unknown, task: string | undefined, depth: number): void => {
    if (textOf(s) !== undefined) return add(main, 'prompt', s, task);
    if (!isRecord(s) || depth > MAX_TASK_CHAIN) return;
    const places = [s, s.body, s.form].filter(isRecord);
    for (const c of places) {
      const key = PROMPT_KEYS.find((k) => Object.hasOwn(c, k) && textOf(c[k]) !== undefined);
      if (key) add(main, 'prompt', c[key], task);
    }
    for (const c of places) for (const [k, v] of Object.entries(c)) if (!PROMPT_KEYS.includes(k) && /prompt/i.test(k)) add(extra, k, v, task);
    for (let t = s.task, d = depth + 1; isRecord(t) && d <= MAX_TASK_CHAIN; t = t.parent, d++) visit(t.summary, typeof t.id === 'string' ? t.id : task, d);
  };
  visit(summary, undefined, 0);
  return [...main, ...extra];
}

// ---------------------------------------------------------------------------------------- task ids

/**
 * Where a vendor's answer names its task (job) id, in order: Meshy's create answer `result`, Tripo's `data.task_id`, and
 * the common shapes. A bare `id` (or `data.id`) counts only next to a `status` string (a job object), so a chat answer's
 * id is not taken for a task.
 */
const TASK_ID_PATHS = Object.freeze(['task_id', 'taskId', 'data.task_id', 'data.taskId', 'output.task_id', 'result', 'job_id', 'jobId', 'id', 'data.id']);
/** Where an answer (and then the request) names the model, in order (Meshy `ai_model`, Tripo `model_version`). */
const MODEL_PATHS = Object.freeze(['model', 'ai_model', 'model_id', 'model_version', 'data.model', 'data.ai_model', 'data.model_id', 'data.model_version']);
/** A task id: 8 to 128 characters of letters, digits and `._:-`, with at least one digit (so `"success"` is none). */
const TASK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;
/** A task id that can name a file (no dot or colon). */
const TASK_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;
/** A model id: one line, no control or format characters, at most 128 characters (a URL is not a model). */
const MODEL_RE = /^[^\s\p{Cc}\p{Cf}][^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{0,127}$/u;
/** Most remembered tasks kept per provider; the oldest are removed. */
export const MAX_REMEMBERED_TASKS = 200;

/** `a.b` read by own properties of plain objects only. */
function valueAt(obj: unknown, dotPath: string): unknown {
  let cur = obj;
  for (const seg of dotPath.split('.')) {
    if (!isRecord(cur) || !Object.hasOwn(cur, seg)) return undefined;
    cur = cur[seg];
  }
  return cur;
}

/**
 * The task id a parsed answer names (TASK_ID_PATHS), or undefined.
 */
export function taskIdOf(json: unknown): string | undefined {
  for (const p of TASK_ID_PATHS) {
    const raw = valueAt(json, p);
    const id = typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? String(raw) : raw;
    if (typeof id !== 'string' || !TASK_ID_RE.test(id) || !/\d/.test(id)) continue;
    if (/^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(id)) continue; // a date or a time is no task id
    if (p === 'id' || p.endsWith('.id')) {
      const owner = p === 'id' ? json : valueAt(json, p.slice(0, -'.id'.length));
      if (typeof field(owner, 'status') !== 'string') continue;
    }
    return id;
  }
  return undefined;
}

/**
 * The model a parsed answer or request body names (MODEL_PATHS), or undefined.
 */
export function modelOf(json: unknown): string | undefined {
  for (const p of MODEL_PATHS) {
    const v = valueAt(json, p);
    if (typeof v === 'string' && MODEL_RE.test(v.trim()) && !v.includes('://')) return v.trim();
  }
  return undefined;
}

/**
 * The task ids a URL may name: each path segment (percent-decoded), and the segment without its file extension.
 */
export function taskCandidates(url: URL | string): string[] {
  let pathname;
  try {
    pathname = (url instanceof URL ? url : new URL(String(url))).pathname;
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const raw of pathname.split('/')) {
    let seg;
    try {
      seg = decodeURIComponent(raw);
    } catch {
      continue;
    }
    for (const c of [seg, seg.replace(/\.[A-Za-z0-9]{1,8}$/, '')]) if (TASK_FILE_RE.test(c) && /\d/.test(c) && !out.includes(c)) out.push(c);
  }
  return out;
}

const tasksDir = (root: string, provider: string) => path.join(projectPaths(root).scratch, 'tasks', provider);

/**
 * A remembered task, by the first of `candidates` that is one: `.pixelriver/tasks/<provider>/<id>.json` (never through a link)
 * whose `id` and `provider` match. Null when none is.
 */
export function recallTask(projectRoot: string, provider: string, candidates: string[]): Record<string, any> | null {
  if (typeof provider !== 'string' || !ID_RE.test(provider)) return null;
  const root = path.resolve(projectRoot);
  for (const id of Array.isArray(candidates) ? candidates : []) {
    if (typeof id !== 'string' || !TASK_FILE_RE.test(id)) continue;
    try {
      if (scratchLink(root, ['tasks', provider, `${id}.json`])) continue;
    } catch {
      continue;
    }
    const data = readObject(path.join(tasksDir(root, provider), `${id}.json`));
    if (data && data.id === id && data.provider === provider) return data;
  }
  return null;
}

/** The remembered task a request names in a `…task_id` / `…taskId` field (Meshy `preview_task_id`, …), or null. */
function parentTask(root: string, provider: string, summary: unknown) {
  for (const c of [summary, field(summary, 'body'), field(summary, 'form')]) {
    if (!isRecord(c)) continue;
    for (const [k, v] of Object.entries(c)) {
      if (!/task_?id$/i.test(k) || typeof v !== 'string') continue;
      const found = recallTask(root, provider, [v]);
      if (found) return trimChain(found, 2, { memory: true });
    }
  }
  return null;
}

/**
 * A task entry with its `parent` chain cut so the whole chain is at most MAX_TASK_CHAIN tasks deep. What a task
 * remembers for receipts (the files it uploaded, `inputs`, and what its call cost, `cost`) stays in the git-ignored
 * task memory (`memory`: a parent kept there keeps them) and never reaches a record, which names its request only.
 */
function trimChain(task: Record<string, unknown>, depth: number, { memory = false }: { memory?: boolean } = {}): Record<string, unknown> {
  const { parent, provider: _provider, inputs, cost, ...rest } = task;
  const kept = memory ? { ...(inputs !== undefined ? { inputs } : {}), ...(cost !== undefined ? { cost } : {}) } : {};
  return depth < MAX_TASK_CHAIN && isRecord(parent) ? { ...rest, ...kept, parent: trimChain(parent, depth + 1, { memory }) } : { ...rest, ...kept };
}

/**
 * A remembered task as a record's `request.summary.task`: `{ id, capability, model, method, url, summary, at, parent? }`.
 * @param task recallTask's answer
 */
export const taskForRecord = (task: Record<string, any>) => trimChain(task, 1);

/**
 * A file a task-creating call uploaded, as the task memory keeps it: the receipt's input name (`dataFile`, `upload`),
 * its project path (or null with `outside` and its base name), its content hash and raw size.
 */
export type TaskUpload = { name: string; path: string; hash: string; bytes: number } | { name: string; path: null; outside: true; file: string; hash: string; bytes: number };
const TASK_HASH_RE = /^sha256:[0-9a-f]{64}$/;

/** Most uploads a download's receipt lists from its remembered chain. */
export const MAX_TASK_UPLOADS = 16;

/**
 * The uploads a remembered task and its `parent` chain (read from disk: untrusted; at most MAX_TASK_CHAIN tasks) list,
 * the task's own first, each checked (an entry of another shape is left out) and each once, at most MAX_TASK_UPLOADS.
 */
export function taskUploads(task: unknown): TaskUpload[] {
  const out: TaskUpload[] = [];
  const seen = new Set<string>();
  const add = (u: TaskUpload) => {
    const key = `${u.path ?? `outside:${u.file}`}|${u.hash}`;
    if (seen.has(key) || out.length >= MAX_TASK_UPLOADS) return;
    seen.add(key);
    out.push(u);
  };
  for (let t: unknown = task, depth = 0; isRecord(t) && depth < MAX_TASK_CHAIN; t = t.parent, depth++) {
    for (const e of Array.isArray(t.inputs) ? t.inputs : []) {
      if (!isRecord(e) || typeof e.name !== 'string' || typeof e.hash !== 'string' || !TASK_HASH_RE.test(e.hash) || typeof e.bytes !== 'number' || !Number.isInteger(e.bytes) || e.bytes < 0) continue;
      if (typeof e.path === 'string' && e.path && !e.path.split('/').includes('..') && !path.isAbsolute(e.path)) add({ name: e.name, path: e.path, hash: e.hash, bytes: e.bytes });
      else if (e.path === null && e.outside === true && typeof e.file === 'string' && e.file && !/[\/]/.test(e.file)) add({ name: e.name, path: null, outside: true, file: e.file, hash: e.hash, bytes: e.bytes });
    }
  }
  return out;
}

/** What a task-creating call cost, as its spend line had it: its figures, whether they were estimated, its usage. */
export type TaskCost = { usd?: number; credits?: number; estimated?: boolean; usage?: unknown };

/** The cost a remembered task (read from disk: untrusted) keeps, or null when it has no figure (never an invented one). */
export function taskCost(task: unknown): TaskCost | null {
  const c = field(task, 'cost');
  if (!isRecord(c)) return null;
  const figures = {
    ...(typeof c.usd === 'number' && Number.isFinite(c.usd) ? { usd: c.usd } : {}),
    ...(typeof c.credits === 'number' && Number.isFinite(c.credits) ? { credits: c.credits } : {}),
  };
  if (!Object.keys(figures).length) return null;
  return { ...figures, ...(c.estimated === true ? { estimated: true } : {}), ...(c.usage !== undefined && c.usage !== null ? { usage: c.usage } : {}) };
}

/**
 * Remember a task-creating call in the git-ignored `.pixelriver/tasks/<provider>/<task id>.json`: its capability, model,
 * method, URL (no query) and request summary (recordSummary, redacted), plus the remembered task its body names in a
 * `…task_id` field (`parent`, at most 3 deep). A later download whose URL names the task id (`…/tasks/<id>/output/
 * model.glb`) is recorded with that task's id, model and prompt, and its receipt lists the files the call uploaded
 * (`inputs`, TaskUpload: kept here only, never in a record) and what the call cost (`cost`, the spend line's figures; a
 * download of the job names it). Nothing is written through a link. At most
 * MAX_REMEMBERED_TASKS files per provider are kept. Returns the file, or null for an id that cannot name one.
 */
export function rememberTask(projectRoot: string, provider: string, task: { id: string; capability?: string; model?: string; method?: string; url?: string; summary?: unknown; inputs?: TaskUpload[]; cost?: TaskCost | null }, { redact, now, noLinks = false }: { redact?: (t: string) => string; now?: Date | number | string; noLinks?: boolean } = {}): string | null {
  if (typeof provider !== 'string' || !ID_RE.test(provider) || !isRecord(task) || typeof task.id !== 'string' || !TASK_FILE_RE.test(task.id)) return null;
  const root = path.resolve(projectRoot);
  ensureScratch(root, { noLinks });
  const link = scratchLink(root, ['tasks', provider, `${task.id}.json`], { noLinks });
  if (link) throw cliErr(`${link} is a symbolic link or junction, so the task was not remembered through it`, 'provenance-symlink', `make ${link} an ordinary ${link.endsWith('.json') ? 'file' : 'folder'}`);
  const parent = parentTask(root, provider, task.summary);
  const entry = {
    id: task.id,
    provider,
    capability: orNull(task.capability),
    model: orNull(task.model),
    method: orNull(task.method),
    url: scrubUrl(task.url),
    summary: recordSummary(task.summary, { redact }),
    at: isoDateTime(now === undefined ? new Date() : new Date(now)),
    ...(parent && parent.id !== task.id ? { parent } : {}),
    ...(Array.isArray(task.inputs) && task.inputs.length ? { inputs: taskUploads({ inputs: task.inputs }) } : {}),
    ...(taskCost(task) ? { cost: taskCost(task) } : {}),
  };
  const dir = tasksDir(root, provider);
  const file = path.join(dir, `${task.id}.json`);
  writeJsonAtomic(file, redactDeep(entry, redact), { tmpDir: projectPaths(root).scratch });
  pruneTasks(dir);
  return file;
}

/** Keep the newest MAX_REMEMBERED_TASKS task files of a folder. Best effort. */
function pruneTasks(dir: string) {
  let names;
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return;
  }
  if (names.length <= MAX_REMEMBERED_TASKS) return;
  const aged = names.map((n): [string, number] => {
    try {
      return [n, lstatSync(path.join(dir, n)).mtimeMs];
    } catch {
      return [n, 0];
    }
  });
  aged.sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1));
  for (const [n] of aged.slice(0, names.length - MAX_REMEMBERED_TASKS)) {
    try {
      rmSync(path.join(dir, n), { force: true });
    } catch {
      // the next call tries again
    }
  }
}

/**
 * Write `pixelriver/provenance/<posix relpath>.json` for a generated or downloaded asset (the asset file itself
 * need not exist yet). Facts the caller does not have are recorded as `null`, never guessed.
 *
 * The file is committed, so it is kept safe to publish: `request.url` loses any credentials, query string
 * and fragment; `request.summary` keeps the whole prompt and body as `recordSummary` makes them (redacted with
 * `opts.redact` and the `sk-` backstop, base64 blobs as notes, invisible characters escaped, 64 KiB per string,
 * 256 KiB in all, with `truncated: true, bytes: N` markers); and `opts.redact` is a second pass over every string.
 * The broker must pass `redact` (built from the secrets it resolved).
 *
 * Nothing is written through a symlink or junction in `pixelriver/provenance/…` (refused with `provenance-symlink`).
 * The temp file is created in `.pixelriver/` (the git-ignored scratch dir) and renamed into place, so a crash
 * never leaves a temp file in the committed directory; only if that rename crosses volumes (EXDEV) is it
 * staged next to the target under a dot-prefixed name, and removed on failure. The symlink check and the write are separate steps; this guards against a cloned
 * repo shipping a link, not against a hostile process racing us on the same machine.
 * The record also says `hash`, the asset's content hash (recipes/hash.mts) when it is a regular file inside the project
 * (null otherwise, or when it is reached through a link), and `receipt`, the receipt its command wrote (`meta.receipt`:
 * `{ run, step, output, digest }`, else null), and `recipe` (`{ id, revision }`) when a recipe shipped it. A hand record at
 * a path a recipe run shipped to says instead what it took the place of (`meta.replaced`: ReplacedLink; refused beside a
 * recipe run's receipt, or malformed): the run's committed receipt stays, and is committed again from this machine's run
 * when it is sealed here (a retire took it away). A one-step command's record written over a record that names such a
 * link (a recipe run's own record, or one in its place), whose receipt read none of that result, keeps the link beside
 * its receipt: the file took the result's place as a hand record's does. A record that replaces one naming another
 * receipt (either way) takes that receipt's committed copy away when no record names it any more. `pinned` (a moved
 * record) is the hash the record keeps in place of the file's hash now.
 * @param assetFile absolute, or relative to `projectRoot`
 * @param meta `palette` (a cleaned sprite's snap, null for none) is
 *   recorded only when the key is given; so is `deliveredBackground` (what the delivered file showed: DeliveredBackground,
 *   any other value left out)
 *   `rename` is a test hook; `noLinks` (gateway mode) also refuses a `.pixelriver` that is a link (the temp file is staged there)
 * @returns the sidecar path
 */
export function writeAssetMeta(projectRoot: string, assetFile: string, meta: {
    provider?: string; capability?: string; credential?: string; plan?: string;
    license?: unknown;
    model?: string; taskId?: string; request?: { method?: string | null; url?: string | null; summary?: unknown }; createdAt?: string; derivedFrom?: unknown;
    palette?: { source: string; colours: number } | null; deliveredBackground?: DeliveredBackground;
    receipt?: ReceiptLink | null; recipe?: { id: string; revision: number } | null; replaced?: ReplacedLink | null;
  }, { redact, now, rename, noLinks = false, pinned }: { redact?: (text: string) => string; now?: Date | number | string; rename?: typeof import('node:fs').renameSync; noLinks?: boolean; pinned?: string } = {}): string {
  if (!isRecord(meta) || typeof meta.provider !== 'string' || !meta.provider.trim()) {
    throw cliErr('a provenance record needs a provider', 'provenance-invalid', 'pass { provider, capability, … } as the third argument');
  }
  const given = meta.replaced === undefined || meta.replaced === null ? null : replacedRecord(meta.replaced);
  if (meta.replaced !== undefined && meta.replaced !== null && !given) {
    throw cliErr('a provenance record\'s replaced link names the recipe run whose result it took the place of and that result\'s hash', 'provenance-invalid', 'pass replaced: { receipt: "<run id>", hash: "sha256:<64 hex>" }');
  }
  // a recipe run's record names its receipt; one that took the place of a run's result is a hand record, or a one-step
  // command's (below): never both a recipe run's receipt and a replaced link
  if (given && meta.receipt && isRecord(meta.recipe)) {
    throw cliErr('a provenance record names the receipt of the recipe run that shipped its file or the recipe run whose result it took the place of, never both', 'provenance-invalid', 'pass receipt and recipe for a file a recipe run shipped, replaced for a record in place of a shipped result');
  }
  if (pinned !== undefined && !HASH_RE.test(pinned)) throw cliErr('a pinned hash is "sha256:<64 hex>"', 'provenance-invalid', 'pass the hash the record pinned');
  const root = path.resolve(projectRoot);
  const rel = assetRelPath(root, assetFile);
  const { provenanceDir: committedDir, scratchAssetsMetaDir, scratch } = projectPaths(root);
  // A file under .pixelriver/ (a draft, a bake-off candidate) is never shipped: its record stays in the git-ignored
  // .pixelriver/assets-meta/ (read by readAllAssetMeta, so `pixelriver provenance derive` can carry it to a shipped copy)
  // and never lands in the committed pixelriver/provenance/.
  const scratchAsset = isScratchAsset(rel);
  const provenanceDir = scratchAsset ? scratchAssetsMetaDir : committedDir;
  const sidecar = scratchAsset ? scratchRecordFile(scratchAssetsMetaDir, rel) : path.join(provenanceDir, ...rel.split('/')) + '.json';
  if (!isInsideRel(path.relative(provenanceDir, sidecar))) {
    throw cliErr(`"${assetFile}" would put its provenance record outside pixelriver/provenance`, 'asset-outside-project', 'write generated assets inside the project root');
  }
  const link = recordFolderLink(root, rel, { noLinks });
  if (link) throw recordLinkError(link);
  // the record it replaces, if any
  const old = scratchAsset ? null : readObject(sidecar);
  // a one-step command's record written over a recipe run's shipped result (or a record in its place), from inputs none
  // of which is that result: it took the result's place as a hand record does, so the link stays beside its receipt
  let replaced = given;
  const oneStep = receiptRecord(meta.receipt);
  if (!replaced && oneStep && !isRecord(meta.recipe) && pinned === undefined && old) {
    const carried = linkInRecord(old);
    const read = (ev: Record<string, unknown>) => ev.type === 'step-started' && Array.isArray(ev.inputs) && ev.inputs.some((i: unknown) => isRecord(i) && carried && i.hash === carried.hash);
    if (carried && carried.receipt !== oneStep.run && !runLines(root, oneStep.run, '"step-started"').some(read)) replaced = carried;
  }
  const request =isRecord(meta.request) ? { method: orNull(meta.request.method), url: scrubUrl(meta.request.url), summary: recordSummary(meta.request.summary, { redact }) } : null;
  const record = {
    asset: rel,
    provider: meta.provider,
    capability: orNull(meta.capability),
    credential: orNull(meta.credential),
    plan: orNull(meta.plan),
    license: licenseRecord(meta.license),
    model: orNull(meta.model),
    taskId: orNull(meta.taskId),
    request,
    createdAt: typeof meta.createdAt === 'string' && meta.createdAt ? meta.createdAt : isoDateTime(now === undefined ? new Date() : new Date(now)),
    by: generatedBy(),
    // the asset's own content hash, read here (null while it is not a regular file), or the one a moved record pinned,
    // and the receipt its command wrote
    hash: pinned ?? contentHash(root, rel),
    receipt: receiptRecord(meta.receipt),
    // a hand record in place of a recipe run's shipped result: that run and the result's hash (never a receipt)
    ...(replaced ? { replaced } : {}),
    // the recipe a shipped result was made by (recipes/shipping.mts)
    ...(isRecord(meta.recipe) && typeof meta.recipe.id === 'string' && typeof meta.recipe.revision === 'number' ? { recipe: { id: meta.recipe.id, revision: meta.recipe.revision } } : {}),
    ...(isRecord(meta.derivedFrom) ? { derivedFrom: meta.derivedFrom } : {}),
    ...(meta.palette !== undefined ? { palette: paletteRecord(meta.palette) } : {}),
    // a moved record passes on what it read from disk: only the three values are kept
    ...(DELIVERED_BACKGROUNDS.has(meta.deliveredBackground) ? { deliveredBackground: meta.deliveredBackground } : {}),
  };
  ensureScratch(root, { noLinks }); // .pixelriver/ (with its own .gitignore) holds the temp file; pixelriver/provenance gets none
  if (noLinks) assertNoLinkInChain(root, ['.pixelriver']);
  // the receipts a record it replaces named (either way), whose committed copies go when no record names them any more
  const before = namedRuns(old);
  writeJsonAtomic(sidecar, redactDeep(record, redact), { tmpDir: scratch, rename });
  // the record an older PixelRiver wrote for this scratch file, at the doubled path, is replaced by this one (never
  // removed through a link)
  if (scratchAsset && !scratchLink(root, ['assets-meta', ...rel.split('/').slice(0, -1)], { noLinks })) rmSync(doubledRecordFile(scratchAssetsMetaDir, rel), { force: true });
  for (const run of before) if (run !== record.receipt?.run && run !== replaced?.receipt) pruneCommittedReceipt(root, run);
  // a committed record commits the receipt it names: no record, no committed copy (a run still open never)
  if (!scratchAsset && record.receipt) commitNamedReceipt(root, record.receipt.run);
  if (!scratchAsset && replaced && sealedHere(root, replaced.receipt)) commitNamedReceipt(root, replaced.receipt);
  return sidecar;
}

/**
 * Commit the values of a receipt this machine holds (`.pixelriver/recipes/runs/<run>/`) to `pixelriver/receipts/<run>/`
 * (recipes/committed.mts), called when a committed record names it. Best effort: a receipt that is not here, or a link
 * on the way, commits nothing, and the record stands.
 */
function commitNamedReceipt(root: string, run: string): void {
  const dir = path.join(root, '.pixelriver', 'recipes', 'runs', run);
  try {
    if (!lstatSync(dir).isDirectory() || committedMatches(root, run, dir)) return;
    commitRun(root, run, dir);
  } catch {
    // not here, or not committable: the record still names the receipt, and receipt verify says what is missing
  }
}

/** Where a recipe run's folder is on this machine, below the project root (recipes/receipts.mts RUNS_DIR). */
const LOCAL_RUNS = ['.pixelriver', 'recipes', 'runs'];
/** A folder `retireAssets` and `retireRecord` make in `.pixelriver/retired/`: isoDateTime with its colons as dashes, then `-<n>` for a second one. */
const RETIRE_STAMP_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z(?:-\d+)?$/;
/** Whether two project paths name one file, as the file system compares names (case ignored on Windows and macOS). */
const samePath = (a: string, b: string) => a === b || ((process.platform === 'win32' || process.platform === 'darwin') && a.toLowerCase() === b.toLowerCase());

/**
 * The lines of a run's log on this machine (or, with `committed`, of its committed copy) that hold `word`, each that
 * parses to an object. Empty when it is not there or cannot be read: these are read to keep a link, never to check a run.
 */
function runLines(root: string, run: string, word: string, committed = false): Array<Record<string, unknown>> {
  if (!RUN_ID_RE.test(run)) return [];
  const dir = committed ? committedRunDir(root, run) : path.join(root, ...LOCAL_RUNS, run);
  let text: string;
  try {
    if (dir === null || !lstatSync(dir).isDirectory()) return [];
    text = readFileSync(path.join(dir, 'events.jsonl'), 'utf8');
  } catch {
    return [];
  }
  return text.split('\n').flatMap((line) => {
    if (!line.includes(word)) return [];
    try {
      const ev: unknown = JSON.parse(line);
      return isRecord(ev) ? [ev] : [];
    } catch {
      return [];
    }
  });
}

/** Whether a run on this machine is sealed: only then is its receipt committed (an open run's log still grows). */
const sealedHere = (root: string, run: string) => runLines(root, run, '"sealed"').some((ev) => ev.type === 'sealed');

/**
 * The newest `shipped` line a recipe run on this machine, or committed, wrote for the path `rel`: the run, the hash it
 * shipped and when (ms). Null when no run shipped there.
 */
function newestShipped(root: string, rel: string): (ReplacedLink & { at: number }) | null {
  let here: string[] = [];
  try {
    here = readdirSync(path.join(root, ...LOCAL_RUNS), { withFileTypes: true }).flatMap((e) => (e.isDirectory() && RUN_ID_RE.test(e.name) ? [e.name] : []));
  } catch {
    // no run on this machine
  }
  const runs: Array<[string, boolean]> = [...here.map((r): [string, boolean] => [r, false]), ...listCommitted(root).filter((r) => !here.includes(r)).map((r): [string, boolean] => [r, true])];
  let best: (ReplacedLink & { at: number }) | null = null;
  for (const [run, committed] of runs) {
    for (const ev of runLines(root, run, '"shipped"', committed)) {
      if (ev.type !== 'shipped' || typeof ev.path !== 'string' || !samePath(ev.path, rel) || typeof ev.hash !== 'string' || !HASH_RE.test(ev.hash) || typeof ev.at !== 'string') continue;
      const at = Date.parse(ev.at);
      if (Number.isFinite(at) && (best === null || at > best.at)) best = { receipt: run, hash: ev.hash, at };
    }
  }
  return best;
}

/**
 * The record retired last from the path `rel` (`.pixelriver/retired/<time>/<rel>.provenance.json`, as `provenance
 * retire` keeps it beside the file) and when it was retired (ms, to the second), or null.
 */
function retiredRecord(root: string, rel: string): { rec: Record<string, unknown>; at: number } | null {
  if (scratchLink(root, ['retired'])) return null;
  let names: string[];
  try {
    names = readdirSync(path.join(root, '.pixelriver', 'retired'), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? [e.name] : []));
  } catch {
    return null;
  }
  let last: { rec: Record<string, unknown>; at: number } | null = null;
  // the stamps sort as their times do, a second folder of one second (`-2`) after the first
  for (const name of names.sort()) {
    const m = RETIRE_STAMP_RE.exec(name);
    const file = path.join(root, '.pixelriver', 'retired', name, ...`${rel}.provenance.json`.split('/'));
    try {
      if (!m || !lstatSync(file).isFile()) continue;
    } catch {
      continue;
    }
    const rec = readObject(file);
    if (rec) last = { rec, at: Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) };
  }
  return last;
}

/**
 * What a record says a hand record written over it takes the place of: its own `replaced` link (the first shipped
 * result, kept, so a second hand record cannot launder the edit); for a record a recipe run wrote (a receipt with the
 * recipe beside it), that run and the hash the record pins (the result as it shipped). Null for a record a one-step
 * command wrote (its receipt is a recorded step of its own, the newest thing at the path); undefined when it says
 * nothing of the kind (a hand record, a record from before receipts).
 */
function linkInRecord(rec: Record<string, unknown>): ReplacedLink | null | undefined {
  const kept = replacedRecord(rec.replaced);
  if (kept) return kept;
  const link = receiptRecord(rec.receipt);
  if (!link) return undefined;
  if (!isRecord(rec.recipe)) return null;
  return typeof rec.hash === 'string' && HASH_RE.test(rec.hash) ? { receipt: link.run, hash: rec.hash } : undefined;
}

/**
 * The `replaced` link a hand record at the path `rel` carries when a recipe run shipped there: what the record there now
 * says (`current`: linkInRecord), else what the newest of the record retired from the path and the run that shipped
 * there last says (a retire then an add at the same path keeps the link, a record moved there before its retire too).
 * Null when no recipe run shipped there, or a one-step command's record is the newest thing there.
 */
function shippedLink(root: string, rel: string, current: Record<string, unknown> | null): ReplacedLink | null {
  const own = current ? linkInRecord(current) : undefined;
  if (own !== undefined) return own;
  const retired = retiredRecord(root, rel);
  const shipped = newestShipped(root, rel);
  const before = retired && (shipped === null || retired.at > shipped.at) ? linkInRecord(retired.rec) : undefined;
  if (before !== undefined) return before;
  return shipped ? { receipt: shipped.receipt, hash: shipped.hash } : null;
}

/**
 * Remove the committed copy of a receipt (`pixelriver/receipts/<run>/`, recipes/committed.mts) when no committed
 * provenance record names it any more (as its `receipt`, or as the run whose result it took the place of: `replaced`),
 * nor any committed fork's receipt as where its reused steps came from: one committed receipt per record, and git keeps the history. Called when a record
 * is replaced, moved out of the game or retired. Best effort: a copy that cannot be removed stays.
 */
export function pruneCommittedReceipt(projectRoot: string, run: string): boolean {
  const root = path.resolve(projectRoot);
  try {
    // a hand record that took the place of the run's shipped result names it too (replaced), and a committed fork's
    // receipt that names it as where its reused steps came from keeps it as well
    const named = readAllAssetMeta(root).some((r) => !isScratchAsset(r.asset) && ((isRecord(r.receipt) && r.receipt.run === run) || replacedRecord(r.replaced)?.receipt === run)) || namedByCommitted(root, run);
    if (named) return false;
    // the runs only its log named go with it
    const dir = path.join(root, 'pixelriver', 'receipts', run);
    const origins = originRuns(path.join(dir, 'events.jsonl'));
    const gone = removeCommitted(root, run);
    if (gone) for (const o of origins) pruneCommittedReceipt(root, o);
    return gone;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------------------------- derived files

const MAX_PROCESSING = 300;
/** Most links a `derivedFrom` chain keeps. */
export const MAX_DERIVED_CHAIN = 5;
const oneLine = (v: unknown, max: number) => String(v ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** One link of a derived record's chain; `hash` is the source's content hash when the link was written (older links have none). */
type DerivedChain = { asset: string; processing: string; hash?: string | null; derivedFrom?: DerivedChain };

/**
 * A `derivedFrom` chain cut to MAX_DERIVED_CHAIN links (oldest dropped), so a record never grows without bound. A link's
 * `hash` is kept (a string, or null for a source that was no file), so a chain can be followed where a link has no receipt.
 */
function chainOf(derived: unknown, depth = 0): DerivedChain | undefined {
  if (!isRecord(derived) || depth >= MAX_DERIVED_CHAIN) return undefined;
  const next = chainOf(derived.derivedFrom, depth + 1);
  const hash = typeof derived.hash === 'string' || derived.hash === null ? { hash: derived.hash } : {};
  return { asset: String(derived.asset ?? ''), processing: String(derived.processing ?? ''), ...hash, ...(next ? { derivedFrom: next } : {}) };
}

/**
 * The palette field a derived record gets: the one passed, else the destination's own when its record was made from
 * the same source and the file has not changed since (a `sprite clean` output that `provenance derive` records again),
 * else the source's. No field when none of them has one.
 */
function paletteCarried(root: string, from: string, to: string, palette: unknown, source: Record<string, unknown>) {
  if (palette !== undefined) return { palette };
  const own = readAllAssetMeta(root).find((r) => r.asset === to);
  if (own?.palette !== undefined && own.derivedFrom?.asset === from) {
    const recordFile = recordFileOf(root, to);
    try {
      if (recordFile && lstatSync(path.join(root, ...to.split('/'))).mtimeMs <= lstatSync(recordFile).mtimeMs) return { palette: own.palette };
    } catch {
      // unreadable: fall back to the source's palette
    }
  }
  return source.palette !== undefined ? { palette: source.palette } : {};
}

/**
 * `pixelriver provenance derive <src> <dst> --processing "<what>"`: a converted, trimmed, resized or copied file gets the
 * record of the file it was made from (provider, model, plan, license, request), plus `derivedFrom: { asset, processing }`.
 * The source needs a record (committed, or the git-ignored one a `.pixelriver/` draft has); the destination must exist
 * inside the project. A destination under `.pixelriver/` keeps its record there too. `palette` records the snap of a cleaned
 * sprite (`pixelriver sprite clean`; null: cleaned without one); without it the palette carries over (paletteCarried).
 * What the source file itself showed (`deliveredBackground`) is not carried: the new file is another file. The top link
 * of `derivedFrom` records the source file's content hash as its bytes are now (null when it is no regular file), and
 * `receipt` (the receipt of the command that made the destination) goes on the new record, and `recipe` (the recipe a
 * shipped result was made by) when given. A call that names no `receipt` at all is a record by hand (`provenance
 * derive`): over a path a recipe run shipped to it is refused while the file is the one the run shipped, and otherwise
 * writes `replaced` (shippedLink) in place of a receipt, as `provenance add` does; at another path, from a source a
 * recipe run shipped that is no longer the result it shipped (edited before the copy), it writes the source's link.
 * @param src absolute, or relative to the project root
 * @param dst absolute, or relative to the project root
 */
export function deriveAssetMeta(projectRoot: string, src: string, dst: string, { processing, palette, receipt, recipe, redact, now }: { processing?: string; palette?: { source: string; colours: number } | null; receipt?: ReceiptLink | null; recipe?: { id: string; revision: number } | null; redact?: (t: string) => string; now?: Date } = {}): { record: string; asset: string; from: string } {
  const root = path.resolve(projectRoot);
  const typed = assetRelPath(root, src);
  const to = assetRelPath(root, dst);
  const what = oneLine(processing, MAX_PROCESSING);
  if (!what) throw cliErr('say what was done to the file: --processing "<converted to webp, trimmed to 512x512, …>"', 'provenance-invalid', 'pass --processing "<what>"');
  if (typed === to) throw cliErr('the source and the destination are the same file', 'provenance-invalid', 'derive names the file it was made from and the new file');
  let st;
  try {
    st = lstatSync(path.join(root, ...to.split('/')));
  } catch {
    st = null;
  }
  if (!st || !st.isFile()) throw cliErr(`${to} is not a file in the project (make it first, then record where it came from)`, 'provenance-invalid', 'write the converted or copied file first');
  const records = readAllAssetMeta(root);
  // where the file system ignores case (Windows, macOS) a path typed in another case still names the recorded file
  const foldCase = process.platform === 'win32' || process.platform === 'darwin';
  const source = records.find((r) => r.asset === typed) ?? (foldCase ? records.find((r) => typeof r.asset === 'string' && r.asset.toLowerCase() === typed.toLowerCase()) : undefined);
  const from = source ? source.asset : typed;
  if (foldCase && from.toLowerCase() === to.toLowerCase()) throw cliErr('the source and the destination are the same file', 'provenance-invalid', 'derive names the file it was made from and the new file');
  if (!source) {
    throw cliErr(`${from} has no provenance record, so there is nothing to carry over`, 'provenance-missing', 'record the source first: it gets one when pixelriver image or pixelriver http --out writes it; a file made in code or by hand gets one with pixelriver provenance add <file> --source <capability> --how "<recipe>"');
  }
  // by hand (a call that names no receipt at all: provenance derive), over a path a recipe run shipped to: refused while
  // the file is the one it shipped, as provenance add is (one it finished from a brought file keeps that receipt); else the
  // new record says what it took the place of, never the run's receipt
  const recorded = receipt === undefined ? recordedByRun(root, to) : null;
  const made = recorded && isRecord(recorded.record.recipe) ? refuseShipped(root, to, 'provenance derive') : null;
  const here = receipt === undefined && !made ? shippedLink(root, to, records.find((r) => r.asset === to) ?? null) : null;
  // a copy of a file a recipe run shipped that is no longer the result it shipped (edited first): the edit goes with the
  // copy, so the copy too stands in the place of that result
  const fromHash = contentHash(root, from);
  const edited = receipt === undefined && !made && !here ? shippedLink(root, from, source) : null;
  const replaced = here ?? (edited && edited.hash !== fromHash ? edited : null);
  const meta = {
    provider: typeof source.provider === 'string' && source.provider ? source.provider : 'unknown',
    capability: source.capability,
    credential: source.credential,
    plan: source.plan,
    license: source.license,
    model: source.model,
    taskId: source.taskId,
    request: isRecord(source.request) ? source.request : undefined,
    derivedFrom: chainOf({ asset: from, processing: what, hash: fromHash, derivedFrom: source.derivedFrom }),
    ...paletteCarried(root, from, to, palette, source),
    ...(made ? keptLink(made.record) : { receipt: receipt ?? null, ...(recipe ? { recipe } : {}) }),
    ...(replaced ? { replaced } : {}),
  };
  const record = writeAssetMeta(root, to, meta, { redact, now });
  return { record, asset: to, from };
}

/**
 * The recipe run a file's record names as the receipt that made it, while the file still has the hash the record pins:
 * such a file is recorded already (its record, its committed receipt), and `provenance add` does not replace it. A
 * record whose provider is `brought` (a recipe run finished a file whose origin no record says) is not refused: `add`
 * then says where it came from and keeps the receipt named. Null for any other file.
 */
export function recordedByRun(projectRoot: string, file: string): { run: string; record: Record<string, any> } | null {
  const root = path.resolve(projectRoot);
  let rel: string;
  try {
    rel = assetRelPath(root, file);
  } catch {
    return null;
  }
  const rec = readAllAssetMeta(root).find((r) => r.asset === rel) ?? null;
  const link = rec ? receiptRecord(rec.receipt) : null;
  if (!rec || !link || typeof rec.hash !== 'string' || rec.hash !== contentHash(root, rel)) return null;
  return { run: link.run, record: rec };
}

/**
 * `provenance add` on a file a recipe run shipped (`recordedByRun`, provider other than `brought`) is refused with
 * `provenance-recorded`: a new record would wipe the run's. Returns the brought record, whose receipt `add` keeps, or
 * null.
 */
export function refuseShipped(projectRoot: string, file: string, command = 'provenance add'): { run: string; record: Record<string, any> } | null {
  const root = path.resolve(projectRoot);
  const made = recordedByRun(root, file);
  if (!made) return null;
  const rel = assetRelPath(root, file);
  if (made.record.provider !== 'brought') throw cliErr(`${rel} is recorded already by recipe run ${made.run}: its record names that run's receipt, and the file is the one it shipped, so ${command} does not replace it`, 'provenance-recorded', `nothing to do: pixelriver receipt show ${rel} shows how it was made`);
  return made;
}

/** The receipt (and recipe) of a brought file's record, which a hand record of where the file came from keeps. */
function keptLink(record: Record<string, unknown>): { receipt: ReceiptLink | null; recipe?: { id: string; revision: number } } {
  const r = record.recipe;
  return { receipt: receiptRecord(record.receipt), ...(isRecord(r) && typeof r.id === 'string' && typeof r.revision === 'number' ? { recipe: { id: r.id, revision: r.revision } } : {}) };
}

/**
 * `pixelriver provenance add <file…> --source <capability> --how "<recipe>"`: a record for a file PixelRiver did not fetch: made in
 * code (agent.*), drawn by hand, or a third-party download from a source on a card. The license is the capability's
 * entry for `plan` (the caller resolves it from the card); `how` goes in the request summary; `receipt` is the receipt of
 * the PixelRiver command that made the file, when one did (`fl render`). `byHand` is passed by the `provenance add`
 * command alone (a person or an agent records a file): it refuses a file a recipe run shipped (`refuseShipped`) and
 * keeps the receipt of a brought one. A PixelRiver command recording what it just made replaces its own record.
 */
export function addAssetMeta(projectRoot: string, file: string, { provider, capability, plan, license, how, receipt, byHand, redact, now }: { provider?: string; capability?: string; plan?: string; license?: unknown; how?: string; receipt?: ReceiptLink | null; byHand?: boolean; redact?: (t: string) => string; now?: Date } = {}) {
  const root = path.resolve(projectRoot);
  const rel = assetRelPath(root, file);
  const what = oneLine(how, 2000);
  if (!what) throw cliErr('say how the file was made: --how "<drawn in code by src/art/logo.ts, OFL font from …>"', 'provenance-invalid', 'pass --how "<recipe>"');
  let st;
  try {
    st = lstatSync(path.join(root, ...rel.split('/')));
  } catch {
    st = null;
  }
  if (!st || !st.isFile()) throw cliErr(`${rel} is not a file in the project`, 'provenance-invalid', 'pass the path of an existing file');
  // by hand: a file a recipe run shipped is refused; one it finished from a file of unknown origin keeps its receipt; a
  // file at a path a recipe run shipped to that is no longer its result (edited since, or retired and put there again)
  // gets a record that says what it took the place of, never that run's receipt
  const made = byHand ? refuseShipped(root, rel) : null;
  const replaced = byHand && !made && !receipt ? shippedLink(root, rel, readAssetMeta(root, rel)) : null;
  return writeAssetMeta(root, rel, { provider, capability, plan, license, request: { method: null, url: null, summary: { how: what } }, ...(made ? keptLink(made.record) : { receipt: receipt ?? null }), ...(replaced ? { replaced } : {}) }, { redact, now });
}

// --------------------------------------------------------------------------------------------- reading

/** Every `*.json` under `dir`, depth first in name order (symlinks are not followed). */
function jsonFiles(dir: string, out: string[] = []): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) jsonFiles(full, out);
    else if (e.isFile() && e.name.endsWith('.json')) out.push(full);
  }
  return out;
}

function readObject(file: string) {
  try {
    const data = JSON.parse(stripBom(readFileSync(file, 'utf8')));
    return isRecord(data) ? data : null;
  } catch {
    return null;
  }
}

/** One `images-meta` sidecar covers every image of a generation: one meta per output (`legacy: true`: the sidecar shape). */
function legacyMetas(record: Record<string, unknown>) {
  const outputs = Array.isArray(record.outputs) ? record.outputs : [];
  const provider = typeof record.provider === 'string' && record.provider ? record.provider : 'openai';
  const prompt = typeof record.prompt === 'string' ? record.prompt.trim() : '';
  // the whole prompt, as a record keeps it (64 KiB, then a `truncated` marker)
  const summary = prompt ? recordSummary(prompt) : null;
  const metas = [];
  for (const o of outputs) {
    if (!isRecord(o) || typeof o.path !== 'string' || !o.path) continue;
    metas.push({
      asset: o.path,
      provider,
      capability: typeof record.capability === 'string' && record.capability.startsWith(`${provider}.`) ? record.capability : `${provider}.image-gen`,
      credential: null,
      plan: null,
      license: null,
      model: typeof record.model === 'string' ? record.model : null,
      taskId: null,
      request: { method: null, url: null, summary },
      createdAt: typeof record.created === 'string' ? record.created : null,
      by: null,
      legacy: true,
    });
  }
  return metas;
}

/** True when `pixelriver/` or `pixelriver/provenance/` is a link (or cannot be inspected): the directory is not read. */
function provenanceRootUnsafe(root: string) {
  try {
    return symlinkInChain(root, ['pixelriver', 'provenance']) !== null;
  } catch {
    return true;
  }
}

/**
 * Every provenance record in the project, with this precedence per asset: `pixelriver/provenance/` (committed,
 * as written by `writeAssetMeta`) > `.pixelriver/assets-meta/` (scratch files) > the `.pixelriver/images-meta/` sidecars of
 * `pixelriver image`. A record's `asset` is the path of its record file (so a file cannot claim another asset's name).
 * Sidecars are mapped to the same shape (`provider` `openai`|`codex`, capability `<provider>.image-gen`, `license: null`
 * because none was recorded, `legacy: true`), one per output; among those the newest wins. A symlinked
 * `pixelriver/provenance` is not read, and unreadable files are skipped.
 */
export function readAllAssetMeta(projectRoot: string): Array<Record<string, any>> {
  const root = path.resolve(projectRoot);
  const { provenanceDir, scratchAssetsMetaDir, imagesMetaDir } = projectPaths(root);
  const out: Array<Record<string, unknown>> = [];
  const seen = new Set();
  const dirs: string[] = [];
  if (!provenanceRootUnsafe(root)) dirs.push(provenanceDir);
  dirs.push(scratchAssetsMetaDir);
  for (const dir of dirs) {
    const files = jsonFiles(dir).map((file) => ({ file, rel: path.relative(dir, file).split(path.sep).join('/').replace(/\.json$/, '') }));
    // below assets-meta, a record at the doubled path an older PixelRiver wrote (.pixelriver/…) comes after one at the
    // path written now, so the newer of the two wins
    const doubled = (f: { rel: string }) => Number(dir === scratchAssetsMetaDir && isScratchAsset(f.rel));
    for (const { file, rel } of files.sort((a, b) => doubled(a) - doubled(b))) {
      const rec = readObject(file);
      if (!rec) continue;
      // a scratch file's record (`assets-meta/drafts/x.png.json` names `.pixelriver/drafts/x.png`, as the record itself
      // says), else a legacy record of a game file (`assets-meta/public/a.png.json`) or one at the doubled path: the path
      // of its record file
      const asset = dir === scratchAssetsMetaDir && !isScratchAsset(rel) && rec.asset === `.pixelriver/${rel}` ? rec.asset : rel;
      if (seen.has(asset)) continue;
      seen.add(asset);
      out.push({ ...rec, asset });
    }
  }
  const legacy: Map<string, Record<string, any>> = new Map();
  for (const file of jsonFiles(imagesMetaDir)) {
    const rec = readObject(file);
    if (!rec) continue;
    for (const meta of legacyMetas(rec)) {
      if (seen.has(meta.asset)) continue;
      const prior = legacy.get(meta.asset);
      if (!prior || String(meta.createdAt ?? '') >= String(prior.createdAt ?? '')) legacy.set(meta.asset, meta);
    }
  }
  return [...out, ...legacy.values()];
}

// -------------------------------------------------------------------------------------------- move and retire

/** The record file of an asset that `writeAssetMeta` writes (committed, or git-ignored for a .pixelriver/ file), when it exists. */
function recordFileOf(root: string, rel: string) {
  const { provenanceDir, scratchAssetsMetaDir } = projectPaths(root);
  const dirs = rel.split('/').slice(0, -1);
  // a scratch file's record where it is written now, then where an older PixelRiver wrote it (doubledRecordFile); a game
  // file's committed record, then a legacy one below assets-meta
  const places: Array<[string, () => string | null]> = isScratchAsset(rel)
    ? [
      [scratchRecordFile(scratchAssetsMetaDir, rel), () => scratchLink(root, ['assets-meta', ...dirs.slice(1)])],
      [doubledRecordFile(scratchAssetsMetaDir, rel), () => scratchLink(root, ['assets-meta', ...dirs])],
    ]
    : [
      [path.join(provenanceDir, ...rel.split('/')) + '.json', () => symlinkInChain(root, ['pixelriver', 'provenance', ...dirs])],
      [path.join(scratchAssetsMetaDir, ...rel.split('/')) + '.json', () => scratchLink(root, ['assets-meta', ...dirs])],
    ];
  for (const [file, linkIn] of places) {
    if (linkIn()) continue;
    try {
      // below assets-meta, a game file's path is also where the record of the scratch file .pixelriver/<that path> is
      // written: that one is never this file's
      if (lstatSync(file).isFile() && !(!isScratchAsset(rel) && file.startsWith(scratchAssetsMetaDir) && readObject(file)?.asset === `.pixelriver/${rel}`)) return file;
    } catch {
      // not there
    }
  }
  return null;
}

/**
 * The provenance record of one asset (committed, or the git-ignored one a `.pixelriver/` draft has), never read through a
 * link; null when it has none, it is outside the project or the record does not name this asset.
 * @param assetFile absolute, or relative to the project root
 */
export function readAssetMeta(projectRoot: string, assetFile: string): Record<string, any> | null {
  try {
    const root = path.resolve(projectRoot);
    const rel = assetRelPath(root, assetFile);
    const file = recordFileOf(root, rel);
    const data = file ? readObject(file) : null;
    return data && data.asset === rel ? data : null;
  } catch {
    return null;
  }
}

/**
 * The source of a move that was made by hand already, or null: `src` is no file now and has a record (not a legacy one)
 * pinning a hash, and `dst` is a regular file with that hash, reached through no link.
 */
function movedByHand(root: string, src: string, dst: string): string | null {
  let from: string;
  let to: string;
  try {
    from = assetRelPath(root, src);
    to = assetRelPath(root, dst);
  } catch {
    return null;
  }
  if (linkOnPath(root, from) || existsSync(path.join(root, ...from.split('/')))) return null;
  const rec = readAssetMeta(root, from);
  if (!rec || rec.legacy === true || typeof rec.hash !== 'string' || !HASH_RE.test(rec.hash)) return null;
  // a destination with a record of its own is another file, never this one's new place
  return contentHash(root, to) === rec.hash && readAssetMeta(root, to) === null ? from : null;
}

/** A regular file inside the project, never through a link: its project-relative path. */
function projectFile(root: string, file: string, what: string) {
  const rel = assetRelPath(root, file);
  const link = linkOnPath(root, rel);
  if (link) throw cliErr(`${link} is a symbolic link or junction, so ${what} does not go through it`, 'provenance-symlink', 'use the real path');
  let st;
  try {
    st = lstatSync(path.join(root, ...rel.split('/')));
  } catch {
    st = null;
  }
  if (!st || !st.isFile()) throw cliErr(`${rel} is not a file in the project`, 'provenance-invalid', 'pass the path of an existing file');
  return rel;
}

/**
 * Move a file: `moveWithFallback` (retries a lock, then copies when the rename stays refused), and a copy across volumes.
 * Returns why the source could not be removed after a copy (it is then still there), else null.
 * @param [opts] test hooks
 */
function moveFile(from: string, to: string, { rename, remove }: { rename?: typeof import('node:fs').renameSync; remove?: typeof import('node:fs').rmSync } = {}): string | null {
  mkdirSync(path.dirname(to), { recursive: true });
  try {
    const moved = moveWithFallback(from, to, { ...(rename ? { rename } : {}), ...(remove ? { remove } : {}) });
    return moved.copied && moved.removeError ? moved.removeError : null;
  } catch (err) {
    if (errorCode(err) !== 'EXDEV') throw err;
    copyFileSync(from, to);
    try {
      rmSync(from, { force: true });
      return null;
    } catch (rmErr) {
      return String(errorCode(rmErr) ?? 'error');
    }
  }
}

/** The warning for a file that was copied to its new place but whose original could not be removed. */
const keptWarning = (rel: string, code: string) => `${rel} was copied, but the original could not be removed (${code}): delete it by hand once no program holds it`;

/**
 * Re-path (`to`) or drop (`to` null) the `outputs[]` entry naming `from` in each `.pixelriver/images-meta/` sidecar, so
 * a moved or retired image leaves no record for its old path behind. Nothing is written through a link.
 * @returns the sidecars changed
 */
function repathSidecars(root: string, from: string, to: string | null): string[] {
  const { imagesMetaDir, scratch } = projectPaths(root);
  if (scratchLink(root, ['images-meta'])) return [];
  const names = (o: unknown) => isRecord(o) && typeof o.path === 'string' && o.path.replace(/^\.\//, '') === from;
  const changed: string[] = [];
  for (const file of jsonFiles(imagesMetaDir)) {
    const rec = readObject(file);
    if (!rec || !Array.isArray(rec.outputs) || !rec.outputs.some(names)) continue;
    const outputs = to === null ? rec.outputs.filter((o) => !names(o)) : rec.outputs.map((o) => (names(o) ? { ...o, path: to } : o));
    writeJsonAtomic(file, { ...rec, outputs }, { tmpDir: scratch });
    changed.push(file);
  }
  return changed;
}

/** A failure part-way through a move or retire, as an error that says what was already done. */
function moveError(err: unknown, what: string, done: string[]) {
  if (err instanceof CliError) return err;
  const code = errorCode(err) || 'error';
  return cliErr(
    `${what} failed (${code})${done.length ? `; already done: ${done.join(', ')}` : ''}`,
    'file-unwritable',
    'close any program that holds the file (an editor, a dev server, a virus scanner), then run the command again for the rest',
  );
}

/**
 * `pixelriver provenance move <src> <dst>`: move a file and its provenance record together (the record now names the new
 * path; nothing else in it changes; a `.pixelriver/images-meta/` sidecar output is re-pathed). The destination must not
 * exist, and the folder its record goes in is checked before anything moves. A move either happens whole or not at all:
 * when the file could only be copied (the original cannot be removed) the copy is removed and the move fails, and when
 * the record cannot be written the file is moved back. Every move, with a record or without, gets a line in the receipts'
 * moves log (recipes/moves.mts), so the Library keeps the receipts made at the old path; a record moved out of the game
 * (into `.pixelriver/`) takes the committed receipt it named with it when no other record names it. Returns
 * `{ from, to, record, warnings }` (`record`: the new record file, or null when the file had none; `warnings`: the
 * moves log line that could not be written, which never undoes the move). A file already moved by hand (its source
 * gone, the destination holding the bytes its record pins, with no record of its own) moves only its record.
 *   `rename` and `remove` are test hooks; `now` is the move's time in the moves log
 */
export function moveAssetMeta(projectRoot: string, src: string, dst: string, { redact, rename, remove, now }: { redact?: (t: string) => string; rename?: typeof import('node:fs').renameSync; remove?: typeof import('node:fs').rmSync; now?: Date } = {}) {
  const root = path.resolve(projectRoot);
  // a file moved by hand already: its source is gone, and the destination holds the bytes its record pins; only the
  // record (and the moves log) follow it
  const handMoved = movedByHand(root, src, dst);
  const from = handMoved ?? projectFile(root, src, 'the move');
  const to = assetRelPath(root, dst);
  if (from === to) throw cliErr('the source and the destination are the same file', 'provenance-invalid', 'name the new path');
  const toAbs = path.join(root, ...to.split('/'));
  if (existsSync(toAbs) && handMoved === null) {
    const folder = lstatSync(toAbs).isDirectory();
    throw cliErr(
      `${to} already exists${folder ? ' and is a folder' : ''}`,
      'provenance-invalid',
      folder ? `name the new file, not its folder: ${to}/${path.posix.basename(from)}` : 'move it to a free path, or retire the old file first (pixelriver provenance retire)',
    );
  }
  const link = linkOnPath(root, to);
  if (link) throw cliErr(`${to} goes through a symbolic link or junction (${link})`, 'provenance-symlink', 'use the real path');
  const found = readAllAssetMeta(root).find((r) => r.asset === from) ?? null;
  const rec = found && !found.legacy ? found : null;
  if (rec) {
    const recordLink = recordFolderLink(root, to);
    if (recordLink) throw recordLinkError(recordLink);
  }
  const oldRecord = rec ? recordFileOf(root, from) : null;
  const fromAbs = path.join(root, ...from.split('/'));
  let kept;
  try {
    kept = handMoved === null ? moveFile(fromAbs, toAbs, { rename, remove }) : null;
  } catch (err) {
    throw moveError(err, `moving ${from} to ${to}`, []);
  }
  if (kept) {
    // only a copy was made and the original stays: two files and one record would be no move
    rmSync(toAbs, { force: true });
    throw cliErr(
      `${from} was not moved to ${to}: the original could not be removed (${kept}), so nothing changed`,
      'file-unwritable',
      'close any program that holds the file (an editor, a dev server, a virus scanner), then run the command again',
    );
  }
  let record = null;
  try {
    if (rec) {
      const { asset: _asset, by: _by, legacy: _legacy, ...meta } = rec;
      // the record keeps the hash it pinned: a move never makes an edited file the one its record was written for
      const pinned = typeof rec.hash === 'string' && HASH_RE.test(rec.hash) ? rec.hash : undefined;
      record = writeAssetMeta(root, to, { ...meta, provider: typeof rec.provider === 'string' && rec.provider ? rec.provider : 'unknown' }, { redact, pinned });
    }
    repathSidecars(root, from, to);
  } catch (err) {
    // the record could not follow: put the file back (one moved by hand stays), so the old record still names it
    if (record && (!oldRecord || path.resolve(oldRecord) !== path.resolve(record))) rmSync(record, { force: true });
    if (handMoved !== null) throw err; // the file was moved by hand: it stays where it is, and its old record too
    const why = field(field(field(err, 'details'), 'error'), 'code') ?? errorCode(err) ?? 'error';
    const fix = 'close any program that holds the file (an editor, a dev server, a virus scanner), then run the command again';
    let stays;
    try {
      stays = moveFile(toAbs, fromAbs, { rename });
    } catch {
      throw cliErr(`recording the move of ${from} to ${to} failed (${why}), and the file could not be moved back: it is at ${to} without its record`, 'file-unwritable', `move ${to} back to ${from} by hand; ${fix}`);
    }
    // back in place; a copy that could not be removed is named, so it is not taken for the moved file
    if (stays) throw cliErr(`recording the move of ${from} to ${to} failed (${why}); ${from} is back in place, but a copy stays at ${to} (${stays})`, 'file-unwritable', `delete ${to} by hand; ${fix}`);
    throw err;
  }
  // oldRecord is set only when rec is, and then writeAssetMeta set record (or the catch above threw)
  if (oldRecord && path.resolve(oldRecord) !== path.resolve(record!)) rmSync(oldRecord, { force: true });
  // a record moved out of the game (into .pixelriver/) no longer names its committed receipt there (either way)
  if (rec) for (const run of namedRuns(rec)) pruneCommittedReceipt(root, run);
  const logged = appendMoves(root, [{ from, to, hash: contentHash(root, to) }], { now });
  return { from, to, record, warnings: logged ? [logged] : [] };
}

/**
 * `pixelriver provenance retire <file…>` (and `pixelriver bakeoff retire`): move files out of the game into the git-ignored
 * `.pixelriver/retired/<time>/<path>`, each with a copy of its provenance record next to it (`<path>.provenance.json`), and
 * remove the record from pixelriver/provenance (and its output from a `.pixelriver/images-meta/` sidecar), so a replaced
 * original or a bake-off loser no longer ships or needs an asset page. Nothing is deleted. A file that cannot be moved
 * stops the run with an error naming the files already retired. Each file retired gets a line in the receipts' moves log
 * (recipes/moves.mts), so the Library lists it as retired with its receipts; a line that cannot be written is a warning.
 * The committed receipt a retired record named goes when no other record names it (pruneCommittedReceipt).
 * Returns `{ dir, files: [{ from, to, record }], warnings }`
 * (project-relative paths).
 * @param [opts] `rename` is a test hook
 */
export function retireAssets(projectRoot: string, files: string[], { now = new Date(), rename }: { now?: Date; rename?: typeof import('node:fs').renameSync } = {}) {
  const root = path.resolve(projectRoot);
  const rels = [...new Set(files.map((f) => projectFile(root, f, 'the retire')))];
  for (const rel of rels) if (rel.split('/')[0] === '.pixelriver' && rel.split('/')[1] === 'retired') throw cliErr(`${rel} is already retired`, 'provenance-invalid', 'retire files of the game');
  ensureScratch(root);
  const link = scratchLink(root, ['retired']);
  if (link) throw cliErr(`${link} is a symbolic link or junction, so nothing is retired into it`, 'provenance-symlink', `make ${link} an ordinary folder`);
  const stamp = isoDateTime(now).replace(/[:]/g, '-');
  let dir = path.join(root, '.pixelriver', 'retired', stamp);
  for (let n = 2; existsSync(dir); n++) dir = path.join(root, '.pixelriver', 'retired', `${stamp}-${n}`);
  const records = readAllAssetMeta(root);
  const out = [];
  const warnings = [];
  for (const rel of rels) {
    const target = path.join(dir, ...rel.split('/'));
    try {
      const kept = moveFile(path.join(root, ...rel.split('/')), target, { rename });
      if (kept) warnings.push(keptWarning(rel, kept));
      const to = path.relative(root, target).split(path.sep).join('/');
      const logged = appendMoves(root, [{ from: rel, to, hash: contentHash(root, to) }], { now });
      if (logged) warnings.push(logged);
      const rec = records.find((r) => r.asset === rel);
      const recFile = rec && !rec.legacy ? recordFileOf(root, rel) : null;
      if (rec) writeFileSync(`${target}.provenance.json`, `${JSON.stringify(rec, null, 2)}\n`);
      if (recFile) rmSync(recFile, { force: true });
      if (recFile && rec) for (const run of namedRuns(rec)) pruneCommittedReceipt(root, run);
      repathSidecars(root, rel, null);
      out.push({ from: rel, to, record: Boolean(rec) });
    } catch (err) {
      throw moveError(err, `retiring ${rel}`, out.map((f) => `${f.from} retired to ${f.to}`));
    }
  }
  return { dir: path.relative(root, dir).split(path.sep).join('/'), files: out, warnings };
}

/**
 * Retire an asset's provenance record alone, its file staying where it is: the record is kept as
 * `.pixelriver/retired/<time>/<path>.provenance.json` (as `provenance retire` keeps one), removed from
 * pixelriver/provenance (and its output from a `.pixelriver/images-meta/` sidecar), and the committed receipt it named
 * goes when no other record names it. For a record that no longer describes the file at its path (shipping wrote a new
 * file there that gets no record of its own). Returns where the copy is (project-relative), or null when there was none.
 */
export function retireRecord(projectRoot: string, file: string, { now = new Date() }: { now?: Date } = {}): string | null {
  const root = path.resolve(projectRoot);
  const rel = assetRelPath(root, file);
  const recFile = recordFileOf(root, rel);
  const rec = recFile ? readObject(recFile) : null;
  if (!recFile || !rec) return null;
  ensureScratch(root);
  const link = scratchLink(root, ['retired']);
  if (link) throw cliErr(`${link} is a symbolic link or junction, so nothing is retired into it`, 'provenance-symlink', `make ${link} an ordinary folder`);
  const stamp = isoDateTime(now).replace(/[:]/g, '-');
  let dir = path.join(root, '.pixelriver', 'retired', stamp);
  for (let n = 2; existsSync(path.join(dir, ...`${rel}.provenance.json`.split('/'))); n++) dir = path.join(root, '.pixelriver', 'retired', `${stamp}-${n}`);
  const copy = path.join(dir, ...`${rel}.provenance.json`.split('/'));
  mkdirSync(path.dirname(copy), { recursive: true });
  writeFileSync(copy, `${JSON.stringify({ ...rec, asset: rel }, null, 2)}\n`);
  rmSync(recFile, { force: true });
  repathSidecars(root, rel, null);
  for (const run of namedRuns(rec)) pruneCommittedReceipt(root, run);
  return path.relative(root, copy).split(path.sep).join('/');
}
