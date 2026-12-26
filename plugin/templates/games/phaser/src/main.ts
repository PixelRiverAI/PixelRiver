// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// The boot: the page, the Phaser game, its interface, and what happens around each of its steps. Phaser steps its scenes
// itself; the playtest kit owns that clock in dev builds (startPhaser). The first frame, with every later effect in it, is
// drawn behind the loading text: Phaser links a shader the first time something draws with it (game.gl counts late ones).

import Phaser from 'phaser';
import { initAudio } from './core/audio';
import { TUNING } from './core/constants';
import { showFatal } from './core/fatal';
import { flow } from './core/flow';
import { input } from './core/input';
import { frozen, shake } from './core/juice';
import { definePlaytest, setReady } from './core/kit';
import { store } from './core/save';
import { initView, painted } from './core/scale';
import { devScreenParam, recording, sharedActions, sharedState, soundHook } from './core/testhook';
import { BOX, PlaceholderGame } from './game/game';
import { placeholders } from './game/placeholder';
import { canvasConfig, fitCanvas, shaders } from './game/view';
import { startPhaser } from './playtest/phaser.js';

setReady(false); // a test waits for the title
const parent = document.getElementById('game') as HTMLElement;
input.init(parent);
initAudio();
initView();
// Phaser loads and creates between frames: what fails there is caught by nobody else
window.addEventListener('error', (e) => {
  if (flow.screen === 'boot') showFatal('The game failed to start', e.message, 'Reload the page to try again.');
});

const run = new PlaceholderGame();
/** The scenes that stand still while the run does: paused, behind an opened screen, or in a hit-stop. */
const held: Phaser.Scene[] = [run];
const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent,
  banner: false,
  backgroundColor: '#444',
  ...canvasConfig(),
  audio: { noAudio: true }, // core/audio.ts plays every sound
  input: { keyboard: false }, // core/input.ts reads the keys
  physics: { default: 'arcade' },
  scene: [run],
});
fitCanvas(game);

// THE INTERFACE GOES HERE: put the game's own elements into #ui (ui/menu.ts), or add a scene of drawn things to the list
// above, not to `held`: { key: 'menus', active: true }, whose create() hands them to menu.over().

let still = false;
startPhaser(game, {
  // before the scenes of a step
  update: () => {
    flow.step();
    still = frozen();
    for (const { sys } of held) {
      const stop = flow.paused || still;
      if (stop && sys.isActive()) sys.pause();
      else if (!stop && sys.isPaused()) sys.resume();
    }
  },
});
// and after them
game.events.on(Phaser.Core.Events.POST_STEP, (_time: number, ms: number) => {
  if (flow.paused) return;
  shake.maxOffset = TUNING.feel.shakeOffset * BOX;
  shake.update(ms / 1000);
  if (!still) input.endFrame(); // a press made during a hit-stop acts right after it
});

/** Shaders linked behind the loading text. One more is a late one: something create() did not draw while the boot was on. */
let warmed = 0;
game.events.once(Phaser.Core.Events.READY, () => {
  game.renderer.on(Phaser.Renderer.Events.LOSE_WEBGL, () => flow.pause()); // Phaser restores its own when it is back
  const drawn = (): void => {
    const { LOADING, CREATING } = Phaser.Scenes;
    // a scene still waits for what its preload() asked for, or a shader still links
    if (game.scene.scenes.some(({ sys }) => [LOADING, CREATING].includes(sys.getStatus())) || shaders(game).linking) return;
    run.events.off(Phaser.Scenes.Events.RENDER, drawn);
    warmed = shaders(game).count;
    placeholders(document.getElementById('ui') as HTMLElement); // a line of text for each screen that is still missing
    flow.init(run, { jump: devScreenParam() });
    flow.ready();
    void painted().then(() => setReady(true)); // the title stands, drawn things too
  };
  run.events.on(Phaser.Scenes.Events.RENDER, drawn);
});

// What a test and the playtest window see and do. Put the game's own beside the shared part: an objective per way to
// win or thing asked for, a setup scenario per stage, boss and ending, a label and group on every action.
definePlaytest({
  ...soundHook,
  state: () => ({
    ...sharedState(),
    ...run.snapshot(),
    gl: { shaders: warmed, late: shaders(game).count - warmed },
  }),
  actions: {
    ...sharedActions,
    win: { label: 'Win now', group: 'Test', legal: () => flow.screen === 'play', apply: () => run.finish(true) },
    lose: { label: 'Lose now', group: 'Test', legal: () => flow.screen === 'play', apply: () => run.finish(false) },
  },
  objectives: [{ id: 'win', describe: 'Placeholder: ten presses', done: () => flow.screen === 'victory' }],
  scenarios: {
    play: () => flow.start(),
    // everything open, the longest names, the largest numbers: words run out of room here first (screens-read.json). None of
    // it reaches the player's own save
    full: () => store.pretend({ best: 99999 }),
    'near-win': () => {
      if (flow.screen !== 'title') throw new Error('near-win starts a run from the title screen');
      flow.start();
      run.presses = 9;
    },
  },
  input: recording(() => run.snapshot(), { 'box.x': 1, 'box.y': 1 }),
});
