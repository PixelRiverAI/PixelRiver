// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Entry point: input, audio, responsive view, the canvas stage, the DOM UI and the screen flow.
// One fixed-step loop (the playtest kit's startLoop): update() advances the board 1/60 s at a time
// (attract demo on the title, the run in play), render() draws it once per animation frame. Pause,
// Settings, Game over and Victory are DOM overlays driven by core/flow.ts. For card or menu-heavy
// games, render pieces as DOM elements over the stage instead and keep the same flow.
// definePlaytest() below is the dev-only test surface (window.__playtest): game state, actions,
// objectives and setup scenarios for the scenario runner and playtest scripts. editorOn() declares the board to the
// PixelRiver Editor while a run is on; TUNING (core/constants.ts) is its knob set.

import { ALLOW_MUTE, GAME, PALETTE } from './core/constants';
import { initAudio, musicState, play as playSound, sfxPlayed, SOUNDS } from './core/audio';
import { input } from './core/input';
import { initView, onViewChange } from './core/scale';
import { flow } from './core/flow';
import { SETTINGS_SCHEMA, store, type Settings } from './core/save';
import { shake } from './core/juice';
import { devScreenParam } from './core/testhook';
import { createUI } from './ui/ui';
import { Stage } from './game/stage';
import { Board } from './game/board';
import { defineEditor, definePlaytest, EDITOR_BUILD, removeEditor, startLoop } from './playtest/index.js';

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

// The PixelRiver Editor, dev builds only (EDITOR_BUILD is false in production, so the declaration leaves the bundle).
// While a run is on, the playtest window's Scene tab and Play | Edit show the board's pickups: pick one, move it a
// whole cell at a time, add or delete one, or open its menu and Collect it; Live shows the readouts and the labelled
// test actions below. Make it the game's: every kind of thing placed on the board an entity type, declared with the
// verbs the owner would use on one (items) in the edit that adds it; the numbers worth watching readouts.
let editing = false;
/** Frames per second for the fps readout: frames counted over half-second windows of wall time. */
const fps = { value: 0, frames: 0, since: 0 };

function countFrame(): void {
  const t = performance.now();
  fps.frames += 1;
  if (!fps.since) fps.since = t;
  else if (t - fps.since >= 500) {
    fps.value = Math.round((fps.frames * 1000) / (t - fps.since));
    fps.frames = 0;
    fps.since = t;
  }
}

/** Declare the board to the editor for this run (again on every run start: the board's size may have changed). */
function editorOn(): void {
  editing = true;
  if (EDITOR_BUILD) {
    defineEditor({
      name: 'play',
      // board units: x a column, y a row, a cell's centre on a whole number
      view: { kind: 'custom', toScreen: (w) => board.toPage(w.x, w.y), toWorld: (s) => board.fromPage(s.x, s.y), canvas: stage.canvas },
      types: {
        pickup: {
          label: 'Pickup',
          hint: 'Collected when the player steps onto it, or waits on it',
          color: PALETTE.pickupLight,
          icon: '◆',
          transform: { move: true, snap: 1, bounds: board.cellBounds() },
          items: [
            { id: 'collect', label: 'Collect', hint: 'The player gets it now, as a step onto it: points, sound and a new pickup.', legal: () => board.collectLegal(), apply: (id) => board.collectPickup(Number(id)) },
          ],
          create: (at) => board.addPickup(at.x, at.y),
        },
      },
      entities: {
        list: () => board.pickupBoxes(),
        set: (id, patch) => board.movePickup(Number(id), patch),
        remove: (id) => board.removePickup(Number(id)),
      },
      readouts: {
        fps: { get: () => fps.value, label: 'FPS', unit: 'fps', graph: true, min: 0 },
        pickups: { get: () => board.collected, label: 'Pickups', hint: 'Collected this run' },
      },
    });
  }
}

/** The run ended (or went back to the title): its pickups leave the editor with it. */
function editorOff(): void {
  if (!editing) return;
  editing = false;
  if (EDITOR_BUILD) removeEditor('play');
}

flow.init(
  {
    title: () => {
      mode = 'title';
      board.reset(true);
      editorOff();
    },
    start: () => {
      mode = 'play';
      paused = false;
      board.reset(false);
      editorOn();
    },
    setPaused: (p) => {
      paused = p;
    },
    snapshot: () => (mode === 'play' ? board.snapshot() : { score: 0 }),
    // the run has ended and the board's end beat plays before the end card: pause waits for the card
    runOver: () => mode === 'play' && board.over,
  },
  ui,
  { jump: devScreenParam() },
);
flow.ready();

// The canvas's taps and hovers come through input.onPointer (never listeners of the game's own), so an input recording
// replays them.
input.onPointer(stage.canvas, (p) => {
  // the main button only (a touch and a pen tip are button 0): a right or middle click plays no turn
  if (p.type === 'down' && flow.screen === 'play' && p.button === 0) board.tap(p.x, p.y);
  else if (p.type === 'move' && p.pointerType === 'mouse' && flow.screen === 'play') board.pointerMove(p.x, p.y);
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
    if (editing && board.over) editorOff();
    shake.update(dt);
  },
  render: () => {
    if (EDITOR_BUILD) countFrame();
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
  // the game's own mute (the M key, the Settings switch, the save): the playtest window's Mute and this one follow each
  // other; a kit copy older than the sound hook refuses the key (pixelriver kit add refreshes it)
  ...(ALLOW_MUTE ? { sound: { muted: () => store.data.settings.muted, mute: (on: boolean) => flow.setMuted(on) } } : {}),
  // label, group and hint make an action a button in the playtest window's Live tab: give the test actions you write
  // for scenarios one each (legal() greys a button out where it makes no sense)
  actions: {
    start: { label: 'Start', group: 'Test', hint: 'Start a run from the title screen', legal: () => flow.screen === 'title', apply: () => flow.start() },
    win: { label: 'Win', group: 'Test', hint: 'End the run as a win now: the victory card follows', legal: () => flow.screen === 'play' && !board.over, apply: () => board.finish(true) },
    lose: { label: 'Lose', group: 'Test', hint: 'End the run as a loss now: the game over card follows', legal: () => flow.screen === 'play' && !board.over, apply: () => board.finish(false) },
    restart: {
      label: 'Restart',
      group: 'Test',
      hint: 'A new run from play, pause or an end card: the board size, lives and chasers read from Tuning again',
      legal: () => ['play', 'pause', 'gameover', 'victory'].includes(flow.screen),
      // flow.restart() takes play too: in the moment between a run's end and its end card a pause is refused
      apply: () => flow.restart(),
    },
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
  // The input adapter (dev and playtest builds; null in production): the playtest window records a fresh run's input
  // through it, and a replay hands that input back through the same code. The fingerprint is what a replay compares:
  // stable observations only (never wall time, FPS or sound), with a tolerance per number that may drift. A replay
  // gives the game the recorded settings first (validated against SETTINGS_SCHEMA, so the cast below holds).
  input: input.recordingAdapter({
    fingerprint: () => ({ screen: flow.screen, paused: flow.paused, ...(mode === 'play' ? board.snapshot() : {}) }),
    settings: { schema: SETTINGS_SCHEMA, read: () => ({ ...store.data.settings }), apply: (v) => flow.useSettings({ ...store.data.settings, ...(v as Partial<Settings>) }) },
  }),
});
