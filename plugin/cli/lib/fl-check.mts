// `pixelriver fl check`: every channel rendered alone and dry (soloSong), then measured. Its level is the RMS where it
// plays (wav.mts activeDb); its pitch is read note by note and set against the written key. A channel off its target
// gets the volume FL's own volume curve says moves it there (VOLUME_CURVE, measured on FL Studio 2026: neither the
// knob's dB nor a square law). The target is the channel's `level`, else its role's level below, measured on the two
// songs this feature was built and approved with (a chiptune and an orchestral waltz, rendered dry and solo).
import type { Role, Song, SongChannel } from './fl-song.mts';
import { UNPITCHED_ROLES, keyName } from './fl-song.mts';
import { keyOf, pitchAt } from './wav.mts';
import type { Wav, WavLevels } from './wav.mts';

/** dB of active RMS per role, on a dry solo render. */
export const ROLE_LEVELS: Readonly<Record<Role, number>> = Object.freeze({
  lead: -22,
  counter: -28,
  keys: -25,
  pad: -30,
  arp: -28.5,
  bass: -21,
  kick: -24.5,
  snare: -25,
  hat: -31.5,
  perc: -28,
});
/** A level within this many dB of its target is on target (about the smallest level change a listener notices). */
export const LEVEL_TOLERANCE_DB = 1.5;
/** Notes read per channel at most, spread over the song. */
export const MAX_PITCH_NOTES = 48;
/** A note shorter than this (seconds) is too short to read. */
export const MIN_PITCH_SECONDS = 0.12;
/** A read within this many semitones of the written key is on pitch. */
export const PITCH_TOLERANCE = 0.6;
/** The share of read notes on pitch for a channel to pass, and of reads that must agree on one offset to suggest a transpose. */
export const PITCH_PASS = 0.8;
/** Reads a channel needs (and half its notes) before its pitch is judged: a few reads in a pedalled part mislead. */
export const MIN_PITCH_READS = 6;

/** A file name for a solo project: its order and the channel's name, with what Windows refuses in names replaced. */
export const soloBase = (index: number, channel: string) => `${String(index + 1).padStart(2, '0')} ${channel.replace(/[<>:"/\\|?*\p{Cc}]/gu, '-').replace(/[. ]+$/, '')}`;

export type PitchNote = { at: number; key: number; dur: number };

/**
 * The notes of `channel` to read: from the first play of each section, at least MIN_PITCH_SECONDS long and sounding
 * alone on the channel (no chord, no other note of it still held or starting before the read ends), at most
 * MAX_PITCH_NOTES spread evenly. `at` is seconds from the song's start; `key` the written key.
 */
export function pitchNotes(song: Song, channel: string): PitchNote[] {
  const spb = 60 / song.bpm;
  const seen = new Set<string>();
  const out: PitchNote[] = [];
  let t0 = 0;
  for (const name of song.arrangement) {
    const s = song.sections.find((x) => x.name === name);
    if (!s) continue;
    if (!seen.has(name)) {
      seen.add(name);
      const notes = s.parts.get(channel) ?? [];
      for (const n of notes) {
        const dur = n.d * spb;
        if (dur < MIN_PITCH_SECONDS) continue;
        const readEnd = n.t + (Math.min(0.05, dur * 0.25) + Math.min(0.1, dur * 0.6)) / spb;
        const alone = notes.every((m) => m === n || m.t + m.d <= n.t + 1e-9 || m.t >= readEnd - 1e-9);
        if (alone) out.push({ at: t0 + n.t * spb, key: n.k, dur });
      }
    }
    t0 += s.bars * song.beatsPerBar * spb;
  }
  out.sort((a, b) => a.at - b.at);
  if (out.length <= MAX_PITCH_NOTES) return out;
  return Array.from({ length: MAX_PITCH_NOTES }, (_, i) => out[Math.floor((i * out.length) / MAX_PITCH_NOTES)]);
}

export type PitchCheck = {
  /**
   * `on`: most reads on the written keys; `off`: not; `unread`: too few notes gave a pitch (chords, a pedal, noise);
   * `none`: no note long enough sounds alone; `skipped`: an unpitched channel.
   */
  verdict: 'on' | 'off' | 'unread' | 'none' | 'skipped';
  checked: number; read: number; on: number;
  off: Array<{ at: number; want: string; got: number }>;
  /** The transpose that would put the channel on its keys, when the reads agree on whole octaves off (a preset's root note). */
  transpose: number | null;
};

/** Is the channel's pitch checked? `pitched` decides; else the drum roles are not. */
export const isPitched = (c: SongChannel) => (c.pitched !== null ? c.pitched : !(c.role !== null && UNPITCHED_ROLES.includes(c.role)));

/** Read each note's pitch on the solo render and set it against the written key. */
export function checkPitch(w: Wav, notes: PitchNote[], channel: SongChannel): PitchCheck {
  if (!isPitched(channel)) return { verdict: 'skipped', checked: 0, read: 0, on: 0, off: [], transpose: null };
  let read = 0;
  let on = 0;
  const off: PitchCheck['off'] = [];
  const offsets: number[] = [];
  for (const n of notes) {
    const f = pitchAt(w, n.at + Math.min(0.05, n.dur * 0.25), Math.min(0.1, n.dur * 0.6));
    if (f === null) continue;
    read++;
    const diff = keyOf(f) - n.key;
    offsets.push(diff);
    if (Math.abs(diff) < PITCH_TOLERANCE) on++;
    else off.push({ at: n.at, want: keyName(n.key), got: Math.round(keyOf(f) * 100) / 100 });
  }
  if (!notes.length) return { verdict: 'none', checked: 0, read: 0, on: 0, off: [], transpose: null };
  const enough = read >= Math.max(MIN_PITCH_READS, notes.length / 2);
  // whole octaves most reads share: a preset whose root note is not C5 (another offset is a drum or a tuning, not a root)
  let transpose: number | null = null;
  if (enough) {
    const counts = new Map<number, number>();
    for (const d of offsets) {
      const r = Math.round(d / 12) * 12;
      if (Math.abs(d - r) < PITCH_TOLERANCE) counts.set(r, (counts.get(r) ?? 0) + 1);
    }
    const [best, n] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
    if (best !== 0 && n >= PITCH_PASS * read) transpose = channel.transpose - best;
  }
  return { verdict: !enough ? 'unread' : on >= PITCH_PASS * read ? 'on' : 'off', checked: notes.length, read, on, off, transpose };
}

/**
 * FL's channel volume curve: [channel volume (1 = FL's default 78%, 1.28 its top), dB against the top], measured on
 * FL Studio 2026 with a 3x Osc square and the DirectWave grand piano (the two agree within 0.2 dB): FL's level, not
 * the instrument's.
 */
export const VOLUME_CURVE: ReadonlyArray<readonly [number, number]> = Object.freeze([
  [0.01, -54.6], [0.02, -48.5], [0.03, -44.8], [0.05, -40.2], [0.075, -36.5], [0.1, -33.7], [0.125, -31.6], [0.15, -29.8],
  [0.2, -26.8], [0.25, -24.4], [0.3, -22.4], [0.35, -20.6], [0.4, -19], [0.45, -17.5], [0.5, -16.1], [0.55, -14.8],
  [0.6, -13.6], [0.65, -12.4], [0.7, -11.3], [0.75, -10.2], [0.8, -9.1], [0.85, -8.1], [0.9, -7.1], [0.95, -6.1],
  [1, -5.2], [1.05, -4.2], [1.1, -3.3], [1.15, -2.4], [1.2, -1.4], [1.25, -0.5], [1.28, 0],
] as const);

/** Linear interpolation along a rising [x, y] table, clamped at its ends; `invert` reads it from y to x. */
function along(table: ReadonlyArray<readonly [number, number]>, value: number, invert = false): number {
  const [xi, yi] = invert ? [1, 0] : [0, 1];
  if (value <= table[0][xi]) return table[0][yi];
  for (let i = 1; i < table.length; i++) {
    const a = table[i - 1];
    const b = table[i];
    if (value <= b[xi]) return a[yi] + ((value - a[xi]) / (b[xi] - a[xi])) * (b[yi] - a[yi]);
  }
  return table[table.length - 1][yi];
}

/** dB against FL's top volume for a channel volume (the curve's ends hold below 0.01). */
export const volumeDb = (volume: number): number => along(VOLUME_CURVE, volume);
/** The channel volume FL plays `db` (against its top) at; above 0 dB the top is the most it gives. */
export const volumeFor = (db: number): number => along(VOLUME_CURVE, db, true);

export type Calibration = { target: number | null; from: 'level' | 'role' | null; volume: number; suggested: number | null; capped: boolean; onTarget: boolean | null };

/**
 * The level target and the volume that reaches it: the channel moves along FL's volume curve by the dB between the
 * target and the measured level. `capped`: it would need more than FL's top (1.28) or less than the curve's floor (0.01).
 */
export function calibrate(c: SongChannel, levels: WavLevels): Calibration {
  const target = c.level ?? (c.role !== null ? ROLE_LEVELS[c.role] : null);
  const from = c.level !== null ? 'level' : c.role !== null ? 'role' : null;
  if (target === null || !Number.isFinite(levels.activeDb)) return { target, from, volume: c.volume, suggested: null, capped: false, onTarget: null };
  const wantDb = volumeDb(c.volume) + (target - levels.activeDb);
  const onTarget = Math.abs(target - levels.activeDb) <= LEVEL_TOLERANCE_DB;
  // the curve's ends are a problem only for a channel they leave off its target
  const capped = !onTarget && (wantDb > 0 || wantDb < VOLUME_CURVE[0][1]);
  const suggested = Math.round(volumeFor(wantDb) * 1000) / 1000;
  return { target, from, volume: c.volume, suggested, capped, onTarget };
}
