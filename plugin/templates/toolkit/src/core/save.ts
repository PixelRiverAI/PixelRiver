// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// The save, in localStorage under GAME.saveKey: the settings, the best score, the player's own keys and buttons, and
// `game`, the game's own data (levels opened, things found). Private mode, blocked storage and a broken save fall back
// to the defaults. Read `store.data`, change it, then call store.persist().

import { ALLOW_MUTE, GAME } from './constants';

export interface Settings {
  /** 0..1 */
  master: number;
  music: number;
  sfx: number;
  muted: boolean;
  /** Starts as the player's system asks; quietens shake and marks <html data-reduced-motion> for CSS and the game. */
  reducedMotion: boolean;
}

/** The player's own first key (KeyboardEvent.code) and pad button per action, where they changed one. */
export interface Rebound {
  keys: Record<string, string>;
  pad: Record<string, number>;
}

export interface SaveData {
  settings: Settings;
  best: number;
  rebound: Rebound;
  /** The game's own data, as JSON. Check what you read from it: a player's save may be from an older version. */
  game: Record<string, unknown>;
}

/** The settings an input recording keeps and a replay starts from (core/testhook.ts). */
export const SETTINGS_SCHEMA = {
  master: { type: 'number', min: 0, max: 1 },
  music: { type: 'number', min: 0, max: 1 },
  sfx: { type: 'number', min: 0, max: 1 },
  muted: { type: 'boolean' },
  reducedMotion: { type: 'boolean' },
} as const;

function prefersReducedMotion(): boolean {
  try {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function defaultSave(): SaveData {
  return {
    settings: { master: 0.8, music: 0.6, sfx: 0.9, muted: false, reducedMotion: prefersReducedMotion() },
    best: 0,
    rebound: { keys: {}, pad: {} },
    game: {},
  };
}

const unit = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const record = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? { ...v } : {});

export function loadSave(): SaveData {
  const data = defaultSave();
  try {
    const raw = localStorage.getItem(GAME.saveKey);
    if (!raw) return data;
    const p = record(JSON.parse(raw));
    const s = record(p.settings);
    const d = data.settings;
    data.settings = {
      master: unit(s.master, d.master),
      music: unit(s.music, d.music),
      sfx: unit(s.sfx, d.sfx),
      muted: ALLOW_MUTE && bool(s.muted, d.muted),
      reducedMotion: bool(s.reducedMotion, d.reducedMotion),
    };
    data.best = typeof p.best === 'number' && Number.isFinite(p.best) ? Math.max(0, p.best) : 0;
    const own = record(p.rebound);
    for (const [action, code] of Object.entries(record(own.keys))) if (typeof code === 'string' && /^\w{1,24}$/.test(code)) data.rebound.keys[action] = code;
    for (const [action, button] of Object.entries(record(own.pad))) if (typeof button === 'number' && Number.isInteger(button) && button >= 0 && button < 16) data.rebound.pad[action] = button;
    data.game = record(p.game);
  } catch {
    // keep the defaults
  }
  return data;
}

/** The best score and the game's own data as they were before pretend(): what persist() goes on writing. */
let real: Partial<SaveData> = {};

/** The live save: change `store.data`, then call `store.persist()` (false when the browser refuses it). */
export const store = {
  data: loadSave(),
  persist(): boolean {
    try {
      localStorage.setItem(GAME.saveKey, JSON.stringify({ ...store.data, ...real }));
      return true;
    } catch {
      return false;
    }
  },
  /** For a setup scenario: play on with this best score and these things opened, until the page is loaded again. The player's own save keeps its own, and still takes the settings. */
  pretend(as: Partial<Pick<SaveData, 'best' | 'game'>>): void {
    real = { best: store.data.best, game: structuredClone(store.data.game), ...real };
    Object.assign(store.data, as);
  },
};
