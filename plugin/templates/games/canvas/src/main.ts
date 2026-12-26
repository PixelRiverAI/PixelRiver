// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// The boot: the page, the stage, the game, its interface, one fixed-step loop, and what has to load before the title.

import { initAudio } from './core/audio';
import { TUNING } from './core/constants';
import { showFatal } from './core/fatal';
import { flow } from './core/flow';
import { input } from './core/input';
import { frozen, shake } from './core/juice';
import { definePlaytest, setReady, startLoop } from './core/kit';
import { store } from './core/save';
import { initView, onViewChange, painted } from './core/scale';
import { devScreenParam, recording, sharedActions, sharedState, soundHook } from './core/testhook';
import { PlaceholderGame } from './game/game';
import { placeholders } from './game/placeholder';
import { Stage } from './game/stage';

setReady(false); // a test waits for the title
const parent = document.getElementById('game') as HTMLElement;
input.init(parent);
initAudio();
let stage: Stage;
let game: PlaceholderGame;
try {
  stage = new Stage(parent, initView());
  game = new PlaceholderGame(stage);
} catch (err) {
  showFatal('The game failed to start', err instanceof Error ? err.message : String(err), 'Reload the page to try again.');
  throw err;
}
onViewChange((v) => stage.resize(v));

// THE INTERFACE GOES HERE: put the game's own elements into #ui, or its drawn things on the screens (ui/menu.ts). The
// placeholder fills in a line of text for each screen that is still missing.
placeholders(document.getElementById('ui') as HTMLElement);
flow.init(game, { jump: devScreenParam() });

startLoop({
  update: (dtMs) => {
    flow.step();
    // what moves on the pause too (things of the interface) steps here
    if (flow.paused) return;
    const dt = dtMs / 1000;
    const still = frozen();
    game.update(dt);
    stage.particles.update(dt);
    shake.maxOffset = TUNING.feel.shakeOffset * game.cell;
    shake.update(dt);
    if (!still) input.endFrame(); // a press made during a hit-stop acts right after it
  },
  // every frame, also on the pause and while a test holds the clock: draw what the interface shows here
  render: () => stage.render((ctx) => game.draw(ctx)),
});

// What the title waits for, behind the loading text: each picture (image.decode()), and each font the canvas writes with
// (document.fonts.load('16px "<family>"'), since fillText draws another font until that one has come).
const loads: Promise<unknown>[] = [];
Promise.all(loads)
  .catch((err: unknown) => console.error('loading failed:', err))
  .then(() => {
    flow.ready();
    return painted(); // the title stands, drawn things too
  })
  .then(() => setReady(true), console.error);

// What a test and the playtest window see and do. Put the game's own beside the shared part: an objective per way to
// win or thing asked for, a setup scenario per stage, boss and ending, a label and group on every action.
definePlaytest({
  ...soundHook,
  state: () => ({ ...sharedState(), ...game.snapshot() }),
  actions: {
    ...sharedActions,
    win: { label: 'Win now', group: 'Test', legal: () => flow.screen === 'play', apply: () => game.finish(true) },
    lose: { label: 'Lose now', group: 'Test', legal: () => flow.screen === 'play', apply: () => game.finish(false) },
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
      game.presses = 9;
    },
  },
  input: recording(() => game.snapshot(), { 'box.x': 0.01, 'box.y': 0.01 }),
});
