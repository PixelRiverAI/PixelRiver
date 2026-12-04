// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Entry point: input, audio, responsive view, the Three.js world, the DOM UI and the screen flow.
// One fixed-step loop (the playtest kit's startLoop): update() advances the title backdrop or the
// play loop 1/60 s at a time, render() draws the world once per animation frame. Pause, Settings,
// Game over and Victory are DOM overlays driven by core/flow.ts. definePlaytest() below is the
// dev-only test surface (window.__playtest) for scenarios and playtest scripts.
// Boot links every shader program before the title (warmUp: the boot screen's loader shows meanwhile), so neither the
// title, Play nor the first explosion freezes on a shader compile; game.gl in the playtest state proves it.

import { ALLOW_MUTE, GAME, TUNING } from './core/constants';
import { initAudio, musicState, play as playSound, sfxPlayed, SOUNDS } from './core/audio';
import { input } from './core/input';
import { initView, onViewChange } from './core/scale';
import { flow } from './core/flow';
import { SETTINGS_SCHEMA, store, type Settings } from './core/save';
import { devScreenParam } from './core/testhook';
import { shake } from './core/juice';
import { createUI } from './ui/ui';
import { World } from './game/world';
import { Play } from './game/play';
import { TitleBackdrop } from './game/title';
import { NEEDS_WEBGL, START_FAILED, showStartMessage, webglProblem } from './game/webgl';
import { definePlaytest, setReady, startLoop } from './playtest/index.js';
import { relinkWatch, warmUp, type WarmUpReport } from './playtest/three-warmup.js';
import { createHolds } from './playtest/three-hold.js';

// the kit waits for the warm-up (scenarios start on the title, after it)
setReady(false);
const parent = document.getElementById('game') as HTMLElement;
input.init(parent);
initAudio();
const view = initView();

// No WebGL 2 context (turned off, a blocklisted GPU): a message instead of a blank page, and nothing else starts.
const noWebGL = webglProblem();
if (noWebGL) {
  showStartMessage(NEEDS_WEBGL, noWebGL);
  throw new Error(noWebGL);
}
let world: World;
try {
  world = new World(parent);
} catch (err) {
  // Any other error while the world is built is reported as itself, never as missing WebGL.
  showStartMessage(START_FAILED, err instanceof Error ? err.message : String(err));
  throw err;
}
world.resize(view);
// every shader program linked after the boot warm-up, by identity (game.gl)
const gl = relinkWatch(world.renderer);
const play = new Play(world);
const title = new TitleBackdrop(world);
onViewChange((v) => {
  world.resize(v);
  play.onResize();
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

let mode: 'title' | 'play' = 'title';
let paused = false;

flow.init(
  {
    title: () => {
      mode = 'title';
      play.clear();
      title.show();
    },
    start: () => {
      title.hide();
      mode = 'play';
      paused = false;
      play.reset();
    },
    setPaused: (p) => {
      paused = p;
    },
    snapshot: () => (mode === 'play' ? play.snapshot() : { score: 0 }),
    // the run has ended and its end beat plays before the end card: pause waits for the card
    runOver: () => mode === 'play' && play.over,
  },
  ui,
  { jump: devScreenParam() },
);

startLoop({
  update: (dtMs) => {
    // the pad once per game step (menus too, paused or not): a held direction repeats on game time
    input.stepPad();
    if (paused) return;
    const dt = dtMs / 1000;
    if (mode === 'title') {
      title.update(dt);
      world.particles.update(dt);
    } else {
      play.update(dt);
    }
    // read live: the playtest window's Tune tab may change the knob at any moment
    shake.maxOffset = TUNING.feel.shakeOffset;
    shake.update(dt);
  },
  render: () => {
    world.render();
    gl.sample();
  },
});

// Link every program before play: the scene (hidden title and play objects too) and one of each effect a run shows
// later, from the real camera. A game with an EffectComposer passes { target: composer.readBuffer }. Then the title.
// It starts once the boot loader has painted (two animation frames, or 250 ms in a hidden tab), so the compile freeze
// runs behind the loader. Load every model (GLB characters, props) before this call; after a later load (a level, a
// section) await warmUp again with { watch: gl }. gl names any program linked after it (game.gl.late).
const loaderPainted = () =>
  new Promise<void>((done) => {
    const timer = setTimeout(done, 250);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(timer);
        done();
      }),
    );
  });
let warm: WarmUpReport | null = null;
loaderPainted()
  .then(() => warmUp(world.renderer, world.scene, world.camera, { effects: [...title.effects(), ...play.effects()], watch: gl }))
  .then((r) => {
    warm = r;
  })
  .catch((err: unknown) => console.error('shader warm-up failed:', err))
  .finally(() => {
    flow.ready();
    setReady(true);
  });

// Held objects (three-hold.js): holds.add('<holder>:<held>', { hand, held, frame: handFrame(skinned, hand) }) after
// attachHeld(); game.holds reports each one.
const holds = createHolds();

// Dev-only test surface. Replace the example's actions, objectives and scenarios with the game's:
// one objective per win condition / Asked-for outcome, one scenario per stage, boss and ending.
// An action with a label and a group is also a button in the playtest window (Tweaks, Live): give every test action an
// agent writes for a scenario one, and a legal() where it only makes sense in play. The run's own editor surface (the
// pickups, readouts) is declared in game/play.ts; the tuning knobs are TUNING in core/constants.ts.
definePlaytest({
  state: () => ({
    scene: flow.screen,
    paused: flow.paused,
    // the menu's screen and highlighted row ({ screen, selected }: ui/menu.ts); the pad-menu scenarios read game.menu
    menu: ui.menu(),
    ...(mode === 'play' ? play.snapshot() : { score: 0 }),
    // the saved settings (volumes, mute, reduced shake): scenarios such as volume-slider read game.settings
    settings: { ...store.data.settings },
    sfxPlayed: { ...sfxPlayed },
    music: musicState(),
    // the window and the renderer's canvas in CSS px: boot-resize.json checks that a resize reached the world
    view: { width: innerWidth, height: innerHeight, canvasWidth: world.renderer.domElement.clientWidth, canvasHeight: world.renderer.domElement.clientHeight },
    // shader programs warmed at boot and linked since (by identity: a disposed material never hides a relink):
    // warm-no-relink.json expects play to link none
    gl: { ...gl.state(), warmMs: warm?.ms ?? null, lights: warm?.lights ?? null },
    holds: holds.state(),
  }),
  // the game's own mute (the M key, the Settings switch, the save): the playtest window's Mute and this one follow each
  // other; a kit copy older than the sound hook refuses the key (pixelriver kit add refreshes it)
  ...(ALLOW_MUTE ? { sound: { muted: () => store.data.settings.muted, mute: (on: boolean) => flow.setMuted(on) } } : {}),
  actions: {
    start: { label: 'Start run', group: 'Test', hint: 'From the title: a fresh run', legal: () => flow.screen === 'title', apply: () => flow.start() },
    win: { label: 'Win now', group: 'Test', hint: 'Count every pickup in: the victory card follows', legal: () => flow.screen === 'play' && play.live, apply: () => play.endNow(true) },
    lose: { label: 'Lose now', group: 'Test', hint: 'Lose every life: the game-over card follows', legal: () => flow.screen === 'play' && play.live, apply: () => play.endNow(false) },
    restart: {
      label: 'Restart run',
      group: 'Test',
      hint: 'A fresh run, from play, pause or an end card',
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
    'near-win': () => {
      if (flow.screen !== 'title') throw new Error('near-win starts a run from the title screen');
      flow.start();
      play.nearWin();
    },
  },
  // The input adapter (dev and playtest builds; null in production): the playtest window records a fresh run's input
  // through it, and a replay hands that input back through the same code. The fingerprint is what a replay compares:
  // stable observations only (never wall time, FPS or sound), with a tolerance per number that may drift. A replay
  // gives the game the recorded settings first (validated against SETTINGS_SCHEMA, so the cast below holds).
  input: input.recordingAdapter({
    fingerprint: () => ({ screen: flow.screen, paused: flow.paused, ...(mode === 'play' ? play.snapshot() : {}) }),
    tolerance: { 'player.x': 0.01, 'player.z': 0.01 },
    settings: { schema: SETTINGS_SCHEMA, read: () => ({ ...store.data.settings }), apply: (v) => flow.useSettings({ ...store.data.settings, ...(v as Partial<Settings>) }) },
  }),
});
