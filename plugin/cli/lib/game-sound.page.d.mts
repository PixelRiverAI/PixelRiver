// Types for game-sound.page.mjs (the Play window's sound switch, whose text ships into the game page): what
// installSoundGate takes, and the window global it makes. game-sound.mts re-exports them.

/** The switch in the game page: whether it is off (muted), whether Web Audio goes through it, and the window's setter. */
export interface SoundGate {
  readonly muted: boolean;
  readonly webAudio: boolean;
  set(on: boolean): boolean;
}

declare global {
  interface Window {
    /** The Play window's sound switch (installSoundGate), in every game page the window serves. */
    __pixelriverSound?: SoundGate;
  }
}

/** Put the switch into `win` (the game page's window), starting from the window's choice kept under `key`. */
export declare function installSoundGate(win: Window & typeof globalThis, key: string): void;
