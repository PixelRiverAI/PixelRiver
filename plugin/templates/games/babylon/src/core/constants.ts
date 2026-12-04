// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Every tuning number, color, font, UI shape, HUD field and sound preset in one place.
// TEMPLATE DEFAULTS ARE DELIBERATELY PLAIN (neutral greys, system font, stock beeps, a temporary
// tagline) so an unstyled game is obvious. Make it this game's: palette and fonts from the art
// direction, HUD fields from the UI flow, sounds and songs from the audio direction.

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
  // World (example core loop)
  sky: '#d0d0d0',
  ground: '#202020',
  sun: '#ffffff',
  floor: '#3a3a3a',
  floorSide: '#262626',
  grid: '#4a4a4a',
  rim: '#9a9a9a',
  player: '#e0e0e0',
  playerCore: '#ffffff',
  playerDot: '#303030',
  pickup: '#c8c8c8',
  pickupLight: '#f2f2f2',
  crate: '#8c8c8c',
  crateDark: '#6a6a6a',
  hazard: '#5e5e5e',
  hazardDark: '#2e2e2e',
  shadow: '#000000',
};

/** Fonts (CSS font-family lists). Load web fonts from public/ with @font-face in index.html. */
export const FONTS = {
  body: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  display: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  displayWeight: '700',
  /** Title case: 'none' | 'uppercase'. */
  titleTransform: 'none',
  titleLetterSpacing: '0',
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
   * Blur behind the pause, settings and end panels. Keep '0px' over the WebGPU canvas: a backdrop blur re-reads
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
  goal: 'Pads',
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
 * - pixelArt and pixelShort set whole-number pixel scaling for the 2D starters (phaser, canvas). Keep pixelArt false
 *   in this 3D starter: core/scale.ts would switch the view to pixel units (a short side near pixelShort) that this
 *   starter is not built for, and the pointer mapping and touch framing (toLogical, touchInsets) would change units.
 */
export const VIEW = {
  shortSide: 720,
  maxAspect: 2.2,
  orientation: 'any',
  pixelArt: false,
  pixelShort: 360,
} satisfies ViewConfig;

/**
 * 3D world in metres (Babylon is left-handed: x right, y up, +z away from the camera). The platform
 * is fixed; the follow camera keeps at least `viewHalfWidth` metres visible either side of the
 * player on any screen shape (a portrait phone pulls the camera back).
 */
export const WORLD = {
  /** Platform size (x by z); its edges are open, so falling off is possible. */
  width: 20,
  depth: 14,
  /** Vertical field of view in radians. */
  fov: 0.8,
  /** Camera pitch above the floor plane (radians; PI/2 = straight down); steeper on portrait screens. */
  pitch: 0.95,
  portraitPitch: 1.2,
  /** Closest follow distance, and the cap for very tall screens. */
  distance: 15,
  maxDistance: 26,
  /** Metres that stay visible left and right of the player. */
  viewHalfWidth: 5.5,
  /** Follow-camera smoothing (roughly 1 / seconds) and how far ahead of the motion it looks (seconds of velocity). */
  followSharpness: 5,
  lookAhead: 0.25,
  /** Title screen: wider orbit around the platform. */
  titleZoom: 1.35,
  titleOrbitSpeed: 0.12,
} as const;

/**
 * Physics: Havok runs on a headless null-engine scene stepped by the game's own fixed-step loop
 * (STEP_MS per step, units: ms for the loop, m and m/s for the world). Render-on-demand draws a
 * frame only after a step, a resize or while the camera shakes.
 */
export const PHYSICS = {
  stepMs: 1000 / 60,
  /** Longest real frame the loop catches up on (a longer hitch drops time instead of spiralling). */
  maxFrameMs: 250,
  gravity: -18,
} as const;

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
    fall: [{ wave: 'sine', freq: 700, to: 140, dur: 0.6, vol: 0.2 }],
    land: [{ noise: true, dur: 0.05, vol: 0.12, cutoff: 900 }],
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
 * Example core loop numbers (replace with the game's own). Metres, kilograms, seconds; masses are
 * relative (a boulder outweighs the player, a crate weighs less).
 */
export const TUNING = {
  player: {
    radius: 0.5,
    mass: 2,
    friction: 0.9,
    maxSpeed: 7.5,
    /** How fast the ball reaches the steering velocity on the ground (1 / seconds) and in the air. */
    grip: 10,
    airGrip: 3,
    jumpSpeed: 8.5,
    /** Extra ray length below the ball that still counts as standing (the jump check). */
    groundProbe: 0.18,
    /** Jump pressed this long before landing still jumps (seconds). */
    jumpBuffer: 0.12,
    iframes: 1.5,
    knockback: 9,
    /** Below this height the ball has fallen off the platform. */
    fallY: -5,
  },
  lives: 3,
  pads: {
    size: 2.6,
    toWin: 10,
    edgeMargin: 2,
    minPlayerDistance: 5,
    /** New pads prefer this box around the ball (x either side, z behind..ahead): what the camera shows. */
    inView: { x: 4.5, z: [-2.5, 5] as const },
    points: 10,
    streakWindow: 4,
  },
  crates: { size: 1, mass: 0.6, friction: 0.5, atStart: 5, max: 10, dropHeight: [7, 11] as const },
  boulders: {
    radius: 0.6,
    mass: 8,
    graceSeconds: 3,
    spawnEvery: [2.4, 0.9] as const,
    speed: [5, 8.5] as const,
    rampSeconds: 75,
    aimJitter: 0.1,
    warningTime: 0.7,
    max: 6,
  },
  feel: {
    hitStopMs: 90,
    deathStopMs: 160,
    traumaPickup: 0.08,
    traumaHit: 0.5,
    traumaDeath: 0.8,
    /** Max camera shake offset in metres. */
    shakeOffset: 0.35,
    endDelayMs: 900,
  },
} as const;
