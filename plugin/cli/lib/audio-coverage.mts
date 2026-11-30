// `pixelriver audio coverage <report…>`: the union of the audio that several playtest and scenario runs started, against
// the audio files the game ships. Reports are grouped by the build they ran on (its build key, such as
// prod-<inputs hash>): each build's own union is listed, a file only builds older than the current source started is
// named and counted as unproven (an old build cannot vouch for today's code), and `--build current|<key>` narrows the
// union to those builds. Each started file names the run that started it first (each run is credited with the files and
// named sounds it started first; the runs that added nothing are counted against the whole set), and one path form is
// used everywhere ("audio/x.ogg" from a build copy and "public/audio/x.ogg" from a dev server are the same file). A
// file never started whose other format (same folder and name, another audio extension) did start is a format
// fallback, not a gap: a browser plays one format of an ogg+mp3 pair. The result can be written as the `## Audio coverage` section of
// pixelriver/wiki/tech/verification.md (a managed block; text outside it is kept).
import { existsSync, lstatSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import path from 'node:path';
import { errorMessage, field, isRecord } from './guards.mts';
import { hashBuildInputs } from './build-cache.mts';
import { localDate } from './dates.mts';
import { shortTime } from './evidence.mts';
import { styled, textStyle } from './eol.mts';
import { normalizeText, parseFrontmatter } from './frontmatter.mts';
import { AUDIO_EXT, namedSoundCoverage, shippedAudio, soundKeys, unhashed } from './page-watch.mts';
import { toPosix } from './paths.mts';
import { CliError, count } from './output.mts';
import { mixLevelsOf } from './audio-mix.mts';
import type { MixLevels } from './audio-mix.mts';
import { symlinkInChain } from './services/provenance.mts';
import { newestGameChange } from './hitch-report.mts';

export const BLOCK_START = '<!-- pixelriver:audio-coverage:start -->';
export const BLOCK_END = '<!-- pixelriver:audio-coverage:end -->';
export const VERIFICATION_PAGE = 'tech/verification.md';
/** Folders under .pixelriver/ that never hold run reports (build copies, caches, records, the `latest` aliases). */
const SKIP_DIRS = new Set(['latest', 'prod-build', 'preview-build', 'retired', 'bakeoffs', 'bakeoff-src', 'cache', 'assets-meta', 'images-meta', 'hooks', 'node_modules']);
const MAX_SCAN_DEPTH = 3;
const MAX_LISTED = 40;
const BUILD_DIR_RE = /[\\/](prod|preview)-build[\\/]([0-9a-f]{8,64})(?:[\\/.]|$)/i;

/**
 * A run report (report.json) as the audio coverage reads it. A report is untrusted JSON: the fields hold whatever the
 * file held, and every use below checks what it reads.
 */
export type ReportJson = {
  build?: unknown;
  target?: unknown;
  buildKey?: unknown;
  servedDir?: unknown;
  buildRecipe?: unknown;
  sizes?: unknown;
  audio?: unknown;
  results?: unknown;
  audioCoverage?: unknown;
};
/** A report with its path (relative to the project) and its time. */
type Run = { rel: string; at: number; report: ReportJson };
/** An audio block of a report (its `audio`, one per size). */
type Block = Record<string, unknown>;
/** A shipped audio file: its path in the game's files and the path it is served at. */
type Shipped = { file: string; urlPath: string };
/** A report row of a union: what the report started first. */
type UnionRow = { report: string; at: string; newFiles: number; newNamed: number; started: number };


/**
 * One path form for a file as written on disk (a shipped file, a report's coverage row): forward slashes, no leading
 * `./` or slash and no leading `public/` (a dev server serves public/ at /, a build copies it to the root). `#`, `?` and
 * `%` are part of the name ("audio/C#4.ogg").
 */
export function normalizeFilePath(p: string) {
  return String(p ?? '').trim().replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/^public\//i, '');
}

/**
 * One path form for a played URL: the URL path (origin, query and hash dropped, decoded), then as normalizeFilePath.
 */
export function normalizeAudioPath(p: string) {
  let s = String(p ?? '').trim();
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = new URL(s).pathname;
  } catch {
    // not a URL: keep it as written
  }
  s = s.replace(/[?#].*$/, '');
  try {
    s = decodeURIComponent(s);
  } catch {
    // a malformed escape: keep it
  }
  return normalizeFilePath(s);
}

const LOOPBACK_HOST = /^(localhost|127(?:\.\d{1,3}){3}|\[::1\]|[^.]+\.localhost)$/i;

/** Is a played URL on another host than the game's own (a CDN)? A same-origin file is recorded as a path, a local server by a loopback host. */
function isRemote(url: string) {
  try {
    return /^https?:\/\//i.test(url) && !LOOPBACK_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** The build a report ran on: `{ key, label }` (key null for a dev server or an unknown target). */
export function buildOf(report: ReportJson | null | undefined): { key: string | null; label: string } {
  const key = [field(report?.build, 'key'), field(field(report?.target, 'build'), 'key'), report?.buildKey].find((k): k is string => typeof k === 'string' && k !== '');
  if (key) return { key, label: `build ${shortKey(key)}` };
  for (const d of [report?.servedDir, field(report?.build, 'servedDir'), field(report?.target, 'servedDir')]) {
    const m = typeof d === 'string' ? BUILD_DIR_RE.exec(d) : null;
    if (m) {
      const k = `${m[1].toLowerCase()}-${m[2].toLowerCase()}`;
      return { key: k, label: `build ${shortKey(k)}` };
    }
  }
  const kind = field(report?.target, 'kind') ?? (report?.buildRecipe === 'dev-server' ? 'dev-server' : null);
  if (kind === 'dev-server' || kind === 'running-server') return { key: null, label: 'dev server (live source, no build key)' };
  if (kind === 'preview-build' || kind === 'production-build') return { key: null, label: `${kind === 'preview-build' ? 'preview' : 'production'} build (the report records no build key)` };
  return { key: null, label: 'unknown build (the report records no build key)' };
}

const shortKey = (key: string) => key.replace(/^((?:prod|preview)-)?([0-9a-f]{8})[0-9a-f]*$/i, '$1$2');

/** The audio blocks of a report: one per size when it has sizes, else its own; a scenario run's per result. */
export function reportBlocks(report: ReportJson | null | undefined): Block[] {
  const blocks: Block[] = [];
  const add = (b: unknown) => {
    if (isRecord(b) && (Array.isArray(b.files) || isRecord(b.named))) blocks.push(b);
  };
  if (Array.isArray(report?.sizes) && report.sizes.some((s) => isRecord(s?.audio))) report.sizes.forEach((s) => add(s?.audio));
  else add(report?.audio);
  for (const r of Array.isArray(report?.results) ? report.results : []) {
    if (Array.isArray(r?.sizes) && r.sizes.some((s: { audio?: unknown } | null | undefined) => isRecord(s?.audio))) r.sizes.forEach((s: { audio?: unknown } | null | undefined) => add(s?.audio));
    else add(r?.audio);
  }
  return blocks;
}

/**
 * What a report started: normalized path → starts (summed over its blocks), from its audio blocks, else (an older
 * report) from its audioCoverage rows. `remote`: the paths played from another host, which no local file can match.
 */
export function playedIn(report: ReportJson | null | undefined) {
  const played = new Map<string, number>();
  const remote = new Set<string>();
  const blocks = reportBlocks(report);
  for (const b of blocks) {
    for (const f of Array.isArray(b.files) ? b.files : []) {
      if (typeof f?.url !== 'string' || !(f.starts > 0)) continue;
      const key = normalizeAudioPath(f.url);
      played.set(key, (played.get(key) ?? 0) + f.starts);
      if (isRemote(f.url.trim())) remote.add(key);
    }
  }
  const coverageFiles = field(report?.audioCoverage, 'files');
  if (!blocks.some((b) => Array.isArray(b.files)) && Array.isArray(coverageFiles)) {
    for (const f of coverageFiles) {
      if (typeof f?.file === 'string' && f.started > 0) played.set(normalizeFilePath(f.file), f.started);
    }
  }
  return { played, blocks, remote };
}

/** Does a report hold any audio reading at all? */
const hasAudio = (report: ReportJson | null | undefined) => reportBlocks(report).length > 0 || Array.isArray(field(report?.audioCoverage, 'files'));

/**
 * `--since`: an ISO date (local midnight) or date-time (local time unless it names a zone), a duration back from now
 * (`90m`, `6h`, `2d`), or a report file or run folder (since its report's time). Returns epoch ms.
 */
export function parseSince(text: string, { cwd, now = Date.now() }: { cwd: string; now?: number }) {
  const s = String(text ?? '').trim();
  const dur = /^(\d+)\s*(m|min|h|d)$/i.exec(s);
  const unitMs: Record<string, number> = { m: 60_000, min: 60_000, h: 3_600_000, d: 86_400_000 };
  if (dur) return now - Number(dur[1]) * unitMs[dur[2].toLowerCase()];
  // Date.parse reads a bare date as UTC midnight but a date-time as local time: a bare date means local midnight too
  const day = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00`) : NaN;
  if (Number.isFinite(day)) return day;
  if (/^\d{4}-\d{2}-\d{2}/.test(s) && Number.isFinite(Date.parse(s))) return Date.parse(s);
  const abs = path.resolve(cwd, s);
  const file = existsSync(abs) && statSync(abs).isDirectory() ? path.join(abs, 'report.json') : abs;
  if (existsSync(file)) return statSync(file).mtimeMs;
  throw new CliError(`--since takes a date (2026-10-23 or 2026-10-23T21:00), a duration back from now (90m, 6h, 2d) or a report path; "${s.slice(0, 80)}" is none of these`, 2);
}

/** Every report.json under .pixelriver/ (run folders up to 3 levels down; build copies, caches and `latest` aliases skipped; no links). */
export function scanReports(root: string) {
  const base = path.join(root, '.pixelriver');
  const out: string[] = [];
  const walk = (dir: string, depth: number) => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const abs = path.join(dir, e.name);
      if (e.isFile() && e.name === 'report.json' && depth > 0) out.push(abs);
      else if (e.isDirectory() && depth < MAX_SCAN_DEPTH && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(abs, depth + 1);
    }
  };
  try {
    if (!lstatSync(base).isSymbolicLink()) walk(base, 0);
  } catch {
    // no .pixelriver/ yet
  }
  return out.sort();
}

/**
 * Read the given reports (files, or run folders holding a report.json): `{ abs, rel, at, report }` each, oldest
 * first, plus `skipped` ({ rel, reason }) for unreadable ones, ones with no audio reading, and ones before `since`.
 */
export function loadReports(paths: string[], { root, cwd, since = null }: { root: string; cwd: string; since?: number | null }) {
  const reports: Array<Run & { abs: string }> = [];
  const skipped: Array<{ rel: string; reason: string }> = [];
  const seen = new Set<string>();
  for (const p of paths) {
    const abs0 = path.resolve(cwd, p);
    const abs = existsSync(abs0) && statSync(abs0).isDirectory() ? path.join(abs0, 'report.json') : abs0;
    const rel = toPosix(path.relative(root, abs)) || abs;
    if (seen.has(abs)) continue;
    seen.add(abs);
    if (!existsSync(abs)) {
      skipped.push({ rel, reason: 'not found' });
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(abs, 'utf8'));
    } catch (err) {
      skipped.push({ rel, reason: `not JSON (${String(errorMessage(err) ?? err).slice(0, 80)})` });
      continue;
    }
    const at = statSync(abs).mtimeMs;
    if (since !== null && at < since) {
      skipped.push({ rel, reason: 'older than --since' });
      continue;
    }
    // an object: every field of a ReportJson is optional and unknown, checked where it is read
    const report: ReportJson | null = isRecord(parsed) ? parsed : null;
    if (!report || !hasAudio(report)) {
      skipped.push({ rel, reason: 'no audio reading in it' });
      continue;
    }
    reports.push({ abs, rel, at, report });
  }
  reports.sort((a, b) => a.at - b.at || a.rel.localeCompare(b.rel));
  return { reports, skipped };
}

/**
 * Match a played path to a shipped file: exactly, under a base path (`/game/assets/x.ogg`: the longest shipped path it
 * ends with), else by a unique file name, as played or with the bundler hash stripped. Shipped names are taken as
 * written: a src/ file is hashed only in the build output, and "powerup-collected.wav" is not "powerup.wav".
 */
function matcher(shipped: Shipped[]) {
  const byPath = new Map<string, Shipped>(shipped.map((s): [string, Shipped] => [normalizeFilePath(s.urlPath), s]));
  const byName = new Map<string, Shipped | null>();
  for (const s of shipped) {
    const n = path.posix.basename(normalizeFilePath(s.urlPath));
    byName.set(n, byName.has(n) ? null : s); // a name two folders share matches neither
  }
  return (played: string) => {
    const exact = byPath.get(played);
    if (exact) return exact;
    let best: { p: string; s: Shipped } | null = null;
    for (const [p, s] of byPath) if (played.endsWith(`/${p}`) && (!best || p.length > best.p.length)) best = { p, s };
    if (best) return best.s;
    const name = path.posix.basename(played);
    return byName.has(name) ? byName.get(name) : byName.get(unhashed(name)) ?? null;
  };
}

/**
 * The union of one group of reports against the shipped files (the game's source files, named as written). A file
 * started but matched to no shipped file is listed in `unmatched`, or in `remote` when it was played from another host.
 * @param reports oldest first
 */
export function unionCoverage(reports: Run[], shippedFiles: Shipped[]) {
  const find = matcher(shippedFiles);
  const rows = new Map(shippedFiles.map((s): [string, { file: string; starts: number; firstReport: string | null }] => [s.file, { file: s.file, starts: 0, firstReport: null }]));
  const unmatched = new Map<string, number>();
  const remote = new Set<string>();
  const perReport: UnionRow[] = [];
  const blocks: Block[] = [];
  // the named sounds an older report started already: a report is credited only with the ones it started first
  const namedSeen = new Set<string>();
  for (const r of reports) {
    const { played, blocks: own, remote: far } = playedIn(r.report);
    blocks.push(...own);
    const ownNamed = namedSoundCoverage(own);
    let freshNamed = 0;
    for (const [name, n] of Object.entries(ownNamed?.counts ?? {})) {
      if (!(Number(n) > 0) || namedSeen.has(name)) continue;
      namedSeen.add(name);
      freshNamed += 1;
    }
    let fresh = 0;
    for (const [p, starts] of played) {
      const s = find(p);
      if (!s) {
        if (!AUDIO_EXT.test(p)) continue;
        if (far.has(p) && !unmatched.has(p)) remote.add(p);
        else unmatched.set(p, (unmatched.get(p) ?? 0) + starts);
        continue;
      }
      // find returns one of shippedFiles, and rows holds a row for each one's file
      const row = rows.get(s.file)!;
      if (!row.firstReport) {
        row.firstReport = r.rel;
        fresh += 1;
      }
      row.starts += starts;
    }
    perReport.push({ report: r.rel, at: new Date(r.at).toISOString(), newFiles: fresh, newNamed: freshNamed, started: played.size });
  }
  const list = [...rows.values()];
  const startedSet = new Set(list.filter((x) => x.starts > 0).map((x) => x.file));
  // the same-stem rule a single run's coverage uses (page-watch.mts soundKeys): one sound in several formats
  const keys = soundKeys(list.map((x) => x.file), { sources: true });
  const soundOf = new Map(list.map((x, i) => [x.file, keys[i]]));
  const fallbacks: Array<{ file: string; started: string }> = [];
  const neverStarted: string[] = [];
  for (const x of list) {
    if (x.starts > 0) continue;
    const sibling = list.find((y) => y !== x && startedSet.has(y.file) && soundOf.get(y.file) === soundOf.get(x.file));
    if (sibling) fallbacks.push({ file: x.file, started: sibling.file });
    else neverStarted.push(x.file);
  }
  return {
    shipped: list.length,
    started: startedSet.size,
    fallbacks,
    neverStarted,
    files: list,
    reports: perReport,
    named: namedSoundCoverage(blocks, { declared: newestDeclared(reports) }),
    unmatched: [...unmatched.keys()].sort(),
    remote: [...remote].filter((p) => !unmatched.has(p)).sort(),
  };
}

/**
 * The named sounds the newest of these reports declares (window.__gameSounds, joined over its sizes), or null when
 * none publishes a list: the names the game has now, so a cue renamed or removed since an older run is not missing.
 * @param reports oldest first
 */
export function newestDeclared(reports: Array<{ report: ReportJson }>): string[] | null {
  for (let i = reports.length - 1; i >= 0; i--) {
    const lists = reportBlocks(reports[i].report).map((b) => (isRecord(b.named) ? b.named.declared : undefined)).filter((d): d is unknown[] => Array.isArray(d));
    if (!lists.length) continue;
    const out: string[] = [];
    for (const list of lists) for (const n of list) if (typeof n === 'string' && !out.includes(n)) out.push(n);
    return out;
  }
  return null;
}

/** At most this many of the newest reports are read for the status line (a full status stays quick). */
const STATUS_REPORTS = 40;

/**
 * The named sounds no run started, for `pixelriver status`: the names the newest run declares against the union of the
 * newest STATUS_REPORTS reports under .pixelriver/. Null when no report publishes a named-sound list, or every name
 * started. Never throws.
 */
export function namedSoundsGap(root: string): { declared: number; neverPlayed: string[]; reports: number } | null {
  try {
    const newest = scanReports(root)
      .map((abs) => ({ abs, at: statSync(abs).mtimeMs }))
      .sort((a, b) => b.at - a.at)
      .slice(0, STATUS_REPORTS)
      .map((r) => r.abs);
    const { reports } = loadReports(newest, { root, cwd: root });
    const n = namedSoundCoverage(reports.flatMap((r) => reportBlocks(r.report)), { declared: newestDeclared(reports) });
    if (!n || n.declared === null || !n.neverPlayed.length) return null;
    return { declared: n.declared, neverPlayed: n.neverPlayed.filter((x): x is string => typeof x === 'string'), reports: reports.length };
  } catch {
    return null;
  }
}

/** The status line of named sounds no run started, or null. */
export function namedSoundsGapLine(gap: ReturnType<typeof namedSoundsGap>): string | null {
  if (!gap) return null;
  const shown = gap.neverPlayed.slice(0, 8).join(', ');
  return `audio: ${gap.neverPlayed.length} of ${gap.declared} named sounds never played in any run (${shown}${gap.neverPlayed.length > 8 ? ', …' : ''}): reach them with a tour (pixelriver playtest script <steps.json> --preview --audio-coverage), then pixelriver audio coverage`;
}

/** The current inputs hash per build kind (prod, preview): the build keys a run on today's source gets. */
export function currentKeys(root: string): Set<string> {
  const out = new Set<string>();
  for (const kind of ['prod', 'preview']) {
    try {
      out.add(`${kind}-${hashBuildInputs(root, kind).hash}`);
    } catch {
      // unreadable source: no key is current
    }
  }
  return out;
}

/**
 * The audio files a game folder ships, as `audio coverage` lists them: those in its public/ and src/, else every audio
 * file of the folder (a game served from its own folder keeps them anywhere), a bundler's output (dist/, build/) left
 * out. `files`: absolute paths; `source`: where they were looked for, relative to `root`.
 */
export function gameAudioFiles(game: string, root: string): { files: string[]; source: string } {
  const inGame = toPosix(path.relative(root, game));
  const inSource = shippedAudio({ servedDir: undefined, projectDir: game })?.files ?? [];
  const loose = inSource.length ? null : (shippedAudio({ servedDir: game, projectDir: game })?.files ?? []).filter((f) => !/^(dist|build)\//i.test(f.file));
  const list = loose ?? inSource;
  const source = loose ? (inGame ? `${inGame}/` : 'the project folder') : inGame ? `${inGame}/public/ and ${inGame}/src/` : 'public/ and src/';
  return { files: list.map((f) => path.join(game, ...f.file.split('/'))), source };
}

/**
 * What runs say of a game's audio, from their audio blocks: the audio files they fetched, decoded or started (a game
 * that ships files, wherever they are kept), and whether they heard sound made in code (named sounds, synth starts, a
 * mix that sounded). A game is taken for code-made only with that evidence and no file.
 */
export function runAudioEvidence(blocks: unknown[]): { files: string[]; codeMade: boolean } {
  const files = new Set<string>();
  let codeMade = false;
  for (const b of blocks) {
    if (!isRecord(b)) continue;
    for (const f of Array.isArray(b.files) ? b.files : []) {
      if (!isRecord(f) || typeof f.url !== 'string' || !AUDIO_EXT.test(normalizeAudioPath(f.url))) continue;
      if (f.requested === true || Number(f.starts) > 0 || Number(f.decoded) > 0) files.add(normalizeAudioPath(f.url));
    }
    const mix = mixLevelsOf(b.mix);
    if (isRecord(b.named) || Number(b.synthStarts) > 0 || (mix !== null && mix.soundingSec > 0)) codeMade = true;
  }
  return { files: [...files].sort(), codeMade };
}

/** A run's mix at the speakers: the report, its time, and its longest reading. */
export type MixRun = { rel: string; at: number; mix: MixLevels };

/**
 * The mixes the reports measured, sorted for `audio levels`: `current` (real-time runs on the current source: a build
 * key of today's source, or none, as a dev server's), `older` (builds older than the current source: their code may
 * have changed) and `stepped` (kit runs: the kit stepped the game's clock, so not the mix a player hears).
 */
export function mixRuns(reports: Run[], current: Set<string>): { current: MixRun[]; older: MixRun[]; stepped: MixRun[] } {
  const out = { current: [] as MixRun[], older: [] as MixRun[], stepped: [] as MixRun[] };
  for (const r of reports) {
    const mixes = reportBlocks(r.report).map((b) => mixLevelsOf(isRecord(b) ? b.mix : null)).filter((m): m is MixLevels => m !== null);
    if (!mixes.length) continue;
    const mix = mixes.reduce((a, b) => (b.soundingSec > a.soundingSec || (b.soundingSec === a.soundingSec && b.measuredSec > a.measuredSec) ? b : a));
    const run = { rel: r.rel, at: r.at, mix };
    const key = buildOf(r.report).key;
    if (mixes.some((m) => m.stepped)) out.stepped.push(run);
    else if (key && !current.has(key)) out.older.push(run);
    else out.current.push(run);
  }
  return out;
}

/** The run whose mix sounded longest (then read longest, then the newest): the fullest reading of the mix. */
export function fullestMix(runs: MixRun[]): MixRun | null {
  let best: MixRun | null = null;
  for (const r of runs) {
    if (!best) best = r;
    else if (r.mix.soundingSec !== best.mix.soundingSec) best = r.mix.soundingSec > best.mix.soundingSec ? r : best;
    else if (r.mix.measuredSec !== best.mix.measuredSec) best = r.mix.measuredSec > best.mix.measuredSec ? r : best;
    else if (r.at > best.at) best = r;
  }
  return best;
}

/** Does a build key match a `--build` value (the full key, or a prefix of it or of its hash)? */
const keyMatches = (key: string, want: string) => {
  const k = key.toLowerCase();
  return k === want || k.startsWith(want) || k.replace(/^(prod|preview)-/, '').startsWith(want);
};

/**
 * The union per build, and the union of the selected reports: every report (default), the builds of the current
 * source (`build: 'current'`: src/, public/ and the root config unchanged since they were built), or one build (`build`:
 * a key or its prefix). Each build's own union is listed in `builds`; a file started only on builds older than the
 * current source is listed in `olderOnly`: its code may have changed since, so it is unproven, like a file never started
 * (reports with no build key, such as a dev server's, still vouch for today's source). A named sound (a game's sound made
 * in code) only builds older than the current source, or keyless reports older than the last change to the game's files
 * (`changedAt`, ms: newestGameChange's by default), started is listed in `namedOlderOnly`: unproven on the current source.
 * The shipped files and the current build keys come from the game folder: `gameDir` (--dir), else the one folder the
 * reports' build copies were made in (<game>/.pixelriver/prod-build/<hash>), else the project root. They are the audio
 * files of its public/ and src/; when those hold none, every audio file of the folder (a game served from its own
 * folder keeps them anywhere: assets/sfx/x.ogg), a bundler's output folder (dist/, build/) left out.
 */
export function coverageByBuild({ root, reports, build = null, current = null, gameDir = null, changedAt = undefined }: { root: string; reports: Run[]; build?: string | null; current?: Set<string> | null; gameDir?: string | null; changedAt?: number | null }) {
  const game = gameDir ?? gameDirOf(reports, root);
  const inGame = toPosix(path.relative(root, game));
  // shippedAudio(...)!: game is a non-empty absolute path (gameDir is path.resolve'd at commands/audio.mts:201, gameDirOf
  // returns the project root or a resolved folder), and shippedAudio returns null only for a missing projectDir (page-watch.mts:579)
  const inSource = shippedAudio({ servedDir: undefined, projectDir: game })!.files;
  const loose = inSource.length ? null : shippedAudio({ servedDir: game, projectDir: game })!.files.filter((f) => !/^(dist|build)\//i.test(f.file));
  const shippedFiles = loose ?? inSource;
  const source = loose ? (inGame ? `${inGame}/` : 'the project folder') : inGame ? `${inGame}/public/ and ${inGame}/src/` : 'public/ and src/';
  const groups = new Map<string, { id: string; key: string | null; label: string; reports: Run[] }>();
  for (const r of reports) {
    const b = buildOf(r.report);
    const id = b.key ?? b.label;
    if (!groups.has(id)) groups.set(id, { id, key: b.key, label: b.label, reports: [] });
    groups.get(id)!.reports.push(r); // set on the line above when it was missing
  }
  const cur = current ?? ([...groups.values()].some((g) => g.key) || build === 'current' ? currentKeys(game) : new Set<string>());
  const list = [...groups.values()].map((g) => ({ ...g, current: g.key ? cur.has(g.key) : null, union: unionCoverage(g.reports, shippedFiles) }));
  let chosen = list;
  let scope = { kind: 'all', label: `${count(reports.length, 'report')} over ${count(list.length, 'build')}` };
  if (build === 'current') {
    chosen = list.filter((g) => g.current);
    if (!chosen.length) {
      const known = list.filter((g) => g.key).map((g) => shortKey(g.key!)); // the filter right there keeps keyed builds
      throw new CliError(`no report ran on a build of the current source${known.length ? ` (builds: ${known.join(', ')}, all older)` : ' (none records a build key)'}`, 1, {
        error: { code: 'no-current-build', fix: 'run a tour on the current source (pixelriver playtest . --audio-coverage), or leave --build out to union every report' },
      });
    }
    scope = { kind: 'current', label: `the current source's build${chosen.length > 1 ? 's' : ''} (${chosen.map((g) => shortKey(g.key!)).join(', ')})` }; // a current build has a key (current is null without one)
  } else if (build) {
    const want = String(build).toLowerCase();
    chosen = list.filter((g) => g.key && keyMatches(g.key, want));
    if (chosen.length !== 1) {
      const known = list.filter((g) => g.key).map((g) => shortKey(g.key!)); // the filter right there keeps keyed builds
      throw new CliError(`--build ${String(build).slice(0, 40)} matches ${chosen.length ? 'several builds' : 'no build'} of these reports${known.length ? ` (builds: ${known.join(', ')})` : ' (none records a build key)'}; --build current takes the current source's`, 2);
    }
    scope = { kind: 'build', label: `${chosen[0].label}${chosen[0].current ? ', the current source' : chosen[0].current === false ? ', older than the current source' : ''}` };
  }
  const picked = new Set(chosen.map((g) => g.id));
  // oldest first again, so each file is credited to the run that started it first
  const union = unionCoverage(chosen.flatMap((g) => g.reports).sort((a, b) => a.at - b.at || a.rel.localeCompare(b.rel)), shippedFiles);
  // a file only builds older than the current source started (their source differs from today's)
  const olderOnly = scope.kind === 'all' && list.some((g) => g.current === false)
    ? union.files.filter((f) => f.starts > 0 && list.every((g) => {
      const starts = g.union.files.find((x) => x.file === f.file)?.starts;
      return g.current === false || !(starts !== undefined && starts > 0);
    })).map((f) => f.file)
    : [];
  // a named sound only older sources started: a build older than the current source, or a report with no build key (a
  // dev server's) older than the last change to the game's files
  const change = changedAt !== undefined ? changedAt : (newestGameChange(game)?.at ?? null);
  const namedOlderOnly = scope.kind === 'all' && union.named ? namedOnlyOlder(reports, union.named, (r) => {
    const key = buildOf(r.report).key;
    return key ? cur.has(key) : change === null || r.at >= change;
  }) : [];
  const builds = list.map((g) => ({ key: g.key, label: g.label, current: g.current, reports: g.reports.length, started: g.union.started, shipped: g.union.shipped, named: g.union.named, inUnion: picked.has(g.id) }));
  return { source, gameDir: inGame || '.', dirGiven: gameDir !== null, scope, ...union, builds, olderOnly, namedOlderOnly };
}

/**
 * The named sounds the union started that no report of the current source did (`current`), in the union's order: the
 * declared ones the newest run lists (a retired name is not counted), else every name the union started.
 */
export function namedOnlyOlder(reports: Run[], named: { counts?: Record<string, number> }, current: (r: Run) => boolean): string[] {
  const started = (list: Array<{ report: ReportJson }>) => {
    const out = new Set<string>();
    for (const r of list) for (const [name, n] of Object.entries(namedSoundCoverage(reportBlocks(r.report))?.counts ?? {})) if (Number(n) > 0) out.add(name);
    return out;
  };
  const now = started(reports.filter(current));
  const declared = newestDeclared(reports);
  return Object.entries(named.counts ?? {}).filter(([name, n]) => Number(n) > 0 && (declared === null || declared.includes(name)) && !now.has(name)).map(([name]) => name);
}

const BUILT_IN_RE = /^(.*)[\\/]\.pixelriver[\\/](?:prod|preview)-build[\\/][0-9a-f]{8,64}(?:[\\/.]|$)/i;

/**
 * The game folder the reports' build copies were made in (snapshotBuild keeps them in <game>/.pixelriver/<kind>-build/),
 * when they name exactly one inside the project; else the project root (a dev server's report records no folder).
 */
export function gameDirOf(reports: Array<{ report: ReportJson }>, root: string) {
  const dirs = new Set<string>();
  for (const { report } of reports) {
    for (const d of [report?.servedDir, field(report?.build, 'servedDir'), field(report?.target, 'servedDir')]) {
      const m = typeof d === 'string' ? BUILT_IN_RE.exec(d) : null;
      if (m) dirs.add(path.resolve(root, m[1]));
    }
  }
  const [only] = dirs;
  if (dirs.size !== 1) return root;
  const rel = path.relative(root, only);
  return !rel.startsWith('..') && !path.isAbsolute(rel) && existsSync(only) ? only : root;
}

const listOf = <T,>(xs: readonly T[], fmt: (x: T) => unknown = (x) => `\`${x}\``) => `${xs.slice(0, MAX_LISTED).map(fmt).join(', ')}${xs.length > MAX_LISTED ? ` (+${xs.length - MAX_LISTED} more: pixelriver audio coverage --json lists them)` : ''}`;
/** A named-sound union as namedSoundCoverage gives it. */
type NamedCoverage = { declared: number | null; started: number; neverPlayed: unknown[] };
/** What coverageByBuild returns. */
type Coverage = ReturnType<typeof coverageByBuild>;
/** What the headline and the managed block read of a coverage (a union with its scope's label). */
type CoverageText = Pick<Coverage, 'source' | 'reports' | 'fallbacks' | 'neverStarted' | 'named' | 'builds' | 'olderOnly' | 'shipped' | 'unmatched' | 'started'> & Partial<Pick<Coverage, 'dirGiven' | 'namedOlderOnly'>> & { scope: { label: string } };
/** What the coverage checks read of a union (coverageByBuild's result). */
type CoverageGaps = { neverStarted: unknown[]; olderOnly: unknown[]; shipped: number; unmatched: unknown[]; named?: unknown; namedOlderOnly?: string[] };

/** A named-sound union as "26 of 27 named sounds started" (or "3 named sounds started" with no declared list). */
const namedStarted = (n: NamedCoverage) => (n.declared !== null ? `${n.started} of ${n.declared} named sounds started` : `${count(n.started, 'named sound')} started`);

/**
 * The named sounds as the coverage reads them: "8 of 18 named sounds started on the current source; 10 started only on
 * older sources …, so unproven: …" when older sources alone started some, else namedStarted. `noun: false` leaves out
 * "named sounds" (a line that starts "named sounds:"); `fmt` writes a listed name.
 */
const namedNow = (n: NamedCoverage, older: string[] = [], { noun = true, fmt = (x: string) => x }: { noun?: boolean; fmt?: (x: string) => string } = {}) => {
  const now = n.started - older.length;
  const counted = n.declared !== null ? `${now} of ${n.declared}${noun ? ' named sounds' : ''}` : noun ? count(now, 'named sound') : String(now);
  if (!older.length) return `${counted} started`;
  return `${counted} started on the current source; ${older.length} started only on older sources (builds older than the current source, or dev runs before the last game change), so unproven: ${listOf(older, fmt)}`;
};

/** A build's line: its shipped files, or for a game that ships none its named sounds (never "0 of 0 started"). */
const buildLine = (b: { label: string; current: boolean | null; reports: number; started: number; shipped: number; named?: NamedCoverage | null }) => `${b.label}${b.current === true ? ' (the current source)' : b.current === false ? ' (older source)' : ''}: ${count(b.reports, 'report')}, ${!b.shipped && b.named ? namedStarted(b.named) : `${b.started} of ${b.shipped} started`}`;

/** Is a shipped file unproven: never started, or started only on builds older than the current source? */
export const coverageFails = (c: CoverageGaps) => c.neverStarted.length > 0 || c.olderOnly.length > 0 || startedButNoneShipped(c) || neverPlayedNamed(c).length > 0 || (c.namedOlderOnly?.length ?? 0) > 0;

/** The named sounds the game declares that no run started (the cues a game made in code must still prove). */
const neverPlayedNamed = (c: CoverageGaps): unknown[] => {
  const n = c.named;
  return n !== null && typeof n === 'object' && 'neverPlayed' in n && Array.isArray(n.neverPlayed) ? n.neverPlayed : [];
};

/** The named sounds get a line of their own: the headline carries them only for a game that ships and starts no file. */
const namedApart = (c: CoverageGaps) => c.shipped > 0 || startedButNoneShipped(c);

/** The runs started local audio files, but no shipped file was found to hold them against (the game in another folder). */
const startedButNoneShipped = (c: CoverageGaps) => !c.shipped && c.unmatched.length > 0;

/**
 * The headline: how many shipped files the union started, with fallbacks and the unproven files counted apart, and the
 * named sounds never played or started only on older sources by name (pixelriver audit ready's check 2 line is this).
 */
export function coverageHeadline(c: CoverageText) {
  if (startedButNoneShipped(c)) return `no shipped audio files in ${c.source}, yet the runs started ${count(c.unmatched.length, 'audio file')}: ${c.dirGiven ? 'they are served from outside that folder' : "the game's folder goes in --dir <game folder>"}`;
  // a game whose sound is made in code: its named sounds are the coverage, so they lead
  if (!c.shipped && c.named) return `sound made in code (no audio files in ${c.source}): ${namedNow(c.named, c.namedOlderOnly)}${c.named.neverPlayed.length ? `; never played: ${listOf(c.named.neverPlayed, (x) => x)}` : c.namedOlderOnly?.length ? '' : '; every named sound started'}`;
  if (!c.shipped) return `no shipped audio files in ${c.source} (sounds made in code are covered by the named sounds a game publishes: window.__gameSounds)`;
  // the named sounds fail the coverage too (coverageFails), so their gaps are named here, never "every sound started"
  const neverNamed = neverPlayedNamed(c).map(String);
  const olderNamed = c.namedOlderOnly ?? [];
  const gaps = [
    ...(c.neverStarted.length ? [`${c.neverStarted.length} never started`] : []),
    ...(c.olderOnly.length ? [`${c.olderOnly.length} started only on builds older than the current source`] : []),
    ...(neverNamed.length ? [`${count(neverNamed.length, 'named sound')} never played: ${listOf(neverNamed, (x) => x)}`] : []),
    ...(olderNamed.length ? [`${count(olderNamed.length, 'named sound')} started only on older sources, so unproven: ${listOf(olderNamed, (x) => x)}`] : []),
  ];
  return `${c.started} of ${c.shipped} shipped audio files started${c.fallbacks.length ? `; ${count(c.fallbacks.length, 'format fallback')} whose other format started` : ''}; ${gaps.length ? gaps.join('; ') : 'every sound started'}`;
}

/** A union's report rows (unionCoverage's `reports`). */
type ReportRow = { report: string; at: string; newFiles: number; newNamed?: number; started: number };
/** What a report row is credited with. */
const addsSomething = (r: ReportRow) => r.newFiles > 0 || (r.newNamed ?? 0) > 0;
/** "2 new files, 3 new named sounds": what a report started first (no older report of the union had started it). */
const reportAdds = (r: ReportRow) => [...(r.newFiles > 0 ? [count(r.newFiles, 'new file')] : []), ...((r.newNamed ?? 0) > 0 ? [count(r.newNamed ?? 0, 'new named sound')] : [])].join(', ');

/**
 * The line for the reports that add nothing to the union, counted against the whole set, or null when every report
 * adds something: "4 of the 6 reports started no shipped audio file or named sound an older report had not already
 * started", or with none adding "none of the 6 reports started a shipped audio file or a named sound".
 */
export function quietReportsLine(c: { reports: ReportRow[]; shipped: number; named?: unknown }): string | null {
  const all = c.reports.length;
  const quiet = c.reports.filter((r) => !addsSomething(r)).length;
  if (!quiet) return null;
  const kinds = [...(c.shipped > 0 || !c.named ? ['shipped audio file'] : []), ...(c.named ? ['named sound'] : [])];
  if (quiet === all) return `${all === 1 ? 'the 1 report' : `none of the ${all} reports`} started ${all === 1 ? 'no' : 'a'} ${kinds.join(all === 1 ? ' or ' : ' or a ')}`;
  return `${quiet} of the ${all} reports started no ${kinds.join(' or ')} an older report had not already started`;
}

/** The text report. */
export function coverageLinesText(c: Coverage, { skipped = [] }: { skipped?: Array<{ rel: string; reason: string }> } = {}) {
  const lines = [`audio coverage (${c.scope.label}): ${coverageHeadline(c)}`];
  for (const r of c.reports.filter(addsSomething)) lines.push(`  ${r.report}: ${reportAdds(r)}`);
  const quiet = quietReportsLine(c);
  if (quiet) lines.push(`  ${quiet}`);
  if (c.neverStarted.length) lines.push(`never started: ${listOf(c.neverStarted, (x) => x)}`);
  if (c.fallbacks.length) lines.push(`format fallbacks: ${listOf(c.fallbacks, (f) => `${f.file} (${path.posix.extname(f.started)} started)`)}`);
  if (c.named && namedApart(c)) lines.push(c.named.declared !== null || c.namedOlderOnly?.length ? `named sounds: ${namedNow(c.named, c.namedOlderOnly, { noun: false })}${c.named.neverPlayed.length ? `; never played: ${listOf(c.named.neverPlayed, (x) => x)}` : ''}` : `named sounds: ${c.named.started} started (no window.__gameSounds list to compare with)`);
  if (c.named?.retired?.length) lines.push(`named sounds only older runs declared (renamed or removed since; not counted): ${listOf(c.named.retired, (x) => x)}`);
  if (c.unmatched.length) lines.push(`started but not matched to one shipped file (another folder, removed since, or a hashed name that several shipped files share): ${listOf(c.unmatched, (x) => x)}`);
  if (c.remote.length) lines.push(`started from another host, so held against no shipped file: ${listOf(c.remote, (x) => x)}`);
  if (c.builds.length > 1 || c.scope.kind !== 'all') for (const b of c.builds) lines.push(`${b.inUnion ? 'build' : 'not in this union'}: ${buildLine(b)}`);
  if (c.olderOnly.length) lines.push(`started only on builds older than the current source, so unproven (their code may have changed): ${listOf(c.olderOnly, (x) => x)}; --build current shows what today's build proves`);
  for (const s of skipped) lines.push(`skipped ${s.rel}: ${s.reason}`);
  if (c.neverStarted.length || neverPlayedNamed(c).length) lines.push('next: reach the missing sounds with a tour (pixelriver playtest script <steps.json> --preview --audio-coverage), then run pixelriver audio coverage again');
  else if (c.olderOnly.length || c.namedOlderOnly?.length) lines.push('next: prove those sounds on the current source with a tour (pixelriver playtest script <steps.json> --preview --audio-coverage), then run pixelriver audio coverage again');
  return lines;
}

/** The placeholder line of templates/wiki/tech/verification.md's `## Audio coverage` section. */
const PLACEHOLDER_RE = /^Not run yet \(Finishing 3;/;

/**
 * The managed block for verification.md. `state` (wiki.mts gameState): the commit it was written at, and whether game
 * files had uncommitted changes then; the done audit holds it against the audited commit.
 */
export function coverageBlock(c: CoverageText, { now = new Date(), state = null }: { now?: Date; state?: { commit: string | null; dirty: boolean | null } | null } = {}) {
  const L = [BLOCK_START];
  const at = state?.commit ? ` at commit ${state.commit.slice(0, 7)}${state.dirty ? ' with uncommitted game changes' : ''}` : '';
  L.push(`Written by \`pixelriver audio coverage\` on ${localDate(now)}${at} from ${c.scope.label}, files from ${c.source}: ${coverageHeadline(c)}.`, '');
  for (const r of c.reports.filter(addsSomething)) L.push(`- \`${r.report}\` (${shortTime(Date.parse(r.at))}): ${reportAdds(r)}`);
  const quiet = quietReportsLine(c);
  if (quiet) L.push(`- ${quiet.charAt(0).toUpperCase()}${quiet.slice(1)}`);
  if (c.reports.length) L.push('');
  if (c.fallbacks.length) L.push(`Format fallbacks (${c.fallbacks.length}): ${listOf(c.fallbacks, (f) => `\`${f.file}\` (its ${path.posix.extname(f.started)} started)`)}. A browser plays one format of a pair; the other is the fallback for browsers without it.`, '');
  if (c.neverStarted.length) L.push(`Never started (${c.neverStarted.length}): ${listOf(c.neverStarted)}.`, '');
  if (c.named && namedApart(c)) L.push(c.named.declared !== null || c.namedOlderOnly?.length ? `Named sounds: ${namedNow(c.named, c.namedOlderOnly, { noun: false, fmt: (x) => `\`${x}\`` })}${c.named.neverPlayed.length ? `; never played: ${listOf(c.named.neverPlayed)}` : ''}.` : `Named sounds: ${c.named.started} started (the game publishes no window.__gameSounds list).`, '');
  if (c.named?.retired?.length) L.push(`Named sounds only older runs declared (renamed or removed since; not counted): ${listOf(c.named.retired)}.`, '');
  if (c.builds.length > 1) L.push(`Per build: ${c.builds.map(buildLine).join('; ')}.`, '');
  if (c.olderOnly.length) L.push(`Started only on builds older than the current source (${c.olderOnly.length}), so unproven: ${listOf(c.olderOnly)}. Their code may have changed since.`, '');
  L.push(BLOCK_END);
  return L.join('\n');
}

/**
 * Put the block in verification.md's `## Audio coverage` section: the marked block is replaced; else it takes the place
 * of the wiki template's placeholder line ("Not run yet (Finishing 3; …"), or goes at the top of an existing section
 * without it (its text kept below); else the section is added before Done audit, Known flaky areas or Open questions,
 * or at the end. Other text outside the block is never changed.
 * @param body the page text after its frontmatter
 */
export function placeCoverageBlock(body: string, block: string) {
  const at = body.indexOf(BLOCK_START);
  const to = body.indexOf(BLOCK_END);
  if (at >= 0 && to > at) return body.slice(0, at) + block + body.slice(to + BLOCK_END.length);
  const lines = body.split('\n');
  let inFence = false;
  const heads: Array<{ i: number; level: number; title: string }> = [];
  lines.forEach((l, i) => {
    if (/^\s*```/.test(l)) inFence = !inFence;
    const h = !inFence && /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (h) heads.push({ i, level: h[1].length, title: h[2].replace(/[*_`]/g, '').trim() });
  });
  const sec = heads.find((h) => h.level === 2 && /^audio coverage$/i.test(h.title));
  if (sec) {
    // only the wiki template's own placeholder line gives way to the block; a note written like it is kept
    const end = heads.find((h) => h.i > sec.i && h.level <= 2)?.i ?? lines.length;
    const placeholder = lines.findIndex((l, i) => i > sec.i && i < end && PLACEHOLDER_RE.test(l.trim()));
    if (placeholder >= 0) lines.splice(placeholder, 1, ...block.split('\n'));
    else lines.splice(sec.i + 1, 0, '', ...block.split('\n'));
    return lines.join('\n');
  }
  const before = heads.find((h) => h.level === 2 && /^(?:done audit|known flaky areas|open questions)\b/i.test(h.title));
  const add = ['## Audio coverage', '', ...block.split('\n'), ''];
  if (before) {
    lines.splice(before.i, 0, ...add);
    return lines.join('\n');
  }
  return `${body.replace(/\s*$/, '')}\n\n${add.join('\n')}\n`;
}

/**
 * Write the block into the wiki's verification page (line endings kept, never through a link).
 */
export function writeCoverageSection(wikiRoot: string, block: string): { page: string; changed: boolean } {
  const file = path.join(wikiRoot, ...VERIFICATION_PAGE.split('/'));
  const link = symlinkInChain(wikiRoot, VERIFICATION_PAGE.split('/'));
  if (link) throw new CliError(`${link} is a symbolic link or junction, so it is not written through`, 1);
  if (!existsSync(file)) {
    throw new CliError(`${VERIFICATION_PAGE} does not exist in the wiki`, 1, { error: { code: 'page-missing', fix: 'pixelriver init restores the standard pages; or leave out --write and paste the section yourself' } });
  }
  const raw = readFileSync(file, 'utf8');
  const style = textStyle(raw);
  const text = normalizeText(raw);
  const { body, error } = parseFrontmatter(text);
  if (error) throw new CliError(`${VERIFICATION_PAGE}: its frontmatter does not parse (${error.message}): fix it, then run pixelriver audio coverage --write again`, 1);
  const head = text.slice(0, text.length - body.length);
  const next = head + placeCoverageBlock(body, block);
  if (next === text) return { page: VERIFICATION_PAGE, changed: false };
  writeFileSync(file, styled(next, style));
  return { page: VERIFICATION_PAGE, changed: true };
}
