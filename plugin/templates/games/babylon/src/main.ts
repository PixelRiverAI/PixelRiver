// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Entry point: input, audio, responsive view, the DOM UI and the screen flow, then the async boot:
// WebGPU check → Babylon.js Lite engine + Havok → title. The game owns ONE loop: a fixed-step
// accumulator (PHYSICS.stepMs per step: game logic, then the physics step) and render on demand
// (a frame only after a step, a resize or while the camera shakes; paused = no steps, no frames).
// The whole boot is guarded: a failure shows a message panel, never a blank page. A GPU device loss
// pauses the run until Lite recovers the device (or shows a panel if it cannot).
// Pause, Settings, Game over and Victory are DOM overlays driven by core/flow.ts.

import { GAME, PHYSICS } from './core/constants';
import { initAudio, musicState, play as playSound, sfxPlayed, SOUNDS } from './core/audio';
import { input } from './core/input';
import { initView, onViewChange } from './core/scale';
import { flow } from './core/flow';
import { frozen } from './core/juice';
import { store } from './core/save';
import { devScreenParam, installTestHook } from './core/testhook';
import { createUI } from './ui/ui';
import { World, type DeviceEvents } from './game/world';
import { Play } from './game/play';
import { TitleBackdrop } from './game/title';
import { DEVICE_LOST, NEEDS_WEBGPU, START_FAILED, showWebGPUMessage, webgpuProblem, WebGPUStartError } from './game/webgpu';

const STEP_MS = PHYSICS.stepMs;
const STEP_S = STEP_MS / 1000;

const parent = document.getElementById('game') as HTMLElement;
input.init(parent);
initAudio();
initView();
// Dev-only ?sounds=all: every declared sound (SOUNDS) once on the first key or tap, as the kit starters'
// play-every-sound playtest action does (this starter has no kit). initAudio's unlock listener runs first. Run a
// no-kit playtest script against the dev server (--prod --url <dev URL> --audio-coverage):
// {"goto": {"query": {"sounds": "all"}}}, {"keys": ["Space"]}, then a wait. Vite drops the block from builds.
if (import.meta.env.DEV) {
  if (new URLSearchParams(window.location.search).get('sounds') === 'all') {
    const once = (): void => {
      for (const type of ['keydown', 'pointerdown'] as const) window.removeEventListener(type, once, true);
      SOUNDS.forEach((name) => playSound(name));
    };
    for (const type of ['keydown', 'pointerdown'] as const) window.addEventListener(type, once, true);
  }
}

const ui = createUI({
  tagline: GAME.tagline,
  controls: [
    { label: 'Roll', keys: 'WASD / Arrows / hold mouse', pad: 'Left stick', touch: 'Drag the left side' },
    { label: 'Jump', keys: 'Space', pad: 'Ⓐ', touch: 'Jump button' },
    { label: 'Pause', keys: 'Esc / P', pad: 'Start', touch: 'Pause button' },
  ],
  touch: { layout: 'stick', buttons: [{ action: 'action', label: 'Jump' }] },
});

let world: World | null = null;
let play: Play | null = null;
let title: TitleBackdrop | null = null;
let mode: 'title' | 'play' = 'title';
let paused = false;
let bootError: string | null = null;
/** Fixed-step accumulator (ms) and the previous rAF timestamp. */
let acc = 0;
let last = 0;

flow.init(
  {
    title: () => {
      mode = 'title';
      play?.clear();
      title?.show();
    },
    start: () => {
      title?.hide();
      mode = 'play';
      paused = false;
      play?.reset();
    },
    setPaused: (p) => {
      paused = p;
    },
    snapshot: () => (mode === 'play' && play ? play.snapshot() : { score: 0 }),
    // the run has ended and its end beat plays before the end card: pause waits for the card
    runOver: () => mode === 'play' && play !== null && play.over,
  },
  ui,
  { jump: devScreenParam() },
);

installTestHook(() => ({
  scene: flow.screen,
  paused: flow.paused,
  // the menu's screen and highlighted row ({ screen, selected }: ui/menu.ts)
  menu: ui.menu(),
  ...(mode === 'play' && play ? play.snapshot() : { score: 0 }),
  // Fixed steps and rendered frames since load: both stop while paused (render on demand).
  steps: world?.stats.steps ?? 0,
  renders: world?.stats.renders ?? 0,
  gpuLost: world?.gpuLost ?? false,
  objective: world?.objective ?? 'none',
  bootError,
  // the saved settings (volumes, mute, reduced shake), as in the kit starters' state
  settings: { ...store.data.settings },
  sfxPlayed: { ...sfxPlayed },
  music: musicState(),
}));

/** GPU device loss: pause the run (no blind scoring); Lite rebuilds the scene, then the player resumes. */
const device: DeviceEvents = {
  lost: () => flow.pause(),
  recovered: () => undefined,
  failed: (detail) => fail(DEVICE_LOST, detail),
};

function fail(heading: string, detail: string): void {
  bootError = detail;
  showWebGPUMessage(heading, detail);
}

void boot();

/** Everything that can fail on the way to the title screen is inside one try: never a blank page. */
async function boot(): Promise<void> {
  try {
    const problem = await webgpuProblem();
    if (problem) {
      fail(NEEDS_WEBGPU, problem);
      return;
    }
    world = await World.create(parent, device);
    // Every mesh (including pooled ones) exists before registerScene.
    play = new Play(world);
    title = new TitleBackdrop(world);
    await world.register();
    const w = world;
    w.resize();
    onViewChange(() => w.resize());
    flow.ready();
    last = performance.now();
    requestAnimationFrame(frame);
  } catch (err) {
    console.error(err);
    const detail = err instanceof Error ? err.message : String(err);
    fail(err instanceof WebGPUStartError ? NEEDS_WEBGPU : START_FAILED, detail);
  }
}

// --- the loop: fixed steps + render on demand -------------------------------------------------

function frame(now: number): void {
  const w = world as World;
  const real = Math.min(Math.max(0, now - last), PHYSICS.maxFrameMs);
  last = now;
  let steps = 0;
  // Pause, hit-stop and a lost GPU device freeze the simulation (time is dropped, not banked).
  if ((mode === 'play' && paused) || frozen() || w.gpuLost) {
    acc = 0;
  } else {
    acc += real;
    while (acc >= STEP_MS) {
      acc -= STEP_MS;
      if (mode === 'title') title?.tick(STEP_S);
      else play?.tick(STEP_S);
      steps += 1;
    }
  }
  if (steps > 0 || w.needsRender(paused)) w.render(paused ? 0 : real / 1000);
  requestAnimationFrame(frame);
}
