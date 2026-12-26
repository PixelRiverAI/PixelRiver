// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Which screen is on, and the run behind it: boot, title, play, pause, gameover, victory, and any screen the game opens
// over the title, the run or the pause (settings, credits, a map: flow.open('map')), with back() to where it came from.
// It owns the keys that move between screens (Esc and P pause, confirm, back, R restarts, M mutes, the pad's Start, A
// and B), the music per screen, the best score and the settings. What a screen looks like and holds is the game's
// (ui/menu.ts binds it). The rules it keeps:
// - One press does one thing: flow marks each press it acts on as handled (core/input.ts).
// - Away pauses: a hidden tab or a lost focus pauses the run.
// - From a run's end to its end screen (Game.over()) nothing pauses, so the result and the best score always arrive;
//   the end screen then ignores mashed presses (input.grace()), and a pad press there must be a deliberate one.
// - A phone held the wrong way for a locked VIEW.orientation pauses the run behind the game's [data-rotate] element (a
//   plain line stands in for one: core/fatal.ts), and nothing starts or goes on until it is turned.
// Playtest events: 'screen' { screen }, 'run_start', 'game_over' and 'victory' { score }.

import { menu } from '../ui/menu';
import { cue, music, setVolumes } from './audio';
import { ALLOW_MUTE } from './constants';
import { input, type Action, type Press } from './input';
import { shake } from './juice';
import { emit } from './kit';
import { store, type Settings } from './save';
import { watchOrientation } from './scale';

export type Screen = 'boot' | 'title' | 'play' | 'pause' | 'gameover' | 'victory' | (string & {});

/** What the run needs of the game. */
export interface Game {
  /** Behind the title: show whatever stands there; no run is on. */
  title(): void;
  /** A fresh run (also a restart). */
  start(): void;
  /** True from the run's end (the last hit, the clock at zero) until its end screen: the game's own end beat. */
  over(): boolean;
}

export interface Result {
  won: boolean;
  /** Left out by a game without a score. */
  score?: number;
  best: number;
  /** This run beat the best score. */
  newBest: boolean;
}

/** Whether the player is still on this tab: the page has the focus, or the page around a framed game has it. */
function tabHasFocus(): boolean {
  if (document.hasFocus()) return true;
  try {
    const top = window.top;
    return top !== null && top !== window && top.document.hasFocus();
  } catch {
    return false; // a frame of another origin cannot be asked
  }
}

class Flow {
  screen: Screen = 'boot';
  /** The last run's result, for the end screens. */
  result: Result | null = null;
  /** The screens under an opened one, the oldest first. */
  private under: Screen[] = [];
  private game: Game | null = null;
  private jump: string | null = null;
  private handlers = new Map<string, () => void>();
  private wrongWay = false;
  /** The turned phone paused this run: turning it back resumes it. */
  private rotatePaused = false;

  init(game: Game, opts: { jump?: string | null } = {}): void {
    this.game = game;
    this.jump = opts.jump ?? null;
    menu.init((action) => this.do(action));
    for (const key of ['master', 'music', 'sfx'] as const) {
      menu.value(key, { min: 0, max: 1, step: 0.05, text: (v) => `${Math.round(Number(v) * 100)}%`, get: () => store.data.settings[key], set: (v) => this.keep({ [key]: Number(v) }) });
    }
    if (ALLOW_MUTE) menu.value('muted', { get: () => store.data.settings.muted, set: (v) => this.keep({ muted: v === true }) });
    menu.value('reducedMotion', { get: () => store.data.settings.reducedMotion, set: (v) => this.keep({ reducedMotion: v === true }) });
    input.onPress((p) => this.onPress(p));
    // an input like a key: a recording keeps it, so a replay pauses where the player's run did
    input.onAway(() => this.pause());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.screen === 'play') input.away();
    });
    // Checked once the focus has landed: a click on the page around a framed game (the playtest window's tools) is not away.
    window.addEventListener('blur', (e) => {
      if (e.target !== window || this.screen !== 'play') return;
      window.setTimeout(() => {
        if (this.screen === 'play' && !tabHasFocus()) input.away();
      }, 0);
    });
    this.apply(store.data.settings);
    this.set('boot');
    watchOrientation((wrong) => this.setWrongWay(wrong));
  }

  /** The game is loaded and warm: show the title. */
  ready(): void {
    if (this.screen !== 'boot') return;
    this.toTitle();
    if (this.jump) this.devJump(this.jump);
  }

  /** Once per game step, paused or not (main.ts): held directions repeat, held presses count, on game time. */
  step(): void {
    input.step();
    menu.step();
  }

  /** The run stands still: paused, or behind a screen opened over it. The title and the end screens keep moving. */
  get paused(): boolean {
    const base = this.under[0] ?? this.screen;
    return base === 'pause' || (base === 'play' && this.screen !== 'play');
  }

  /**
   * What an element with data-action does: play, resume, pause, restart, title, back, reset-controls, the name of a
   * screen to open, or whatever the game gave flow.on().
   */
  on(action: string, fn: () => void): void {
    this.handlers.set(action, fn);
  }

  do(action: string): void {
    const own = this.handlers.get(action);
    if (own) own();
    else if (action === 'play') this.start();
    else if (action === 'resume') this.resume();
    else if (action === 'pause') this.pause();
    else if (action === 'restart') this.restart();
    else if (action === 'title') this.toTitle();
    else if (action === 'back') this.back();
    else if (action === 'reset-controls') input.resetBindings();
    else if (menu.has(action)) this.open(action);
    else throw new Error(`nothing answers data-action="${action}": give flow.on('${action}', …), or a data-screen="${action}" to open`);
  }

  start(): void {
    if (this.screen === 'title') this.beginRun();
  }

  /** A fresh run: from pause or an end screen (the player), or from play (a test, or a game's own restart). */
  restart(): void {
    if (['play', 'pause', 'gameover', 'victory'].includes(this.screen)) this.beginRun();
  }

  pause(): void {
    if (this.screen !== 'play' || this.game?.over()) return;
    cue('pause');
    this.set('pause');
  }

  resume(): void {
    if (this.screen === 'pause' && !this.wrongWay) this.set('play');
  }

  /** Open a screen over the one that is on (over play it holds the run); back() returns. */
  open(screen: string): void {
    if (this.screen === 'boot' || this.screen === screen || (this.screen === 'play' && this.game?.over())) return;
    this.under.push(this.screen);
    this.set(screen);
  }

  back(): void {
    const to = this.under.pop();
    if (to === undefined) return;
    // a card that closes by itself never lets the run go on unseen
    this.rotatePaused ||= to === 'play' && this.wrongWay;
    this.set(to === 'play' && this.wrongWay ? 'pause' : to, true);
  }

  toTitle(): void {
    this.under = [];
    music.play('title');
    this.game?.title();
    this.set('title');
  }

  /** The game calls this when the player loses, after its end beat. */
  gameOver(result: { score?: number } = {}): void {
    this.end(false, result.score);
  }

  /** The game calls this when the player wins, after its end beat. */
  victory(result: { score?: number } = {}): void {
    this.end(true, result.score);
  }

  /** Mute or unmute as the M key does; the playtest window's Mute calls it too. */
  setMuted(on: boolean): void {
    if (ALLOW_MUTE && store.data.settings.muted !== on) menu.set('muted', on);
  }

  /** The settings a replay starts with: applied, never saved. */
  useSettings(s: Settings): void {
    this.apply(s);
    menu.refresh();
  }

  private beginRun(): void {
    // nothing starts behind the rotate element: the phone is turned first
    if (this.wrongWay) return;
    this.under = [];
    music.play('play');
    input.endFrame();
    shake.reset();
    this.set('play');
    this.game?.start();
    emit('run_start');
  }

  private end(won: boolean, score?: number): void {
    if (this.screen !== 'play' && !this.paused) return;
    const newBest = score !== undefined && score > store.data.best;
    if (newBest) {
      store.data.best = score;
      store.persist();
    }
    this.result = { won, score, best: store.data.best, newBest };
    this.under = [];
    music.stop();
    cue(won ? 'victory' : 'gameover');
    input.grace();
    this.set(won ? 'victory' : 'gameover');
    emit(won ? 'victory' : 'game_over', { score: score ?? 0 });
  }

  private set(screen: Screen, returning = false): void {
    this.screen = screen;
    input.setScreen(screen);
    music.duck(this.paused);
    menu.show(screen, returning);
    emit('screen', { screen });
  }

  private setWrongWay(wrong: boolean): void {
    this.wrongWay = wrong;
    menu.showRotate(wrong);
    if (wrong && this.screen === 'play') {
      this.pause();
      this.rotatePaused = true;
    } else if (!wrong && this.rotatePaused) {
      this.rotatePaused = false;
      this.resume();
    }
  }

  private keep(change: Partial<Settings>): void {
    this.apply({ ...store.data.settings, ...change });
    store.persist();
  }

  private apply(s: Settings): void {
    store.data.settings = { ...s };
    setVolumes(s);
    shake.scale = s.reducedMotion ? 0.25 : 1;
    document.documentElement.toggleAttribute('data-reduced-motion', s.reducedMotion);
  }

  private onPress(p: Press): void {
    if (p.handled) return;
    // a control that is no part of the game's screens has the browser's focus, and the browser acts on this key itself
    if (p.onControl) {
      p.handled = true;
      return;
    }
    const has = (a: Action): boolean => p.actions.includes(a);
    if (has('mute') && this.screen !== 'boot') {
      this.setMuted(!store.data.settings.muted);
      p.handled = true;
      return;
    }
    if (this.screen === 'boot') return;
    if (this.screen === 'play') {
      if (!has('pause')) return;
      this.pause();
      p.handled = true;
      return;
    }
    const end = this.screen === 'gameover' || this.screen === 'victory';
    const dir = (['up', 'down', 'left', 'right'] as const).find(has);
    const leave = has('back') || has('pause');
    let acted = true;
    // A pad button mashed from play into the end screen never restarts or leaves.
    if (end && p.source === 'gamepad' && !p.rested && (has('confirm') || leave || has('restart'))) acted = true;
    else if (has('confirm')) acted = p.repeat || menu.press();
    else if (dir) {
      p.event?.preventDefault();
      acted = p.source !== 'touch' && menu.go(dir);
    } else if (p.repeat) acted = true;
    else if (this.under.length && leave) this.back();
    else if (this.screen === 'pause' && leave) this.resume();
    // what has to be held on the screen has to be held on its own key too
    else if ((this.screen === 'pause' || end) && has('restart')) {
      if (!menu.hold('restart', 'restart')) this.restart();
    } else if (end && has('back')) {
      if (!menu.hold('title', 'back')) this.toTitle();
    } else acted = false;
    // what the menu did not use goes on to the game's own handlers (a map screen that pans, a jigsaw)
    if (acted) p.handled = true;
  }

  /** Dev-only deep links (core/testhook.ts). */
  private devJump(target: string): void {
    if (menu.has(target) && !['title', 'play', 'pause', 'gameover', 'victory'].includes(target)) return this.open(target);
    if (!['play', 'pause', 'gameover', 'victory'].includes(target)) return;
    this.start();
    if (target === 'pause') this.pause();
    if (target === 'gameover') this.gameOver({ score: 120 });
    if (target === 'victory') this.victory({ score: 120 });
  }
}

export const flow = new Flow();
