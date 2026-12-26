// `pixelriver image "<prompt>" | --prompt-file <f> --out f.png|.webp|.jpg|.gif|.svg [--size WxH] [--transparent]
//   [--provider openai|codex] [--n N] [--purpose target|asset] [--model M] [--fast] [--quality Q] [--complexity C]
//   [--frames N] [--frame-ms N] [--ref <image>]… [--markup <layer.png>] [--svg-model M]`
// `pixelriver image --batch <manifest.json> [--jobs N] [--force] [the options above as defaults]`
// The OpenAI key comes from the vault (`pixelriver keys add openai`) or OPENAI_API_KEY; the model is discovered
// (GET /v1/models) unless PIXELRIVER_IMAGE_MODEL or --model names one. See ../image.mts. A batch runs items alone until one
// succeeds (it checks the key and finds the model; a key, credit or model failure stops the batch there), then up to --jobs at a time, with one log per item and a summary.json under
// .pixelriver/image-batch/<time>/; items whose files exist are skipped, so the same command resumes a batch.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { collectRepeated } from '../args.mts';
import { isoDateTime } from '../dates.mts';
import { checkApiOptions, generateImage, outputFormat, plannedFiles, PROVIDERS, PURPOSES } from '../image.mts';
import type { ImageWarning } from '../image.mts';
import { errorCode, errorMessage, field } from '../guards.mts';
import { findProjectRoot } from '../project.mts';
import { CliError, count as countOf, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { draftsNext, outsideRunNext } from '../recipes/hand-in-words.mts';
import { handInNeeds } from '../recipes/spend.mts';
import { ensureScratch } from '../services/ledger.mts';
import { askedFrom } from '../recipes/recorder.mts';
import { pixelriverHome } from '../services/home.mts';
import { pathGuard } from '../services/http.mts';
import type { CommandContext } from './index.mts';

type ImageContext = CommandContext & { env?: Record<string, string | undefined>; deps?: Record<string, any> };
/** One item of a batch as the summary records it. */
type BatchResult = { name: string; out: string; status: string; files: string[]; provider?: string; capability?: string; model?: string; receipt?: string | null; warnings?: ImageWarning[]; seconds?: number; log?: string; error?: { message: string; code?: string; fix?: string; exit?: number } };

const USAGE = 'Usage: pixelriver image "<prompt>" --out <file.png|.webp|.jpg|.gif|.svg> [--prompt-file <file.txt> instead of the prompt] [--ref <image> …] [--markup <layer.png>] [--size WxH] [--format png|webp|jpeg|gif|svg] [--transparent] [--quality Q] [--complexity C] [--frames N] [--frame-ms N] [--svg-model M] [--provider openai|codex] [--n N] [--purpose target|asset] [--model M] [--fast]\n       pixelriver image --batch <manifest.json> [--jobs N] [--force]';
const SIZE_RE = /^(\d{2,5}x\d{2,5}|auto)$/;
/** A prompt file larger than this is not a prompt (the Images API takes about 32k characters). */
const MAX_PROMPT_BYTES = 64 * 1024;
export const MAX_BATCH_ITEMS = 200;
export const MAX_JOBS = 8;
const DEFAULT_JOBS = 3;
const ITEM_KEYS = Object.freeze(['name', 'out', 'prompt', 'promptFile', 'size', 'transparent', 'n', 'purpose', 'model', 'fast', 'provider', 'refs', 'quality', 'complexity', 'frames', 'frameMs', 'markup', 'svgModel']);

/** The text of a prompt file (BOM stripped, trimmed); a usage error when it is missing, empty or too large. */
export function readPromptFile(file: string, shown = file) {
  let st;
  try {
    st = statSync(file);
  } catch {
    usage(`--prompt-file: no such file: ${toPosix(shown)}`);
  }
  if (!st.isFile()) usage(`--prompt-file: ${toPosix(shown)} is not a file`);
  if (st.size > MAX_PROMPT_BYTES) usage(`--prompt-file: ${toPosix(shown)} is ${st.size} bytes, over 64 KiB: is it the right file?`);
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim();
  if (!text) usage(`--prompt-file: ${toPosix(shown)} is empty`);
  return text;
}

/**
 * `abs` when it is a file inside the project by its real path and outside the PixelRiver home and the test keystore
 * (pathGuard's read rule, as for --ref), else a usage error.
 */
function projectFile(root: string, abs: string, shown: string, { home, env }: { home: string; env: Record<string, string | undefined> }) {
  try {
    return pathGuard({ projectRoot: root, home, env }).read(abs);
  } catch (err) {
    if (field(field(field(err, 'details'), 'error'), 'code') === 'file-unreadable') return abs; // missing: readPromptFile says so
    usage(`${shown} is not a file inside the project (or is inside the PixelRiver home), so it is not read: copy it into the project first`);
  }
}

/** What every generateImage call of this run shares: the project and the injected test doubles. */
function sharedOptions(root: string, env: ImageContext['env'], deps: ImageContext['deps']) {
  return {
    projectRoot: root,
    ...(env ? { env } : {}),
    ...(deps?.fetch ? { fetch: deps.fetch } : {}),
    ...(deps?.backends ? { backends: deps.backends } : {}),
    ...(deps?.which ? { which: deps.which } : {}),
    ...(deps?.home ? { home: deps.home } : {}),
    ...(deps?.cards ? { cards: deps.cards } : {}),
    ...(deps?.now ? { now: deps.now } : {}),
  };
}

/** @param ctx */
export async function run({ argv, rawArgv, flags, cwd, env, deps }: ImageContext) {
  const str = (k: string) => (flags[k] === undefined || flags[k] === false ? undefined : flags[k] === true ? usage(`--${k} needs a value`) : String(flags[k]));
  const root = findProjectRoot(cwd);
  if (flags.batch !== undefined) return runBatch({ argv, flags, cwd, root, str, shared: sharedOptions(root, env, deps), now: deps?.now, home: deps?.home ?? pixelriverHome(env ?? process.env), env: env ?? process.env });
  if (flags.jobs !== undefined) usage('--jobs goes with --batch <manifest.json>');
  // --ref repeats (one per reference image); parseArgs keeps only the last value, so read them from the raw argv
  if (flags.ref === true) usage('--ref needs an image file');
  const refs = collectRepeated(Array.isArray(rawArgv) ? rawArgv : [], 'ref');
  if (!refs.length && typeof flags.ref === 'string') refs.push(flags.ref);
  const promptFile = str('prompt-file');
  if (promptFile && argv.length) usage('give the prompt as text or as --prompt-file <file>, not both');
  const prompt = promptFile ? readPromptFile(path.resolve(cwd, promptFile), promptFile) : argv.join(' ').trim();
  if (!prompt) usage(USAGE);
  const out = str('out');
  if (!out) usage('--out <file.png> is required (.webp, .jpg, .gif or .svg pick those formats)');
  const opts = { ...commonOptions(str, flags), format: str('format') };
  const markup = str('markup');
  // what the person gave: the prompt (as text or a file), each option flag, and the format an --out extension names
  const asked = ['prompt', ...askedFrom(flags, { ...OPTION_FLAGS, format: 'format' }), ...(outputFormat(out) !== 'png' ? ['format'] : [])];

  const r = await generateImage({ prompt, out: path.resolve(cwd, out), ...opts, refs: refs.map((x) => path.resolve(cwd, x)), ...(markup ? { markup: path.resolve(cwd, markup) } : {}), ...sharedOptions(root, env, deps), asked });
  const rel = (f: string) => toPosix(path.relative(cwd, f)) || f;
  const lines = [
    `generated ${countOf(r.files.length, 'image')} with ${r.provider}/${r.model} (purpose: ${opts.purpose}${refs.length ? `; from ${countOf(refs.length, 'reference image')}${markup ? ' and a markup layer' : ''}, images edits endpoint` : ''}):`,
    ...r.files.map((f) => `  ${rel(f)}`),
    `provenance: ${[...r.provenance, r.meta].map(rel).join(', ')}`,
    ...(r.receipt ? [`receipt: ${r.receipt}`] : []),
    ...r.notes.map((x) => `note: ${x}`),
    ...r.warnings.map(warningLine),
  ];
  const made = { tool: r.capability, needs: handInNeeds(root, r.capability, env ?? process.env) };
  const next = r.receipt ? (outsideRunNext(root, r.files, made) ?? (opts.purpose === 'asset' ? draftsNext(made) : null)) : null;
  if (next) lines.push(next);
  return { data: { ...r, purpose: opts.purpose }, text: lines.join('\n') };
}

/** A warning on what was delivered (not-transparent), as the text output and a batch item's log print it. */
const warningLine = (w: ImageWarning) => `warning: ${w.code}: ${w.message} Fix: ${w.fix}`;

/** The flags of the image step's options (also a batch's defaults), by option. */
const OPTION_FLAGS: Readonly<Record<string, string>> = Object.freeze({ size: 'size', n: 'n', transparent: 'transparent', purpose: 'purpose', provider: 'provider', model: 'model', fast: 'fast', quality: 'quality', complexity: 'complexity', frames: 'frames', 'frame-ms': 'frameMs', 'svg-model': 'svgModel' });
/** The fields of a batch item (and its defaults) that give an option of the image step, by option. */
const ITEM_OPTIONS: Readonly<Record<string, string>> = Object.freeze({ prompt: 'prompt', promptFile: 'prompt', size: 'size', n: 'n', transparent: 'transparent', purpose: 'purpose', provider: 'provider', model: 'model', fast: 'fast', quality: 'quality', complexity: 'complexity', frames: 'frames', frameMs: 'frameMs', svgModel: 'svgModel' });

/** The generation options from flags (also a batch's defaults), checked. */
function commonOptions(str: (k: string) => string | undefined, flags: CommandContext['flags']) {
  const provider = str('provider');
  if (provider && !PROVIDERS.includes(provider)) usage(`--provider must be one of: ${PROVIDERS.join(', ')}`);
  const purpose = str('purpose') ?? 'target';
  if (!PURPOSES.includes(purpose)) usage(`--purpose must be one of: ${PURPOSES.join(', ')}`);
  const size = str('size') ?? '1536x1024';
  if (!SIZE_RE.test(size)) usage('--size must look like 1536x1024, 1024x1024, 1024x1536 or auto');
  if (flags.n === true) usage('--n needs a value: the number of images, 1 to 10');
  const n = flags.n === undefined ? 1 : Number(flags.n);
  if (!Number.isInteger(n) || n < 1 || n > 10) usage('--n must be an integer from 1 to 10');
  const whole = (k: string) => {
    const v = str(k);
    if (v === undefined) return undefined;
    if (!/^\d+$/.test(v)) usage(`--${k} must be a whole number`);
    return Number(v);
  };
  return {
    size, n, transparent: flags.transparent === true, provider, purpose, model: str('model'), fast: flags.fast === true,
    quality: str('quality'), complexity: str('complexity'), frames: whole('frames'), frameMs: whole('frame-ms'), svgModel: str('svg-model'),
  };
}

// --- batch --------------------------------------------------------------------------------------------------------

/**
 * The manifest's items, checked before anything runs: `[item, …]` or `{ defaults: {…}, items: [item, …] }`, where an item
 * is `{ out, prompt | promptFile, name?, size?, transparent?, n?, purpose?, model?, fast?, provider?, refs?, quality?,
 * complexity?, frames?, frameMs?, markup?, svgModel? }` (the extension of `out` picks the format). Paths are
 * relative to the folder the command runs in; a promptFile is read only from inside the project `root` and never from
 * the PixelRiver home `home` (a manifest from a cloned repository must not send another file's text to the API). An
 * item's fields win over `defaults`, which win over the command's flags. `ownModel` says the item itself named its model.
 */
export function batchItems(manifest: unknown, { cwd, root, base, shown, home = pixelriverHome(process.env), env = process.env, baseAsked = [] }: { cwd: string; root: string; base: ReturnType<typeof commonOptions>; shown: string; home?: string; env?: Record<string, string | undefined>; baseAsked?: string[] }): Array<{ name: string; out: string; prompt: string; from: string; opts: object; refs: string[]; files: string[]; ownModel: boolean; asked: string[] }> {
  const list = Array.isArray(manifest) ? manifest : field(manifest, 'items');
  const defaults = Array.isArray(manifest) ? {} : field(manifest, 'defaults') ?? {};
  if (!Array.isArray(list) || !list.length) usage(`${shown}: expected a JSON array of items, or { "defaults": {…}, "items": [ … ] }, each { "out": "file.png", "prompt": "…" } or { "out": …, "promptFile": "…" }`);
  if (list.length > MAX_BATCH_ITEMS) usage(`${shown}: ${list.length} items; at most ${MAX_BATCH_ITEMS} per batch`);
  if (typeof defaults !== 'object' || Array.isArray(defaults)) usage(`${shown}: "defaults" must be an object`);
  const names = new Set();
  const outs = new Map();
  return list.map((raw, i) => {
    const at = `${shown} item ${i + 1}`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) usage(`${at}: an item is an object, e.g. { "out": "a.png", "prompt": "…" }`);
    for (const k of [...Object.keys(defaults), ...Object.keys(raw)]) if (!ITEM_KEYS.includes(k)) usage(`${at}: unknown field "${String(k).slice(0, 40)}" (fields: ${ITEM_KEYS.join(', ')})`);
    const item = { ...defaults, ...raw };
    if (typeof item.out !== 'string' || !item.out.trim()) usage(`${at}: "out" (the file to write) is required`);
    if ((typeof item.prompt === 'string') === (typeof item.promptFile === 'string')) usage(`${at}: give exactly one of "prompt" and "promptFile"`);
    const prompt = typeof item.prompt === 'string' ? item.prompt.trim() : readPromptFile(projectFile(root, path.resolve(cwd, item.promptFile), `${at}: promptFile ${toPosix(item.promptFile)}`, { home, env }), item.promptFile);
    if (!prompt) usage(`${at}: the prompt is empty`);
    const value = (k: keyof typeof base) => (item[k] === undefined ? base[k] : item[k]);
    for (const k of ['transparent', 'fast']) if (item[k] !== undefined && typeof item[k] !== 'boolean') usage(`${at}: ${k} must be true or false`);
    const opts: typeof base & { markup?: string } = {
      size: String(value('size')), n: value('n'), transparent: value('transparent') === true, provider: value('provider'), purpose: value('purpose'), model: value('model'), fast: value('fast') === true,
      quality: value('quality'), complexity: value('complexity'), frames: value('frames'), frameMs: value('frameMs'), svgModel: value('svgModel'),
    };
    for (const k of ['quality', 'complexity', 'svgModel'] as const) if (opts[k] !== undefined && typeof opts[k] !== 'string') usage(`${at}: ${k} must be a string`);
    for (const k of ['frames', 'frameMs'] as const) if (opts[k] !== undefined && !Number.isInteger(opts[k])) usage(`${at}: ${k} must be a whole number`);
    if (item.markup !== undefined) {
      if (typeof item.markup !== 'string' || !item.markup.trim()) usage(`${at}: markup must be the path of a transparent PNG layer`);
      opts.markup = path.resolve(cwd, item.markup);
    }
    if (!SIZE_RE.test(opts.size)) usage(`${at}: size must look like 1536x1024, 1024x1024, 1024x1536 or auto`);
    if (!Number.isInteger(opts.n) || opts.n < 1 || opts.n > 10) usage(`${at}: n must be an integer from 1 to 10`);
    if (!PURPOSES.includes(opts.purpose)) usage(`${at}: purpose must be one of: ${PURPOSES.join(', ')}`);
    if (opts.provider !== undefined && !PROVIDERS.includes(opts.provider)) usage(`${at}: provider must be one of: ${PROVIDERS.join(', ')}`);
    if (opts.model !== undefined && typeof opts.model !== 'string') usage(`${at}: model must be a string`);
    const refs = item.refs === undefined ? [] : item.refs;
    if (!Array.isArray(refs) || !refs.every((r) => typeof r === 'string' && r.trim())) usage(`${at}: refs must be a list of image paths`);
    const out = path.resolve(cwd, item.out);
    // the Images API options, checked here so a bad item stops the batch before any paid call
    let fmt;
    try {
      fmt = outputFormat(out);
      const api = checkApiOptions({ fmt, quality: opts.quality, complexity: opts.complexity, frames: opts.frames, frameMs: opts.frameMs, markup: opts.markup, svgModel: opts.svgModel, n: opts.n, transparent: opts.transparent, refs });
      if (api.flags.length && opts.provider === 'codex') usage(`${api.flags.join(', ')} need${api.flags.length === 1 ? 's' : ''} the OpenAI Images API: leave out provider codex`);
    } catch (err) {
      if (err instanceof CliError) usage(`${at}: ${err.message}`);
      throw err;
    }
    const files = plannedFiles(out, opts.n, `.${fmt === 'jpeg' ? 'jpg' : fmt}`);
    // names that differ only in case are one file on Windows and macOS (case-insensitive disks)
    for (const f of files) {
      const seen = outs.get(f.toLowerCase());
      if (seen && seen.file === f) usage(`${at}: writes ${toPosix(path.relative(cwd, f))}, as item ${seen.item} does`);
      if (seen) usage(`${at}: writes ${toPosix(path.relative(cwd, f))}, which differs only in case from item ${seen.item}'s ${toPosix(path.relative(cwd, seen.file))} (one file on Windows and macOS)`);
      outs.set(f.toLowerCase(), { item: i + 1, file: f });
    }
    let name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : path.basename(item.out, path.extname(item.out));
    name = name.replace(/[^\w.-]+/g, '-').slice(0, 80) || `item-${i + 1}`;
    // names are log file names: unique ignoring case (Windows file names)
    for (let k = 2, n0 = name; names.has(name.toLowerCase()); k++) name = `${n0}-${k}`;
    names.add(name.toLowerCase());
    // what was given: the command's flags, then the keys of the defaults and the item, and the format its out names
    const asked = [...new Set([...baseAsked, ...askedFrom(item, ITEM_OPTIONS), ...(fmt !== 'png' ? ['format'] : [])])];
    return { name, out, prompt, from: typeof item.promptFile === 'string' ? toPosix(item.promptFile) : 'inline', opts, refs: refs.map((r) => path.resolve(cwd, r)), files, ownModel: typeof raw.model === 'string', asked };
  });
}

/** Failure codes of the account or the setup: every item of the batch would fail the same way. */
const BATCH_FAILURE_CODES = new Set([
  'not-connected', 'invalid-key', 'no-credits', 'provider-mismatch', 'unreviewed-card', 'credential-unavailable', 'rate-limited', 'openai-unreachable', 'host-not-allowed', 'project-invalid',
  'image-provider-unset', 'paid-picture-unapproved',
  'codex-not-found', 'codex-start-failed', 'codex-timeout', 'codex-outdated', 'codex-batch-refused', 'codex-bin-in-project', 'codex-bin-relative', 'codex-windows-sandbox-missing', 'codex-temp-inside-project',
]);

/**
 * Does a failed item's error stop the batch? Only a failure every item would hit: the codes above, a refused model the
 * item did not name itself (the manifest's defaults, a flag or discovery chose it), and Codex ending with an error
 * and no image. Everything else is the item's own and lets the next one try: an uncoded failure (the API refused this
 * prompt or size), its references or SVG author, the model it named, the file Codex saved for it, and Codex ending
 * cleanly without an image (it declined this prompt).
 */
export function stopsBatch(error: { code?: string; exit?: number | null } | undefined, item: { ownModel: boolean }) {
  if (!error?.code) return false;
  if (error.code === 'model-unavailable') return !item.ownModel;
  if (error.code === 'codex-no-image') return error.exit !== 0;
  return BATCH_FAILURE_CODES.has(error.code);
}

/** Run `worker` over `items` with at most `jobs` at a time, in item order. */
async function pool<T>(items: T[], jobs: number, worker: (item: T, i: number) => Promise<unknown>) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(jobs, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await worker(items[i], i);
    }
  });
  await Promise.all(lanes);
}

async function runBatch({ argv, flags, cwd, root, str, shared, now, home, env }: { argv: string[]; flags: CommandContext['flags']; cwd: string; root: string; str: (k: string) => string | undefined; shared: ReturnType<typeof sharedOptions>; now: Date | undefined; home: string; env: Record<string, string | undefined> }) {
  const manifestArg = str('batch') ?? usage('--batch needs the manifest file: pixelriver image --batch <manifest.json>');
  if (argv.length || flags.out !== undefined || flags['prompt-file'] !== undefined || flags.ref !== undefined) {
    usage('--batch takes the prompts, files and refs from the manifest: leave out the prompt, --out, --prompt-file and --ref');
  }
  const jobs = flags.jobs === undefined ? DEFAULT_JOBS : Number(flags.jobs);
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > MAX_JOBS) usage(`--jobs must be a whole number from 1 to ${MAX_JOBS}`);
  const manifestFile = path.resolve(cwd, manifestArg);
  const shown = toPosix(manifestArg);
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestFile, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    usage(errorCode(err) === 'ENOENT' ? `--batch: no such file: ${shown}` : `--batch: ${shown} is not valid JSON (${errorMessage(err)})`);
  }
  const items = batchItems(manifest, { cwd, root, base: commonOptions(str, flags), shown, home, env, baseAsked: askedFrom(flags, OPTION_FLAGS) });

  ensureScratch(root);
  const stamp = isoDateTime(now ?? new Date()).replace(/:/g, '-');
  let dir = path.join(root, '.pixelriver', 'image-batch', stamp);
  for (let k = 2; existsSync(dir); k++) dir = path.join(root, '.pixelriver', 'image-batch', `${stamp}-${k}`);
  mkdirSync(dir, { recursive: true });
  const rel = (f: string) => toPosix(path.relative(cwd, f)) || toPosix(f);

  const results: BatchResult[] = items.map((it) => ({ name: it.name, out: rel(it.out), status: 'pending', files: it.files.map(rel) }));
  const todo: number[] = [];
  items.forEach((it, i) => {
    if (flags.force !== true && it.files.every((f) => existsSync(f))) results[i].status = 'skipped';
    else todo.push(i);
  });
  const runItem = async (i: number) => {
    const it = items[i];
    const started = Date.now();
    const log = [`pixelriver image batch item ${it.name} (${i + 1} of ${items.length}) from ${shown}`, `out: ${rel(it.out)}`, `prompt (${it.from}, ${it.prompt.length} characters):`, it.prompt,
      `options: ${Object.entries(it.opts).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`).join(' ')}${it.refs.length ? ` refs=${it.refs.map(rel).join(',')}` : ''}`, `started: ${new Date(started).toISOString()}`];
    try {
      const r = await generateImage({ prompt: it.prompt, out: it.out, ...it.opts, refs: it.refs, ...shared, asked: it.asked });
      Object.assign(results[i], { status: 'ok', files: r.files.map(rel), provider: r.provider, capability: r.capability, model: r.model, receipt: r.receipt, ...(r.warnings.length ? { warnings: r.warnings } : {}) });
      log.push(`result: ok: ${countOf(r.files.length, 'image')} with ${r.provider}/${r.model}: ${r.files.map(rel).join(', ')}`, `provenance: ${[...r.provenance, r.meta].map(rel).join(', ')}`, ...(r.receipt ? [`receipt: ${r.receipt}`] : []), ...r.notes.map((x) => `note: ${x}`), ...r.warnings.map(warningLine));
    } catch (err) {
      const error = { message: String(errorMessage(err) ?? err), ...(field(field(field(err, 'details'), 'error'), 'code') ? { code: field(field(field(err, 'details'), 'error'), 'code') } : {}), ...(field(field(field(err, 'details'), 'error'), 'fix') ? { fix: field(field(field(err, 'details'), 'error'), 'fix') } : {}), ...(Number.isInteger(field(field(field(err, 'details'), 'error'), 'exit')) ? { exit: field(field(field(err, 'details'), 'error'), 'exit') } : {}) };
      Object.assign(results[i], { status: 'failed', error });
      log.push(`result: failed: ${error.message}`, ...(error.code ? [`code: ${error.code}`] : []), ...(error.fix ? [`fix: ${error.fix}`] : []));
    }
    results[i].seconds = Math.round((Date.now() - started) / 100) / 10;
    log.push(`finished: ${new Date().toISOString()} (${results[i].seconds} s)`);
    writeFileSync(path.join(dir, `${it.name}.log`), `${log.join('\n')}\n`);
    results[i].log = rel(path.join(dir, `${it.name}.log`));
  };
  const startedAt = new Date().toISOString();
  // items one at a time until one succeeds: a missing key, no credits or a refused model fail once, not once per job,
  // and stop the batch; a failure of the item itself (a refused prompt, a bad reference) lets the next one try
  let probe = 0;
  while (probe < todo.length) {
    const i = todo[probe++];
    await runItem(i);
    if (results[i].status === 'ok') {
      await pool(todo.slice(probe), jobs, runItem);
      break;
    }
    if (stopsBatch(results[i].error, items[i])) {
      // !: stopsBatch is true only for an error with a code
      for (const j of todo.slice(probe)) Object.assign(results[j], { status: 'not-run', error: { message: `not started: item ${items[i].name} failed with ${results[i].error!.code}, which every item would hit` } });
      break;
    }
  }
  const count = (s: string) => results.filter((r) => r.status === s).length;
  const summary = { manifest: shown, startedAt, finishedAt: new Date().toISOString(), jobs, ok: count('ok'), warned: results.filter((r) => r.warnings).length, skipped: count('skipped'), failed: count('failed'), notRun: count('not-run'), items: results };
  const summaryFile = path.join(dir, 'summary.json');
  writeFileSync(summaryFile, `${JSON.stringify(summary, null, 2)}\n`);

  const width = Math.max(...results.map((r) => r.name.length));
  // !: 'failed' and 'not-run' are set only together with their error (runItem's catch, the probe loop above)
  const line = (r: BatchResult) => {
    if (r.status === 'ok') return `  ok       ${r.name.padEnd(width)}  ${r.files.join(', ')} (${r.provider}/${r.model}, ${r.seconds} s)${r.warnings ? `; warning: ${r.warnings.map((w) => w.code).join(', ')} (the fix is in ${r.log})` : ''}`;
    if (r.status === 'skipped') return `  skipped  ${r.name.padEnd(width)}  ${r.files.join(', ')} exists (--force makes it again)`;
    if (r.status === 'failed') return `  FAILED   ${r.name.padEnd(width)}  ${r.error!.message.split('\n')[0]} (log: ${r.log})`;
    return `  not run  ${r.name.padEnd(width)}  ${r.error!.message}`;
  };
  const bad = summary.failed + summary.notRun;
  const lines = [
    `batch ${shown}: ${summary.ok} ok${summary.warned ? ` (${summary.warned} with a warning)` : ''}, ${summary.skipped} skipped, ${summary.failed} failed, ${summary.notRun} not run of ${countOf(items.length, 'item')} (up to ${jobs} at a time after the first)`,
    ...(bad ? [`next: fix what the failed item's log says, then run the same command again: items whose files exist are skipped`] : []),
    ...results.map(line),
    `logs: one per item in ${rel(dir)}/, and ${path.basename(summaryFile)}`,
  ];
  const kept = items.flatMap((it, i) => (results[i].status === 'ok' && results[i].receipt ? [{ files: it.files, asset: field(it.opts, 'purpose') === 'asset', tool: results[i].capability ?? null }] : []));
  const made = (k: (typeof kept)[number]) => ({ tool: k.tool, needs: handInNeeds(root, k.tool, env) });
  const inGame = kept.find((k) => outsideRunNext(root, k.files) !== null);
  const asset = kept.find((k) => k.asset);
  const next = inGame ? outsideRunNext(root, inGame.files, made(inGame)) : asset ? draftsNext(made(asset)) : null;
  if (next) lines.push(next);
  return { data: { ...summary, dir: rel(dir), summary: rel(summaryFile) }, text: lines.join('\n'), exitCode: bad ? 1 : 0 };
}
