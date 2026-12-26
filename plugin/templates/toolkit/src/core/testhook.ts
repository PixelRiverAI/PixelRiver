// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// What every game built on this toolkit gives the playtest kit: the shared part of its state, the test actions and the
// input adapter. main.ts spreads it into definePlaytest() and adds the game's own state, actions, objectives and setup
// scenarios. Dev and playtest builds only: production builds drop the kit and the ?screen= links.

import { menu } from '../ui/menu';
import { musicState, play, sfxPlayed, SOUNDS } from './audio';
import { ALLOW_MUTE } from './constants';
import { flow } from './flow';
import { input } from './input';
import { SETTINGS_SCHEMA, store, type Settings } from './save';

/** The ?screen= deep link in dev builds (play, pause, gameover, victory or a screen the game opens); null in production. */
export function devScreenParam(): string | null {
  if (import.meta.env.DEV) return new URLSearchParams(window.location.search).get('screen');
  return null;
}

/** The state every scenario can read, beside the game's own. */
export const sharedState = (): Record<string, unknown> => ({
  scene: flow.screen,
  paused: flow.paused,
  menu: menu.state(),
  settings: { ...store.data.settings },
  sfxPlayed: { ...sfxPlayed },
  music: musicState(),
});

/** Test actions: a label and a group make each a button of the playtest window's Live tab. */
export const sharedActions = {
  start: { label: 'Start run', group: 'Test', hint: 'From the title: a fresh run', legal: () => flow.screen === 'title', apply: () => flow.start() },
  restart: { label: 'Restart run', group: 'Test', hint: 'A fresh run, from play, pause or an end screen', legal: () => ['play', 'pause', 'gameover', 'victory'].includes(flow.screen), apply: () => flow.restart() },
  // what an element with data-action="<what>" does: pause, resume, back, or a screen of the game's own by its name
  do: { params: { what: 'pause, resume, title, back or the name of a screen' }, legal: () => flow.screen !== 'boot', apply: ({ what }: Record<string, unknown>) => flow.do(String(what)) },
  // every declared sound once, for audio coverage: run it after a real key or tap (audio starts on a gesture)
  'play-every-sound': { apply: () => SOUNDS.forEach((name) => play(name)) },
};

/** The game's own mute, shared with the playtest window's. */
export const soundHook = ALLOW_MUTE ? { sound: { muted: () => store.data.settings.muted, mute: (on: boolean) => flow.setMuted(on) } } : {};

/**
 * The input adapter: the playtest window records a run through it and a replay hands the same input back. `fingerprint`
 * is what a replay compares: stable numbers of the game only (never wall time, fps or sound), `tolerance` how far one
 * may drift.
 */
export const recording = (fingerprint: () => Record<string, unknown>, tolerance: Record<string, number> = {}): ReturnType<typeof input.recordingAdapter> =>
  input.recordingAdapter({
    fingerprint: () => ({ screen: flow.screen, paused: flow.paused, ...fingerprint() }),
    tolerance,
    settings: { schema: SETTINGS_SCHEMA, read: () => ({ ...store.data.settings }), apply: (v) => flow.useSettings({ ...store.data.settings, ...(v as Partial<Settings>) }) },
  });
