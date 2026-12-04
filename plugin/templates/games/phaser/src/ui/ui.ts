// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// DOM overlay for every screen: HUD, title, pause, settings, credits, game over, victory, touch controls,
// banner and flash. Crisp at any resolution, reflows for phone portrait/landscape, themed from
// PALETTE, FONTS and UI_SHAPE and laid out from HUD_FIELDS (core/constants.ts). It never changes
// screens by itself: buttons emit UI actions that core/flow.ts turns into transitions.
// Credits (Title > Credits) lists CREDITS (core/constants.ts), then the tools credit last, under Tools: the badge
// public/pixelriver/ holds (copied unaltered from PixelRiver), dark or light by the colour of the panel it sits on (read
// each time the screen opens), linked to its site. The PixelRiver License asks every public release to show it on the
// credits page (never the title screen): keep it. The game's rows scroll in their own area (up and down, the d-pad
// and the stick scroll them: scrollCredits), so Tools and Back stay in view however long the list grows.
// createUI() writes its markup into its own child of #ui, so anything the game mounted in #ui stays.
// Mount game widgets in the layers it returns: ui.hudRoot (shown in play and pause) and
// ui.overlayRoot (always shown: dialogs, handoff and tutorial cards). Both sit above the touch
// controls and under the menu screens. Buttons, inputs, links, labels, [data-action] and
// .ui-interactive elements anywhere under #ui take taps; everything else lets taps through to the game.
// A banner belongs to play: it hangs under the HUD, sits under the menu screens and is hidden while one is open
// (.has-screen). A notice (ui.notice()) is a short status for any screen: it sits over the menus, so the M key's
// "Sound off" shows on the title, pause, settings and end screens too.
// The score and lives boxes start hidden: only a flow.hud() value shows them (a game with its own HUD never shows a
// stray "0"). While a card's input grace runs (core/input.ts), clicks on the flow's buttons wait too.
// Hints follow the player's device (input.lastSource): .only-keys, .only-pad and .only-touch elements show for keys
// and mouse, a gamepad and touch; the touch controls hide on any key or pad press. Every ControlHint fills all three.
// Banner timers run on game time (core/juice.ts gameTime()), so a capture stepped past a banner never shows it stale.
// formatNumber() is the one number format for the HUD, the end-card stats and the best line: use it for game numbers.
// Menus keep a highlighted row per screen (ui/menu.ts), never trusting browser focus: moveFocus(), activate() and
// stepSlider() act on it after any blur and put the visible focus back on it; a Tab or click moves it too. Every screen
// opens on its primary button (the title's "Press Ⓐ to start" stays true) and shows it highlighted, whatever opened
// the screen (.is-opened: a browser draws no focus ring after a click), until a pointer is pressed. With a pad, the
// highlighted row shows (.is-selected) even while the page has no focus. ui.menu() is the dev state's `menu`.
// Play has no Tab stop: the HUD pause button (tabindex -1) is for pointers and touch, and Esc, P and Start pause. A
// focused button in play would take the Space that also fires the game's action (Space clicks on key-up), so
// core/input.ts ignores Tab during play and takes the focus off a button a pointer clicked there. Give any button the
// game shows during play tabindex -1 too; a dialog that needs the keys focuses its own button.

import './ui.css';
import { ALLOW_MUTE, CREDITS, FONTS, GAME, HUD_FIELDS, PALETTE, UI_SHAPE } from '../core/constants';
import { play } from '../core/audio';
import { usePixelFont } from '../core/pixel-font';
import { input, type InputSource } from '../core/input';
import { gameTime } from '../core/juice';
import { orientationLock } from '../core/scale';
import type { Settings } from '../core/save';
import { MenuSelection, type MenuState } from './menu';
import { createTouchControls, type TouchButton, type TouchLayout } from './touch';

export type ScreenId = 'boot' | 'title' | 'play' | 'pause' | 'settings' | 'credits' | 'gameover' | 'victory';
export type UIAction = 'play' | 'settings' | 'credits' | 'resume' | 'pause' | 'restart' | 'title' | 'back';

export interface Stat {
  label: string;
  value: string | number;
}

export interface HudState {
  /** Shown when HUD_FIELDS.score is set. */
  score?: number;
  /** Hearts, shown when HUD_FIELDS.lives is true. */
  lives?: number;
  maxLives?: number;
  /** Progress toward the win condition (label defaults to HUD_FIELDS.goal). */
  goal?: { label?: string; value: number; max: number };
}

/** One row of the title's control hints: fill keys, pad and touch, so no device is left without instructions. */
export interface ControlHint {
  label: string;
  /** Shown with a keyboard/mouse. */
  keys: string;
  /** Shown after a gamepad press (e.g. 'Ⓐ', 'Left stick', 'Start'). */
  pad: string;
  /** Shown on touch devices. */
  touch: string;
}

export interface UIOptions {
  tagline: string;
  controls: ControlHint[];
  /** The on-screen controls: a stick or d-pad and 1-3 action buttons ({ action, label }, primary first). */
  touch: { layout: TouchLayout; buttons: TouchButton[] };
}

export interface UI {
  /** The overlay element (#ui, class "ui"). createUI keeps what was already in it. */
  readonly host: HTMLElement;
  /** Game HUD widgets: shown in play and pause, above the touch controls, under the menus. */
  readonly hudRoot: HTMLElement;
  /** Game overlays (dialogs, handoff and tutorial cards): always shown, above the HUD, under the menus. */
  readonly overlayRoot: HTMLElement;
  show(screen: ScreenId): void;
  on(action: UIAction, fn: () => void): void;
  onSettings(fn: (s: Settings) => void): void;
  setSettings(s: Settings): void;
  setResult(screen: 'gameover' | 'victory', stats: Stat[], newBest: boolean): void;
  /** Title-screen best line ("<label>: <best>"); hidden when best <= 0 or label is ''. */
  setBest(best: number, label: string): void;
  hud(state: HudState): void;
  banner(text: string, ms?: number): void;
  /** A short status over any screen, menus included (the M key's "Sound off"); it fades by itself on wall time. */
  notice(text: string): void;
  flash(color: string, ms?: number, strength?: number): void;
  /** Move the highlighted row of the current screen (wrapping) and focus it. */
  moveFocus(dir: 1 | -1): void;
  /** Scroll the Credits rows a step (up/down on Credits, whose one row is Back); nothing when they fit. */
  scrollCredits(dir: 1 | -1): void;
  /** Step the highlighted slider (left/right): true when the highlighted row is a slider. */
  stepSlider(dir: 1 | -1): boolean;
  /** Click the highlighted row (pad A, or Enter while no button has focus), focusing it first. */
  activate(): void;
  /** The current screen and its highlighted row's id (data-action or data-setting): the dev state's `menu`. */
  menu(): MenuState;
  /** Show or hide the rotate card (core/flow.ts: a phone held the wrong way for VIEW.orientation). */
  showRotate(on: boolean): void;
  /** Keyboard focus to the page, off every button (and cancel a pending primary-button focus). */
  focusBody(): void;
}

const NUMBER_FORMAT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

/** The one number format for the HUD, the end-card stats and the best line (26401 -> "26,401"). */
export function formatNumber(value: number): string {
  return NUMBER_FORMAT.format(value);
}

/** Game time a banner fades out over before its timer ends. */
const BANNER_FADE_MS = 250;
/** Wall time a notice stays, fades included. */
const NOTICE_MS = 1600;

const HEART =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.6-4.6-9.7-9.3C.9 8.4 3 4.4 6.8 4.4c2.1 0 3.5 1.1 4.2 2.5.7-1.4 2.1-2.5 4.2-2.5 3.8 0 5.9 4 4.5 7.3C19.6 16.4 12 21 12 21z"/></svg>';

/**
 * The tools credit at the end of Credits: its words (the badge's alt), its link and the two badges (paths from the page:
 * Vite serves public/ at the site root and copies it into the build). One literal, so the words, link and files stay
 * side by side in the build.
 */
const TOOLS_CREDIT = {
  text: 'Made with PixelRiver',
  url: 'https://pixelriver.ai',
  badge: { dark: 'pixelriver/made-with-pixelriver-dark@2x.png', light: 'pixelriver/made-with-pixelriver-light@2x.png' },
} as const;

/** sRGB red, green, blue and alpha, each 0-1. */
type Rgba = readonly [number, number, number, number];

/** A colour channel as written in a computed colour, 0-1 ('none' or junk reads 0). */
const channel = (text: string, scale = 1): number => {
  const n = Number(text) / scale;
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
};

/**
 * A CSS colour as sRGB, resolved by the browser on `probe` (any syntax: hex, hsl, oklch, color-mix), or null when
 * `colour` is no colour. The probe's own colour is put back.
 */
function readColour(probe: HTMLElement, colour: string): Rgba | null {
  const before = probe.style.color;
  probe.style.color = '';
  probe.style.color = `color-mix(in srgb, ${colour} 100%, transparent)`;
  const resolved = probe.style.color ? getComputedStyle(probe).color : '';
  probe.style.color = before;
  const srgb = /^color\(srgb (\S+) (\S+) ([^\s/)]+)(?: \/ ([^\s)]+))?\)$/.exec(resolved);
  if (srgb) return [channel(srgb[1]), channel(srgb[2]), channel(srgb[3]), srgb[4] === undefined ? 1 : channel(srgb[4])];
  const rgb = /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/.exec(resolved);
  if (rgb) return [channel(rgb[1], 255), channel(rgb[2], 255), channel(rgb[3], 255), rgb[4] === undefined ? 1 : channel(rgb[4])];
  return null;
}

/**
 * The badge for the colour it sits on (BRAND.md: the dark badge on a dark background, the light one on a light one):
 * the panel's colour (--panel) laid over its backing (the panel's background colour: the page colour unless the game
 * made its panels glass) over the page colour. The light badge when that reads light, else the dark one.
 */
function badgeTone(panel: HTMLElement, probe: HTMLElement): 'dark' | 'light' {
  const style = getComputedStyle(panel);
  let under: [number, number, number] = [1, 1, 1]; // the browser's white under a page with no colour
  for (const colour of [getComputedStyle(document.body).backgroundColor, style.backgroundColor, style.getPropertyValue('--panel')]) {
    const c = readColour(probe, colour);
    if (c) under = [c[0] * c[3] + under[0] * (1 - c[3]), c[1] * c[3] + under[1] * (1 - c[3]), c[2] * c[3] + under[2] * (1 - c[3])];
  }
  const luma = 0.2126 * under[0] + 0.7152 * under[1] + 0.0722 * under[2];
  return luma > 150 / 255 ? 'light' : 'dark';
}

/** The smallest step a press scrolls the Credits rows; a step is otherwise a third of what shows. */
const CREDITS_STEP_PX = 48;
/** Wall time a Credits scroll glides for: a press inside it goes on from where the last one is heading. */
const CREDITS_GLIDE_MS = 400;

const SLIDERS: [keyof Settings, string][] = [
  ['master', 'Master volume'],
  ['music', 'Music'],
  ['sfx', 'Sound effects'],
];
/** Settings switches; the mute switch only while ALLOW_MUTE (core/constants.ts). */
const TOGGLES: ReadonlyArray<readonly [keyof Settings, string]> = [
  ...(ALLOW_MUTE ? [['muted', 'Mute all sound'] as const] : []),
  ['reducedShake', 'Reduced screen shake'],
];

const MARKUP = `
<div class="hud" hidden>
  <div class="hud-block">
    <div class="hud-score" data-hud="score-box" hidden><span class="hud-label" data-hud="score-label"></span><span class="hud-value" data-hud="score">0</span></div>
    <div class="hud-lives" data-hud="lives" hidden></div>
  </div>
  <div class="hud-goal" data-hud="goal" hidden>
    <span class="hud-label" data-hud="goal-label"></span>
    <span class="hud-goal-text" data-hud="goal-text"></span>
    <span class="hud-bar"><span class="hud-bar-fill" data-hud="goal-fill"></span></span>
  </div>
  <button class="hud-pause" type="button" data-action="pause" aria-label="Pause" tabindex="-1">
    <span class="icon-pause" aria-hidden="true"></span><span class="hud-pause-word">Pause</span><span class="hud-pause-hint only-keys">Esc / P</span><span class="hud-pad-hint only-pad">Start</span>
  </button>
</div>
<section class="screen screen-boot" data-screen="boot" aria-label="Loading"><div class="loader" aria-hidden="true"></div></section>
<section class="screen screen-title" data-screen="title" aria-label="Title screen">
  <div class="title-card">
    <div class="title-head">
      <h1 class="title-name" data-text="title"></h1>
      <p class="title-tagline" data-text="tagline"></p>
    </div>
    <div class="title-body">
      <div class="menu">
        <button class="btn btn-primary" type="button" data-action="play" data-primary>Play</button>
        <button class="btn" type="button" data-action="settings">Settings</button>
        <button class="btn" type="button" data-action="credits">Credits</button>
      </div>
      <p class="hint"><span class="only-keys">Press <kbd>Enter</kbd> or click to start</span><span class="only-pad">Press <kbd>Ⓐ</kbd> to start</span><span class="only-touch">Tap to start</span></p>
      <ul class="controls" data-controls></ul>
      <p class="title-best" data-text="best" hidden></p>
    </div>
  </div>
</section>
<section class="screen screen-pause" data-screen="pause" role="dialog" aria-label="Paused">
  <div class="panel">
    <h2 class="panel-title">Paused</h2>
    <div class="menu">
      <button class="btn btn-primary" type="button" data-action="resume" data-primary>Resume</button>
      <button class="btn" type="button" data-action="restart">Restart</button>
      <button class="btn" type="button" data-action="settings">Settings</button>
      <button class="btn btn-quiet" type="button" data-action="title">Quit to title</button>
    </div>
    <p class="hint"><span class="only-keys"><kbd>Esc</kbd> or <kbd>P</kbd> to resume</span><span class="only-pad"><kbd>Start</kbd> or <kbd>Ⓑ</kbd> to resume</span><span class="only-touch">Tap Resume to play on</span></p>
  </div>
</section>
<section class="screen screen-settings" data-screen="settings" role="dialog" aria-label="Settings">
  <div class="panel panel-wide">
    <h2 class="panel-title">Settings</h2>
    <div class="settings" data-settings></div>
    <div class="menu"><button class="btn btn-primary" type="button" data-action="back" data-primary>Back</button></div>
    <p class="hint"><span class="only-keys"><span class="hint-first"><kbd>↑</kbd> <kbd>↓</kbd> to choose<span class="hint-dot"> &middot; </span></span><kbd>Esc</kbd> to go back<span data-mute-hint> &middot; <kbd>M</kbd> mutes anywhere</span></span><span class="only-pad"><kbd>Ⓑ</kbd> to go back</span><span class="only-touch">Tap Back when you are done</span></p>
  </div>
</section>
<section class="screen screen-credits" data-screen="credits" role="dialog" aria-label="Credits">
  <div class="panel panel-credits">
    <h2 class="panel-title">Credits</h2>
    <dl class="credits" data-credits></dl>
    <dl class="credits-tools" data-credits-tools></dl>
    <div class="menu"><button class="btn btn-primary" type="button" data-action="back" data-primary>Back</button></div>
    <p class="hint"><span class="only-keys"><span class="hint-first" data-scroll-hint><kbd>↑</kbd> <kbd>↓</kbd> to scroll<span class="hint-dot"> &middot; </span></span><kbd>Esc</kbd> to go back</span><span class="only-pad"><kbd>Ⓑ</kbd> to go back</span><span class="only-touch">Tap Back when you are done</span></p>
  </div>
</section>
<section class="screen screen-end" data-screen="gameover" role="dialog" aria-label="Game over">
  <div class="panel">
    <h2 class="panel-title end-title">Game over</h2>
    <p class="end-badge" data-badge hidden>New best!</p>
    <dl class="stats" data-stats></dl>
    <div class="menu">
      <button class="btn btn-primary" type="button" data-action="restart" data-primary>Restart</button>
      <button class="btn btn-quiet" type="button" data-action="title">Back to title</button>
    </div>
    <p class="hint"><span class="only-keys">Press <kbd>Enter</kbd> or <kbd>R</kbd> to restart</span><span class="only-pad">Press <kbd>Ⓐ</kbd> to restart &middot; <kbd>Ⓑ</kbd> for the title</span><span class="only-touch">Tap Restart to play again</span></p>
  </div>
</section>
<section class="screen screen-end screen-victory" data-screen="victory" role="dialog" aria-label="Victory">
  <div class="panel">
    <h2 class="panel-title end-title">Victory!</h2>
    <p class="end-badge" data-badge hidden>New best!</p>
    <dl class="stats" data-stats></dl>
    <div class="menu">
      <button class="btn btn-primary" type="button" data-action="restart" data-primary>Play again</button>
      <button class="btn btn-quiet" type="button" data-action="title">Back to title</button>
    </div>
    <p class="hint"><span class="only-keys">Press <kbd>Enter</kbd> or <kbd>R</kbd> to play again</span><span class="only-pad">Press <kbd>Ⓐ</kbd> to play again &middot; <kbd>Ⓑ</kbd> for the title</span><span class="only-touch">Tap Play again</span></p>
  </div>
</section>
<div class="banner" aria-live="polite"></div>
<div class="notice" role="status"></div>
<div class="rotate" data-rotate role="dialog" aria-modal="true" aria-label="Rotate your device" hidden>
  <div class="panel rotate-panel">
    <div class="rotate-phone" aria-hidden="true"></div>
    <p class="panel-title rotate-title" data-rotate-to="landscape">Turn your phone sideways</p>
    <p class="panel-title rotate-title" data-rotate-to="portrait">Turn your phone upright</p>
    <p class="hint">The game is paused until you do.</p>
  </div>
</div>
<div class="flash" aria-hidden="true"></div>
`;

function applyTheme(): void {
  const vars: Record<string, string> = {
    '--bg': PALETTE.bg,
    '--bg-alt': PALETTE.bgAlt,
    '--ink': PALETTE.ink,
    '--ink-dim': PALETTE.inkDim,
    '--accent': PALETTE.accent,
    '--accent-ink': PALETTE.accentInk,
    '--highlight': PALETTE.highlight,
    '--danger': PALETTE.danger,
    '--panel': PALETTE.panel,
    '--font-body': FONTS.body,
    '--font-display': FONTS.display,
    '--display-weight': FONTS.displayWeight,
    '--title-transform': FONTS.titleTransform,
    '--title-spacing': FONTS.titleLetterSpacing,
    '--radius': UI_SHAPE.radius,
    '--panel-radius': UI_SHAPE.panelRadius,
    '--border': UI_SHAPE.border,
    '--panel-shadow': UI_SHAPE.panelShadow,
    '--button-shadow': UI_SHAPE.buttonShadow,
    '--title-shadow': UI_SHAPE.titleShadow,
    '--backdrop-blur': UI_SHAPE.backdropBlur,
  };
  const root = document.documentElement.style;
  for (const [k, v] of Object.entries(vars)) root.setProperty(k, v);
  // FONTS names the code-drawn pixel font (pixel art): register it, and .pixel-font sets the type sizes it is crisp at
  document.documentElement.classList.toggle('pixel-font', usePixelFont(FONTS.body, FONTS.display));
  document.body.style.background = PALETTE.bg;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', PALETTE.bg);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createUI(opts: UIOptions): UI {
  const host = document.getElementById('ui') ?? document.body.appendChild(document.createElement('div'));
  host.classList.add('ui');
  // The screens live in their own child: a HUD the game mounted in #ui before this call survives.
  const root = el('div', 'ui-root');
  root.innerHTML = MARKUP;
  host.append(root);
  applyTheme();

  const one = <T extends HTMLElement>(sel: string, within: ParentNode = root): T => {
    const found = within.querySelector<T>(sel);
    if (!found) throw new Error(`UI element missing: ${sel}`);
    return found;
  };
  one('[data-text="title"]').textContent = GAME.title;
  const taglineEl = one('[data-text="tagline"]');
  taglineEl.textContent = opts.tagline;
  taglineEl.hidden = !opts.tagline;
  const bestEl = one('[data-text="best"]');

  const controlsEl = one('[data-controls]');
  for (const c of opts.controls) {
    const li = el('li', 'control');
    li.append(el('span', 'control-label', c.label), el('kbd', 'only-keys', c.keys), el('kbd', 'only-pad', c.pad), el('span', 'control-touch only-touch', c.touch));
    controlsEl.append(li);
  }

  // Settings rows
  const settingsEl = one('[data-settings]');
  for (const [key, label] of SLIDERS) {
    const row = el('label', 'setting');
    const range = el('input', 'setting-range');
    range.type = 'range';
    range.min = '0';
    range.max = '100';
    range.step = '5';
    range.dataset.setting = key;
    const out = el('output', 'setting-value');
    out.dataset.out = key;
    row.append(el('span', 'setting-name', label), range, out);
    settingsEl.append(row);
  }
  for (const [key, label] of TOGGLES) {
    const row = el('label', 'setting setting-toggle');
    const box = el('input', 'switch');
    box.type = 'checkbox';
    box.setAttribute('role', 'switch');
    box.dataset.setting = key;
    // The word is for the eye (two greys do not say which way a switch is); the switch itself tells a screen reader.
    const word = el('span', 'setting-value');
    word.dataset.out = key;
    word.setAttribute('aria-hidden', 'true');
    row.append(el('span', 'setting-name', label), box, word);
    settingsEl.append(row);
  }

  // Credits: the game's rows in their own scrolling area, then the tools credit last, under Tools and outside that area
  // (the badge, linked; its alt is the credit's words)
  const creditsPanel = one('.panel-credits');
  const creditsEl = one('[data-credits]');
  const creditRow = (role: string, names: HTMLElement): HTMLElement => {
    const row = el('div', 'credit');
    row.append(el('dt', 'credit-role', role), names);
    return row;
  };
  for (const c of CREDITS) creditsEl.append(creditRow(c.role, el('dd', 'credit-names', c.names)));
  const badge = el('img', 'credit-badge');
  /** The badge for the panel's colour now: the game may restyle the panel at any time before Credits opens. */
  const toneBadge = (): void => {
    const src = TOOLS_CREDIT.badge[badgeTone(creditsPanel, badge)];
    if (badge.getAttribute('src') !== src) badge.src = src;
  };
  toneBadge();
  badge.alt = TOOLS_CREDIT.text;
  badge.width = 256;
  badge.height = 48;
  const link = el('a', 'credit-link');
  link.href = TOOLS_CREDIT.url;
  link.target = '_blank';
  link.rel = 'noopener';
  // it opens a page of its own and changes nothing in the game: an input recording goes on past a click on it
  link.dataset.replay = 'none';
  link.append(badge);
  const tools = el('dd', 'credit-names');
  tools.append(link);
  one('[data-credits-tools]').append(creditRow('Tools', tools));
  // The rows' key hint ("↑ ↓ to scroll") shows only while they scroll.
  const markCreditsScroll = (): void => {
    creditsPanel.classList.toggle('is-scrollable', creditsEl.scrollHeight > creditsEl.clientHeight + 1);
  };
  let creditsTarget = 0;
  let creditsScrolledAt = Number.NEGATIVE_INFINITY;

  if (!ALLOW_MUTE) one('[data-mute-hint]').remove();
  const rotateEl = one('[data-rotate]');
  const lock = orientationLock();
  for (const line of rotateEl.querySelectorAll<HTMLElement>('[data-rotate-to]')) line.hidden = line.dataset.rotateTo !== lock;

  const screens = new Map<ScreenId, HTMLElement>();
  for (const s of root.querySelectorAll<HTMLElement>('section[data-screen]')) {
    s.hidden = true;
    s.inert = true;
    screens.set(s.dataset.screen as ScreenId, s);
  }
  const hudEl = one('.hud');
  const scoreEl = one('[data-hud="score"]');
  const scoreBox = one('[data-hud="score-box"]');
  one('[data-hud="score-label"]').textContent = HUD_FIELDS.score ?? '';
  const livesEl = one('[data-hud="lives"]');
  const goalEl = one('[data-hud="goal"]');
  const bannerEl = one('.banner');
  const noticeEl = one('.notice');
  const flashEl = one('.flash');
  const touch = createTouchControls(opts.touch.layout, opts.touch.buttons);
  // Stacking, bottom to top: HUD, touch controls, game HUD, game overlays, banner, menu screens, rotate card, flash.
  // The notice stays where the markup has it: over the menu screens, under the rotate card.
  const hudRoot = el('div', 'ui-hud');
  hudRoot.hidden = true;
  const overlayRoot = el('div', 'ui-overlay');
  hudEl.after(touch.el, hudRoot, overlayRoot);
  overlayRoot.after(bannerEl);

  let current: ScreenId = 'boot';
  let settings: Settings | null = null;
  let last: { score: number; lives: number; maxLives: number } = { score: -1, lives: -1, maxLives: -1 };
  let bannerUntil = 0;
  let bannerLength = 0;
  let bannerFrame = 0;
  let noticeFade: Animation | null = null;
  let lastHover: Element | null = null;
  let lastPreview = 0;
  const handlers = new Map<UIAction, (() => void)[]>();
  const settingHandlers: ((s: Settings) => void)[] = [];

  const emit = (action: UIAction): void => {
    for (const fn of handlers.get(action) ?? []) fn();
  };

  // Hints and touch controls follow the latest device: a key or pad press hides the touch controls, a touch shows them.
  const setSource = (source: InputSource): void => {
    host.classList.toggle('is-touch', source === 'touch');
    host.classList.toggle('is-pad', source === 'gamepad');
    touch.setVisible(current === 'play' && source === 'touch');
  };
  setSource(input.lastSource);
  input.onSourceChange(setSource);

  // The screens' buttons, the title's background, the settings and the highlighted row are input: each goes through
  // input.control() (an input recording keeps the player's own, a replay hands them back; one the game caused itself,
  // such as a pad confirm activating a row, is no input: e.isTrusted is false), and the onControl listener below acts on it.
  host.addEventListener('click', (e) => {
    const target = e.target as Element;
    const btn = target.closest<HTMLElement>('[data-action]');
    if (btn && host.contains(btn)) {
      input.control({ a: btn.dataset.action ?? '' }, e.isTrusted);
      return;
    }
    // Click or tap anywhere on the title screen starts the game.
    if (current === 'title' && target.closest('[data-screen="title"]') && !target.closest('button, input, label, a, .ui-interactive')) input.control({ bg: 'title' }, e.isTrusted);
  });

  // A pointer says where the player is by itself: from its press on, only :focus-visible and the pad draw the row.
  host.addEventListener('pointerdown', () => host.classList.remove('is-opened'), true);

  // A window resized while Credits is open shows or hides the rows' scroll hint.
  window.addEventListener('resize', () => {
    if (current === 'credits') markCreditsScroll();
  });

  host.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    const btn = (e.target as Element).closest('.btn');
    if (btn !== lastHover) {
      lastHover = btn;
      if (btn) play('hover');
    }
  });

  const renderOutputs = (): void => {
    if (!settings) return;
    for (const [key] of SLIDERS) {
      const out = root.querySelector<HTMLOutputElement>(`[data-out="${key}"]`);
      if (out) out.textContent = `${Math.round((settings[key] as number) * 100)}%`;
    }
    for (const [key] of TOGGLES) {
      const out = root.querySelector<HTMLElement>(`[data-out="${key}"]`);
      if (out) out.textContent = settings[key] ? 'On' : 'Off';
    }
  };

  for (const field of root.querySelectorAll<HTMLInputElement>('[data-setting]')) {
    const key = field.dataset.setting as keyof Settings;
    const isToggle = field.type === 'checkbox';
    field.addEventListener(isToggle ? 'change' : 'input', (e) => input.control({ set: key, v: isToggle ? field.checked : Number(field.value) }, e.isTrusted));
  }
  /** A setting moved: its field shows the value (a replayed one is put there), the settings follow, with a sound. */
  const changeSetting = (key: string, v: number | boolean): void => {
    const field = [...root.querySelectorAll<HTMLInputElement>('[data-setting]')].find((f) => f.dataset.setting === key);
    if (!settings || !field) return;
    const isToggle = field.type === 'checkbox';
    if (isToggle) field.checked = Boolean(v);
    else field.value = String(v);
    const next: Settings = { ...settings };
    if (key === 'muted' || key === 'reducedShake') next[key] = field.checked;
    else next[key as 'master' | 'music' | 'sfx'] = Number(field.value) / 100;
    settings = next;
    renderOutputs();
    for (const fn of settingHandlers) fn(next);
    const now = performance.now();
    if (isToggle) play('click');
    else if (now - lastPreview > 90) {
      lastPreview = now;
      play('blip');
    }
  };

  const visibleControls = (): HTMLElement[] => {
    const screen = screens.get(current);
    if (!screen) return [];
    return [...screen.querySelectorAll<HTMLElement>('button, input')].filter(
      (n) => !(n as HTMLButtonElement).disabled && n.getClientRects().length > 0,
    );
  };

  // The highlighted row per screen (ui/menu.ts): the rows on show, the screen's primary button as the default.
  const selection = new MenuSelection<HTMLElement>();
  const primaryOf = (id: ScreenId): HTMLElement | null => screens.get(id)?.querySelector<HTMLElement>('[data-primary]') ?? null;
  const selectedRow = (): HTMLElement | null => selection.current(current, visibleControls(), primaryOf(current));
  const rowId = (row: HTMLElement | null): string | null =>
    row ? (row.dataset.action ?? row.dataset.setting ?? (row.id || row.textContent?.trim() || null)) : null;
  /** What an input recording keeps of a row: its data-action, data-setting or id, never its text. */
  const replayId = (row: HTMLElement): string => row.dataset.action ?? row.dataset.setting ?? row.id;
  /** Show `row` as the highlighted one (.is-selected), and give it the browser focus too when `focus`. */
  const highlight = (row: HTMLElement | null, focus: boolean): void => {
    for (const n of root.querySelectorAll<HTMLElement>('.is-selected')) if (n !== row) n.classList.remove('is-selected');
    if (!row) return;
    selection.select(current, row);
    row.classList.add('is-selected');
    if (focus && document.activeElement !== row) row.focus({ preventScroll: false });
  };
  // A Tab, a click or a script that focuses a row moves the highlight with it; a blur leaves it where it is. The player
  // moving it to another row is input (input.control: a replay highlights the same row).
  root.addEventListener('focusin', (e) => {
    const row = e.target;
    if (!(row instanceof HTMLElement && screens.get(current)?.contains(row) && visibleControls().includes(row))) return;
    if (row === selectedRow()) highlight(row, false);
    else input.control({ sel: replayId(row), i: visibleControls().indexOf(row) }, e.isTrusted);
  });
  input.onControl((c) => {
    if ('a' in c || 'bg' in c) {
      // A card or end screen that just opened ignores clicks on its buttons too (input.grace()).
      if (input.graced) return;
      if ('bg' in c && current !== 'title') return;
      const action = ('a' in c ? c.a : 'play') as UIAction;
      play(action === 'back' || action === 'title' ? 'back' : 'click');
      emit(action);
    } else if ('set' in c) changeSetting(c.set, c.v);
    else {
      // the row at its place, when it is still the same row; else the one with that id
      const rows = visibleControls();
      const at = rows[c.i];
      const row = at && replayId(at) === c.sel ? at : c.sel ? rows.find((n) => replayId(n) === c.sel) : undefined;
      if (row) highlight(row, false);
    }
  });

  // One frame later, so the keypress of the key that changed the screen never lands on the new button.
  let focusFrame = 0;
  const focusSelected = (): void => {
    cancelAnimationFrame(focusFrame);
    highlight(selectedRow(), false);
    focusFrame = requestAnimationFrame(() => {
      const row = selectedRow();
      if (row) row.focus({ preventScroll: true });
    });
  };

  const pop = (node: HTMLElement, cls: string): void => {
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
  };

  // The banner's timer and fade-out follow game time, checked once per animation frame: a paused clock holds it, and a
  // clock stepped past its end (the playtest kit's tick) clears it before the next capture. A rewound clock (a
  // restore to before the banner) clears it too.
  const bannerTick = (): void => {
    const left = bannerUntil - gameTime();
    if (left <= 0 || left > bannerLength) {
      bannerEl.classList.remove('is-on');
      bannerEl.style.opacity = '';
      bannerFrame = 0;
      return;
    }
    bannerEl.style.opacity = left < BANNER_FADE_MS ? String(left / BANNER_FADE_MS) : '';
    bannerFrame = requestAnimationFrame(bannerTick);
  };

  return {
    host,
    hudRoot,
    overlayRoot,

    show(screen: ScreenId): void {
      // Every way in starts on the primary button (Play, Resume, Back, Restart): the screen's hint names it.
      selection.forget(screen);
      current = screen;
      host.dataset.current = screen;
      for (const [id, s] of screens) {
        const on = id === screen;
        if (on === !s.hidden) continue;
        if (!on && document.activeElement instanceof HTMLElement && s.contains(document.activeElement)) document.activeElement.blur();
        s.hidden = !on;
        s.inert = !on;
        if (on) pop(s, 'is-in');
      }
      // Credits opens at the top of its rows, with the badge for the panel's colour as it is now.
      if (screen === 'credits') {
        toneBadge();
        creditsEl.scrollTop = 0;
        creditsScrolledAt = Number.NEGATIVE_INFINITY;
        markCreditsScroll();
      }
      hudEl.hidden = !(screen === 'play' || screen === 'pause');
      hudRoot.hidden = hudEl.hidden;
      touch.setVisible(screen === 'play' && input.touch);
      // A banner is hidden while any screen is open, and shows again if it has time left when play resumes.
      host.classList.toggle('has-screen', screens.has(screen));
      const menu = screen !== 'play' && screen !== 'boot';
      // The screen's highlighted row shows from the start, however it was opened; a finger needs no row drawn.
      host.classList.toggle('is-opened', menu && input.lastSource !== 'touch');
      if (menu) focusSelected();
      else {
        cancelAnimationFrame(focusFrame);
        highlight(null, false);
      }
    },

    on(action: UIAction, fn: () => void): void {
      handlers.set(action, [...(handlers.get(action) ?? []), fn]);
    },

    onSettings(fn: (s: Settings) => void): void {
      settingHandlers.push(fn);
    },

    setSettings(s: Settings): void {
      settings = { ...s };
      for (const field of root.querySelectorAll<HTMLInputElement>('[data-setting]')) {
        const key = field.dataset.setting as keyof Settings;
        if (field.type === 'checkbox') field.checked = Boolean(settings[key]);
        else field.value = String(Math.round((settings[key] as number) * 100));
      }
      renderOutputs();
    },

    setResult(screen: 'gameover' | 'victory', stats: Stat[], newBest: boolean): void {
      const s = screens.get(screen);
      if (!s) return;
      const dl = one('[data-stats]', s);
      dl.replaceChildren();
      for (const st of stats) {
        const row = el('div', 'stat');
        row.append(el('dt', 'stat-label', st.label), el('dd', 'stat-value', typeof st.value === 'number' ? formatNumber(st.value) : st.value));
        dl.append(row);
      }
      one('[data-badge]', s).hidden = !newBest;
    },

    setBest(best: number, label: string): void {
      bestEl.hidden = best <= 0 || !label;
      bestEl.textContent = `${label}: ${formatNumber(best)}`;
    },

    hud(state: HudState): void {
      const score = state.score ?? -1;
      scoreBox.hidden = !HUD_FIELDS.score || state.score === undefined;
      if (score !== last.score && state.score !== undefined) {
        scoreEl.textContent = formatNumber(state.score);
        if (last.score >= 0 && score > last.score) pop(scoreEl, 'is-pop');
      }
      const lives = HUD_FIELDS.lives ? (state.lives ?? -1) : -1;
      const maxLives = state.maxLives ?? lives;
      if (lives !== last.lives || maxLives !== last.maxLives) {
        livesEl.hidden = lives < 0;
        livesEl.replaceChildren();
        for (let i = 0; i < Math.max(0, maxLives); i++) {
          const h = el('span', i < lives ? 'heart' : 'heart is-lost');
          h.innerHTML = HEART;
          if (i === lives && last.lives > lives) h.classList.add('is-breaking');
          livesEl.append(h);
        }
      }
      goalEl.hidden = !state.goal || HUD_FIELDS.goal === null;
      if (state.goal) {
        one('[data-hud="goal-label"]').textContent = state.goal.label ?? HUD_FIELDS.goal ?? '';
        one('[data-hud="goal-text"]').textContent = `${formatNumber(state.goal.value)} / ${formatNumber(state.goal.max)}`;
        one('[data-hud="goal-fill"]').style.transform = `scaleX(${Math.min(1, Math.max(0, state.goal.value / Math.max(1, state.goal.max)))})`;
      }
      last = { score, lives, maxLives };
    },

    banner(text: string, ms = 1400): void {
      bannerEl.textContent = text;
      bannerEl.style.opacity = '';
      pop(bannerEl, 'is-on');
      bannerLength = ms;
      bannerUntil = gameTime() + ms;
      if (!bannerFrame) bannerFrame = requestAnimationFrame(bannerTick);
    },

    notice(text: string): void {
      noticeEl.textContent = text;
      // Opacity only (nothing moves, so reduced motion needs no other path) and wall time: a paused game still says it.
      noticeFade?.cancel();
      noticeFade = noticeEl.animate([{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 0.82 }, { opacity: 0 }], { duration: NOTICE_MS, easing: 'linear' });
    },

    flash(color: string, ms = 140, strength = 1): void {
      flashEl.style.background = color;
      flashEl.animate([{ opacity: 0.42 * strength }, { opacity: 0 }], { duration: ms, easing: 'ease-out' });
    },

    moveFocus(dir: 1 | -1): void {
      cancelAnimationFrame(focusFrame);
      const next = selection.move(current, visibleControls(), dir, primaryOf(current));
      if (!next) return;
      highlight(next, true);
      play('hover');
    },

    scrollCredits(dir: 1 | -1): void {
      if (current !== 'credits') return;
      const max = creditsEl.scrollHeight - creditsEl.clientHeight;
      const now = performance.now();
      // A press while the last one glides goes on from where that one is heading, so a held direction keeps its pace.
      const from = now - creditsScrolledAt < CREDITS_GLIDE_MS ? creditsTarget : creditsEl.scrollTop;
      const to = Math.min(max, Math.max(0, from + dir * Math.max(CREDITS_STEP_PX, creditsEl.clientHeight / 3)));
      if (max <= 0 || Math.abs(to - from) < 1) return;
      creditsTarget = to;
      creditsScrolledAt = now;
      creditsEl.scrollTo({ top: to, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      play('hover');
    },

    stepSlider(dir: 1 | -1): boolean {
      const row = selectedRow();
      if (!(row instanceof HTMLInputElement) || row.type !== 'range') return false;
      highlight(row, true);
      if (dir > 0) row.stepUp();
      else row.stepDown();
      // stepUp/stepDown fire no events: send what a drag sends, so the setting saves and the preview sound plays.
      row.dispatchEvent(new Event('input', { bubbles: true }));
      row.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },

    activate(): void {
      cancelAnimationFrame(focusFrame);
      const row = selectedRow();
      if (!row) return;
      highlight(row, true);
      row.click();
    },

    menu(): MenuState {
      return { screen: current, selected: screens.has(current) && current !== 'boot' ? rowId(selectedRow()) : null };
    },

    showRotate(on: boolean): void {
      rotateEl.hidden = !on;
      if (on && document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();
    },

    focusBody(): void {
      cancelAnimationFrame(focusFrame);
      if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();
    },
  };
}
