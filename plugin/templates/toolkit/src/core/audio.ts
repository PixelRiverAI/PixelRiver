// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Web Audio: one AudioContext made on the first key, press or touch (browsers keep audio locked until a gesture),
// master, music and sfx buses behind a limiter, a player for the presets of AUDIO (constants.ts), and sound files on the
// same buses (loadSound, playBuffer). Never make another AudioContext.
// Every build keeps a record a test can read: window.__gameSounds lists the declared names, window.__gameSfx counts the
// starts of each, <html data-music> says playing, ducked or stopped. Keep all three when you replace the player.

import { AUDIO, type SongPreset, type SoundLayer } from './constants';

export type SoundName = keyof typeof AUDIO.sfx;
/** Every code-made sound the game declares (AUDIO.sfx), published at boot as window.__gameSounds. */
export const SOUNDS = Object.keys(AUDIO.sfx) as SoundName[];
const SONGS: Record<string, SongPreset> = AUDIO.songs;

declare global {
  interface Window {
    /** Starts per sound name since load (every build): what a production-build run reads to prove each sound played. */
    __gameSfx?: Record<string, number>;
    /** The declared sound names (SOUNDS), set by initAudio(). */
    __gameSounds?: string[];
  }
}

export interface Volumes {
  master: number;
  music: number;
  sfx: number;
  muted: boolean;
}

/** Sounds started per name since load: the dev test hook reads it, and the first start publishes it as window.__gameSfx. */
export const sfxPlayed: Record<string, number> = {};

/** Max simultaneous instances of one sound effect. */
const MAX_VOICES = 4;
/** Music level while paused. */
const DUCKED = 0.35;

let ctx: AudioContext | null = null;
let masterBus: GainNode | null = null;
let musicBus: GainNode | null = null;
let sfxBus: GainNode | null = null;
let noiseBuffer: AudioBuffer | null = null;
const volumes: Volumes = { master: 0.8, music: 0.6, sfx: 0.9, muted: false };
let duck = 1;
const voices: Record<string, number[]> = {};

/** Resume the context unless it is already running (covers 'suspended' and iOS 'interrupted'). */
function wake(): void {
  if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume().catch(() => undefined);
}

/** Install the unlock listeners and publish the sound list. Call once at startup. */
export function initAudio(): void {
  window.__gameSounds = [...SOUNDS];
  const unlock = (): void => {
    ensureContext();
    wake();
  };
  for (const type of ['pointerdown', 'pointerup', 'keydown', 'touchend', 'click'] as const) {
    window.addEventListener(type, unlock, { capture: true, passive: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) void ctx.suspend().catch(() => undefined);
    else wake();
  });
}

/** The shared context once unlocked (null before the first gesture or without Web Audio). */
export function audioContext(): AudioContext | null {
  return ctx;
}

export function setVolumes(v: Partial<Volumes>): void {
  Object.assign(volumes, v);
  applyVolumes();
}

function ensureContext(): AudioContext | null {
  if (ctx) return ctx;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    ctx = new Ctor({ latencyHint: 'interactive' });
  } catch {
    return null;
  }
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.15;
  limiter.connect(ctx.destination);
  masterBus = ctx.createGain();
  masterBus.connect(limiter);
  musicBus = ctx.createGain();
  musicBus.connect(masterBus);
  sfxBus = ctx.createGain();
  sfxBus.connect(masterBus);
  noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  applyVolumes(true);
  return ctx;
}

function applyVolumes(immediate = false): void {
  if (!ctx || !masterBus || !musicBus || !sfxBus) return;
  const set = (g: GainNode, v: number): void => {
    if (immediate) g.gain.value = v;
    else g.gain.setTargetAtTime(v, ctx!.currentTime, 0.02);
  };
  set(masterBus, volumes.muted ? 0 : volumes.master);
  set(musicBus, volumes.music * duck);
  set(sfxBus, volumes.sfx);
}

// --- synthesis primitives -------------------------------------------------------------------

function tone(c: AudioContext, bus: AudioNode, freq: number, to: number | undefined, dur: number, type: OscillatorType, vol: number, at: number, attack = 0.004): void {
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  if (to !== undefined && to !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(g).connect(bus);
  osc.start(at);
  osc.stop(at + dur + 0.03);
}

function noise(c: AudioContext, bus: AudioNode, dur: number, vol: number, cutoff: number, at: number): void {
  if (!noiseBuffer) return;
  const src = c.createBufferSource();
  src.buffer = noiseBuffer;
  const filter = c.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoff, at);
  const g = c.createGain();
  g.gain.setValueAtTime(Math.max(0.0002, vol), at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(filter).connect(g).connect(bus);
  src.start(at, Math.random() * 0.5, dur + 0.05);
}

const mtof = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);
/** +/-6% random pitch so repeated effects do not sound identical. */
const vary = (f: number): number => f * (1 + (Math.random() - 0.5) * 0.12);

/** Schedule one preset layer at time t with pitch multiplier p; returns when it ends (s after t). */
function playLayer(c: AudioContext, bus: AudioNode, l: SoundLayer, t: number, p: number): number {
  const delay = l.delay ?? 0;
  if ('noise' in l) {
    noise(c, bus, l.dur, l.vol, l.cutoff, t + delay);
  } else {
    const base = l.note !== undefined ? mtof(l.note) : (l.freq ?? 440);
    const freq = (l.jitter ? vary(base) : base) * p;
    tone(c, bus, freq, l.to !== undefined ? l.to * p : undefined, l.dur, l.wave, l.vol, t + delay, l.attack);
  }
  return delay + l.dur;
}

/** A sound the menus and the run make by name: played once AUDIO.sfx has one by that name. */
export function cue(name: string): void {
  const sound = SOUNDS.find((s) => s === name);
  if (sound) play(sound);
}

/** Play a sound preset from AUDIO.sfx (nothing before the first gesture). `pitch` scales its frequencies. */
export function play(name: SoundName, pitch = 1): void {
  const c = ctx;
  if (!c || !sfxBus || c.state === 'closed') return;
  const now = c.currentTime;
  const live = (voices[name] ?? []).filter((end) => end > now);
  if (live.length >= MAX_VOICES) {
    voices[name] = live;
    return;
  }
  const layers: readonly SoundLayer[] = AUDIO.sfx[name];
  let dur = 0;
  for (const l of layers) dur = Math.max(dur, playLayer(c, sfxBus, l, now, pitch));
  live.push(now + dur);
  voices[name] = live;
  sfxPlayed[name] = (sfxPlayed[name] ?? 0) + 1;
  window.__gameSfx = sfxPlayed;
}

// --- music ------------------------------------------------------------------------------------

let song: SongPreset | null = null;
let step = 0;
let nextTime = 0;
let timer = 0;

export type MusicState = 'playing' | 'ducked' | 'stopped';
let musicNow: MusicState = 'stopped';

/**
 * Whether music is sounding: 'playing' once the song's notes are scheduled, 'ducked' while lowered (pause, big moments),
 * 'stopped' before the first song or after music.stop(). Mirrored on <html data-music> so a production-build test can
 * see synthesized music start and come back after a pause (keep the attribute when you replace the player).
 */
export function musicState(): MusicState {
  return musicNow;
}

function markMusic(state: MusicState): void {
  if (musicNow === state) return;
  musicNow = state;
  document.documentElement.dataset.music = state;
}

function schedule(): void {
  const c = ctx;
  if (!c || !musicBus || !song || c.state !== 'running') return;
  markMusic(duck < 1 ? 'ducked' : 'playing');
  const stepDur = 60 / song.bpm / 4;
  if (nextTime < c.currentTime) nextTime = c.currentTime + 0.05;
  while (nextTime < c.currentTime + 0.12) {
    const i = step % 16;
    const lead = song.leads[Math.floor(step / 16) % song.leads.length] ?? [];
    const b = song.bass[i];
    if (b) tone(c, musicBus, mtof(b), undefined, stepDur * 1.8, song.bassWave, song.bassVol, nextTime);
    const l = lead[i];
    if (l) tone(c, musicBus, mtof(l), undefined, stepDur * 0.95, song.leadWave, song.leadVol, nextTime);
    if (song.drums) {
      if (i % 8 === 0) tone(c, musicBus, 150, 45, 0.12, 'sine', 0.32, nextTime);
      if (i % 8 === 4) noise(c, musicBus, 0.09, 0.14, 3500, nextTime);
      if (i % 2 === 0) noise(c, musicBus, 0.03, 0.05, 9000, nextTime);
    }
    nextTime += stepDur;
    step++;
  }
}

export const music = {
  /**
   * Start (or switch to) a looping song from AUDIO.songs; it begins once audio is unlocked. The run asks for "title" and
   * "play" by itself: a name the game has no song for stops the music.
   */
  play(name: string): void {
    const next: SongPreset | undefined = SONGS[name];
    if (!next) return music.stop();
    if (song === next && timer) return;
    song = next;
    step = 0;
    nextTime = 0;
    if (!timer) timer = window.setInterval(schedule, 25);
  },
  stop(): void {
    song = null;
    window.clearInterval(timer);
    timer = 0;
    markMusic('stopped');
  },
  /** Lower the music while paused or under big moments. */
  duck(on: boolean): void {
    duck = on ? DUCKED : 1;
    applyVolumes();
    if (song && timer && musicNow !== 'stopped') markMusic(on ? 'ducked' : 'playing');
  },
};

// --- sound files ------------------------------------------------------------------------------

/** Decode a sound file (put it in public/ and pass a relative URL such as 'audio/coin.ogg'). */
export async function loadSound(url: string): Promise<AudioBuffer | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      console.warn(`loadSound: ${url}: HTTP ${res.status}`);
      return null;
    }
    return await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await res.arrayBuffer());
  } catch (err) {
    console.warn(`loadSound: ${url}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/** Play a decoded buffer through the sfx (default) or music bus. */
export function playBuffer(
  buffer: AudioBuffer,
  o: { bus?: 'sfx' | 'music'; volume?: number; rate?: number; loop?: boolean } = {},
): AudioBufferSourceNode | null {
  const c = ctx;
  const bus = o.bus === 'music' ? musicBus : sfxBus;
  if (!c || !bus) return null;
  const src = c.createBufferSource();
  src.buffer = buffer;
  src.loop = o.loop ?? false;
  src.playbackRate.value = o.rate ?? 1;
  const g = c.createGain();
  g.gain.value = o.volume ?? 1;
  src.connect(g).connect(bus);
  src.start();
  return src;
}
