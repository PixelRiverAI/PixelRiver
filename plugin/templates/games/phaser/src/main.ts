// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Entry point: input, audio, responsive view, the Phaser game, the DOM UI and the screen flow.
// Phaser scenes: Boot (textures) -> Title (attract backdrop) -> Play (the core loop). Pause,
// Settings, Game over and Victory are DOM overlays driven by core/flow.ts.
// In dev builds the playtest kit owns Phaser's clock (startPhaser: pause, tick, dilate, watch) and
// definePlaytest() below is the test surface (window.__playtest) for scenarios and playtest scripts.

import Phaser from 'phaser';
import { ALLOW_MUTE, GAME, PALETTE, VIEW } from './core/constants';
import { initAudio, musicState, play as playSound, sfxPlayed, SOUNDS } from './core/audio';
import { input } from './core/input';
import { initView, onViewChange } from './core/scale';
import { flow } from './core/flow';
import { SETTINGS_SCHEMA, store, type Settings } from './core/save';
import { devScreenParam } from './core/testhook';
import { createUI } from './ui/ui';
import { BootScene } from './scenes/BootScene';
import { TitleScene } from './scenes/TitleScene';
import { PlayScene } from './scenes/PlayScene';
import { canvasSize, cssZoom } from './scenes/view';
import { definePlaytest, setReady } from './playtest/index.js';
import { startPhaser } from './playtest/phaser.js';

const parent = document.getElementById('game') as HTMLElement;
input.init(parent);
initAudio();
initView();
const size = canvasSize();

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent,
  backgroundColor: PALETTE.bg,
  banner: false,
  // The canvas renders at device resolution; scenes work in game units through a zoomed camera
  // (scenes/view.ts), so phones get sharp shapes and text. Pixel art (VIEW.pixelArt): the canvas is the logical size,
  // Scale.NONE shows it at a whole number of device pixels per unit (cssZoom()) and ui.css places it (.pixel-canvas).
  pixelArt: VIEW.pixelArt,
  scale: VIEW.pixelArt
    ? { mode: Phaser.Scale.NONE, autoCenter: Phaser.Scale.NO_CENTER, width: size.width, height: size.height, zoom: cssZoom() }
    : { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH, width: size.width, height: size.height },
  // All sound is synthesized in core/audio.ts; keys come from core/input.ts.
  audio: { noAudio: true },
  input: { keyboard: false },
  physics: { default: 'arcade', arcade: { gravity: { x: 0, y: 0 }, debug: false } },
  scene: [BootScene, TitleScene, PlayScene],
});
// Boot is asynchronous (textures): BootScene calls setReady(true) once the title is up.
setReady(false);
// The pad once per game step (menus too): a held direction repeats on game time, inside a kit tick as well.
startPhaser(game, { update: () => input.stepPad() });

// Keep the canvas matched to the window (portrait/landscape) so FIT never letterboxes a phone.
if (VIEW.pixelArt) {
  // The canvas exists once Phaser boots (at once for a module script); READY covers a later boot.
  const mark = (): void => game.canvas?.classList.add('pixel-canvas');
  mark();
  game.events.once(Phaser.Core.Events.READY, mark);
}
onViewChange(() => {
  const next = canvasSize();
  if (!VIEW.pixelArt) {
    game.scale.setGameSize(next.width, next.height);
    return;
  }
  // Scale.NONE: resize the canvas itself, then zoom it by whole device pixels again.
  game.scale.resize(next.width, next.height);
  game.scale.setZoom(cssZoom());
});

const ui = createUI({
  tagline: GAME.tagline,
  controls: [
    { label: 'Move', keys: 'WASD / Arrows', pad: 'Left stick / D-pad', touch: 'Drag the left side' },
    { label: 'Dash', keys: 'Space', pad: 'Ⓐ', touch: 'Dash button' },
    { label: 'Pause', keys: 'Esc / P', pad: 'Start', touch: 'Pause button' },
  ],
  touch: { layout: 'stick', buttons: [{ action: 'action', label: 'Dash' }] },
});

const scenes = game.scene;
const playScene = (): PlayScene | null =>
  scenes.isActive('Play') || scenes.isPaused('Play') ? (scenes.getScene('Play') as PlayScene) : null;

flow.init(
  {
    title: () => {
      scenes.stop('Play');
      scenes.stop('Boot');
      if (!scenes.isActive('Title')) scenes.start('Title');
    },
    start: () => {
      scenes.stop('Title');
      scenes.start('Play');
    },
    setPaused: (paused) => {
      if (paused && scenes.isActive('Play')) scenes.pause('Play');
      else if (!paused && scenes.isPaused('Play')) scenes.resume('Play');
    },
    snapshot: () => playScene()?.snapshot() ?? { score: 0 },
    // the run has ended and PlayScene's end beat plays before the end card: pause waits for the card
    runOver: () => {
      const scene = playScene();
      return scene !== null && !scene.running;
    },
  },
  ui,
  { jump: devScreenParam() },
);

// Dev-only test surface. Replace the example's actions, objectives and scenarios with the game's:
// one objective per win condition / Asked-for outcome, one scenario per stage, boss and ending.
definePlaytest({
  state: () => ({
    scene: flow.screen,
    paused: flow.paused,
    // the menu's screen and highlighted row ({ screen, selected }: ui/menu.ts); the pad-menu scenarios read game.menu
    menu: ui.menu(),
    ...(playScene()?.snapshot() ?? { score: 0 }),
    // the saved settings (volumes, mute, reduced shake): scenarios such as volume-slider read game.settings
    settings: { ...store.data.settings },
    sfxPlayed: { ...sfxPlayed },
    music: musicState(),
  }),
  // the game's own mute (the M key, the Settings switch, the save): the playtest window's Mute and this one follow each
  // other; a kit copy older than the sound hook refuses the key (pixelriver kit add refreshes it)
  ...(ALLOW_MUTE ? { sound: { muted: () => store.data.settings.muted, mute: (on: boolean) => flow.setMuted(on) } } : {}),
  // A label (and a group and hint) makes an action a button in the playtest window's Live tab: give one to every test
  // action an agent writes for a scenario, so the owner can press it too.
  actions: {
    start: { label: 'Start run', group: 'Test', hint: 'Start a run from the title screen.', legal: () => flow.screen === 'title', apply: () => flow.start() },
    win: {
      label: 'Win',
      group: 'Test',
      hint: 'End this run as a win, the way the game does: the victory screen.',
      legal: () => flow.screen === 'play' && (playScene()?.running ?? false),
      apply: () => playScene()?.end('win'),
    },
    lose: {
      label: 'Lose',
      group: 'Test',
      hint: 'End this run as a loss, the way the game does: the game-over screen.',
      legal: () => flow.screen === 'play' && (playScene()?.running ?? false),
      apply: () => playScene()?.end('lose'),
    },
    restart: {
      label: 'Restart',
      group: 'Test',
      hint: 'A fresh run, from play, pause or an end screen.',
      legal: () => ['play', 'pause', 'gameover', 'victory'].includes(flow.screen),
      // flow.restart() takes play too: in the moment between a run's end and its end card a pause is refused
      apply: () => flow.restart(),
    },
    // Keyboard focus to the page, off every button (as after a click on the game): keys steps then reach the page.
    focusBody: { apply: () => ui.focusBody() },
    // Dev-only: every declared sound (SOUNDS) once through play(), for audio coverage. Run it after a real key or
    // tap (audio unlocks on the first gesture): {"keys": ["Space"]}, {"act": {"id": "play-every-sound"}}, {"tick": 600}.
    'play-every-sound': { apply: () => SOUNDS.forEach((name) => playSound(name)) },
  },
  objectives: [{ id: 'win', describe: 'Collect every pickup: the victory screen shows', done: () => flow.screen === 'victory' }],
  scenarios: {
    play: () => flow.start(),
    // The run starts on the next step (Phaser starts scenes between frames), already one pickup short.
    'near-win': () => {
      if (flow.screen !== 'title') throw new Error('near-win starts a run from the title screen');
      PlayScene.setup = 'near-win';
      flow.start();
    },
  },
  // The input adapter (dev and playtest builds; null in production): the playtest window records a fresh run's input
  // through it, and a replay hands that input back through the same code. The fingerprint is what a replay compares:
  // stable observations only (never wall time, FPS or sound), with a tolerance per number that may drift. A replay
  // gives the game the recorded settings first (validated against SETTINGS_SCHEMA, so the cast below holds).
  input: input.recordingAdapter({
    fingerprint: () => ({ screen: flow.screen, paused: flow.paused, ...(playScene()?.snapshot() ?? {}) }),
    tolerance: { 'player.x': 1, 'player.y': 1 },
    settings: { schema: SETTINGS_SCHEMA, read: () => ({ ...store.data.settings }), apply: (v) => flow.useSettings({ ...store.data.settings, ...(v as Partial<Settings>) }) },
  }),
});
