// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Every tuning number, color, font, UI shape, HUD field and sound preset in one place.
// TEMPLATE DEFAULTS ARE DELIBERATELY PLAIN (neutral greys, system font, stock beeps, a temporary
// tagline) so an unstyled game is obvious. Make it this game's: palette and fonts from the art
// direction, HUD fields from the UI flow, sounds and songs from the audio direction. TUNING (at the end) is the
// game's knob set: live in the playtest window's Tune tab.

import { defineKnobs } from '../playtest/index.js';
// What the Tune tab's Keep changes wrote ({ "tuning": { ... } }): laid over TUNING's defaults, in production too.
import saved from './tuning.json' with { type: 'json' };

export const GAME = {
  title: "__TITLE__",
  slug: "__SLUG__",
  /** localStorage key, named after the game. */
  saveKey: "__SLUG__-save",
  /** Temporary on purpose: replace with the game's tagline (or ''). */
  tagline: 'Untitled prototype · restyle me',
} as const;

/** Colors (#RRGGBB unless noted). The UI keys theme the DOM screens through CSS variables. */
export const PALETTE = {
  // UI
  bg: '#1e1e1e',
  bgAlt: '#2a2a2a',
  ink: '#ececec',
  inkDim: '#9b9b9b',
  /** Primary buttons, focus and progress. */
  accent: '#d4d4d4',
  /** Text on accent. */
  accentInk: '#1a1a1a',
  /** Score pops, best score, badges. */
  highlight: '#ffffff',
  /** Hearts, game-over title, hit flash. */
  danger: '#b0b0b0',
  panel: 'rgba(32, 32, 32, 0.96)',
  // Board (example core loop)
  bgDeep: '#161616',
  dots: '#2a2a2a',
  boardEdge: '#3a3a3a',
  cellA: '#262626',
  cellB: '#2c2c2c',
  hover: 'rgba(255, 255, 255, 0.12)',
  player: '#e0e0e0',
  playerCore: '#ffffff',
  pickup: '#c8c8c8',
  pickupLight: '#f2f2f2',
  pickupDark: '#8a8a8a',
  chaser: '#6a6a6a',
  chaserDark: '#3a3a3a',
};

/** Panel and button shapes (CSS values). The default is plain boxes; restyle to the target frames. */
export const UI_SHAPE = {
  radius: '6px',
  panelRadius: '8px',
  border: '1px solid rgba(255, 255, 255, 0.16)',
  panelShadow: '0 10px 30px rgba(0, 0, 0, 0.35)',
  buttonShadow: 'none',
  /** e.g. '0 0 24px #ffd16699' for a glowing title. */
  titleShadow: 'none',
  /**
   * Blur behind the pause, settings and end panels. Keep '0px' over the game canvas: a backdrop blur re-reads
   * the canvas every frame, which starves software rendering (a machine without a GPU, the headless playtests) and
   * stalls their screenshots. The panels' 60% fill already sets the menus apart from the game.
   */
  backdropBlur: '0px',
};

/** Which HUD readouts exist and their labels (null hides one). Match the game's UI flow. */
export const HUD_FIELDS: { score: string | null; lives: boolean; goal: string | null; best: string | null } = {
  /** Score readout label. */
  score: 'Score',
  /** Hearts, when the game passes lives. */
  lives: true,
  /** Progress bar label, when the game passes a goal. */
  goal: 'Pickups',
  /** "Best" row on the end screens and the title. */
  best: 'Best',
};

/**
 * The Credits screen (Title > Credits): one row per role, in order, with its names on one line. Fill it with the people
 * who made the game and the credit lines the game's assets ask for (CREDITS.md); a bracketed placeholder left here is
 * starter text a player would read. ui.ts shows the tools credit last, under Tools: keep it.
 */
export const CREDITS: ReadonlyArray<{ role: string; names: string }> = [
  { role: 'Made by', names: '[Your name]' },
];

/** Phone orientations a game supports: 'any', or a lock (a phone held the other way shows the rotate card). */
export type Orientation = 'any' | 'landscape' | 'portrait';

export interface ViewConfig {
  shortSide: number;
  maxAspect: number;
  orientation: Orientation;
  pixelArt: boolean;
  pixelShort: number;
}

/**
 * Logical view (core/scale.ts). Keep one literal line per setting: the scaffold's --orientation, --pixel-art and
 * --short flags rewrite them.
 * - shortSide: the short side in game units; maxAspect: the widest aspect before letterboxing.
 * - orientation ('any', 'landscape' or 'portrait'): a lock keeps the view that way on every window; on a touch device
 *   held the other way ui.ts shows the rotate card and core/flow.ts pauses play until it is turned back.
 * - pixelArt (true or false) turns on whole-number pixel scaling: every game unit is the same whole number of device
 *   pixels (crisp pixel art, never a fractional stretch). pixelShort is the target logical short side (360 = about
 *   640x360, 180 = chunky 320x180); the view keeps 5/6 to 5/4 of it (300-450 at 360), so HUD and framing must work at
 *   a short side of 300.
 */
export const VIEW = {
  shortSide: 720,
  maxAspect: 2.2,
  orientation: 'any',
  pixelArt: false,
  pixelShort: 360,
} satisfies ViewConfig;

/**
 * The 5x7 bitmap font drawn in code (core/pixel-font.ts builds and registers it: no font file). Pixel art uses it for
 * every menu, card and HUD line and for text drawn on the canvas; it is crisp at multiples of 8 px.
 */
export const PIXEL_FONT = '"Pixel 5x7", monospace';

/**
 * Fonts (CSS font-family lists). Load web fonts from public/ with @font-face in index.html. With VIEW.pixelArt on, body
 * and display are PIXEL_FONT (a pixel font of the game's own replaces it here) and the display weight is 400: a bitmap
 * font has no bold.
 */
export const FONTS = {
  body: VIEW.pixelArt ? PIXEL_FONT : 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  display: VIEW.pixelArt ? PIXEL_FONT : 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  displayWeight: VIEW.pixelArt ? '400' : '700',
  /** Title case: 'none' | 'uppercase'. */
  titleTransform: 'none',
  titleLetterSpacing: '0',
};

/**
 * The mute option: the Settings switch, the M key and its hint, the pad Back/Select button and the saved muted flag.
 * Set it false when the brief bans muting: this one line removes all five (then drop the muted tap from the done
 * audit's behaviour script).
 */
export const ALLOW_MUTE: boolean = true;

/** One layer of a synthesized sound: an oscillator tone (freq in Hz or a MIDI note) or filtered noise. */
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
 * Sound presets as data (core/audio.ts plays them). STOCK placeholders: replace them from the
 * audio direction. The UI and flow use click, back, hover, blip, pause, gameover and victory;
 * songs 'title' and 'play' are started by the flow.
 */
export const AUDIO = {
  sfx: {
    blip: [{ wave: 'square', freq: 880, to: 1320, dur: 0.06, vol: 0.1, jitter: true }],
    click: [{ wave: 'triangle', freq: 600, to: 900, dur: 0.09, vol: 0.16 }],
    back: [{ wave: 'triangle', freq: 500, to: 300, dur: 0.09, vol: 0.14 }],
    hover: [{ wave: 'sine', freq: 1200, to: 1260, dur: 0.03, vol: 0.05 }],
    pickup: [
      { wave: 'triangle', freq: 660, to: 880, dur: 0.07, vol: 0.2, jitter: true },
      { wave: 'triangle', freq: 990, to: 1320, dur: 0.1, vol: 0.18, delay: 0.07 },
    ],
    jump: [{ wave: 'square', freq: 300, to: 620, dur: 0.12, vol: 0.14, jitter: true }],
    hit: [
      { noise: true, dur: 0.07, vol: 0.3, cutoff: 2500 },
      { wave: 'square', freq: 220, to: 90, dur: 0.09, vol: 0.15, jitter: true },
    ],
    hurt: [{ wave: 'sawtooth', freq: 420, to: 110, dur: 0.25, vol: 0.18, jitter: true }],
    explosion: [
      { noise: true, dur: 0.55, vol: 0.5, cutoff: 700 },
      { wave: 'sine', freq: 120, to: 38, dur: 0.45, vol: 0.4 },
    ],
    pause: [
      { wave: 'triangle', freq: 880, dur: 0.06, vol: 0.12 },
      { wave: 'triangle', freq: 660, dur: 0.08, vol: 0.12, delay: 0.07 },
    ],
    gameover: [
      { wave: 'triangle', note: 67, dur: 0.2, vol: 0.2 },
      { wave: 'triangle', note: 63, dur: 0.2, vol: 0.2, delay: 0.18 },
      { wave: 'triangle', note: 60, dur: 0.7, vol: 0.2, delay: 0.36 },
    ],
    victory: [
      { wave: 'triangle', note: 72, dur: 0.14, vol: 0.2 },
      { wave: 'triangle', note: 76, dur: 0.14, vol: 0.2, delay: 0.1 },
      { wave: 'triangle', note: 79, dur: 0.14, vol: 0.2, delay: 0.2 },
      { wave: 'triangle', note: 84, dur: 0.8, vol: 0.2, delay: 0.3 },
      { wave: 'sine', note: 60, dur: 1.1, vol: 0.18, delay: 0.3, attack: 0.05 },
    ],
  },
  songs: {
    title: {
      bpm: 84,
      bass: [45, 0, 0, 0, 52, 0, 0, 0, 48, 0, 0, 0, 43, 0, 0, 0],
      leads: [
        [69, 0, 72, 0, 76, 0, 74, 0, 72, 0, 69, 0, 67, 0, 0, 0],
        [69, 0, 0, 72, 0, 74, 0, 76, 79, 0, 76, 0, 74, 0, 72, 0],
      ],
      bassWave: 'triangle',
      leadWave: 'sine',
      bassVol: 0.2,
      leadVol: 0.07,
      drums: false,
    },
    play: {
      bpm: 124,
      bass: [45, 0, 45, 57, 45, 0, 45, 57, 48, 0, 48, 60, 43, 0, 43, 55],
      leads: [
        [69, 0, 72, 0, 76, 0, 72, 0, 74, 0, 72, 0, 69, 0, 0, 0],
        [69, 0, 72, 0, 76, 0, 79, 0, 81, 0, 79, 0, 76, 0, 74, 0],
        [72, 0, 0, 72, 74, 0, 76, 0, 74, 0, 72, 0, 67, 0, 0, 0],
        [69, 0, 0, 0, 64, 0, 67, 0, 69, 0, 72, 0, 71, 0, 0, 0],
      ],
      bassWave: 'triangle',
      leadWave: 'square',
      bassVol: 0.18,
      leadVol: 0.045,
      drums: true,
    },
  },
} satisfies { sfx: Record<string, SoundLayer[]>; songs: Record<string, SongPreset> };

/**
 * The example core loop's numbers (replace them with the game's own), declared as knobs of the PixelRiver Editor: in a
 * dev build the playtest window's Tune tab edits them live (Keep changes writes src/core/tuning.json, which `saved` lays
 * over these defaults in every build, and tells the agent); a production build gets the plain values. Read them where
 * they are used, every time (`TUNING.pickups.points`; an alias of a group such as `const G = TUNING.pickups` is fine),
 * never copied into a const at startup. Every value tuned by feel is a knob here, with limits and a unit. Times in
 * seconds unless the name says ms.
 */
export const TUNING = defineKnobs({
  board: {
    $label: 'Board',
    $hint: 'Cells across and down, picked by the screen orientation at the start of a run: a new size shows from the next run (Restart in Live)',
    landscape: {
      $label: 'Landscape',
      cols: { value: 11, type: 'int', min: 5, max: 21, label: 'Columns' },
      rows: { value: 7, type: 'int', min: 5, max: 21, label: 'Rows' },
    },
    portrait: {
      $label: 'Portrait',
      cols: { value: 7, type: 'int', min: 5, max: 21, label: 'Columns' },
      rows: { value: 11, type: 'int', min: 5, max: 21, label: 'Rows' },
    },
  },
  lives: { value: 3, type: 'int', min: 1, max: 9, label: 'Lives', hint: 'Hits a run takes; from the next run' },
  pickups: {
    $label: 'Pickups',
    onBoard: { value: 3, type: 'int', min: 1, max: 8, label: 'On the board', hint: 'At once; from the next run' },
    toWin: { value: 15, type: 'int', min: 1, max: 99, label: 'To win' },
    points: { value: 10, type: 'int', min: 0, max: 100, step: 5, label: 'Points', hint: 'Score per pickup' },
  },
  chasers: {
    $label: 'Chasers',
    start: { value: 2, type: 'int', min: 0, max: 8, label: 'At the start', hint: 'From the next run' },
    max: { value: 4, type: 'int', min: 0, max: 12, label: 'Most' },
    addEvery: { value: 5, type: 'int', min: 1, max: 20, label: 'Another every', unit: 'pickups' },
    sleepTurns: { value: 2, type: 'int', min: 0, max: 9, label: 'Asleep for', unit: 'turns', hint: 'After a spawn or a hit' },
  },
  moveTime: { value: 0.12, min: 0.02, max: 0.5, step: 0.01, unit: 's', label: 'Move time', hint: 'Piece slide per turn; input during it is queued (one move)' },
  repeatDelay: { value: 0.24, min: 0.05, max: 1, step: 0.01, unit: 's', label: 'Repeat delay', hint: 'A held direction repeats after this' },
  repeatEvery: { value: 0.14, min: 0.04, max: 0.6, step: 0.01, unit: 's', label: 'Repeat every' },
  demoStep: { value: 0.42, min: 0.1, max: 2, step: 0.02, unit: 's', label: 'Title demo step', hint: 'Seconds per move of the self-playing title board' },
  feel: {
    $label: 'Feel',
    hitStopMs: { value: 90, type: 'int', min: 0, max: 400, step: 5, unit: 'ms', label: 'Hit stop' },
    deathStopMs: { value: 160, type: 'int', min: 0, max: 600, step: 10, unit: 'ms', label: 'Death stop' },
    traumaBump: { value: 0.05, min: 0, max: 1, step: 0.01, label: 'Shake: wall bump' },
    traumaPickup: { value: 0.08, min: 0, max: 1, step: 0.01, label: 'Shake: pickup' },
    traumaHit: { value: 0.5, min: 0, max: 1, step: 0.01, label: 'Shake: hit' },
    traumaDeath: { value: 0.8, min: 0, max: 1, step: 0.01, label: 'Shake: death' },
    endDelayMs: { value: 900, type: 'int', min: 0, max: 3000, step: 50, unit: 'ms', label: 'End card delay', hint: 'From the last hit or pickup to the end card' },
  },
}, {
  name: 'tuning',
  label: 'Tuning',
  hint: 'The example loop: a change shows on the next turn (Step, or play), the board size, lives, pickups on the board and chasers at the start on the next run',
  // turn-based: what a knob changes shows as the game runs, not while Edit mode holds it paused
  whilePaused: false,
  saved,
  source: 'src/core/constants.ts',
  sinks: [{ to: 'file', path: 'src/core/tuning.json' }, { to: 'agent' }],
});
