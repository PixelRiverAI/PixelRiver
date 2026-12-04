// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Persistent settings and best score in localStorage under a key named after the game
// (GAME.saveKey). Every access is wrapped: private mode, blocked storage or corrupt JSON fall back
// to defaults instead of crashing the game. With ALLOW_MUTE false (core/constants.ts) a saved muted flag is ignored.

import { ALLOW_MUTE, GAME } from './constants';

export interface Settings {
  /** 0..1 */
  master: number;
  music: number;
  sfx: number;
  muted: boolean;
  reducedShake: boolean;
}

export interface SaveData {
  settings: Settings;
  best: number;
}

function prefersReducedMotion(): boolean {
  try {
    return matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** The settings an input recording keeps and a replay gives the game first (core/input.ts recordingAdapter). */
export const SETTINGS_SCHEMA = {
  master: { type: 'number', min: 0, max: 1 },
  music: { type: 'number', min: 0, max: 1 },
  sfx: { type: 'number', min: 0, max: 1 },
  muted: { type: 'boolean' },
  reducedShake: { type: 'boolean' },
} as const;

export function defaultSave(): SaveData {
  return {
    settings: { master: 0.8, music: 0.6, sfx: 0.9, muted: false, reducedShake: prefersReducedMotion() },
    best: 0,
  };
}

const unit = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

export function loadSave(): SaveData {
  const data = defaultSave();
  try {
    const raw = localStorage.getItem(GAME.saveKey);
    if (!raw) return data;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return data;
    const p = parsed as { settings?: Partial<Settings>; best?: unknown };
    const s = p.settings ?? {};
    const d = data.settings;
    data.settings = {
      master: unit(s.master, d.master),
      music: unit(s.music, d.music),
      sfx: unit(s.sfx, d.sfx),
      muted: ALLOW_MUTE && bool(s.muted, d.muted),
      reducedShake: bool(s.reducedShake, d.reducedShake),
    };
    data.best = typeof p.best === 'number' && Number.isFinite(p.best) ? Math.max(0, Math.floor(p.best)) : 0;
  } catch {
    // keep defaults
  }
  return data;
}

export function writeSave(data: SaveData): boolean {
  try {
    localStorage.setItem(GAME.saveKey, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

/** The live save: change `store.data` then call `store.persist()`. */
export const store = {
  data: loadSave(),
  persist(): boolean {
    return writeSave(store.data);
  },
};
