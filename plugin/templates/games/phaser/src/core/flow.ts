// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Screen flow: Boot -> Title -> Play <-> Pause, Settings (from Title or Pause), Credits (from Title), GameOver / Victory
// -> Restart or Title. One place owns the current screen, the keys that move between screens
// (Esc and P pause/resume, Enter/Space confirm, R restart, M mute, gamepad Start/A/B), music per
// screen, the best score and the settings. The game only implements GameAdapter and calls
// flow.gameOver() / flow.victory() / flow.hud(). One press does one action: flow marks each press
// it acts on as handled, and every screen change goes through input.setScreen() (core/input.ts).
// M mutes on every screen but boot and says so with ui.notice(), which no menu hides; the settings switch follows.
// Game over and victory open with input.grace(): a press mashed as the card appears never skips it, and a pad
// confirm, back or restart counts there only from a deliberate press (Press.rested), so a button mashed in play never
// restarts the run or quits. Between a run's end and its end card nothing pauses (GameAdapter.runOver), so the card
// and the best score always arrive. With VIEW.orientation locked, a phone held the other way pauses play behind the
// rotate card until it is turned back (core/scale.ts watchOrientation()).
// Menus act on the highlighted row, never on browser focus: ui.ts keeps it per screen (ui/menu.ts), so a confirm
// (Enter, Space, pad A) after a blur activates the row the player sees, and up/down/left/right move it or step its
// slider (on Credits up/down scroll its rows). A held pad direction repeats here (Press.repeat, core/input.ts); a held
// A never does.
// Playtest events (dev builds): 'screen' {screen} on every change, 'run_start', 'game_over' and
// 'victory' {score}; scenarios and watch() wait for them.

import { input, type Action, type Press } from './input';
import { music, play, setVolumes } from './audio';
import { shake } from './juice';
import { store, type Settings } from './save';
import { ALLOW_MUTE, HUD_FIELDS } from './constants';
import { watchOrientation } from './scale';
import { emit } from '../playtest/index.js';
import type { HudState, Stat, UI } from '../ui/ui';

export type Screen = 'boot' | 'title' | 'play' | 'pause' | 'settings' | 'credits' | 'gameover' | 'victory';

export interface GameAdapter {
  /** Show the title backdrop (attract mode); no run is active. */
  title(): void;
  /** Reset the run and start playing (also used by Restart). */
  start(): void;
  /** Freeze or resume the simulation; keep rendering. */
  setPaused(paused: boolean): void;
  /** JSON-serializable run state (score, lives, player, entities...) for the dev test hook. */
  snapshot(): Record<string, unknown>;
  /**
   * True once the run has ended (the last hit, the last pickup, the clock at zero) and its end card is on the way: the
   * game plays its end beat first (TUNING.feel.endDelayMs) and only then calls flow.gameOver() or flow.victory(). Pause
   * waits for the card then, because a pause would hold the result back, and a Restart or Quit from it would drop the
   * result and the best score with it.
   */
  runOver(): boolean;
}

export interface RunResult {
  /** Compared with the saved best (omit for games without a score). */
  score?: number;
  /** Rows for the end screen (a "Best" row is added when HUD_FIELDS.best is set). */
  stats: Stat[];
}

const MENU_SCREENS: readonly Screen[] = ['title', 'pause', 'settings', 'credits', 'gameover', 'victory'];

/**
 * Whether the player is still on this tab: the game's page has the focus, or the page around a framed game has it (a
 * frame of another origin cannot be asked: no).
 */
function tabHasFocus(): boolean {
  if (document.hasFocus()) return true;
  try {
    const top = window.top;
    return top !== null && top !== window && top.document.hasFocus();
  } catch {
    return false;
  }
}

class Flow {
  screen: Screen = 'boot';
  private settingsReturn: Screen = 'title';
  private game: GameAdapter | null = null;
  private ui: UI | null = null;
  private jump: string | null = null;
  /** A locked VIEW.orientation is wrong for this phone: the rotate card shows and play waits. */
  private wrongWay = false;
  /** Play was paused by the rotation (it resumes when the phone is turned back). */
  private rotatePaused = false;

  init(game: GameAdapter, ui: UI, opts: { jump?: string | null } = {}): void {
    this.game = game;
    this.ui = ui;
    this.jump = opts.jump ?? null;
    ui.on('play', () => this.start());
    ui.on('resume', () => this.resume());
    ui.on('pause', () => this.pause());
    ui.on('settings', () => this.openSettings());
    ui.on('credits', () => this.openCredits());
    ui.on('back', () => this.back());
    ui.on('restart', () => this.restart());
    ui.on('title', () => this.toTitle());
    ui.onSettings((s) => this.applySettings(s, true));
    input.onPress((p) => this.onPress(p));
    // The player away pauses a run. It goes through input.away(), an input like a key: an input recording keeps it, so
    // a replay pauses where the player's run did.
    input.onAway(() => {
      if (this.screen === 'play') this.pause();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.screen === 'play') input.away();
    });
    // Focus in another window pauses too, while the tab stays visible: the run clock never counts while the player is
    // away (input.ts releases the held keys on the same blur). A click on the page around a framed game is not away:
    // the Play window's Note and Pause tools take the focus from the game's frame, and pausing there would put the
    // game's Pause screen in the note's picture and leave it up after the note. Checked once the focus has landed.
    window.addEventListener('blur', (e) => {
      if (e.target !== window || this.screen !== 'play') return;
      window.setTimeout(() => {
        if (this.screen === 'play' && !tabHasFocus()) input.away();
      }, 0);
    });
    this.applySettings(store.data.settings, false);
    ui.setSettings(store.data.settings);
    ui.setBest(HUD_FIELDS.best ? store.data.best : 0, HUD_FIELDS.best ?? '');
    this.set('boot');
    watchOrientation((wrong) => this.setWrongWay(wrong));
  }

  /** The game finished booting (textures built, scene ready): show the title. */
  ready(): void {
    if (this.screen !== 'boot') return;
    this.toTitle();
    if (this.jump) this.devJump(this.jump);
  }

  /** True while the run is frozen behind Pause (or Settings opened from Pause). */
  get paused(): boolean {
    return this.screen === 'pause' || (this.screen === 'settings' && this.settingsReturn === 'pause');
  }

  start(): void {
    if (this.screen === 'title') this.beginRun();
  }

  /** A fresh run: from pause or an end card (the player), or from play (a test action, or a game's own restart key). */
  restart(): void {
    if (this.screen === 'play' || this.screen === 'gameover' || this.screen === 'victory' || this.screen === 'pause') this.beginRun();
  }

  pause(): void {
    // A run that has ended waits for its end card (GameAdapter.runOver): Esc, the Pause button, a blur or a hidden tab
    // in that moment would hold the result back.
    if (this.screen !== 'play' || this.game?.runOver()) return;
    this.game?.setPaused(true);
    music.duck(true);
    play('pause');
    this.set('pause');
  }

  resume(): void {
    if (this.screen !== 'pause' || this.wrongWay) return;
    this.game?.setPaused(false);
    music.duck(false);
    this.set('play');
  }

  openSettings(): void {
    if (this.screen !== 'title' && this.screen !== 'pause') return;
    this.settingsReturn = this.screen;
    this.set('settings');
  }

  closeSettings(): void {
    if (this.screen === 'settings') this.set(this.settingsReturn);
  }

  /** The credits list, from the title: the people who made the game, and the tools credit last. */
  openCredits(): void {
    if (this.screen === 'title') this.set('credits');
  }

  closeCredits(): void {
    if (this.screen === 'credits') this.set('title');
  }

  /** The Back button of Settings and Credits. */
  back(): void {
    this.closeSettings();
    this.closeCredits();
  }

  toTitle(): void {
    this.game?.setPaused(false);
    music.duck(false);
    music.play('title');
    this.game?.title();
    this.ui?.setBest(HUD_FIELDS.best ? store.data.best : 0, HUD_FIELDS.best ?? '');
    this.set('title');
  }

  /** Called by the game when the player loses. */
  gameOver(result: RunResult): void {
    this.end('gameover', result);
  }

  /** Called by the game when the player wins. */
  victory(result: RunResult): void {
    this.end('victory', result);
  }

  /** Push run numbers to the HUD. */
  hud(state: HudState): void {
    this.ui?.hud(state);
  }

  /** Short centered message (onboarding hints, "Last life!", wave banners). */
  banner(text: string, ms = 1400): void {
    this.ui?.banner(text, ms);
  }

  /** Full-screen color flash (hits, pickups); softened by the reduced-shake setting. */
  flash(color: string, ms = 140): void {
    this.ui?.flash(color, ms, store.data.settings.reducedShake ? 0.35 : 1);
  }

  private beginRun(): void {
    // Behind the rotate card nothing starts: the player turns the phone first.
    if (this.wrongWay) return;
    this.game?.setPaused(false);
    music.duck(false);
    music.play('play');
    input.endFrame();
    shake.reset();
    this.set('play');
    this.game?.start();
    emit('run_start');
  }

  private end(screen: 'gameover' | 'victory', result: RunResult): void {
    if (this.screen !== 'play' && this.screen !== 'pause') return;
    const score = result.score ?? 0;
    const newBest = score > store.data.best;
    if (newBest) {
      store.data.best = score;
      store.persist();
    }
    music.stop();
    play(screen === 'victory' ? 'victory' : 'gameover');
    const best = HUD_FIELDS.best && result.score !== undefined ? [{ label: HUD_FIELDS.best, value: store.data.best }] : [];
    this.ui?.setResult(screen, [...result.stats, ...best], newBest && best.length > 0);
    // The card opens during play: presses for CARD_GRACE_MS of game time are dropped and their key-ups swallowed.
    input.grace();
    this.set(screen);
    emit(screen === 'victory' ? 'victory' : 'game_over', { score });
  }

  private set(screen: Screen): void {
    this.screen = screen;
    input.setScreen(screen);
    this.ui?.show(screen);
    emit('screen', { screen });
  }

  /** The phone turned the wrong way for a locked orientation (or back): show the rotate card, pause or resume play. */
  private setWrongWay(wrong: boolean): void {
    this.wrongWay = wrong;
    this.ui?.showRotate(wrong);
    if (wrong && this.screen === 'play') {
      this.pause();
      this.rotatePaused = true;
    } else if (!wrong && this.rotatePaused) {
      this.rotatePaused = false;
      this.resume();
    }
  }

  /**
   * Mute or unmute as the M key and the Settings switch do: saved, the switch and a notice. The playtest window's Mute
   * calls it too (the sound hook in main.ts), so the window and the game share one mute.
   */
  setMuted(on: boolean): void {
    if (!ALLOW_MUTE || store.data.settings.muted === on) return;
    const s = { ...store.data.settings, muted: on };
    this.applySettings(s, true);
    this.ui?.setSettings(s);
    this.ui?.notice(s.muted ? 'Sound off' : 'Sound on');
  }

  /** The settings a replay of an input recording starts with (core/input.ts recordingAdapter): applied, not saved. */
  useSettings(s: Settings): void {
    this.applySettings(s, false);
    this.ui?.setSettings(s);
  }

  private applySettings(s: Settings, persist: boolean): void {
    store.data.settings = { ...s };
    setVolumes(s);
    shake.scale = s.reducedShake ? 0.25 : 1;
    if (persist) store.persist();
  }

  private onPress(p: Press): void {
    if (p.handled) return;
    const has = (a: Action): boolean => p.actions.includes(a);
    if (ALLOW_MUTE && has('mute') && this.screen !== 'boot') {
      this.setMuted(!store.data.settings.muted);
      p.handled = true;
      return;
    }
    const screen = this.screen;
    if (screen === 'play') {
      if (has('pause')) {
        this.pause();
        p.handled = true;
      }
      return;
    }
    if (!MENU_SCREENS.includes(screen)) return;
    // A keyboard confirm on a focused button is activated by the browser: that click is this press's action.
    if (has('confirm') && p.onControl) {
      p.handled = true;
      return;
    }
    const confirm = has('confirm');
    // End cards: a pad confirm, back or restart counts only from a deliberate press. A button mashed from play into
    // the card (A is also the main action, and agents put throws on B) never restarts the run or quits to the title.
    const endCard = screen === 'gameover' || screen === 'victory';
    if (endCard && p.source === 'gamepad' && !p.rested && (confirm || has('back') || has('restart'))) {
      p.handled = true;
      return;
    }
    // Any other confirm (pad A, or a key while no button has focus) activates the highlighted row, even after a blur.
    if (confirm) {
      this.ui?.activate();
      p.handled = true;
      return;
    }
    // A repeat only ever navigates.
    if (this.navigate(p) || p.repeat) {
      p.handled = true;
      return;
    }
    let acted = true;
    switch (screen) {
      case 'pause':
        // Esc, P, gamepad Start and gamepad B / Backspace resume (a confirm activates the highlighted row: Resume first).
        if (has('pause') || has('back')) this.resume();
        else if (has('restart')) this.restart();
        else acted = false;
        break;
      case 'settings':
        if (has('back') || has('pause')) this.closeSettings();
        else acted = false;
        break;
      case 'credits':
        if (has('back') || has('pause')) this.closeCredits();
        else acted = false;
        break;
      case 'gameover':
      case 'victory':
        if (has('restart')) this.restart();
        else if (has('back')) this.toTitle();
        else acted = false;
        break;
      default:
        acted = false;
        break;
    }
    if (acted) p.handled = true;
  }

  /**
   * Arrow keys / d-pad move the highlighted row; left/right step a highlighted slider (the browser does it for a key on
   * the focused slider; a pad press, or a key after the focus was lost, carries no such default, so ui.stepSlider()
   * steps it). On Credits, whose one row is Back, up and down scroll its rows instead.
   */
  private navigate(p: Press): boolean {
    const onSlider = p.onSlider;
    const dir = p.actions.includes('up') ? -1 : p.actions.includes('down') ? 1 : 0;
    const side = p.actions.includes('left') ? -1 : p.actions.includes('right') ? 1 : 0;
    if (dir) {
      p.event?.preventDefault();
      if (this.screen === 'credits') this.ui?.scrollCredits(dir);
      else this.ui?.moveFocus(dir);
      return true;
    }
    if (side && !onSlider && p.source !== 'touch' && this.ui?.stepSlider(side as 1 | -1)) return true;
    if (side && !onSlider && p.source !== 'touch') {
      this.ui?.moveFocus(side as 1 | -1);
      return true;
    }
    return false;
  }

  /** Dev-only deep links (see core/testhook.ts). */
  private devJump(target: string): void {
    const sample: RunResult = { score: 120, stats: [{ label: 'Score', value: 120 }] };
    if (target === 'settings') return this.openSettings();
    if (target === 'credits') return this.openCredits();
    if (!['play', 'pause', 'gameover', 'victory'].includes(target)) return;
    this.start();
    if (target === 'pause') this.pause();
    if (target === 'gameover') this.gameOver(sample);
    if (target === 'victory') this.victory(sample);
  }
}

export const flow = new Flow();
