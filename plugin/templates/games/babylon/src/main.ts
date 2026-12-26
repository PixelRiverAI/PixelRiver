// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// The boot: the page, then, behind the loading text, WebGPU, the stage with its physics, the game, its interface and one
// fixed-step loop. Whatever fails on the way tells the player why: never a blank page.

import { initAudio } from './core/audio';
import { TUNING } from './core/constants';
import { showFatal } from './core/fatal';
import { flow } from './core/flow';
import { input } from './core/input';
import { frozen, shake } from './core/juice';
import { definePlaytest, startLoop } from './core/kit';
import { initView, onViewChange } from './core/scale';
import { devScreenParam, sharedActions, sharedState, soundHook } from './core/testhook';
import { PlaceholderGame } from './game/game';
import { placeholders } from './game/placeholder';
import { Stage, webgpuProblem } from './game/stage';

const parent = document.getElementById('game') as HTMLElement;
input.init(parent);
initAudio();
initView();
let stage: Stage | null = null;
let game: PlaceholderGame | null = null;
let problem: string | null = null;

function fail(heading: string, detail: string, hint = 'Reload the page to try again.'): void {
  problem = detail;
  showFatal(heading, detail, hint);
}

async function boot(): Promise<void> {
  const missing = await webgpuProblem();
  if (missing) return fail('This game needs WebGPU', missing, 'Open it in a recent version of Chrome, Edge, Safari or Firefox, with hardware acceleration turned on.');
  const s = await Stage.create(parent);
  // Every mesh the game will ever show is made between here and open(), hidden until its turn; models load here too.
  const g = new PlaceholderGame(s);
  await s.open();
  stage = s;
  game = g;
  onViewChange(() => g.onResize());
  s.onLost = (lost) => { if (lost) flow.pause(); };
  s.onFailed = (detail) => fail('The graphics device was lost', detail, 'Reload the page to continue.');

  // THE INTERFACE GOES HERE: put the game's own elements into #ui, or its drawn things on the screens (ui/menu.ts). The
  // placeholder fills in a line of text for each screen that is still missing.
  placeholders(document.getElementById('ui') as HTMLElement);
  flow.init(g, { jump: devScreenParam() });

  startLoop({
    update: (dtMs) => {
      flow.step();
      // what moves on the pause too (things of the interface, the camera's way to them) steps here
      if (flow.paused || s.gpuLost) return;
      const dt = dtMs / 1000;
      const still = frozen();
      g.update(dt);
      if (!still) s.step(dtMs);
      s.particles.update(dt);
      shake.maxOffset = TUNING.feel.shakeOffset;
      shake.update(dt);
      if (!still) input.endFrame(); // a press made during a hit-stop acts right after it
    },
    // every frame, also on the pause and while a test holds the clock: draw what the interface shows here
    render: () => s.render(),
  });
  flow.ready();
}

boot().catch((err: unknown) => {
  console.error(err);
  fail('The game failed to start', err instanceof Error ? err.message : String(err));
});

// What a dev build's checks see and do (core/kit.ts). Put the game's own beside the shared part: a setup scenario per
// stage, boss and ending, and the action that gets there.
definePlaytest({
  ...soundHook,
  state: () => ({ ...sharedState(), problem, gpuLost: stage?.gpuLost ?? false, ...game?.snapshot() }),
  actions: {
    ...sharedActions,
    win: { label: 'Win now', group: 'Test', apply: () => game?.finish(true) },
    lose: { label: 'Lose now', group: 'Test', apply: () => game?.finish(false) },
  },
  scenarios: { play: () => flow.start() },
});
