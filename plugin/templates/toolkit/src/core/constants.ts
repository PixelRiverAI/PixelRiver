// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// The game's data: its name, view, credits, sounds and tuning. No colours, fonts or layout here: the look is the game's
// own, in its own files.

import { defineKnobs } from './kit';
import saved from './tuning.json' with { type: 'json' };

export const GAME = {
  title: "__TITLE__",
  slug: "__SLUG__",
  /** The localStorage key: changing it drops every save. */
  saveKey: "__SLUG__-save",
};

export type Orientation = 'any' | 'landscape' | 'portrait';

export interface ViewConfig {
  shortSide: number;
  maxAspect: number;
  orientation: Orientation;
  pixelArt: boolean;
  pixelShort: number;
}

/**
 * The logical view (core/scale.ts): the screen's short side is always shortSide units, the long side follows its aspect
 * up to maxAspect. Keep one literal line per setting: pixelriver scaffold --orientation and --pixel-art rewrite them.
 * A locked orientation pauses the run on a phone held the other way and shows the game's [data-rotate] element.
 * pixelArt (2D stacks only) draws whole device pixels, the short side near pixelShort.
 */
export const VIEW = {
  shortSide: 720,
  maxAspect: 2.2,
  orientation: 'any',
  pixelArt: false,
  pixelShort: 360,
} satisfies ViewConfig;

/** False when the brief bans muting: the M key, the pad's Select button and the saved flag go with it. */
export const ALLOW_MUTE: boolean = true;

/** Who made the game, for its credits: people first, then the credit lines the assets ask for (CREDITS.md). */
export const CREDITS: ReadonlyArray<{ role: string; names: string }> = [
  { role: 'Made by', names: '[Your name]' },
];

/** One layer of a synthesized sound: a tone (freq in Hz or a MIDI note) or filtered noise. */
export type SoundLayer =
  | { wave: OscillatorType; freq?: number; note?: number; to?: number; dur: number; vol: number; delay?: number; attack?: number; jitter?: boolean }
  | { noise: true; dur: number; vol: number; cutoff: number; delay?: number };

export interface SongPreset {
  bpm: number;
  /** 16 steps of MIDI notes, 0 = rest. */
  bass: number[];
  /** Lead patterns, one per bar, cycled. */
  leads: number[][];
  bassWave: OscillatorType;
  leadWave: OscillatorType;
  bassVol: number;
  leadVol: number;
  drums: boolean;
}

/**
 * Sounds and songs by name (core/audio.ts). The menus and the run play these names by themselves once they are here:
 * hover, click, back, blip (a value moved), pause, gameover, victory; the songs title and play. Three stock beeps to start.
 */
export const AUDIO = {
  sfx: {
    click: [{ wave: 'triangle', freq: 600, to: 900, dur: 0.09, vol: 0.16 }],
    blip: [{ wave: 'square', freq: 880, to: 1320, dur: 0.06, vol: 0.1, jitter: true }],
    act: [{ wave: 'triangle', freq: 300, to: 620, dur: 0.12, vol: 0.18, jitter: true }],
  },
  songs: {},
} satisfies { sfx: Record<string, SoundLayer[]>; songs: Record<string, SongPreset> };

/**
 * Every feel value as a live knob: the playtest window's Tune tab changes them while the game runs and keeps them in
 * tuning.json (`saved`), which a production build reads too. Read a value where it is used, never into a const at
 * startup. Give each a label in plain words (what the player notices, not the key), limits, a step and a unit (u is a length of the placeholder's own: a unit of the world in 3D, the
 * size game.ts multiplies by in 2D).
 */
export const TUNING = defineKnobs(
  {
    box: {
      speed: { value: 7, min: 1, max: 20, step: 0.5, unit: 'u/s', label: 'Speed' },
      hop: { value: 0.35, min: 0.1, max: 1, step: 0.05, unit: 's', label: 'Hop time' },
    },
    feel: {
      hitStopMs: { value: 40, type: 'int', min: 0, max: 300, step: 5, unit: 'ms', label: 'Hit-stop' },
      shake: { value: 0.3, min: 0, max: 1, step: 0.05, label: 'Shake on a press' },
      shakeOffset: { value: 0.3, min: 0, max: 2, step: 0.05, unit: 'u', label: 'Largest shake' },
      endDelayMs: { value: 700, type: 'int', min: 0, max: 3000, step: 50, unit: 'ms', label: 'End screen after' },
    },
  },
  {
    name: 'tuning',
    label: 'Tuning',
    saved,
    source: 'src/core/constants.ts',
    sinks: [{ to: 'file', path: 'src/core/tuning.json' }, { to: 'agent' }],
    whilePaused: false,
  },
);
