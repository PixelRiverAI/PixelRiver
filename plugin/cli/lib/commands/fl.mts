// `pixelriver fl presets|write|render|check`: songs as real FL Studio projects. A song file (fl-song.mts, schema
// "pixelriver.song/1") becomes a .flp built from the installed FL's own template and presets (fl-writer.mts; nothing
// of Image-Line's is shipped), FL renders it from the command line, and `check` renders each channel alone to
// measure its level and pitch and, with --write, sets the volumes (along FL's measured volume curve) that reach each
// channel's level target.
import { closeSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectRepeated } from '../args.mts';
import { ensureLocalDir } from '../build-cache.mts';
import { calibrate, checkPitch, pitchNotes, soloBase, volumeDb, volumeFor } from '../fl-check.mts';
import type { Calibration, PitchCheck } from '../fl-check.mts';
import { flDataDir, flSources, isVerified, familyOf, listPresets, presetFile, readFl } from '../fl-install.mts';
import type { PresetKind } from '../fl-install.mts';
import { DEFAULT_RENDER_TIMEOUT_MS, RENDER_FORMATS, flRender } from '../fl-render.mts';
import type { FlRunner, RenderFormat } from '../fl-render.mts';
import { MAX_KEY, MAX_TRANSPOSE, MAX_VOLUME, SongError, clock, compactJson, lastNoteSeconds, songFromJson, songSeconds, soloSong } from '../fl-song.mts';
import type { Song } from '../fl-song.mts';
import { buildProject } from '../fl-writer.mts';
import type { FlSources } from '../fl-writer.mts';
import { FlpError } from '../flp.mts';
import { CliError, count, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { outsideRunNext } from '../recipes/hand-in-words.mts';
import { handInNeeds } from '../recipes/spend.mts';
import { findCapability, loadCards } from '../services/cards.mts';
import { detectApp, pathLookup, untrustedRoots } from '../services/detect.mts';
import { projectRootOf } from '../services/extend.mts';
import { pixelriverHome } from '../services/home.mts';
import { licenseFor } from '../services/http.mts';
import { stripBom } from '../services/ledger.mts';
import { addAssetMeta } from '../services/provenance.mts';
import type { ReceiptLink } from '../services/provenance.mts';
import { commandReceipt } from '../recipes/receipts.mts';
import { askedFrom } from '../recipes/recorder.mts';
import { appProgram } from '../services/run.mts';
import { readWav, wavLevels } from '../wav.mts';
import type { Wav, WavLevels } from '../wav.mts';
import type { CommandContext } from './index.mts';

const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);
const PROVIDER = 'fl-studio';
const CAPABILITY = 'fl-studio.cli';
/** Preset names `fl presets` prints for a search before it says how many more (--all prints them all). */
const SHOWN_PRESETS = 60;
/** A render peaking above this (dBFS) is flagged: lossy encoding and playback can clip it. */
const PEAK_LIMIT_DB = -1;

type Deps = { flProgram?: string; flData?: string; runFl?: FlRunner; detectApp?: typeof detectApp };
type Ctx = CommandContext & { env?: Record<string, string | undefined>; deps?: Deps };

function checkFlags(flags: Record<string, string | boolean>, { values = [], booleans = [] }: { values?: readonly string[]; booleans?: readonly string[] }, sub: string) {
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (booleans.includes(name)) {
      if (typeof value !== 'boolean') usage(`--${name} takes no value`);
      continue;
    }
    if (values.includes(name)) {
      if (typeof value !== 'string' || value === '') usage(`--${name} needs a value`);
      continue;
    }
    const allowed = [...values, ...booleans].map((f) => `--${f}`);
    usage(`pixelriver fl ${sub} does not take --${String(name).slice(0, 40)}${allowed.length ? ` (it takes ${allowed.join(', ')} and --json)` : ''}`);
  }
}

/** What to do about each writer and render error. */
const FIXES: Readonly<Record<string, string>> = Object.freeze({
  'fl-data-missing': 'reinstall FL Studio, or record where its program is: pixelriver services app-path fl-studio <path to FL64.exe>',
  'fl-template-unknown': 'the writer was checked with FL Studio 2026 (templates in FL 24.2\'s format); this FL version saves projects differently, so write the song in FL by hand',
  'fl-preset-missing': 'pixelriver fl presets <words> lists the names FL Studio has',
  'fl-preset-unusable': 'pick another preset: pixelriver fl presets <words> (effects with --kind effect)',
  'fl-format-newer': 'pick a preset from another family: pixelriver fl presets <words>',
  'flp-invalid': 'name a project FL Studio saved, or write one with pixelriver fl write',
  'fl-render-failed': 'check FL Studio starts: pixelriver services status',
  'fl-render-timeout': 'give it longer with --timeout <seconds>, and close any FL Studio dialog left open',
  'fl-render-missing': 'close FL Studio if it is open and render again (a trial edition cannot render a saved project)',
  'fl-song-invalid': 'fix the song file',
  'fl-render-unreadable': 'render again; if it repeats, open the project in FL and export a wav by hand',
});

/**
 * A writer, install, render or file error as the CLI's error, with its fix: a folder that cannot be written (--out
 * naming a file, a read-only song file) says which, never a stack.
 */
function flError(err: unknown): unknown {
  if (err instanceof CliError) return err;
  if (err instanceof FlpError) return new CliError(err.message, 1, { error: { code: err.code, fix: FIXES[err.code] ?? 'see pixelriver fl --help' } });
  if (err instanceof SongError) return new CliError(err.message, 1, { error: { code: 'song-invalid', fix: 'fix each place named (pixelriver guide fl-studio describes the song file)' }, problems: err.problems });
  if (err instanceof Error && 'code' in err && typeof err.code === 'string' && /^E[A-Z]+$/.test(err.code)) {
    return new CliError(err.message, 1, { error: { code: 'fl-file-error', fix: 'name a folder you can write (--out) and a song file that is not read-only' } });
  }
  return err;
}

/** A render's wav, read; a file FL wrote that does not decode is `fl-render-unreadable`. */
function readRender(file: string): Wav {
  try {
    return readWav(file);
  } catch (err) {
    throw new FlpError(`${file}: ${err instanceof Error ? err.message : String(err)}`, 'fl-render-unreadable');
  }
}

async function guarded<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw flError(err);
  }
}

/** The detected FL program (as pixelriver run --app fl-studio finds it). */
async function flProgram(ctx: Ctx): Promise<string> {
  const deps = ctx.deps ?? {};
  if (typeof deps.flProgram === 'string') return deps.flProgram;
  const env = ctx.env ?? process.env;
  const home = pixelriverHome(env);
  const root = projectRootOf(ctx.cwd);
  const exclude = untrustedRoots(ctx.cwd);
  const cards = loadCards({ home, projectRoot: root });
  return appProgram(PROVIDER, { cards, env, home, projectRoot: root, platform: process.platform, lookup: pathLookup({ env, exclude }), detectApp: deps.detectApp ?? detectApp, exclude, appPathOpts: {} });
}

async function dataDir(ctx: Ctx): Promise<{ data: string; program: string }> {
  const program = await flProgram(ctx);
  const data = ctx.deps?.flData ?? flDataDir(program);
  return { data, program };
}

/** A song file: read, parsed and checked. */
function readSong(cwd: string, arg: string | undefined): { file: string; song: Song; raw: Record<string, unknown> } {
  if (!arg) usage('name the song file: pixelriver fl write <song.json>');
  const file = path.resolve(cwd, arg);
  if (!/\.json$/i.test(file)) usage(`${arg.slice(0, 80)} is not a .json song file (pixelriver guide fl-studio describes one)`);
  let text: string;
  try {
    text = stripBom(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new CliError(`cannot read ${arg.slice(0, 120)}: ${err instanceof Error ? err.message : String(err)}`, 1, { error: { code: 'song-missing', fix: 'name an existing song file' } });
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new CliError(`${arg.slice(0, 120)} is not JSON: ${err instanceof Error ? err.message : String(err)}`, 1, { error: { code: 'song-invalid', fix: 'fix the JSON' } });
  }
  const song = songFromJson(raw);
  return { file, song, raw: raw as Record<string, unknown> };
}

/** Does the file start with FL's head chunk? */
function isFlProject(file: string): boolean {
  try {
    const fd = openSync(file, 'r');
    try {
      const head = Buffer.alloc(4);
      return readSync(fd, head, 0, 4, 0) === 4 && head.toString('latin1') === 'FLhd';
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}

const shownPath = (cwd: string, p: string) => {
  const rel = path.relative(cwd, p);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? toPosix(rel) : p;
};
const db = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)} dB` : 'silent');

/** The preset families a song uses that renders have not checked. */
function unverifiedFamilies(song: Song): string[] {
  const names = [...song.channels.map((c) => c.preset), ...song.inserts.flatMap((x) => x.effects)];
  return [...new Set(names.filter((n) => !isVerified(n)).map(familyOf))];
}

/** Write the song's project into `out` as "<title>.flp". */
function writeProject(song: Song, sources: FlSources, out: string) {
  const project = buildProject(song, sources);
  mkdirSync(out, { recursive: true });
  const file = path.join(out, `${song.title}.flp`);
  writeFileSync(file, project.bytes);
  return { file, ...project };
}

// ----------------------------------------------------------------------------------------------- presets

async function presets(ctx: Ctx) {
  checkFlags(ctx.flags, { values: ['kind'], booleans: ['all'] }, 'presets');
  const kind = ctx.flags.kind;
  if (kind !== undefined && kind !== 'instrument' && kind !== 'effect') usage('--kind takes instrument or effect');
  return guarded(async () => {
    const { data } = await dataDir(ctx);
    const listed = listPresets(data);
    const all = listed.presets.filter((p) => kind === undefined || p.kind === kind);
    const words = ctx.argv.map((w) => w.toLowerCase()).filter(Boolean);
    if (!words.length) {
      // the families: what to search for
      const families = new Map<string, { family: string; kind: PresetKind; count: number; verified: boolean; example: string }>();
      for (const p of all) {
        const f = families.get(p.family) ?? { family: p.family, kind: p.kind, count: 0, verified: p.verified, example: p.name };
        f.count++;
        families.set(p.family, f);
      }
      const rows = [...families.values()];
      const lines = [
        `${count(all.length, 'preset')} in ${count(rows.length, 'family', 'families')} in ${data}${listed.truncated ? ' (the list stopped at its cap)' : ''}; ✓ = checked by render, others: run pixelriver fl check on a song that uses one`,
        ...rows.map((f) => `  ${f.verified ? '✓' : ' '} ${f.family.padEnd(44)} ${String(f.count).padStart(5)} ${f.kind === 'effect' ? 'effects' : 'instruments'}  e.g. ${f.example.slice(f.family.length + 1)}`),
        'search: pixelriver fl presets <words> (every word in the name), --kind instrument|effect',
      ];
      return { data: { data, families: rows, total: all.length, truncated: listed.truncated }, text: lines.join('\n') };
    }
    const matches = all.filter((p) => words.every((w) => p.name.toLowerCase().includes(w)));
    const shown = ctx.flags.all === true ? matches : matches.slice(0, SHOWN_PRESETS);
    // a preset FL 25+ saved, or one with no plugin, cannot be used: say so beside its name
    const rows = shown.map((p) => {
      let usable: true | string = true;
      try {
        const f = readFl(presetFile(data, p.name, p.kind));
        if (!f.events.some((e) => e.id === 201)) usable = 'holds no plugin';
      } catch (err) {
        usable = err instanceof FlpError && err.code === 'fl-format-newer' ? 'saved by FL 25+: not usable' : 'unreadable';
      }
      return { ...p, usable };
    });
    const lines = [
      `${count(matches.length, 'preset')} match ${words.map((w) => `"${w}"`).join(' ')}${matches.length > shown.length ? ` (the first ${shown.length}; --all lists every one)` : ''}; ✓ = checked by render`,
      ...rows.map((p) => `  ${p.verified ? '✓' : ' '} ${p.name}${p.kind === 'effect' ? '  (effect)' : ''}${p.usable === true ? '' : `  [${p.usable}]`}`),
    ];
    return { data: { data, presets: rows, matches: matches.length }, text: lines.join('\n') };
  });
}

// ----------------------------------------------------------------------------------------------- write

async function write(ctx: Ctx) {
  checkFlags(ctx.flags, { values: ['out'] }, 'write');
  if (ctx.argv.length !== 1) usage('usage: pixelriver fl write <song.json> [--out <dir>]');
  return guarded(async () => {
    const { file, song } = readSong(ctx.cwd, ctx.argv[0]);
    const { data } = await dataDir(ctx);
    const out = typeof ctx.flags.out === 'string' ? path.resolve(ctx.cwd, ctx.flags.out) : path.dirname(file);
    const made = writeProject(song, flSources(data), out);
    const unverified = unverifiedFamilies(song);
    const lines = [
      `wrote ${shownPath(ctx.cwd, made.file)}: ${count(song.channels.length, 'channel')}, ${count(made.patterns, 'pattern')}, ${count(made.notes, 'note')}, ${clock(songSeconds(song))} at ${song.bpm} BPM (from FL ${made.version}'s template)`,
      ...(unverified.length ? [`not yet checked by render: ${unverified.join(', ')}; pixelriver fl check ${shownPath(ctx.cwd, file)} hears every channel`] : []),
      `render it: pixelriver fl render ${shownPath(ctx.cwd, file)}`,
    ];
    return { data: { project: made.file, channels: song.channels.length, patterns: made.patterns, notes: made.notes, seconds: songSeconds(song), template: made.version, unverified }, text: lines.join('\n') };
  });
}

// ----------------------------------------------------------------------------------------------- render

function parseFormats(v: string | boolean | undefined): RenderFormat[] {
  const asked = typeof v === 'string' ? v.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean) : [];
  const bad = asked.filter((f) => !(RENDER_FORMATS as readonly string[]).includes(f));
  if (bad.length) usage(`--format takes ${RENDER_FORMATS.join(', ')} (comma-separated), not ${bad.join(', ').slice(0, 60)}`);
  // the wav is always made: the checks read it
  return ['wav', ...RENDER_FORMATS.filter((f) => f !== 'wav' && asked.includes(f))];
}

function parseTimeout(v: string | boolean | undefined): number {
  if (v === undefined) return DEFAULT_RENDER_TIMEOUT_MS;
  const s = Number(v);
  if (typeof v !== 'string' || !Number.isFinite(s) || s < 10 || s > 7200) usage('--timeout takes seconds, from 10 to 7200');
  return Math.round(s * 1000);
}

/**
 * The provenance records of rendered files inside the game project (outside it: none, and the line says so), each
 * naming the render's receipt (`receiptFor`).
 */
async function recordRenders(ctx: Ctx, files: string[], how: string, receiptFor: (file: string) => ReceiptLink | null): Promise<{ records: string[]; outside: string[] }> {
  const root = projectRootOf(ctx.cwd);
  if (!root) return { records: [], outside: [] };
  const env = ctx.env ?? process.env;
  const found = findCapability(loadCards({ home: pixelriverHome(env), projectRoot: root }), CAPABILITY);
  const lic = found ? licenseFor(found.capability, null) : null;
  const records: string[] = [];
  const outside: string[] = [];
  for (const f of files) {
    const rel = path.relative(root, f);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      outside.push(f);
      continue;
    }
    const record = addAssetMeta(root, f, {
      provider: PROVIDER,
      capability: CAPABILITY,
      license: lic ? { commercial: lic.commercial, summary: lic.summary, obligations: lic.obligations, source: lic.source, checked: lic.checked, plan: lic.plan, planKnown: lic.planKnown } : undefined,
      how,
      receipt: receiptFor(f),
    });
    records.push(toPosix(path.relative(root, record)));
  }
  return { records, outside };
}

/** The lines a render's wav earns: length against the song's, peak and clipping. */
function renderLines(levels: WavLevels, song: Song | null): { lines: string[]; problems: string[] } {
  const lines = [`length ${levels.seconds.toFixed(1)} s${song ? ` (the song's ${songSeconds(song).toFixed(1)} s of bars; FL stops at the last note's tail)` : ''}, peak ${db(levels.peakDb)}FS, RMS ${db(levels.rmsDb)}FS, active RMS ${db(levels.activeDb)}FS`];
  const problems: string[] = [];
  if (!Number.isFinite(levels.activeDb)) problems.push('the render is silent');
  // FL stops at the last note's tail, not at the last bar's end
  if (song && levels.seconds < lastNoteSeconds(song) - 0.5) problems.push(`the render is ${levels.seconds.toFixed(1)} s, shorter than the song's notes (the last stops at ${lastNoteSeconds(song).toFixed(1)} s): FL rendered one pattern (a project saved in pattern mode), not the playlist`);
  if (levels.clipped > 0) problems.push(`${count(levels.clipped, 'sample')} at full scale: the mix clips`);
  if (levels.peakDb > PEAK_LIMIT_DB) {
    // every channel the same dB down FL's own volume curve (not a square law)
    const down = levels.peakDb - (PEAK_LIMIT_DB - 0.5);
    const volumes = song ? song.channels.map((c) => `${c.name} ${+c.volume.toFixed(3)} → ${+volumeFor(volumeDb(c.volume) - down).toFixed(3)}`).join(', ') : null;
    problems.push(`the peak is ${db(levels.peakDb)}FS, above ${PEAK_LIMIT_DB} dBFS: bring the mix ${down.toFixed(1)} dB down${volumes ? ` (volumes ${volumes}; with level targets, lower each by ${down.toFixed(1)} dB)` : ', every channel that many dB down FL\'s volume curve (pixelriver guide fl-studio)'}`);
  }
  return { lines, problems };
}

async function render(ctx: Ctx) {
  const startedAt = new Date();
  checkFlags(ctx.flags, { values: ['out', 'format', 'timeout'] }, 'render');
  if (ctx.argv.length !== 1) usage('usage: pixelriver fl render <song.json|project.flp> [--out <dir>] [--format wav,mp3,ogg,flac] [--timeout <seconds>]');
  const formats = parseFormats(ctx.flags.format);
  const timeoutMs = parseTimeout(ctx.flags.timeout);
  const arg = ctx.argv[0];
  return guarded(async () => {
    // a .flp needs only the program; a song file needs FL's template and presets too
    const program = await flProgram(ctx);
    let song: Song | null = null;
    let songFile: string | null = null;
    let project: string;
    // the .flp this render wrote from a song (a receipt's `project` output), else null
    let written: string | null = null;
    if (/\.json$/i.test(arg)) {
      const read = readSong(ctx.cwd, arg);
      song = read.song;
      songFile = read.file;
      const out = typeof ctx.flags.out === 'string' ? path.resolve(ctx.cwd, ctx.flags.out) : path.dirname(read.file);
      project = writeProject(song, flSources(ctx.deps?.flData ?? flDataDir(program)), out).file;
      written = project;
    } else if (/\.flp$/i.test(arg)) {
      project = path.resolve(ctx.cwd, arg);
      // FL renders what it saved, newer layouts too: only the head is checked here
      if (!isFlProject(project)) throw new CliError(`${arg.slice(0, 120)} is not an FL Studio project (no FLhd head)`, 1, { error: { code: 'flp-invalid', fix: FIXES['flp-invalid'] } });
    } else {
      usage(`${arg.slice(0, 80)} is neither a song file (.json) nor an FL project (.flp)`);
    }
    const out = typeof ctx.flags.out === 'string' ? path.resolve(ctx.cwd, ctx.flags.out) : path.dirname(project);
    mkdirSync(out, { recursive: true });
    const base = path.basename(project, path.extname(project));
    const r = await flRender({ program, project, bases: [base], out, formats, timeoutMs, runner: ctx.deps?.runFl });
    const wav = r.files.find((f) => f.format === 'wav');
    const levels = wav ? wavLevels(readRender(wav.file)) : null;
    const checked = levels ? renderLines(levels, song) : { lines: [], problems: [] };
    const presetsUsed = song ? [...new Set(song.channels.map((c) => c.preset))] : [];
    const how = `rendered by FL Studio (${path.basename(program)} /R) from ${toPosix(path.basename(project))}${songFile ? `, written by pixelriver fl write from ${toPosix(path.basename(songFile))}` : ''}${presetsUsed.length ? `; instruments: FL Studio's bundled presets ${presetsUsed.join(', ')}` : ''}`;
    // the receipt first (from the files FL wrote), then the records that name it; a render with problems still made its files
    const receipt = commandReceipt(projectRootOf(ctx.cwd), {
      type: 'fl.render',
      // in the grammar --format takes: wav,mp3
      options: { formats: formats.join(',') },
      asked: askedFrom(ctx.flags, { format: 'formats' }),
      inputs: [{ name: 'source', file: songFile ?? project }],
      outputs: [...r.files.map((f) => ({ name: f.format, file: f.file })), ...(written ? [{ name: 'project', file: written }] : [])],
      provider: { id: PROVIDER, capability: CAPABILITY },
      details: { timeout: timeoutMs, program: path.basename(program), durationMs: r.durationMs, presets: presetsUsed, levels, problems: checked.problems },
      startedAt,
    });
    const prov = await recordRenders(ctx, r.files.map((f) => f.file), how, receipt.linkFor);
    const lines = [
      `rendered ${shownPath(ctx.cwd, project)} in ${Math.round(r.durationMs / 1000)} s:`,
      ...r.files.map((f) => `  ${shownPath(ctx.cwd, f.file)} (${Math.round(statSync(f.file).size / 1024)} KiB)`),
      ...checked.lines,
      ...checked.problems.map((p) => `problem: ${p}`),
      ...(prov.records.length ? [`provenance: ${prov.records.join(', ')}`] : []),
      ...(prov.outside.length ? ['provenance: not recorded (outside the game project); pixelriver provenance add records a copy you put in the game'] : []),
      ...(receipt.run ? [`receipt: ${receipt.run}`] : []),
      ...(receipt.note ? [`note: ${receipt.note}`] : []),
    ];
    const gameRoot = projectRootOf(ctx.cwd);
    const next = gameRoot && receipt.run ? outsideRunNext(gameRoot, r.files.map((f) => f.file), { tool: CAPABILITY, needs: handInNeeds(gameRoot, CAPABILITY, ctx.env ?? process.env) }) : null;
    if (next) lines.push(next);
    return {
      data: { project, files: r.files, seconds: levels?.seconds ?? null, levels, problems: checked.problems, provenance: prov.records, receipt: receipt.run, notes: receipt.note ? [receipt.note] : [], durationMs: r.durationMs },
      text: lines.join('\n'),
      exitCode: checked.problems.length ? 1 : 0,
    };
  });
}

// ----------------------------------------------------------------------------------------------- check

/** A folder name for a song: its title in lower case, runs of anything but letters and digits as one dash. */
export const songSlug = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'song';

/** Where solo renders go: .pixelriver/fl/<song>/check/ in a game project (git-ignored), else the OS temp folder. */
function checkDir(ctx: Ctx, song: Song): string {
  const slug = songSlug(song.title);
  const root = projectRootOf(ctx.cwd);
  if (root) return path.join(ensureLocalDir(root), 'fl', slug, 'check');
  return path.join(os.tmpdir(), 'pixelriver-fl', slug, 'check');
}

type ChannelResult = {
  channel: string; file: string; levels: WavLevels; calibration: Calibration; pitch: PitchCheck; problems: string[];
};

function channelLine(r: ChannelResult): string {
  const c = r.calibration;
  const target = c.target === null ? 'no target (set level or role)' : `target ${c.target} dB from its ${c.from === 'level' ? 'level' : 'role'}`;
  const v = (x: number) => +x.toFixed(3);
  const volume = c.suggested === null || Math.abs(c.suggested - c.volume) < 0.001 ? `volume ${v(c.volume)}` : `volume ${v(c.volume)} → ${c.suggested}${c.capped ? (c.suggested >= MAX_VOLUME ? ' (FL\'s top)' : ' (the curve\'s floor)') : ''}`;
  const p = r.pitch;
  const pitch = p.verdict === 'skipped' ? 'pitch not read (unpitched)'
    : p.verdict === 'none' ? 'pitch not read (no note long enough sounds alone)'
      : p.verdict === 'unread' ? `pitch unread (${p.read} of ${p.checked} lone notes gave one)`
        : `pitch ${p.on}/${p.read} on${p.transpose !== null ? `, transpose ${p.transpose}` : ''}`;
  return `  ${r.channel.padEnd(18)} ${db(r.levels.activeDb).padStart(9)} (${target}), peak ${db(r.levels.peakDb)}, ${pitch}, ${volume}`;
}

async function check(ctx: Ctx) {
  checkFlags(ctx.flags, { values: ['channel', 'timeout'], booleans: ['write'] }, 'check');
  if (ctx.argv.length !== 1) usage('usage: pixelriver fl check <song.json> [--channel <name>]… [--write] [--timeout <seconds>]');
  const timeoutMs = parseTimeout(ctx.flags.timeout);
  const raw = Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [];
  const repeated = collectRepeated(raw, 'channel');
  const only = repeated.length ? repeated : typeof ctx.flags.channel === 'string' ? [ctx.flags.channel] : [];
  return guarded(async () => {
    const read = readSong(ctx.cwd, ctx.argv[0]);
    const { song } = read;
    for (const name of only) if (!song.channels.some((c) => c.name === name)) usage(`--channel "${name.slice(0, 60)}" is not one of the song's channels (${song.channels.map((c) => c.name).join(', ')})`);
    const { data, program } = await dataDir(ctx);
    const sources = flSources(data);
    const dir = checkDir(ctx, song);
    mkdirSync(dir, { recursive: true });
    // the folder is the command's own: earlier solo projects and renders go, so none is read as this run's
    for (const f of readdirSync(dir)) if (/\.(flp|wav)$/i.test(f)) rmSync(path.join(dir, f), { force: true });
    // what plays is what the arrangement plays: a section it never names is a draft
    const arranged = song.sections.filter((s) => song.arrangement.includes(s.name));
    const playing = song.channels.map((c, i) => ({ c, i })).filter(({ c }) => arranged.some((s) => (s.parts.get(c.name)?.length ?? 0) > 0));
    const silentInSong = song.channels.filter((c) => !playing.some((p) => p.c === c)).map((c) => c.name);
    /** Does a transpose keep every key the channel plays inside FL's range? */
    const fits = (channel: string, transpose: number) => Math.abs(transpose) <= MAX_TRANSPOSE
      && song.sections.every((s) => (s.parts.get(channel) ?? []).every((n) => n.k + transpose >= 0 && n.k + transpose <= MAX_KEY));
    const chosen = playing.filter(({ c }) => !only.length || only.includes(c.name));
    if (!chosen.length) throw new CliError('no channel to check plays any note', 1, { error: { code: 'song-invalid', fix: 'give the channels notes in some section' } });
    const bases: string[] = [];
    for (const { c, i } of chosen) {
      const base = soloBase(i, c.name);
      writeFileSync(path.join(dir, `${base}.flp`), buildProject(soloSong(song, c.name), sources).bytes);
      bases.push(base);
    }
    const r = await flRender({ program, folder: dir, bases, out: dir, formats: ['wav'], timeoutMs, runner: ctx.deps?.runFl });
    const results: ChannelResult[] = chosen.map(({ c }, j) => {
      const file = path.join(dir, `${bases[j]}.wav`);
      const w = readRender(file);
      const levels = wavLevels(w);
      const read = checkPitch(w, pitchNotes(song, c.name), c);
      // a transpose that would leave FL's keys is no fix: it is named, never offered
      const outside = read.transpose !== null && !fits(c.name, read.transpose) ? read.transpose : null;
      const pitch = outside === null ? read : { ...read, transpose: null };
      const calibration = calibrate(c, levels);
      const problems: string[] = [];
      if (!Number.isFinite(levels.activeDb)) problems.push(`"${c.name}" makes no sound alone: its preset (${c.preset}) may need a plugin this FL edition lacks, or its notes sit outside the instrument's range`);
      if (outside !== null) problems.push(`"${c.name}" reads ${Math.abs(outside - c.transpose)} semitones ${outside > c.transpose ? 'low' : 'high'}, but transpose ${outside} would move its keys outside FL's (0-${MAX_KEY}): move its notes, or pick another preset`);
      else if (pitch.verdict === 'off') problems.push(`"${c.name}" plays off its written keys (${pitch.on} of ${pitch.read} reads on pitch${pitch.transpose !== null ? `; transpose ${pitch.transpose} puts it on them` : `; first off: ${pitch.off.slice(0, 3).map((o) => `${o.at.toFixed(2)} s wants ${o.want}, got key ${o.got}`).join('; ')}; a drum takes a role (kick, snare, hat, perc) or "pitched": false`})`);
      if (calibration.capped) {
        problems.push((calibration.suggested ?? 0) >= MAX_VOLUME
          ? `"${c.name}" needs more than FL's top volume (1.28) to reach ${calibration.target} dB: raise its velocities or lower every other channel's target`
          : `"${c.name}" needs less than volume 0.01 to come down to ${calibration.target} dB: lower its velocities`);
      }
      else if (calibration.onTarget === false) problems.push(`"${c.name}" is ${(levels.activeDb - (calibration.target ?? 0)).toFixed(1)} dB off its target: volume ${calibration.suggested} reaches it`);
      return { channel: c.name, file, levels, calibration, pitch, problems };
    });

    // --write: the volumes that reach the targets, and a transpose the pitch reads agree on
    const written: string[] = [];
    if (ctx.flags.write === true) {
      const channels = Array.isArray(read.raw.channels) ? read.raw.channels : [];
      for (const res of results) {
        const entry = channels.find((x): x is Record<string, unknown> => typeof x === 'object' && x !== null && (x as Record<string, unknown>).name === res.channel);
        if (!entry) continue;
        const s = res.calibration.suggested;
        if (s !== null && Math.abs(s - res.calibration.volume) >= 0.001) {
          entry.volume = s;
          written.push(`${res.channel} volume ${s}`);
        }
        if (res.pitch.transpose !== null && res.pitch.verdict === 'off') {
          entry.transpose = res.pitch.transpose;
          written.push(`${res.channel} transpose ${res.pitch.transpose}`);
        }
      }
      if (written.length) writeFileSync(read.file, `${compactJson(read.raw)}\n`);
    }
    const fixedByWrite = (p: string) => ctx.flags.write === true && (/dB off its target/.test(p) || /transpose -?\d+ puts it on them/.test(p));
    const open = results.flatMap((res) => res.problems).filter((p) => !fixedByWrite(p));
    const lines = [
      `checked ${count(results.length, 'channel')} of ${shownPath(ctx.cwd, read.file)}, each rendered alone and dry in ${Math.round(r.durationMs / 1000)} s (${shownPath(ctx.cwd, dir)}); level = RMS where it plays:`,
      ...results.map(channelLine),
      ...(silentInSong.length ? [`plays no notes: ${silentInSong.join(', ')}`] : []),
      ...open.map((p) => `problem: ${p}`),
      ...(written.length ? [`wrote to ${shownPath(ctx.cwd, read.file)}: ${written.join(', ')}; run pixelriver fl check again to confirm`] : []),
      ...(ctx.flags.write !== true && results.some((res) => res.problems.some((p) => /dB off its target|transpose -?\d+ puts/.test(p))) ? ['--write sets these volumes (and transposes) in the song file'] : []),
      ...(ctx.flags.write === true && !written.length ? ['nothing to write: no volume or transpose to change'] : []),
    ];
    return {
      data: { song: read.file, dir, channels: results, written, problems: open, silentInSong, durationMs: r.durationMs },
      text: lines.join('\n'),
      exitCode: open.length ? 1 : 0,
    };
  });
}

const SUBCOMMANDS: Readonly<Record<string, (ctx: Ctx) => Promise<{ data: unknown; text?: string; exitCode?: number }>>> = Object.freeze({ presets, write, render, check });

export async function run(ctx: Ctx) {
  const [sub, ...rest] = ctx.argv;
  const fn = Object.hasOwn(SUBCOMMANDS, sub ?? '') ? SUBCOMMANDS[sub] : null;
  if (!fn) usage(`Unknown or missing fl subcommand "${String(sub ?? '').slice(0, 40)}" (expected: ${Object.keys(SUBCOMMANDS).join(', ')})`);
  return fn({ ...ctx, argv: rest });
}

