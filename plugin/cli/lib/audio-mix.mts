// The mix as the speakers get it, for sound made in code (no file to level): the in-page audio probe (page-watch.mts
// audioProbe) taps each AudioContext's output and reads, every 100 ms, a 400 ms block of loudness (approximate
// K-weighting, ITU-R BS.1770) and the sample peak, plus the same for the 500 ms after each named sound starts. This
// module turns that reading into levels: integrated loudness (gated as BS.1770 gates it), the loudest block, the
// peak, and each named sound's own peak and loudness while it played (other sounds playing then count too). An
// <audio>/<video> element the game does not route through Web Audio is heard beside it (captureStream, at the element's
// volume), and the line says what the reading covers. Pure: the readings come from page.evaluate (untrusted), so every
// field is checked.

/**
 * Media elements outside Web Audio: heard beside it, or played where the probe could not hear them; `refused` (only
 * when some were): not measured because the page refused the probe's cut fader, and why (`refusedWhy`).
 */
export type MediaCover = { heard: number; unheard: number; refused?: number; refusedWhy?: string };

/** The probe's raw reading (window.__pixelriverAudio.mix). `media`: null from a probe older than media capture. */
export type MixReading = { polls: number; pollMs: number; gaps: number; blocks: number[]; peak: number; cues: Record<string, { starts: number; peak: number; lufs: number | null }>; media: MediaCover | null };

/** One named sound's levels while it played. */
export type CueLevels = { name: string; starts: number; peakDb: number | null; lufs: number | null };

/** The mix levels a report keeps (`audio.mix`) and `pixelriver audio levels` prints for sound made in code. */
export type MixLevels = {
  /** Wall time the tap was read (seconds), and how much of it had sound above the -70 LUFS gate. */
  measuredSec: number;
  soundingSec: number;
  /** Sample peak at the speakers (dBFS), after the game's own limiter; null when nothing sounded. */
  peakDb: number | null;
  /** Integrated loudness over the sounding blocks (gated), and the loudest 400 ms block. */
  integratedLufs: number | null;
  loudestLufs: number | null;
  cues: CueLevels[];
  flags: Array<{ rule: string; message: string }>;
  /** Reads that came later than the analyser's buffer reaches back (a busy page): a peak between them may be missed. */
  gaps: number;
  /**
   * Plays of <audio>/<video> elements in the run. Kept for a reading with no `media` (an older probe heard Web Audio
   * only, so the line says it may miss them).
   */
  mediaPlays?: number;
  /** What the reading covers beyond Web Audio: the <audio>/<video> elements heard beside it, and those it could not hear. */
  media?: MediaCover;
  /** A kit run (the kit steps the game's clock): not the mix a player hears in real time, so audio levels leaves it out. */
  stepped?: true;
};

/** The ceiling the mix's peak is held to (the file check's true-peak target, here a sample peak). */
export const MIX_PEAK_MAX_DB = -1;
/** BS.1770's absolute gate and relative gate. */
const ABS_GATE = -70;
const REL_GATE_LU = 10;
/** At most this many blocks are kept from merged readings (10 minutes at one a 100 ms). */
const MAX_BLOCKS = 6000;

const round1 = (n: number) => Math.round(n * 10) / 10;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const dbOf = (linear: number) => (linear > 0 ? round1(20 * Math.log10(linear)) : null);
const energy = (lufs: number) => 10 ** ((lufs + 0.691) / 10);
const lufsOf = (e: number) => -0.691 + 10 * Math.log10(e);

/** A probe reading checked field by field (null when it is not one). */
export function mixReading(raw: unknown): MixReading | null {
  if (!isObj(raw) || !isNum(raw.polls) || !Array.isArray(raw.blocks)) return null;
  const cues: MixReading['cues'] = {};
  if (isObj(raw.cues)) {
    for (const [name, c] of Object.entries(raw.cues).slice(0, 500)) {
      if (!isObj(c)) continue;
      cues[name.slice(0, 80)] = { starts: isNum(c.starts) ? c.starts : 0, peak: isNum(c.peak) ? c.peak : 0, lufs: isNum(c.lufs) ? c.lufs : null };
    }
  }
  return { polls: raw.polls, pollMs: isNum(raw.pollMs) ? raw.pollMs : 100, gaps: isNum(raw.gaps) ? raw.gaps : 0, blocks: raw.blocks.filter(isNum).slice(0, MAX_BLOCKS), peak: isNum(raw.peak) ? raw.peak : 0, cues, media: mediaCover(raw.media) };
}

/** A media count checked field by field (null when it is not one). */
function mediaCover(v: unknown): MediaCover | null {
  if (!isObj(v)) return null;
  const n = (x: unknown) => (isNum(x) && x > 0 ? Math.round(x) : 0);
  const refused = n(v.refused);
  const why = typeof v.refusedWhy === 'string' ? v.refusedWhy.slice(0, 300) : null;
  return { heard: n(v.heard), unheard: n(v.unheard), ...(refused ? { refused, ...(why ? { refusedWhy: why } : {}) } : {}) };
}

/** Two media counts as one (documents of one run): the counts add up, the first reason why some were refused is kept. */
function addMedia(a: MediaCover | null, b: MediaCover): MediaCover {
  const refused = (a?.refused ?? 0) + (b.refused ?? 0);
  const why = a?.refusedWhy ?? b.refusedWhy;
  return { heard: (a?.heard ?? 0) + b.heard, unheard: (a?.unheard ?? 0) + b.unheard, ...(refused ? { refused, ...(why ? { refusedWhy: why } : {}) } : {}) };
}

/** Readings of several documents of one run (a reload starts a new one) as one: blocks join, peaks and cues merge. */
export function mergeMixReadings(list: unknown[]): MixReading | null {
  const parts = list.map(mixReading).filter((x): x is MixReading => x !== null);
  if (!parts.length) return null;
  const out: MixReading = { polls: 0, pollMs: parts[0].pollMs, gaps: 0, blocks: [], peak: 0, cues: {}, media: null };
  for (const p of parts) {
    out.polls += p.polls;
    out.gaps += p.gaps;
    if (p.media) out.media = addMedia(out.media, p.media);
    out.blocks.push(...p.blocks.slice(0, MAX_BLOCKS - out.blocks.length));
    out.peak = Math.max(out.peak, p.peak);
    for (const [name, c] of Object.entries(p.cues)) {
      const cur = out.cues[name];
      if (!cur) out.cues[name] = { ...c };
      else out.cues[name] = { starts: cur.starts + c.starts, peak: Math.max(cur.peak, c.peak), lufs: cur.lufs === null ? c.lufs : c.lufs === null ? cur.lufs : Math.max(cur.lufs, c.lufs) };
    }
  }
  return out;
}

/** BS.1770 gating over 400 ms block loudness values: the absolute gate, then 10 LU under their mean. Null for none. */
export function gatedLoudness(blocks: number[]): number | null {
  const loud = blocks.filter((b) => b > ABS_GATE);
  if (!loud.length) return null;
  const mean = loud.reduce((s, b) => s + energy(b), 0) / loud.length;
  const rel = lufsOf(mean) - REL_GATE_LU;
  const kept = loud.filter((b) => b > rel);
  return round1(lufsOf(kept.reduce((s, b) => s + energy(b), 0) / kept.length));
}

/**
 * The levels of a reading (null when the tap never ran), with a flag for a peak over MIX_PEAK_MAX_DB. `media`: what it
 * covers beyond Web Audio (the probe's media count). `mediaPlays`: how many times the run played an <audio> or <video>
 * element, kept for a reading with no media count (an older probe: the line says the tap may not hear them).
 */
export function mixLevels(raw: unknown, { mediaPlays = 0 }: { mediaPlays?: number } = {}): MixLevels | null {
  const r = mixReading(raw);
  if (!r || r.polls < 1) return null;
  const sounding = r.blocks.filter((b) => b > ABS_GATE);
  const peakDb = dbOf(r.peak);
  const cues = Object.entries(r.cues)
    .map(([name, c]) => ({ name, starts: c.starts, peakDb: dbOf(c.peak), lufs: c.lufs === null ? null : round1(c.lufs) }))
    .sort((a, b) => (b.lufs ?? -Infinity) - (a.lufs ?? -Infinity) || a.name.localeCompare(b.name));
  const flags = [];
  if (peakDb !== null && peakDb > MIX_PEAK_MAX_DB) {
    const loudest = cues.filter((c) => c.peakDb !== null && c.peakDb > MIX_PEAK_MAX_DB).slice(0, 3).map((c) => c.name);
    flags.push({ rule: 'mix-peak', message: `the mix peaks at ${peakDb > 0 ? '+' : ''}${peakDb} dBFS at the speakers (at most ${MIX_PEAK_MAX_DB}): it clips; lower the master gain${loudest.length ? ` or the loudest sounds (${loudest.join(', ')})` : ''}` });
  }
  return {
    measuredSec: round1((r.polls * r.pollMs) / 1000),
    soundingSec: round1((sounding.length * r.pollMs) / 1000),
    peakDb,
    integratedLufs: gatedLoudness(r.blocks),
    loudestLufs: sounding.length ? round1(Math.max(...sounding)) : null,
    cues,
    flags,
    gaps: r.gaps,
    ...(mediaPlays > 0 ? { mediaPlays } : {}),
    ...(r.media ? { media: r.media } : {}),
  };
}

/** A kept MixLevels (a report's `audio.mix`, levels.json `mix`) checked field by field: it is read back from disk. */
export function mixLevelsOf(v: unknown): MixLevels | null {
  if (!isObj(v) || !isNum(v.measuredSec)) return null;
  const num = (x: unknown) => (isNum(x) ? x : null);
  const cues = Array.isArray(v.cues)
    ? v.cues.filter(isObj).filter((c) => typeof c.name === 'string').map((c) => ({ name: String(c.name), starts: isNum(c.starts) ? c.starts : 0, peakDb: num(c.peakDb), lufs: num(c.lufs) }))
    : [];
  const flags = Array.isArray(v.flags) ? v.flags.filter(isObj).filter((f) => typeof f.message === 'string').map((f) => ({ rule: String(f.rule ?? ''), message: String(f.message) })) : [];
  const mediaPlays = num(v.mediaPlays);
  const media = mediaCover(v.media);
  return {
    measuredSec: v.measuredSec, soundingSec: num(v.soundingSec) ?? 0, peakDb: num(v.peakDb), integratedLufs: num(v.integratedLufs), loudestLufs: num(v.loudestLufs), cues, flags, gaps: num(v.gaps) ?? 0,
    ...(mediaPlays !== null && mediaPlays > 0 ? { mediaPlays } : {}),
    ...(media ? { media } : {}),
    ...(v.stepped === true ? { stepped: true as const } : {}),
  };
}

const dbText = (v: number | null, unit: string) => (v === null ? 'n/a' : `${v > 0 ? '+' : ''}${v.toFixed(1)} ${unit}`);

/** One line of the mix: "peak -4.1 dBFS, about -19.2 LUFS integrated over 12.3 s of sound (52 s read; loudest block -12.0 LUFS)". */
export function mixLine(m: MixLevels): string {
  const notes = mixNotes(m);
  if (m.peakDb === null || !m.soundingSec) return `nothing sounded in ${m.measuredSec} s of reading at the speakers${notes}`;
  return `peak ${dbText(m.peakDb, 'dBFS')}, about ${dbText(m.integratedLufs, 'LUFS')} integrated over ${m.soundingSec} s of sound (${m.measuredSec} s read; loudest 400 ms ${dbText(m.loudestLufs, 'LUFS')})${notes}`;
}

const elements = (n: number) => `${n} <audio>/<video> ${n === 1 ? 'element' : 'elements'}`;

/**
 * What the reading covers: Web Audio, and the <audio>/<video> elements heard beside it; those it could not hear are
 * named (their sound is not in it). A reading with no media count (an older probe) says it is Web Audio only.
 */
export function mixCovers(m: MixLevels): string {
  if (!m.media) return m.mediaPlays ? `Web Audio only: ${m.mediaPlays} <audio>/<video> ${m.mediaPlays === 1 ? 'play is' : 'plays are'} in it only when the game routes ${m.mediaPlays === 1 ? 'it' : 'them'} through Web Audio` : '';
  const covers = `covers Web Audio${m.media.heard ? ` and ${elements(m.media.heard)} played outside it (heard beside the page's output, at each element's volume)` : ''}`;
  const unheard = m.media.unheard ? `; not in it: ${elements(m.media.unheard)} the browser would not let it hear (no captureStream, or media from another origin)` : '';
  const refused = m.media.refused ? `; not measured: ${elements(m.media.refused)} played outside it, because ${m.media.refusedWhy ?? "the page refused the probe's audio worklet"}` : '';
  return `${covers}${unheard}${refused}`;
}

/** What the reading covers, and what it may have missed: late reads, media elements it could not hear, a kit-stepped clock. */
function mixNotes(m: MixLevels): string {
  const covers = mixCovers(m);
  const notes = [
    ...(m.gaps ? [`${m.gaps} late ${m.gaps === 1 ? 'read' : 'reads'} (the page was busy): a peak between reads may be missed`] : []),
    ...(covers ? [covers] : []),
    ...(m.stepped ? ['a kit run: the kit stepped the game clock, so this is not the mix a player hears'] : []),
  ];
  return notes.length ? `; ${notes.join('; ')}` : '';
}

/** The loudest named sounds while they played, "hit -12.3 LUFS peak -6.0 dBFS (x4)", at most `max`. */
export function cueLines(m: MixLevels, max = 8): string[] {
  return m.cues.slice(0, max).map((c) => `${c.name} ${dbText(c.lufs, 'LUFS')} peak ${dbText(c.peakDb, 'dBFS')} (x${c.starts})`);
}
