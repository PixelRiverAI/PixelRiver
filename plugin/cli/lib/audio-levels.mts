// `pixelriver audio levels`: integrated loudness (LUFS) and true peak (dBTP) per audio file, from ffmpeg's ebur128 filter
// (the ffmpeg card's program, run with shell:false), checked against the mix targets in pixelriver-polish
// references/audio-checks.md: music at -16 ± 2 LUFS, no file peaking above -1 dBTP, and the variants of one sound
// (name-1, name-2, …) within 4 LU of each other. Each flag comes with a per-sound volume trim to apply in code.
// Parsing and checking are pure (tests feed recorded ebur128 output); only measureFile runs a program.
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { AUDIO_EXT } from './page-watch.mts';
import { toPosix } from './paths.mts';
import { runProcess } from './proc.mts';
import { mapLimit } from './services/probe.mts';
import { count as countOf } from './output.mts';

export const TARGETS = Object.freeze({ musicLufs: -16, musicTolerance: 2, truePeakMax: -1, variantSpreadMax: 4 });
/** ebur128 gates loudness in 400 ms blocks: a shorter file has no integrated loudness unless it is looped. */
export const MIN_GATED_SEC = 0.4;
/** A looped measurement plays the sound for at least this long. */
const LOOP_TARGET_SEC = 1.0;
const MAX_LOOPS = 200;
/** ebur128's "no gated block" value, and the peak (dBFS) at or below which a file counts as inaudible. */
const SILENT_LUFS = -70;
/** A file meant to be silent (an audio-unlock clip, a placeholder named so) is never flagged as silent. */
const MEANT_SILENT = /(^|[\\/_.-])(silent|silence|blank|empty|mute|muted|unlock)([\\/_.-]|$)/i;
/**
 * Music by name: one of the playtest audio probe's words. music, bgm and soundtrack count at the start or the end of a
 * name segment ("musicloop", "gamemusic", "bgmusic"); theme, song, track and ost only as a whole segment ("boss-theme",
 * "track01"; not "birdsong"). Or a file of 20 s or more. A named file shorter than 5 s outside a music folder is a
 * sound effect ("sfx/track-skid.ogg", "ui/theme-toggle.ogg").
 */
const MUSIC_NAME = /(^|[\\/_.\s-])(music|bgm|soundtracks?)|(music|bgm|soundtracks?)([\\/_.\s-]|\d|$)|(^|[\\/_.\s-])(themes?|ost|songs?|tracks?)([\\/_.\s-]|\d|$)/i;
const MUSIC_DIR = /(^|\/)(music|bgm|soundtracks?|ost|songs?|tracks?)\//i;
const MUSIC_MIN_SEC = 20;
const SHORT_SFX_SEC = 5;
/** Ambience beds: measured and peak-checked, with no loudness target of their own. */
const AMBIENCE_NAME = /(^|[\\/_.-])(amb|ambience|ambient|atmos|atmosphere)([\\/_.-]|$)/i;
export const KINDS = Object.freeze(['music', 'sfx', 'ambience'] as const);
/** One format of a sound is measured for its variant group: lossless first. */
const FORMAT_RANK = ['.wav', '.flac', '.ogg', '.oga', '.opus', '.m4a', '.aac', '.weba', '.mp3'];
const FFMPEG_TIMEOUT_MS = 60_000;
/** Up to this many files, the text lists the files within the targets too. */
const MAX_LISTED_OK = 20;

/** One measured file as assessLevels takes it. */
type MeasuredAudio = { file: string; kind?: string; lufs: number | null; truePeak: number | null; lra?: number | null; durationSec?: number | null; looped?: boolean; silent?: boolean; error?: string };
type LevelFlag = { rule: string; message: string };
/** A measured file with its kind, its flags and its suggested trim. */
type AssessedFile = MeasuredAudio & { kind: string; flags: LevelFlag[] } & ({ trimDb: null; volume: null } | { trimDb: number; volume: number });
/** An assessed file whose loudness was measured. */
type LoudFile = AssessedFile & { lufs: number };

const round1 = (n: number) => Math.round(n * 10) / 10;
/** The median of a non-empty list of numbers (the mean of the middle two for an even count). */
export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const num = (s: string | undefined) => (s === undefined ? null : /^-?inf$/i.test(s) ? (s.startsWith('-') ? -Infinity : Infinity) : Number.isFinite(Number(s)) ? Number(s) : null);

/**
 * The summary ebur128 prints at the end of a run (`-af ebur128=peak=true`), plus the input duration ffmpeg reports.
 * `integrated` is null when the summary is missing; `truePeak` is -Infinity for digital silence.
 */
export function parseEbur128(stderr: string): { integrated: number | null; threshold: number | null; lra: number | null; truePeak: number | null; durationSec: number | null } {
  const text = String(stderr ?? '');
  const at = text.lastIndexOf('Summary:');
  const summary = at >= 0 ? text.slice(at) : '';
  const integrated = /Integrated loudness:\s*I:\s*(-?(?:[\d.]+|inf))\s*LUFS\s*Threshold:\s*(-?[\d.]+)/i.exec(summary);
  const lra = /LRA:\s*(-?[\d.]+)\s*LU\b/i.exec(summary);
  const peak = /True peak:\s*Peak:\s*(-?(?:[\d.]+|inf))\s*dB/i.exec(summary);
  const duration = /Duration:\s*(\d+):(\d\d):(\d\d(?:\.\d+)?)/.exec(text) ?? /time=(\d+):(\d\d):(\d\d(?:\.\d+)?)/.exec(text);
  return {
    integrated: integrated ? num(integrated[1]) : null,
    threshold: integrated ? num(integrated[2]) : null,
    lra: lra ? num(lra[1]) : null,
    truePeak: peak ? num(peak[1]) : null,
    durationSec: duration ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]) : null,
  };
}

/** The last line of ffmpeg's output that says what went wrong (its paths are the caller's own). */
function ffmpegError(stderr: string, code: number | null) {
  const lines = String(stderr ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const said = [...lines].reverse().find((l) => /error|invalid|no such|not found|does not contain|matches no streams/i.test(l)) ?? lines.at(-1);
  return said ? said.replace(/^\[[^\]]*\]\s*/, '').slice(0, 300) : `ffmpeg exited with code ${code}`;
}

/** The ebur128 argv for one input (true peak; a mono file counts as played on both speakers, as a browser does). */
export function ebur128Args(file: string, { loops = 0 }: { loops?: number } = {}) {
  return ['-nostdin', '-hide_banner', '-nostats', ...(loops > 0 ? ['-stream_loop', String(loops)] : []), '-i', `file:${file}`, '-af', 'ebur128=peak=true:dualmono=true:framelog=quiet', '-f', 'null', '-'];
}

/**
 * Measure one file. A file shorter than 0.4 s (ebur128's gating block) has no integrated loudness of its own, so it
 * is measured again looped to at least 1 s (`looped: true`; an approximation of its loudness while it plays).
 * `silent`: a peak at or below -70 dBFS (`truePeak` null for digital silence, else the peak). `run` is
 * runProcess-shaped (tests inject recorded output).
 * @param file absolute path
 */
export async function measureFile(file: string, { ffmpeg, run = runProcess, cwd, env = process.env }: { ffmpeg: { cmd: string; args?: string[] }; run?: typeof runProcess; cwd?: string; env?: Record<string, string | undefined> }): Promise<{ lufs: number | null; truePeak: number | null; lra: number | null; durationSec: number | null; looped: boolean; silent: boolean; error?: string }> {
  const once = async (loops: number): Promise<{ error: string } | (ReturnType<typeof parseEbur128> & { integrated: number; error?: undefined })> => {
    const r = await run({ cmd: ffmpeg.cmd, args: [...(ffmpeg.args ?? []), ...ebur128Args(file, { loops })], cwd, env, timeoutMs: FFMPEG_TIMEOUT_MS });
    if (r.timedOut) return { error: `ffmpeg did not finish within ${FFMPEG_TIMEOUT_MS / 1000} s` };
    if (r.error) return { error: `ffmpeg could not start: ${String(r.error).slice(0, 200)}` };
    const m = parseEbur128(r.stderr);
    if (r.code !== 0 || m.integrated === null) return { error: r.code !== 0 ? ffmpegError(r.stderr, r.code) : 'ffmpeg printed no ebur128 summary (no audio stream?)' };
    return m as typeof m & { integrated: number };
  };
  const first = await once(0);
  if (first.error) return { lufs: null, truePeak: null, lra: null, durationSec: null, looped: false, silent: false, error: first.error };
  const silent = first.truePeak === -Infinity || (first.truePeak !== null && first.truePeak <= SILENT_LUFS);
  const noBlock = first.integrated <= SILENT_LUFS;
  const short = first.durationSec !== null && first.durationSec < MIN_GATED_SEC;
  if (!silent && (noBlock || short) && first.durationSec) {
    const loops = Math.min(MAX_LOOPS, Math.max(1, Math.ceil(LOOP_TARGET_SEC / Math.max(first.durationSec, 0.005)) - 1));
    const again = await once(loops);
    if (!again.error && again.integrated > SILENT_LUFS) return { lufs: again.integrated, truePeak: first.truePeak, lra: first.lra, durationSec: first.durationSec, looped: true, silent: false };
  }
  // digital silence peaks at -inf (truePeak null); an inaudible file keeps its peak, so the report can say how quiet
  return { lufs: noBlock ? null : first.integrated, truePeak: Number.isFinite(first.truePeak) ? first.truePeak : null, lra: first.lra, durationSec: first.durationSec, looped: false, silent };
}

/** music, ambience or sfx: by name (MUSIC_NAME, camelCase words split: "mainTheme"), else music for a file of 20 s or more. */
export function classifyAudio(rel: string, durationSec: number | null = null) {
  const name = toPosix(String(rel)).replace(/([a-z0-9])([A-Z])/g, '$1-$2');
  if (AMBIENCE_NAME.test(name)) return 'ambience';
  if (durationSec !== null && durationSec >= MUSIC_MIN_SEC) return 'music';
  if (MUSIC_NAME.test(name) && (durationSec === null || durationSec >= SHORT_SFX_SEC || MUSIC_DIR.test(name))) return 'music';
  return 'sfx';
}

/** The variant group of a file: its folder and stem without a trailing number (`sfx/bell-2.ogg` → `sfx/bell`), else null. */
export function variantGroupKey(rel: string) {
  const p = toPosix(String(rel));
  const dir = path.posix.dirname(p);
  const stem = path.posix.basename(p, path.posix.extname(p));
  const m = /^(.*?[^\d])[-_ .]?\d{1,3}$/.exec(stem);
  if (!m || !m[1].replace(/[-_ .]+$/, '')) return null;
  return `${dir === '.' ? '' : `${dir}/`}${m[1].replace(/[-_ .]+$/, '')}`;
}

const gainOf = (db: number) => Math.round(10 ** (db / 20) * 100) / 100;
const dbText = (db: number) => `${db > 0 ? '+' : ''}${round1(db).toFixed(1)}`;

/**
 * The checks over measured files: flags per file and per variant group, each with a suggested trim (dB and volume
 * factor): music to -16 LUFS, a group to its median, never pushing a true peak above -1 dBTP; a file peaking above
 * -1 dBTP is trimmed down to it. A silent or inaudible file (not named as meant to be silent) and music too quiet to
 * measure are flagged with no trim (`trimDb` null): they are re-exported, not turned up.
 * @param [opts] `kind` forces one kind for every file
 */
export function assessLevels(measured: MeasuredAudio[], { kind = null, targets = TARGETS }: { kind?: string | null; targets?: typeof TARGETS } = {}) {
  const files = measured.map((m): AssessedFile => ({ ...m, kind: kind ?? m.kind ?? classifyAudio(m.file, m.durationSec ?? null), flags: [], trimDb: null, volume: null }));
  const ok = files.filter((f) => !f.error && !f.silent);
  const wanted = new Map<AssessedFile, number>(); // file → the trim each rule asks for
  const ask = (f: AssessedFile, db: number) => wanted.set(f, wanted.has(f) ? Math.min(wanted.get(f)!, db) : db);

  // a shipped file with no audible sound is a broken export unless its name says it is meant to be silent; no trim
  // fixes it (it is re-exported or replaced)
  for (const f of files) {
    if (f.error || !f.silent || MEANT_SILENT.test(f.file)) continue;
    f.flags.push({ rule: 'silent', message: f.truePeak === null ? 'digital silence (no sound in the file)' : `inaudible: peak ${dbText(f.truePeak)} dBTP, at or below ${SILENT_LUFS} dBFS` });
  }

  for (const f of ok) {
    if (f.kind === 'music' && f.lufs === null) {
      f.flags.push({ rule: 'music-loudness', message: `music quieter than ${SILENT_LUFS} LUFS, too quiet to measure (target ${targets.musicLufs} ± ${targets.musicTolerance})` });
    } else if (f.kind === 'music' && Math.abs(f.lufs! - targets.musicLufs) > targets.musicTolerance) {
      f.flags.push({ rule: 'music-loudness', message: `music ${round1(f.lufs!)} LUFS (target ${targets.musicLufs} ± ${targets.musicTolerance})` });
      ask(f, targets.musicLufs - f.lufs!);
    }
    if (f.truePeak !== null && f.truePeak > targets.truePeakMax) {
      f.flags.push({ rule: 'true-peak', message: `peak ${dbText(f.truePeak)} dBTP (at most ${targets.truePeakMax})` });
      ask(f, targets.truePeakMax - f.truePeak);
    }
  }

  // variant groups: one format per sound (an .ogg and its .mp3 fallback are one sound, not two variants)
  const bySound = new Map<string, LoudFile>();
  for (const f of ok) {
    if (f.lufs === null) continue;
    const sound = toPosix(f.file).replace(/\.[^./]+$/, '');
    const cur = bySound.get(sound);
    const rank = (x: AssessedFile) => FORMAT_RANK.indexOf(path.extname(x.file).toLowerCase());
    if (!cur || rank(f) < rank(cur)) bySound.set(sound, f as LoudFile);
  }
  const groups = new Map<string, LoudFile[]>();
  for (const f of bySound.values()) {
    const key = variantGroupKey(f.file);
    if (key) groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const groupRows = [];
  for (const [key, members] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    if (members.length < 2) continue;
    const louds = members.map((m) => m.lufs);
    const spread = round1(Math.max(...louds) - Math.min(...louds));
    const flagged = spread > targets.variantSpreadMax;
    const mid = median(louds);
    groupRows.push({ key, files: members.map((m) => m.file).sort(), spreadLu: spread, medianLufs: round1(mid), flagged });
    if (!flagged) continue;
    for (const m of members) {
      if (Math.abs(mid - m.lufs) < 0.5) continue;
      m.flags.push({ rule: 'variant-spread', message: `variants of ${key} spread ${spread} LU (at most ${targets.variantSpreadMax}; median ${round1(mid)} LUFS)` });
      ask(m, mid - m.lufs);
    }
  }

  for (const [f, db] of wanted) {
    let trim = db;
    // a louder trim never pushes the peak over the ceiling
    if (f.truePeak !== null && f.truePeak + trim > targets.truePeakMax) trim = targets.truePeakMax - f.truePeak;
    f.trimDb = round1(trim);
    f.volume = gainOf(trim);
  }
  const range = (k: string) => {
    const xs = ok.filter((f) => f.kind === k && f.lufs !== null).map((f) => f.lufs!);
    return xs.length ? { min: round1(Math.min(...xs)), max: round1(Math.max(...xs)) } : null;
  };
  return {
    targets,
    files,
    groups: groupRows,
    summary: {
      files: files.length,
      measured: ok.length,
      failed: files.filter((f) => f.error).length,
      silent: files.filter((f) => f.silent).length,
      flagged: files.filter((f) => f.flags.length).length,
      byKind: Object.fromEntries(KINDS.map((k) => [k, files.filter((f) => f.kind === k).length])),
      lufs: { music: range('music'), sfx: range('sfx'), ambience: range('ambience') },
      groupsFlagged: groupRows.filter((g) => g.flagged).length,
    },
  };
}

/**
 * The audio files under the given paths (files, or folders walked; node_modules and dot folders skipped), as absolute
 * paths in a stable order. A path that is missing, or a file that is not audio, is returned in `rejected`.
 * @param inputs absolute paths
 */
export function collectAudioFiles(inputs: string[]) {
  const out = new Set<string>();
  const rejected = [];
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(abs);
      } else if (e.isFile() && AUDIO_EXT.test(e.name)) out.add(abs);
    }
  };
  for (const p of inputs) {
    if (!existsSync(p)) rejected.push({ path: p, reason: 'not found' });
    else if (statSync(p).isDirectory()) walk(p);
    else if (AUDIO_EXT.test(p)) out.add(p);
    else rejected.push({ path: p, reason: 'not an audio file (mp3, ogg, wav, m4a, aac, flac, opus, weba)' });
  }
  return { files: [...out].sort((a, b) => a.localeCompare(b)), rejected };
}

/**
 * The folder file names are shown from: `preferred` (the project root) when every file is inside it, else the deepest
 * folder all files share.
 * @param files absolute paths
 */
export function namesBase(files: string[], preferred: string | null = null) {
  const within = (base: string) => files.every((f) => {
    const rel = path.relative(base, f);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  });
  if (preferred && within(preferred)) return preferred;
  let base = files.length ? path.dirname(files[0]) : preferred ?? '.';
  while (!within(base) && path.dirname(base) !== base) base = path.dirname(base);
  return base;
}

/**
 * Measure and check files (at most `jobs` ffmpeg runs at once): `rel` names each file in the result (relative to
 * `base`, forward slashes).
 */
export async function audioLevels({ files, base, ffmpeg, run = runProcess, jobs = 4, kind = null, env = process.env }: { files: string[]; base: string; ffmpeg: { cmd: string; args?: string[] }; run?: typeof runProcess; jobs?: number; kind?: string | null; env?: Record<string, string | undefined> }) {
  const measured = await mapLimit(files, Math.max(1, jobs), async (abs) => ({ file: toPosix(path.relative(base, abs)) || path.basename(abs), ...(await measureFile(abs, { ffmpeg, run, cwd: base, env })) }));
  return assessLevels(measured, { kind });
}

const lufsText = (v: number | null) => (v === null ? 'n/a' : `${round1(v).toFixed(1)} LUFS`);

/** The text report: one line per file (flagged ones first), the variant groups over the limit, and the next step. */
export function levelsLines(r: ReturnType<typeof assessLevels>) {
  const t = r.targets;
  const s = r.summary;
  const verdict = [s.flagged ? `${s.flagged} flagged` : null, s.failed ? `${s.failed} not measured` : null].filter((x) => x !== null).join(', ');
  const lines = [`audio levels: ${verdict ? `${verdict}; ` : ''}${s.measured} of ${countOf(s.files, 'file')} measured (${KINDS.map((k) => `${s.byKind[k]} ${k}`).join(', ')}); targets: music ${t.musicLufs} ± ${t.musicTolerance} LUFS, true peak at most ${t.truePeakMax} dBTP, variants within ${t.variantSpreadMax} LU`];
  const ranges = KINDS.filter((k) => s.lufs[k]).map((k) => `${k} ${s.lufs[k]!.min} to ${s.lufs[k]!.max} LUFS`);
  if (ranges.length) lines.push(`range: ${ranges.join('; ')}`);
  const first = (f: AssessedFile) => Number(f.flags.length > 0 || Boolean(f.error));
  const order = [...r.files].sort((a, b) => first(b) - first(a) || a.file.localeCompare(b.file));
  const listOk = r.files.length <= MAX_LISTED_OK;
  for (const f of order) {
    if (f.error) {
      lines.push(`  ${f.file}: not measured: ${f.error}`);
      continue;
    }
    if (f.silent) {
      const what = f.truePeak === null ? 'digital silence' : `inaudible (peak ${dbText(f.truePeak)} dBTP, at or below ${SILENT_LUFS} dBFS)`;
      lines.push(`  ${f.file}  ${f.kind}  ${what}${f.flags.length ? ': re-export or replace it' : ': named as meant to be silent, not flagged'}`);
      continue;
    }
    if (!f.flags.length && !listOk) continue;
    const peak = f.truePeak === null ? 'n/a' : `${dbText(f.truePeak)} dBTP`;
    const head = `  ${f.file}  ${f.kind}  ${lufsText(f.lufs)}${f.looped ? ' (looped: under 0.4 s)' : ''}  ${peak}`;
    const fix = f.trimDb === null ? 're-export or replace it' : `trim ${dbText(f.trimDb)} dB (volume x${f.volume.toFixed(2)})`;
    lines.push(f.flags.length ? `${head}  ${f.flags.map((x) => x.message).join('; ')}: ${fix}` : `${head}  ok`);
  }
  const okCount = r.files.filter((f) => !f.error && !f.silent && !f.flags.length).length;
  if (!listOk && okCount) lines.push(`  ${countOf(okCount, 'more file')} within the targets (--json lists every file)`);
  for (const g of r.groups.filter((x) => x.flagged)) lines.push(`variant group ${g.key}: ${g.files.length} files spread ${g.spreadLu} LU (median ${g.medianLufs} LUFS)`);
  const trimmed = r.files.filter((f) => f.flags.length && f.trimDb !== null).length;
  const untrimmable = s.flagged - trimmed;
  if (untrimmable) {
    lines.push(`${countOf(untrimmable, 'file')} silent or too quiet for a trim: re-export or replace ${untrimmable === 1 ? 'it' : 'them'} (a clip meant to be silent, such as an audio unlock, passes when its name says silent, silence or unlock), then run pixelriver audio levels again`);
  }
  if (trimmed) {
    lines.push(
      `${countOf(trimmed, 'file')} flagged: multiply each sound's volume where the game plays it by the factor shown (or bake the trim into the file with ffmpeg -af volume=<dB>dB; music: -af loudnorm=I=${t.musicLufs}:TP=-1.5:LRA=11), then run pixelriver audio levels again`,
    );
  } else if (!s.flagged && s.measured) lines.push(`no flags: the ${s.failed ? 'measured ' : ''}levels meet the targets`);
  if (s.failed) lines.push(`${countOf(s.failed, 'file')} could not be measured: check ${s.failed === 1 ? 'it' : 'them'} with ffprobe -hide_banner <file>`);
  return lines;
}
