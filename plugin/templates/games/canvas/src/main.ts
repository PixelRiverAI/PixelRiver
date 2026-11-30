// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Entry point: input, audio, responsive view, the canvas stage, the DOM UI and the screen flow.
// One fixed-step loop (the playtest kit's startLoop): update() advances the board 1/60 s at a time
// (attract demo on the title, the run in play), render() draws it once per animation frame. Pause,
// Settings, Game over and Victory are DOM overlays driven by core/flow.ts. For card or menu-heavy
// games, render pieces as DOM elements over the stage instead and keep the same flow.
// definePlaytest() below is the dev-only test surface (window.__playtest): game state, actions,
// objectives and setup scenarios for the scenario runner and playtest scripts.

import { GAME } from './core/constants';
import { initAudio, musicState, play as playSound, sfxPlayed, SOUNDS } from './core/audio';
import { input } from './core/input';
import { initView, onViewChange } from './core/scale';
import { flow } from './core/flow';
import { store } from './core/save';
import { shake } from './core/juice';
import { devScreenParam } from './core/testhook';
import { createUI } from './ui/ui';
import { Stage } from './game/stage';
import { Board } from './game/board';
import { definePlaytest, startLoop } from './playtest/index.js';

const parent = document.getElementById('game') as HTMLElement;
input.init(parent);
initAudio();
const view = initView();
const stage = new Stage(parent, view);
const board = new Board();
onViewChange((v) => stage.resize(v));

const ui = createUI({
  tagline: GAME.tagline,
  controls: [
    { label: 'Move', keys: 'Arrows / WASD / click', pad: 'D-pad / Left stick', touch: 'Tap a cell or the arrows' },
    { label: 'Wait', keys: 'Space', pad: 'Ⓐ', touch: 'Wait button' },
    { label: 'Pause', keys: 'Esc / P', pad: 'Start', touch: 'Pause button' },
  ],
  touch: { layout: 'dpad', buttons: [{ action: 'action', label: 'Wait' }] },
});

let mode: 'title' | 'play' = 'title';
let paused = false;

flow.init(
  {
    title: () => {
      mode = 'title';
      board.reset(true);
    },
    start: () => {
      mode = 'play';
      paused = false;
      board.reset(false);
    },
    setPaused: (p) => {
      paused = p;
    },
    snapshot: () => (mode === 'play' ? board.snapshot() : { score: 0 }),
  },
  ui,
  { jump: devScreenParam() },
);
flow.ready();

stage.canvas.addEventListener('pointerdown', (e) => {
  // the main button only (a touch and a pen tip are button 0): a right or middle click plays no turn
  if (flow.screen === 'play' && e.button === 0) board.tap(e.clientX, e.clientY);
});
stage.canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse' && flow.screen === 'play') board.pointerMove(e.clientX, e.clientY);
});

let time = 0;
startLoop({
  update: (dtMs) => {
    // the pad once per game step (menus too, paused or not): a held direction repeats on game time
    input.stepPad();
    if (paused) return;
    const dt = dtMs / 1000;
    time += dt;
    board.update(dt);
    shake.update(dt);
  },
  render: () => {
    const ctx = stage.begin(shake.offset, time);
    board.draw(ctx);
    stage.end();
    if (mode === 'title') stage.dim(0.45);
  },
});

// Dev-only test surface. Replace the example's actions, objectives and scenarios with the game's:
// one objective per win condition / Asked-for outcome, one scenario per stage, boss and ending.
definePlaytest({
  state: () => ({
    scene: flow.screen,
    paused: flow.paused,
    // the menu's screen and highlighted row ({ screen, selected }: ui/menu.ts); the pad-menu scenarios read game.menu
    menu: ui.menu(),
    ...(mode === 'play' ? board.snapshot() : { score: 0 }),
    // the saved settings (volumes, mute, reduced shake): scenarios such as volume-slider read game.settings
    settings: { ...store.data.settings },
    sfxPlayed: { ...sfxPlayed },
    music: musicState(),
  }),
  actions: {
    start: { legal: () => flow.screen === 'title', apply: () => flow.start() },
    move: { params: { dir: 'left | right | up | down | wait' }, legal: () => flow.screen === 'play', apply: (p) => board.command(String(p.dir)) },
    // Keyboard focus to the page, off every button (as after a click on the game): keys steps then reach the page.
    focusBody: { apply: () => ui.focusBody() },
    // Dev-only: every declared sound (SOUNDS) once through play(), for audio coverage. Run it after a real key or
    // tap (audio unlocks on the first gesture): {"keys": ["Space"]}, {"act": {"id": "play-every-sound"}}, {"tick": 600}.
    'play-every-sound': { apply: () => SOUNDS.forEach((name) => playSound(name)) },
  },
  objectives: [{ id: 'win', describe: 'Clear the board: every pickup collected and the victory screen shows', done: () => flow.screen === 'victory' }],
  scenarios: {
    play: () => flow.start(),
    'near-win': () => {
      if (flow.screen !== 'title') throw new Error('near-win starts a run from the title screen');
      flow.start();
      board.nearWin();
    },
  },
});
