// WAV files (PCM 16, 24 and 32 bit, float 32) and what `pixelriver fl` measures in a render: level where the sound
// plays, peak, clipping, and a segment's pitch by autocorrelation. Level is the mean power of the channels and peak
// and clipping are per channel, so a part panned to one side is neither halved nor clipped unseen; pitch reads the
// channels' mean.
import { readFileSync } from 'node:fs';

/**
 * A decoded WAV: sample rate, channels in the file, the channels' mean per frame (`data`, for pitch), their mean power
 * per frame (`power`, for level), and the largest sample and the samples at full scale over every channel.
 */
export type Wav = { rate: number; channels: number; data: Float32Array; power: Float32Array; peak: number; clipped: number };

/** The largest WAV read (bytes): an hour of 48 kHz 32-bit stereo is 1.4 GB, far above any song render. */
export const MAX_WAV_BYTES = 1024 * 1024 * 1024;
/** RMS windows (seconds). */
export const WINDOW_S = 0.1;
/** A render whose loudest window is below this (dBFS) is silent. */
export const SILENCE_DB = -70;
/**
 * Windows within this many dB of the loudest one count as sounding: a gate relative to the sound itself, so a louder
 * or quieter render of the same part counts the same windows and its level moves by exactly the gain.
 */
export const ACTIVE_RANGE_DB = 40;
/** A sample at or above this (absolute) is at full scale. */
export const FULL_SCALE = 0.999;
/** The pitch range read (Hz): outside it a read is null, never a wrong pitch. */
export const PITCH_MIN_HZ = 50;
export const PITCH_MAX_HZ = 2000;

export const dbOf = (amplitude: number): number => (amplitude > 0 ? 20 * Math.log10(amplitude) : -Infinity);

/** A one-channel Wav from samples (a render's mono stand-in, and tests). */
export function wavFromMono(data: Float32Array, rate: number): Wav {
  const power = new Float32Array(data.length);
  let peak = 0;
  let clipped = 0;
  data.forEach((v, i) => {
    const a = Math.abs(v);
    power[i] = v * v;
    if (a > peak) peak = a;
    if (a >= FULL_SCALE) clipped++;
  });
  return { rate, channels: 1, data, power, peak, clipped };
}

/** Decode a WAV file's bytes. Throws on a file that is not a PCM or float WAV. */
export function decodeWav(b: Buffer): Wav {
  if (b.length < 12 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') throw new Error('not a WAV file');
  let p = 12;
  let fmt = 0;
  let channels = 0;
  let rate = 0;
  let bits = 0;
  let dataAt = -1;
  let dataLen = 0;
  while (p + 8 <= b.length) {
    const id = b.toString('latin1', p, p + 4);
    const len = b.readUInt32LE(p + 4);
    if (id === 'fmt ' && p + 24 <= b.length) {
      fmt = b.readUInt16LE(p + 8);
      channels = b.readUInt16LE(p + 10);
      rate = b.readUInt32LE(p + 12);
      bits = b.readUInt16LE(p + 22);
      if (fmt === 0xfffe && p + 34 <= b.length) fmt = b.readUInt16LE(p + 32);
    }
    if (id === 'data') {
      dataAt = p + 8;
      dataLen = Math.min(len, b.length - dataAt);
      break;
    }
    p += 8 + len + (len & 1);
  }
  if (dataAt < 0) throw new Error('the WAV file has no data chunk');
  const pcm = fmt === 1 && (bits === 16 || bits === 24 || bits === 32);
  const float = fmt === 3 && bits === 32;
  if ((!pcm && !float) || channels < 1 || rate < 1000) throw new Error(`the WAV file is format ${fmt}, ${bits} bit, ${channels} channels at ${rate} Hz: this reads 16, 24 and 32-bit PCM and 32-bit float`);
  const bytes = bits / 8;
  const frames = Math.floor(dataLen / (bytes * channels));
  const data = new Float32Array(frames);
  const power = new Float32Array(frames);
  let peak = 0;
  let clipped = 0;
  for (let i = 0; i < frames; i++) {
    let s = 0;
    let sq = 0;
    for (let c = 0; c < channels; c++) {
      const o = dataAt + (i * channels + c) * bytes;
      const v = float ? b.readFloatLE(o) : bits === 16 ? b.readInt16LE(o) / 32768 : bits === 24 ? b.readIntLE(o, 3) / 8388608 : b.readInt32LE(o) / 2147483648;
      const a = Math.abs(v);
      if (a > peak) peak = a;
      if (a >= FULL_SCALE) clipped++;
      s += v;
      sq += v * v;
    }
    data[i] = s / channels;
    power[i] = sq / channels;
  }
  return { rate, channels, data, power, peak, clipped };
}

export function readWav(file: string): Wav {
  const b = readFileSync(file);
  if (b.length > MAX_WAV_BYTES) throw new Error(`the WAV file is ${b.length} bytes, more than ${MAX_WAV_BYTES}`);
  return decodeWav(b);
}

/** RMS (over the channels' mean power) from `from` to `to` seconds. */
export function rms(w: Wav, from: number, to: number): number {
  const a = Math.max(0, Math.floor(from * w.rate));
  const z = Math.min(w.power.length, Math.floor(to * w.rate));
  let s = 0;
  for (let i = a; i < z; i++) s += w.power[i];
  return z > a ? Math.sqrt(s / (z - a)) : 0;
}

/** What a render sounds like: its length, peak, samples at full scale, overall RMS and the RMS where it sounds. */
export type WavLevels = { seconds: number; peakDb: number; clipped: number; rmsDb: number; activeDb: number; activeSeconds: number };

/**
 * The levels of a render. `activeDb` is the RMS over the 100 ms windows within ACTIVE_RANGE_DB of the loudest: a
 * part's loudness while it plays, whatever its rests (`pixelriver fl check` calibrates on it); -Infinity when silent.
 */
export function wavLevels(w: Wav): WavLevels {
  const seconds = w.power.length / w.rate;
  let sum = 0;
  for (const v of w.power) sum += v;
  const levels: number[] = [];
  for (let i = 0; (i + 1) * WINDOW_S <= seconds + 1e-9; i++) levels.push(rms(w, i * WINDOW_S, (i + 1) * WINDOW_S));
  const loudest = levels.reduce((m, r) => Math.max(m, r), 0);
  const gate = dbOf(loudest) < SILENCE_DB ? Infinity : loudest * 10 ** (-ACTIVE_RANGE_DB / 20);
  let active = 0;
  let windows = 0;
  for (const r of levels) {
    if (r >= gate && r > 0) {
      active += r * r;
      windows++;
    }
  }
  return {
    seconds,
    peakDb: dbOf(w.peak),
    clipped: w.clipped,
    rmsDb: dbOf(w.power.length ? Math.sqrt(sum / w.power.length) : 0),
    activeDb: windows ? 10 * Math.log10(active / windows) : -Infinity,
    activeSeconds: windows * WINDOW_S,
  };
}

/**
 * The fundamental frequency of the `dur` seconds from `from`, by normalized autocorrelation: the strongest peak after
 * the first zero crossing, or an earlier peak within 90% of it (so an octave below is not taken), placed between
 * samples by a parabola. Null for silence, a correlation under 0.3 (noise, a chord, a drum), and a period outside
 * PITCH_MIN_HZ-PITCH_MAX_HZ (a read there would land on the range's edge or an octave off).
 */
export function pitchAt(w: Wav, from: number, dur = 0.1): number | null {
  const a = Math.max(0, Math.floor(from * w.rate));
  const x = w.data.subarray(a, a + Math.floor(dur * w.rate));
  const minLag = Math.floor(w.rate / PITCH_MAX_HZ);
  const maxLag = Math.min(Math.ceil(w.rate / PITCH_MIN_HZ) + 2, x.length - 1);
  if (maxLag <= minLag + 4) return null;
  let e0 = 0;
  for (const v of x) e0 += v * v;
  if (e0 < 1e-6) return null;
  const r = new Float64Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag; lag++) {
    let s = 0;
    for (let i = 0; i + lag < x.length; i++) s += x[i] * x[i + lag];
    r[lag] = s / e0;
  }
  let i = 1;
  while (i < maxLag && r[i] > 0) i++;
  const firstNegative = i;
  let best = -1;
  let bestLag = -1;
  for (; i < maxLag; i++) if (r[i] > best) {
    best = r[i];
    bestLag = i;
  }
  for (let lag = Math.max(1, firstNegative); lag < bestLag; lag++) {
    if (r[lag] > 0.9 * best && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) {
      bestLag = lag;
      break;
    }
  }
  if (!(best > 0.3) || bestLag <= 0) return null;
  // between the samples: the peak of the parabola through the lag and its neighbours
  const [left, mid, right] = [r[bestLag - 1], r[bestLag], r[bestLag + 1] ?? r[bestLag]];
  const curve = left - 2 * mid + right;
  const shift = curve < 0 ? Math.max(-0.5, Math.min(0.5, (left - right) / (2 * curve))) : 0;
  const hz = w.rate / (bestLag + shift);
  // the best lag on the searched range's end is the edge, not the period; a period shorter than minLag reads an octave low
  if (bestLag >= maxLag - 1 || hz < PITCH_MIN_HZ || hz > PITCH_MAX_HZ) return null;
  return hz;
}

/** The key (fractional) of a frequency: 69 = A4 = 440 Hz, 60 = middle C. */
export const keyOf = (hz: number): number => 69 + 12 * Math.log2(hz / 440);
