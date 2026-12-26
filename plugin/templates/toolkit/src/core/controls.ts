// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// The game's controls: one row per action, for every device. Add an action by adding its row to BINDINGS and its pad
// button to PAD_BUTTONS, and give touch players an element with data-touch="<action>" (ui/touch.ts). The menus and the
// run use pause, confirm, back, restart and mute; the four directions steer and move the focus.

import { ALLOW_MUTE } from './constants';

/** Keys by KeyboardEvent.code; the first of a row is the one a hint names and a rebind replaces. */
export const BINDINGS = {
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  up: ['ArrowUp', 'KeyW'],
  down: ['ArrowDown', 'KeyS'],
  action: ['Space', 'KeyJ', 'KeyZ'],
  // a spare second action: Shift is the key most players try first
  action2: ['ShiftLeft', 'ShiftRight', 'KeyK', 'KeyX'],
  pause: ['Escape', 'KeyP'],
  confirm: ['Enter', 'NumpadEnter', 'Space'],
  back: ['Escape', 'Backspace'],
  restart: ['KeyR'],
  mute: ALLOW_MUTE ? ['KeyM'] : [],
};

export type Action = keyof typeof BINDINGS;

/**
 * Pad buttons (standard mapping): 0 A, 1 B, 2 X, 3 Y, 4-5 bumpers, 6-7 triggers, 8 Select, 9 Start, 12-15 the d-pad; the
 * left stick steers and moves the focus. Never put a gameplay action on B: it is back on every menu, so a B mashed in
 * play would leave the end screen.
 */
export const PAD_BUTTONS: ReadonlyArray<readonly [number, readonly Action[]]> = [
  [0, ['action', 'confirm']],
  [1, ['back']],
  [2, ['action2']],
  [3, ['restart']],
  [5, ['action2']],
  ...(ALLOW_MUTE ? [[8, ['mute']] as const] : []),
  [9, ['pause']],
  [12, ['up']],
  [13, ['down']],
  [14, ['left']],
  [15, ['right']],
];
