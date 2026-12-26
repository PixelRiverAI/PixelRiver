// `pixelriver playtest <url|dir> [--out dir] [--seconds N] [--keys a,b] [--no-click] [--shots N] [--no-build] [--reuse-build]
//    [--sizes all|auto|<list>] [--sheet] [--audio-coverage] [--no-pad] [--no-touch] [--cmd "<dev cmd>" --port N] [--max-seconds N]`
// `pixelriver playtest script <file.json> [dir] [--url U | --cmd "<dev cmd>" --port N | --preview | --prod] [--seed N]
//    [--sizes all|<list>] [--sheet] [--audio-coverage] [--reuse-build] [--out dir] [--max-seconds N]`
// `pixelriver playtest install-browser [dir] [--with-deps] [--force] [--wait <seconds>]`
// `pixelriver playtest step <session> new [--from <setup>] | "<moves>" | end` (./playtest-step.mts)
import path from 'node:path';
import { playtest, DEFAULT_KEYS, isUrlTarget, keysCostNote, keysForSize, OUTPUT_DIRS, playtestProject, smokeLine, starvedText, TIME_LIMIT_EXIT, timeLimitReason } from '../playtest.mts';
import type { TimeLimit } from '../playtest.mts';
import { formatScript, runScriptFile, scriptFailed } from '../scenarios.mts';
import { count, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { parseSizes, SizeError, sizeText } from '../viewports.mts';
import { assetWarnings, audioLine, captureLines, coverageLines, glErrors, legibilityLines, rendererLine, uiSystemLines, uiSystemLinesBySize, warningsLine } from '../page-watch.mts';
import type { ConsoleWarning, pixelScale } from '../page-watch.mts';
import { gpuCheckLines } from '../gpu-check.mts';
import { gameFolderFor, installBrowser, installBrowserText } from '../browser-install.mts';
import { BROWSER_WAIT_MS, inBrowserTurn } from '../browser-run.mts';
import type { BrowserWaitSeams } from '../browser-run.mts';
import { GATE_RUN_ENV } from '../gate-run.mts';
import { nearestProjectRoot } from '../project-root.mts';
import type { CommandContext } from './index.mts';

/** What playtest() returns: the report this module prints. */
type Report = Awaited<ReturnType<typeof playtest>>;

const str = (flags: Record<string, unknown>, k: string) => (flags[k] === undefined || flags[k] === false ? undefined : flags[k] === true ? usage(`--${k} needs a value`) : String(flags[k]));

export function intFlag(flags: Record<string, unknown>, k: string, min: number, max: number) {
  const v = str(flags, k);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) usage(`--${k} must be an integer from ${min} to ${max}`);
  return n;
}

/**
 * Run `fn` in its turn at the browser of the game at or above `dir` (browser-run.mts inBrowserTurn): it waits while the
 * scenario gate or another browser run of the game runs (up to 15 min, then refused: browser-busy; `say` gets the
 * lines), then records itself until `fn` ends, so a critic packet or gate started meanwhile waits for it (two browser
 * runs of one game at once starve each other). A run inside a gate (`env` GATE_RUN_ENV: its commit's hooks) never waits;
 * outside a PixelRiver project nothing waits and nothing is written. `wait`: the wait's test seams.
 */
export async function asBrowserRun<T>(dir: string, command: string, fn: () => Promise<T>, { say, env = process.env, wait = {} }: { say?: (line: string) => void; env?: Record<string, string | undefined>; wait?: BrowserWaitSeams } = {}): Promise<T> {
  const root = nearestProjectRoot(dir);
  if (!root) return fn();
  return inBrowserTurn(root, { command }, fn, { say, inside: env[GATE_RUN_ENV] ?? null, ...wait });
}

/** --sizes all|<list>: checked here so a typo is a usage error before anything builds. */
export function sizesFlag(flags: Record<string, unknown>) {
  const v = str(flags, 'sizes');
  if (v === undefined) return undefined;
  try {
    parseSizes(v);
  } catch (err) {
    if (err instanceof SizeError) usage(`--sizes: ${err.message}`);
    throw err;
  }
  return v;
}

/** --size <one size>: a name or WxH, checked here so a typo is a usage error. */
export function sizeFlag(flags: Record<string, unknown>) {
  const v = str(flags, 'size');
  if (v === undefined) return undefined;
  try {
    if (parseSizes(v).length !== 1) usage(`--size takes one size (got ${v})`);
  } catch (err) {
    if (err instanceof SizeError) usage(`--size: ${err.message}`);
    throw err;
  }
  return v;
}

/** --url / --cmd + --port / --preview / --prod / --reuse-build / --out, shared by `playtest script` and `scenario run`. */
export function targetFlags(flags: Record<string, unknown>) {
  const url = str(flags, 'url');
  const cmd = str(flags, 'cmd');
  const port = intFlag(flags, 'port', 1, 65535);
  const preview = flags.preview === true;
  const prod = flags.prod === true;
  if (cmd && !port) usage('--cmd needs --port N (the port the dev server listens on)');
  if ([url, cmd, preview || undefined].filter(Boolean).length > 1) usage('Choose one target: --url, --cmd/--port or --preview');
  if (prod && (cmd || preview)) usage('--prod runs the production build (or --url) without the playtest kit; it cannot be combined with --cmd or --preview');
  return { url, cmd, port, preview, prod, reuseBuild: flags['reuse-build'] === true, out: str(flags, 'out'), dir: str(flags, 'dir') };
}

/** @param ctx */
export async function run(ctx: CommandContext) {
  const { argv, flags, cwd, stderr } = ctx;
  if (argv[0] === 'script') return runScript(argv.slice(1), flags, cwd, stderr);
  if (argv[0] === 'install-browser') return runInstallBrowser(argv.slice(1), flags, cwd, stderr);
  if (argv[0] === 'step') return (await import('./playtest-step.mts')).run({ ...ctx, argv: argv.slice(1) });
  const num = (k: string, def: number, min: number, max: number) => {
    const v = str(flags, k);
    if (v === undefined) return def;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) usage(`--${k} must be a number from ${min} to ${max}`);
    return n;
  };
  // --max-seconds: the run stops itself that long after it started, the wait for the game's browser and the build included
  const limit = maxSecondsFlag(flags);
  const target = argv[0] ?? '.';
  const seconds = num('seconds', 6, 1, 600);
  const shots = Math.round(num('shots', 4, 1, 50));
  const keysRaw = str(flags, 'keys');
  const keys = keysRaw ? keysRaw.split(',').map((k) => k.trim()).filter(Boolean) : DEFAULT_KEYS;
  if (!keys.length) usage('--keys needs at least one key name (e.g. ArrowRight,Space)');
  const cmd = str(flags, 'cmd');
  const port = intFlag(flags, 'port', 1, 65535);
  if (cmd && !port) usage('--cmd needs --port N (the port the dev server listens on)');
  if (port && !cmd) usage('--port goes with --cmd "<dev cmd>" (the port that dev server listens on); to playtest a running server, give its URL: pixelriver playtest http://localhost:<port>/');
  if (cmd && isUrlTarget(target)) usage('--cmd starts a dev server for a game folder; a URL target is played as it is: drop --cmd and --port, or give the folder');
  const sizes = sizesFlag(flags);
  // without --keys, phone sizes press a shorter list after their tap (keysForSize)
  const project = sizes ? playtestProject(isUrlTarget(target) ? cwd : path.resolve(cwd, target)) : null;
  const note = keysCostNote(keys, sizes ? parseSizes(sizes, { project }).map((vp) => keysForSize(keys, vp, { keysGiven: Boolean(keysRaw) })) : 1);
  if (note && stderr) stderr.write(`note: ${note}\n`);

  const command = `pixelriver playtest ${target}${sizes ? ` --sizes ${sizes}` : ''}`;
  const report = await asBrowserRun(isUrlTarget(target) ? cwd : path.resolve(cwd, target), command, () => playtest({
    target,
    cwd,
    out: str(flags, 'out'),
    seconds,
    keys: keysRaw ? keys : undefined,
    click: flags.click !== false,
    shots,
    build: flags.build !== false,
    reuseBuild: flags['reuse-build'] === true,
    cmd,
    port,
    sizes,
    sheet: flags.sheet === true,
    audioCoverage: flags['audio-coverage'] === true,
    pad: flags.pad !== false,
    touch: flags.touch !== false,
    limit,
  }), { say: (line) => stderr?.write(`${line}\n`), ...limitedWait(limit) });
  return { data: report, text: formatReport(report, cwd), exitCode: playtestExitCode(report) };
}

/**
 * `playtest install-browser [dir] [--with-deps] [--force] [--wait <seconds>]`: Playwright's progress goes to stderr. With no
 * dir, the game folder the current one means (gameFolderFor: a game in a subfolder of its project counts).
 */
async function runInstallBrowser(args: string[], flags: CommandContext['flags'], cwd: string, stderr: CommandContext['stderr']) {
  const [dir, ...extra] = args;
  if (extra.length) usage(`Unexpected argument${extra.length === 1 ? '' : 's'}: ${extra.join(' ')}`);
  const wait = intFlag(flags, 'wait', 0, 3600);
  const result = await installBrowser({
    dir: dir ? path.resolve(cwd, dir) : gameFolderFor(cwd),
    withDeps: flags['with-deps'] === true,
    force: flags.force === true,
    ...(wait === undefined ? {} : { waitMs: wait * 1000 }),
    onLine: (line) => stderr.write(`${line}\n`),
  });
  return { data: result, text: installBrowserText(result) };
}

async function runScript(args: string[], flags: CommandContext['flags'], cwd: string, stderr: CommandContext['stderr']) {
  const [file, dir, ...extra] = args;
  if (!file) usage('pixelriver playtest script needs a JSON file: pixelriver playtest script <file.json> [game dir]');
  if (extra.length) usage(`Unexpected argument${extra.length === 1 ? '' : 's'}: ${extra.join(' ')}`);
  const limit = maxSecondsFlag(flags);
  const seed = intFlag(flags, 'seed', 0, 4294967295);
  const target = targetFlags(flags);
  const command = `pixelriver playtest script ${file}${target.prod ? ' --prod' : target.preview ? ' --preview' : ''}`;
  const report = await asBrowserRun(path.resolve(cwd, dir ?? target.dir ?? '.'), command, () => runScriptFile({
    cwd,
    file,
    seed,
    ...target,
    dir: dir ?? target.dir,
    sizes: sizesFlag(flags),
    sheet: flags.sheet === true,
    audioCoverage: flags['audio-coverage'] === true,
    limit,
  }), { say: (line) => stderr?.write(`${line}\n`), ...limitedWait(limit) });
  return { data: report, text: formatScript(report, cwd), exitCode: scriptExitCode(report) };
}

/**
 * --max-seconds N (10-3600): the run stops itself N seconds after the command started, so the wait for the game's
 * browser and the build count too; null without the flag.
 */
function maxSecondsFlag(flags: CommandContext['flags']): TimeLimit | null {
  const maxSeconds = intFlag(flags, 'max-seconds', 10, 3600);
  return maxSeconds === undefined ? null : { maxSeconds, stopAt: Date.now() + maxSeconds * 1000 };
}

/** The wait for the game's browser (asBrowserRun) under a --max-seconds limit: at most the limit, never past the 15 min. */
const limitedWait = (limit: TimeLimit | null) => (limit ? { wait: { waitMs: Math.min(BROWSER_WAIT_MS, limit.maxSeconds * 1000) } } : {});

/**
 * A script run's exit code: 0 when ok; TIME_LIMIT_EXIT (3) when its --max-seconds limit cut it and nothing that ran
 * failed (scenarios.mts scriptFailed); else 1.
 */
export function scriptExitCode(report: Parameters<typeof scriptFailed>[0] & { ok: boolean; timeLimit?: { reached: boolean } | null }) {
  if (report.ok) return 0;
  return report.timeLimit?.reached && !scriptFailed(report) ? TIME_LIMIT_EXIT : 1;
}

/**
 * 1 when the page did not load, when a capture stalled even run again alone (the run checked less than it should), when
 * a stored key value was found in the build output, or when the run is NOT CLEAN at Finishing or done (verdict.blocking:
 * pixelriver/project.json stage finishing or done); else TIME_LIMIT_EXIT (3) when its --max-seconds limit cut a size, a
 * smoke path or the GPU check; else 0.
 */
export function playtestExitCode(report: Report) {
  const stalled = Array.isArray(report.captureStalled) && report.captureStalled.length > 0;
  if (!report.loadOk || stalled || report.secrets?.leak === true || report.verdict?.blocking === true) return 1;
  return report.timeLimit?.reached ? TIME_LIMIT_EXIT : 0;
}

/**
 * "CLEAN: …" or "NOT CLEAN: reason; reason", with what it means at this stage. `cut`: the run's --max-seconds limit cut
 * it, and its last reason says so (cutVerdict); when that is the only reason, the run exits 3, never 1.
 */
export function verdictLine(v: Report['verdict'] | null, cut = false, warnings: readonly ConsoleWarning[] = []) {
  if (!v) return null;
  // The detail line groups messages by text. Count occurrences here, excluding any assets the verdict already names.
  const assets = new Set(assetWarnings(warnings));
  const other = warnings.filter((w) => !assets.has(w));
  const messages = glErrors(other);
  const gl = messages.reduce((sum, w) => sum + w.count, 0);
  const rest = other.reduce((sum, w) => sum + w.count, 0) - gl;
  const repeated = gl > messages.length ? ' from ' + count(messages.length, 'distinct message') : '';
  const review = [gl && count(gl, 'WebGL error') + repeated, rest && count(rest, gl ? 'other console warning' : 'console warning')].filter(Boolean);
  const suffix = review.length ? ` | review ${review.join(' and ')} (nonblocking)` : '';
  if (v.clean) return `CLEAN: loaded, no failed requests, page or console errors, or asset warnings${suffix}`;
  if (cut && v.reasons.length === 1) return `NOT CLEAN: ${v.reasons[0]} (exit ${TIME_LIMIT_EXIT}: the last line says how to run the rest)${suffix}`;
  // only the reasons evidence.mts also checks refuse a capture (a pixel scale, a decode failure or a leaked key do not)
  const refused = v.capturesRefused ? '; a capture whose page logged a failed request, an error or an asset warning is refused as evidence' : '';
  const next = v.blocking ? `exit 1: Finishing needs a clean run; fix each, then run pixelriver playtest . again${refused}` : `fix each before Finishing, where NOT CLEAN exits 1${refused}`;
  return `NOT CLEAN: ${v.reasons.join('; ')} (${next})${suffix}`;
}

const MAX_LEAK_LINES = 10;
const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`;
/** Terminal-safe: control and format characters (a file name can hold them) become spaces. */
const safe = (v: unknown) => String(v ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');

/** The "secrets:" lines of a report (see scanBuildOutput): nothing when there was no build output to scan. */
function secretsLines(s: Report['secrets']) {
  if (!s || typeof s !== 'object') return [];
  const lines = [];
  if (s.leak) {
    const hits = Array.isArray(s.hits) ? s.hits : [];
    for (const h of hits.slice(0, MAX_LEAK_LINES)) lines.push(`secrets: leak in ${safe(h.file)} (${safe(h.credential)})`);
    if (hits.length > MAX_LEAK_LINES) lines.push(`secrets: ... and ${hits.length - MAX_LEAK_LINES} more`);
    lines.push('secrets: a stored key is inside the build output, so it would ship with the game. Remove it from the game code (use a server proxy for in-game AI), rebuild, and rotate the key if it left this machine. pixelriver scan shows where.');
  } else if (typeof s.error === 'string') {
    lines.push(`secrets: NOT CHECKED (${safe(s.error)})`);
  } else if (s.checked === false) {
    // a URL or dev-server target has no build output by design; a game served from its own folder is said
    if (!s.shown) return [];
    lines.push(`secrets: not checked (${safe(s.reason)})`);
  } else if (s.secretsKnown === 0) {
    lines.push(`secrets: no keys stored, nothing to look for (${files(s.scanned ?? 0)})`);
  } else {
    lines.push(`secrets: none found (${files(s.scanned ?? 0)} scanned)`);
  }
  if (Array.isArray(s.unreadable) && s.unreadable.length) lines.push(`secrets: INCOMPLETE: could not read ${s.unreadable.length === 1 ? 'credential' : 'credentials'} ${s.unreadable.map(safe).join(', ')}, so ${s.unreadable.length === 1 ? 'its key was' : 'their keys were'} not searched for (pixelriver keys test <name> shows why)`);
  if (Array.isArray(s.skipped) && s.skipped.length) lines.push(`secrets: INCOMPLETE: ${files(s.skipped.length)} not searched: ${s.skipped.slice(0, 3).map(safe).join('; ')}${s.skipped.length > 3 ? ` (+${s.skipped.length - 3} more)` : ''}`);
  return lines;
}

/** "input changed frame: …" with the verdict (yes, NO, or inconclusive for a scene that moves by itself). */
export function inputLine(r: Pick<Report, 'inputChangedFrame' | 'inputVerdict' | 'inputEvidence'>) {
  const yn = (b: unknown) => (b ? 'yes' : 'NO');
  const ev = r.inputEvidence ?? {};
  if (r.inputChangedFrame || !r.inputVerdict) return `input changed frame: ${yn(r.inputChangedFrame)}`;
  const other = [ev.soundKeys?.length ? `sounds started on ${ev.soundKeys.join(', ')}` : null, ev.textKeys?.length ? `page text changed on ${ev.textKeys.join(', ')}` : null].filter(Boolean);
  if (r.inputVerdict === 'yes') return `input changed frame: NO, but input had an effect (${other.join('; ')})`;
  if (r.inputVerdict === 'inconclusive') return 'input changed frame: inconclusive (ambient motion: the scene changes as much on its own as with input, and no sound or page text answered a key; prove input with pixelriver playtest script or the kit state)';
  return 'input changed frame: NO';
}

/** The failed-request lines (a 404 names its URL, and why when the file is there under another letter case). */
function failedLines(list: unknown, rel: (u: string) => string) {
  if (!Array.isArray(list) || !list.length) return [];
  const show = list.slice(0, 5).map((f) => `failed request: ${f.status ? `HTTP ${f.status}` : safe(f.error)} ${safe(rel(f.url))}${f.count > 1 ? ` (x${f.count})` : ''}${f.size ? ` [${f.size}]` : ''}${f.reason ? ` (${f.reason})` : ''}`);
  if (list.length > 5) show.push(`failed request: ... and ${list.length - 5} more (report.json failedRequests)`);
  return show;
}

/** Audio warnings and coverage lines (shipped files, and the game's named sounds merged across sizes). */
function audioDetailLines(r: Report) {
  const lines = [];
  for (const w of r.audio?.warnings ?? []) lines.push(`audio warning: ${safe(w)}`);
  lines.push(...coverageLines(r.audioCoverage));
  return lines;
}

/**
 * Whether the run played a production build, where the dev-only playtest kit is never there: a served build copy
 * (`build`, which only a build snapshot sets: npm run build, the vite build fallback, or a reused copy of one; not a
 * build that wrote no output, whose folder is served as-is), or a dist/, build/ or out/ folder served as it is.
 */
function playedProductionBuild(r: Report) {
  if (r.build) return true;
  return r.buildRecipe === 'static' && typeof r.servedDir === 'string' && OUTPUT_DIRS.includes(path.basename(r.servedDir));
}

/** "kit: present (…)", or "kit: absent" with why when the run played a production build. */
function kitLine(r: Report) {
  if (r.kit === 'present') {
    // a kit whose state() threw has no clock: say so rather than lose the whole report
    if (!r.clock) return 'kit: present (its state could not be read: see the test hook line)';
    return `kit: present (frame ${r.clock.frame}, ${r.clock.mode}, seed ${r.clock.seed}; objectives: ${(r.objectives ?? []).map((o) => `${safe(o.id)} ${o.done ? 'done' : 'open'}`).join(', ') || 'none declared'})`;
  }
  return playedProductionBuild(r) ? 'kit: absent (production build; the kit is dev-only)' : 'kit: absent';
}

/** Keep scope beside the captures. A clean load says nothing about the art or whether the game can be won. */
function reviewLines(r: Report) {
  const lines: string[] = [];
  const sizes = r.sizes ?? [r];
  for (const s of sizes) {
    const ev = s.inputEvidence;
    if (!ev?.perKey?.length) continue;
    const keys = ev.perKey.map((p) => p.key);
    const name = 'size' in s ? ` [${s.size.id}]` : '';
    const responses = [
      ['frame', ev.responsiveKeys], ['text', ev.textKeys], ['sound', ev.soundKeys],
    ] as const;
    const replies = responses.filter(([, hit]) => hit.length).map(([label, hit]) => hit.length === keys.length ? label : `${label} (${hit.join(', ')})`);
    lines.push(`keyboard${name}: ${keys.join(', ')} → ${replies.join(' + ') || 'no clear response'} · pointer ${s.pointer === 'none' ? 'off' : s.pointer}`);
  }
  const hints = r.textWarnings ?? [];
  for (const w of hints.slice(0, 3)) lines.push(`review text [${w.size}]: ${w.el} at ${w.at} “${w.text}” · check UTF-8 encoding`);
  if (hints.length > 3) lines.push(`review text: ${hints.length - 3} more samples in report.json`);
  const warnings = [...new Set(sizes.flatMap((s) => s.capture?.warnings ?? []))];
  for (const w of warnings.slice(0, 2)) lines.push(`review capture: ${w.split(': ')[0]}`);
  const skipped = [
    !r.smoke?.pad && 'gamepad', !r.smoke?.touch && 'touch controls',
    r.gpuCheck?.status !== 'ok' && r.gpuCheck?.status !== 'failed' && 'GPU comparison',
    r.secrets?.checked === false && 'build scan',
  ].filter(Boolean);
  if (skipped.length) lines.push(`not checked: ${skipped.join(', ')}`);
  if (r.screenshots.length) lines.push('manual checks: layout, canvas labels and game rules');
  return lines;
}

export function formatReport(r: Report, cwd: string) {
  const rel = (f: string) => toPosix(path.relative(cwd, f)) || f;
  const relUrl = (u: string) => {
    try {
      const x = new URL(u);
      return x.origin === new URL(r.url).origin ? x.pathname : u;
    } catch {
      return u;
    }
  };
  const yn = (b: unknown) => (b ? 'yes' : 'NO');
  const kit = kitLine(r);
  // the verdict second and near the end: a host that shows only the start or the end still shows it
  const verdict = verdictLine(r.verdict, r.timeLimit?.reached === true, r.consoleWarnings);
  const lines = [
    `playtest ${r.url} (build: ${r.buildRecipe}${r.degradedBuild ? `, DEGRADED: fallback vite build${r.buildRecipe === 'reused' ? ' (npm run build failed when it was built; fix it and run without --reuse-build)' : ''}` : ''})${r.outDir ? ` -> ${rel(r.outDir)}` : ''}`,
    ...(verdict ? [verdict] : []),
    `load: ${r.loadOk ? `ok${r.captureStalled?.length ? `, then the capture stalled (${safe(r.captureStalled[0].reason)}${starvedText(String(r.captureStalled[0].reason), r.chromiumProcesses)}${r.captureStalled[0].alone ? ', run again alone too' : ''})` : ''}` : `FAILED${r.loadError ? ` (${safe(r.loadError)})` : ''}`} | console errors: ${r.consoleErrors.length} | page errors: ${r.pageErrors.length}${r.failedRequests?.length ? ` | failed requests: ${r.failedRequests.length}` : ''}`,
    `canvas: ${r.canvas.present ? `present${r.canvas.width ? ` ${r.canvas.width}x${r.canvas.height}` : ''}` : 'none'} | non-blank: ${yn(r.canvas.nonBlank)} | frames changed: ${yn(r.framesChanged)} | ${inputLine(r)}`,
    audioLine(r.audio),
    `browser: ${r.browser} | webgpu: ${r.webgpu}`,
    ...(r.renderer ? [rendererLine(r.renderer)] : []),
    ...gpuCheckLines(r.gpuCheck, cwd),
    ...captureLines(r.capture),
    kit,
    `test hook (game state): ${r.testHook ? safe(JSON.stringify(r.testHook).slice(0, 300)) : 'none'}`,
    ...secretsLines(r.secrets),
  ];
  for (const s of r.sizes ?? []) {
    // a page that loaded and then stalled: its capture timed out, so nothing after the load was read
    if (s.stalled) {
      lines.push(`size ${sizeText(s.size)}: load ok | capture timed out (${s.stalled}${starvedText(String(s.stalled), r.chromiumProcesses)})${s.retriedAlone ? ', run again alone too' : ''} | errors ${s.consoleErrors.length} console, ${s.pageErrors.length} page`);
      continue;
    }
    lines.push(`size ${sizeText(s.size)}: load ${s.loadOk ? 'ok' : 'FAILED'}${s.retriedAlone ? ' (run again alone)' : ''} | errors ${s.consoleErrors.length} console, ${s.pageErrors.length} page | non-blank ${yn(s.canvas.nonBlank)} | ${inputLine(s).replace(/^input changed frame: /, 'input: ')} | ${count(s.audio?.soundStarts ?? 0, 'sound start')}`);
  }
  for (const s of Object.values(r.smoke ?? {})) lines.push(safe(smokeLine(s, r.chromiumProcesses)));
  lines.push(...crispnessLines(r));
  // legibility: per size with --sizes, else the one session's
  if (r.sizes) for (const s of r.sizes) lines.push(...legibilityLines(s.legibility, s.size.id).map(safe));
  else lines.push(...legibilityLines(r.legibility).map(safe));
  // the UI system counts, the same way; information, never part of the verdict or the exit code
  if (r.sizes) lines.push(...uiSystemLinesBySize(r.sizes).map(safe));
  else lines.push(...uiSystemLines(r.uiSystem).map(safe));
  for (const e of r.pageErrors.slice(0, 5)) lines.push(`page error: ${safe(e)}`);
  for (const e of r.consoleErrors.slice(0, 5)) lines.push(`console error: ${safe(e)}`);
  for (const s of Object.values(r.smoke ?? {})) {
    for (const e of [...(s.pageErrors ?? []), ...(s.consoleErrors ?? [])].slice(0, 3)) lines.push(`${s.kind} smoke error: ${safe(e)}`);
    lines.push(...failedLines(s.failedRequests, relUrl).map((l) => `${s.kind} smoke ${l}`));
  }
  const warn = warningsLine(r.consoleWarnings);
  if (warn) lines.push(safe(warn));
  lines.push(...failedLines(r.failedRequests, relUrl));
  lines.push(...audioDetailLines(r));
  for (const n of r.notes) lines.push(`note: ${safe(n)}`);
  if (r.timings) {
    const t = r.timings;
    lines.push(`time: ${Math.round((r.durationMs ?? 0) / 1000)} s (build ${Math.round((t.buildMs ?? 0) / 1000)} s, session ${Math.round((t.sessionMs ?? 0) / 1000)} s, ${t.shots ?? 0} captures at avg ${((t.shotAvgMs ?? 0) / 1000).toFixed(2)} s)`);
  }
  lines.push('', ...reviewLines(r));
  lines.push(`screenshots: ${r.screenshots.map(rel).join(', ')}`);
  const smokeShots = Object.values(r.smoke ?? {}).flatMap((s) => s.screenshots ?? []);
  if (smokeShots.length) lines.push(`smoke screenshots: ${smokeShots.map(rel).join(', ')}`);
  if (r.sheet) lines.push(`sheet: ${rel(r.sheet)}`);
  if (verdict) lines.push(safe(verdict));
  lines.push(`report: ${rel(path.join(r.outDir, 'report.json'))}`);
  const stopped = timeLimitLine(r);
  if (stopped) lines.push(stopped);
  // every line is one line: whatever a page put in its names or messages cannot start a line of its own
  return lines.map(safe).join('\n');
}

/**
 * The last line of a run its --max-seconds limit cut (exit 3): what did not run to its end, never passed, and how to
 * run the rest (the build kept: --reuse-build); null for any other run.
 */
export function timeLimitLine(r: Pick<Report, 'timeLimit' | 'build'>) {
  const t = r.timeLimit;
  if (!t?.reached || !t.rest) return null;
  return `${timeLimitReason(t)}; run the rest: the same command with --sizes ${t.rest}${r.build ? ' --reuse-build' : ''}`;
}

/**
 * The pixel scale per size: always for a pixel-art game ("pixel scale: desktop 2, phone-landscape 2 (crisp)" or one
 * error line per size), otherwise nothing.
 */
function crispnessLines(r: Report) {
  if (!r.crispness) return [];
  if (r.crispness.errors.length) return r.crispness.errors.map((e) => `pixel scale ERROR: ${e}`);
  const per = [...(r.sizes ?? [{ size: { id: 'desktop' }, canvas: r.canvas }]).map((s): [string, ReturnType<typeof pixelScale> | undefined] => [s.size.id, s.canvas?.pixelScale]), ...Object.values(r.smoke ?? {}).map((s): [string, ReturnType<typeof pixelScale> | undefined] => [`${s.size} (${s.kind} smoke)`, s.pixelScale])].filter(([, sc]) => sc);
  // the filter above keeps the sizes with a scale
  return per.length ? [`pixel scale: ${per.map(([id, sc]) => `${id} ${sc!.x}`).join(', ')} (whole numbers: crisp)`] : ['pixel scale: no sized canvas to measure'];
}
