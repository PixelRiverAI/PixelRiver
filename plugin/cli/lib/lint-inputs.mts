// Wiki lint rules for a web game's input devices and phone orientation (a lint module: wiki.mts loads it and calls
// lintRules). Keyboard and mouse, a standard gamepad and touch are the web platform baseline (the starters ship all four):
// only the user drops one, in their words with a [^interview] footnote, never the time budget.
//   - controls-device-cut: design/controls.md's input map marks Keyboard, Gamepad or Touch "n/a" (or none, not supported,
//     a dash, an empty cell) in a row without a [^interview] footnote; a header counts by its first word, so
//     "Touch (landscape)" is a Touch column;
//     a row marked pointer-only (or whose action is pointing at a spot) and a row whose other device cells reach the
//     action through a menu or a menu's button ("Retry button", "in Pause and Settings") cut nothing (a Notes cell
//     never excuses a cut, and nothing excuses the Pause action itself: a pad cannot press a HUD pause button);
//   - controls-orientation-missing: design/controls.md has no "## Orientation" section;
//   - orientation-mismatch (warning): its Orientation line and pixelriver/project.json `orientation` differ (a TODO(pixelriver) line
//     is the template's example, not the game's choice);
//   - scope-device-cut: a line of design/scope.md ## Out names an input device or phone support without [^interview]
//     (phone play in one orientation, "Portrait phone play" in a landscape game, is a lock, not a cut device; a device
//     word that only qualifies a play mode, "same-keyboard versus", cuts no device);
//   - menu-focus-only (warning, never an error): a game with a gamepad whose src/ picks the menu row from
//     document.activeElement (after a blur, pad A presses the primary button instead of the highlighted row). The fix
//     is the starters' logical selection (templates/games/<engine>/src/ui/menu.ts).
//   - input-taken (warning, never an error): a game with in-game editor UI (openMenu, toggleMenu, startEditing,
//     shipEditor, or a knob or panel shown in the game) reads a gamepad but never asks the kit's inputTaken(): a pad
//     cannot be taken from the game, so a menu's A or B would also act in play.
// Warnings while building; errors at Finishing, except in an onboarded game (those stay warnings). Only web games
// (project.json platform "web", the default).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { isInt } from './guards.mts';
import { count } from './output.mts';

const CONTROLS = 'design/controls.md';
const SCOPE = 'design/scope.md';
/** The device columns that may never be cut silently (mouse rows are often legitimately empty). */
const DEVICES: ReadonlyArray<string | null> = ['Keyboard', 'Gamepad', 'Touch']; // a header's device may be null, which no entry equals
/** The device columns whose cells may say how a cut device reaches the action (the mouse's too, never Notes). */
const REACH_DEVICES: ReadonlyArray<string | null> = [...DEVICES, 'Mouse'];
const ORIENTATIONS = ['any', 'landscape', 'portrait'];
const FOOTNOTE = '[^interview]';
/** A cell that says the device is not supported: n/a and its kin, a dash (the template's "no binding" mark) or nothing. */
const CUT_CELL_RE = /^(?:(?:n\s*\/\s*a|na|none|not supported|unsupported|not available|no support)\b|n\.a(?:\.|\b)|[-–—]*$)/i;
/** A header cell's device by its first word ("Touch (landscape)" is Touch, "Controller" the gamepad). */
const HEADER_DEVICES: Record<string, string | undefined> = { keyboard: 'Keyboard', mouse: 'Mouse', gamepad: 'Gamepad', pad: 'Gamepad', controller: 'Gamepad', touch: 'Touch' };
/**
 * A phrase naming an input device or phone support: "controller" only as a game or pad controller, "touch" only as touch
 * controls, input or screens, "mouse" never as mouse-look or a cursor, "keyboard" never as shortcuts ("character
 * controller", "personal touch" and "mouse-look camera" name no device).
 */
const DEVICE_RE = new RegExp(
  `\\b(${[
    String.raw`touch[\s-]*screens?`,
    String.raw`touch\s+(?:controls?|input|support|play|buttons?|devices?)`,
    String.raw`game[\s-]*pads?|joypads?|joysticks?`,
    String.raw`(?:game|gamepad|pad|xbox|playstation|ps[345]|switch|joy-?cons?|usb|bluetooth)\s+controllers?`,
    String.raw`controllers?\s+(?:support|input|play|controls?)`,
    String.raw`keyboard(?![\s-]*(?:shortcuts?|hotkeys?|macros?))`,
    String.raw`mouse(?![\s-]*(?:look|over|hover|wheel|cursor|trail|pointer|position))`,
    String.raw`(?:phone|mobile)\s+(?:support|controls?|play|layout|input|version|browsers?)`,
  ].join('|')})\\b`,
  'gi',
);
/** A list item that is a bare device: "- Touch", "- Controllers (time budget)". */
const ALONE_RE = /^\s*(?:[-*+]|\d+[.)])\s*\**\s*(touch|controllers?)\b\s*\**\s*(?:$|[(:,;.—–-])/i;
const PHONE_RE = /^(?:phone|mobile)\b/i;
/** Orientation words: a line that cuts phone play in one orientation only is a lock, not a cut device. */
const ORIENTATION_WORDS_RE = /\b(portrait|landscape|rotate[\s-]+card)\b/gi;
/** Extras on top of a device that scope may leave out: rumble, remapping, sensitivity. */
const EXTRA_RE = /\b(rumble|vibrat\w*|haptic\w*|remap\w*|re-?bind\w*|custom\w*\s+(?:controls|bindings|keys)|sensitivity|invert\w*|dead-?zones?)\b/i;
/**
 * The device word only qualifies the thing cut, a play mode ("same-keyboard versus is parked", "shared gamepad co-op"):
 * a modifier before it, or a mode word after it.
 */
const QUALIFIER_BEFORE_RE = /\b(?:same|shared|single|one|split|couch)[\s-]+$/i;
const MODE_AFTER_RE = /^[\s-]+(?:versus|vs\b\.?|multiplayer|multi-player|co-?op|hot-?seat|duels?|pvp|2p\b|two[\s-]player|local\s+(?:versus|multiplayer|co-?op)|matches?|battles?)/i;
/**
 * A device cell that names a menu every device reaches the action through: a menu or screen ("in Pause and Settings",
 * "pause menu") or a menu's button ("Retry button", "Back button"). A gameplay button ("Throw button", "HUD pause
 * button") is not one: a pad cannot press it.
 */
const UI_REACH_RE = /\b(?:menus?|settings|options|title screen|end screens?|results? screens?|game over(?:\s+screen)?)\b|\bin\s+(?:the\s+)?pause\b|\bpause\s+(?:screen|overlay)s?\b|\b(?:retry|restart|resume|back|quit|title|play again|try again|continue)(?:\s+\w+)?\s+buttons?\b/i;
/** The action that opens the menu (Pause, Menu): never reached through that menu, so no other cell excuses its cut. */
const MENU_ACTION_RE = /^(?:pause|menu|open\s+(?:the\s+)?(?:menu|pause))\b/i;
/** A row marked as a pointer-only action ("pointer only", "mouse-only"), or one whose action is pointing at a spot. */
const POINTER_ONLY_RE = /\b(?:pointer|mouse|cursor)[\s-]*only\b|\bonly\s+(?:with\s+)?(?:the\s+)?(?:pointer|mouse|cursor)\b/i;
const POINTING_ACTION_RE = /\b(?:at|to|on)\s+(?:a|the)\s+(?:point|spot|cursor|pointer)\b|\bwhere\s+you\s+(?:click|point|tap)\b/i;

/** Source files the menu-focus-only rule reads: game code under src/, never dependencies or the copied kit. */
const SOURCE_RE = /\.(?:ts|tsx|js|jsx|mjs)$/i;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'playtest', 'vendor', '.git']);
const MAX_SOURCE_FILES = 600;
const MAX_SOURCE_BYTES = 1_000_000;
/** A row picked from browser focus: an index into the menu rows by document.activeElement. */
const FOCUS_INDEX_RE = /\bindexOf\(\s*(?:document\.activeElement|active)\b/;
/** A read of document.activeElement; with a .click() within FOCUS_CLICK_LINES lines it picks the row to activate. */
const FOCUS_READ_RE = /\bdocument\.activeElement\b/;
const FOCUS_CLICK_LINES = 4;

/** What lintRules reads of wiki.mts's lint context. */
type InputLintContext = { root?: string; project?: Record<string, unknown> | null; finishing?: boolean; readPage?: (rel: string) => ({ text: string; frontmatter?: object; bodyLine?: number } | null) };
type InputFinding = { path: string; line?: number; rule: string; message: string; severity: 'error' | 'warning' };
/** A line of a page with its line number in the file. */
type Line = { text: string; line: number };

/** The game's source files under `root`/src (relative paths with forward slashes), at most MAX_SOURCE_FILES. */
function sourceFiles(root: string) {
  const out: string[] = [];
  const walk = (dir: string, rel: string) => {
    let names;
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names.sort()) {
      if (out.length >= MAX_SOURCE_FILES) return;
      const abs = path.join(dir, name);
      let st;
      try {
        st = statSync(abs);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(name)) walk(abs, `${rel}${name}/`);
      } else if (SOURCE_RE.test(name) && st.size <= MAX_SOURCE_BYTES) out.push(`${rel}${name}`);
    }
  };
  walk(path.join(root, 'src'), 'src/');
  return out;
}

/** The text of each source file under src/ (sourceFiles), read once for every rule here; unreadable files are left out. */
function sourceTexts(root: unknown) {
  const texts = new Map<string, string>();
  if (typeof root !== 'string' || !root) return texts;
  for (const rel of sourceFiles(root)) {
    try {
      texts.set(rel, readFileSync(path.join(root, rel), 'utf8'));
    } catch {
      // unreadable: skipped
    }
  }
  return texts;
}

/**
 * The first place a game picks its menu row from browser focus: `items.indexOf(document.activeElement)`, or a read of
 * document.activeElement followed within FOCUS_CLICK_LINES lines by a `.click()`. Only for a game that reads a gamepad
 * (navigator.getGamepads somewhere in src/). null when none.
 * @param texts sourceTexts
 */
function focusOnlyMenu(texts: Map<string, string>): { path: string; line: number } | null {
  if (![...texts.values()].some((t) => /\bgetGamepads\b/.test(t))) return null;
  for (const [rel, text] of texts) {
    if (!text.includes('activeElement')) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (FOCUS_INDEX_RE.test(lines[i]) && /activeElement/.test(lines.slice(Math.max(0, i - FOCUS_CLICK_LINES), i + 1).join('\n'))) return { path: rel, line: i + 1 };
      if (FOCUS_READ_RE.test(lines[i]) && lines.slice(i, i + FOCUS_CLICK_LINES + 1).some((l) => /\.click\(\)/.test(l))) return { path: rel, line: i + 1 };
    }
  }
  return null;
}
/** In-game editor UI in src/: a shipping or menu call, or something shown in the game. */
const GAME_UI_RE = /\b(?:openMenu|toggleMenu|startEditing|shipEditor)\s*\(|\bshow\s*:\s*['"](?:game|both)['"]|\bgame\s*:\s*(?:true|['"]fallback['"])/;

/**
 * The first line that reads a gamepad, in a game with in-game editor UI that never calls inputTaken(). null when none.
 * @param texts sourceTexts
 */
function inputTakenMissing(texts: Map<string, string>): { path: string; line: number } | null {
  const all = [...texts.values()];
  if (!all.some((t) => GAME_UI_RE.test(t)) || all.some((t) => /\binputTaken\s*\(/.test(t))) return null;
  for (const [rel, text] of texts) {
    const lines = text.split(/\r?\n/);
    const i = lines.findIndex((l) => /\bgetGamepads\b/.test(l));
    if (i >= 0) return { path: rel, line: i + 1 };
  }
  return null;
}

/**
 * A page's body lines with their file line numbers. `readPage` gives the body (`text`, `bodyLine` its first line) or
 * the whole file; a frontmatter block at the top is skipped either way.
 */
function bodyLines(ctx: InputLintContext, rel: string): Line[] | null {
  const page = ctx.readPage?.(rel);
  if (!page || typeof page.text !== 'string') return null;
  const lines = page.text.split(/\r?\n/);
  let first = 0;
  let base = isInt(page.bodyLine) ? page.bodyLine : 1;
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
    first = end < 0 ? 0 : end + 1;
    base = 1;
  }
  return lines.slice(first).map((text, i) => ({ text, line: base + first + i }));
}

/** The lines under `## <heading>` up to the next `## ` heading. */
function section(lines: Line[], heading: string) {
  const start = lines.findIndex((l) => new RegExp(`^##\\s+${heading}\\b`, 'i').test(l.text));
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^##\s/.test(l.text));
  return { line: lines[start].line, lines: end < 0 ? rest : rest.slice(0, end) };
}

const cells = (row: string) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const plain = (cell: string) => cell.replace(/[*_`]/g, '').trim();

/** The device a table header cell names by its first word, or null. */
function headerDevice(cell: string): string | null {
  const word = /^[a-z]+/i.exec(plain(cell))?.[0].toLowerCase() ?? '';
  return HEADER_DEVICES[word] ?? HEADER_DEVICES[word.replace(/s$/, '')] ?? null;
}

/** Device columns (keyed by their header as written) that rows of a markdown table mark unsupported without a [^interview] footnote. */
function deviceCuts(lines: Line[]) {
  const cuts = new Map<string, { rows: number; firstLine: number; total: number }>(); // column header -> { rows, firstLine, total }
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!/^\s*\|/.test(lines[i].text) || !/^\s*\|?\s*:?-{3,}/.test(lines[i + 1].text)) continue;
    const header = cells(lines[i].text).map((h, at): [string, number, string | null] => [plain(h), at, headerDevice(h)]);
    const columns = header.filter(([, , device]) => DEVICES.includes(device)).map(([label, at]): [string, number] => [label, at]);
    if (!columns.length) continue;
    // the other device columns a menu reach may be named in (Keyboard, Mouse, Gamepad, Touch; never Notes)
    const reachCols = header.filter(([, , device]) => REACH_DEVICES.includes(device)).map(([, at]) => at);
    let j = i + 2;
    for (; j < lines.length && /^\s*\|/.test(lines[j].text); j++) {
      const row = cells(lines[j].text);
      if (/TODO\(pixelriver\)/.test(lines[j].text)) continue;
      // a pointer-only row ("Throw at a point": a click or tap where you point) cuts no device
      const pointer = POINTER_ONLY_RE.test(lines[j].text) || POINTING_ACTION_RE.test(plain(row[0] ?? ''));
      const menuAction = MENU_ACTION_RE.test(plain(row[0] ?? ''));
      for (const [device, at] of columns) {
        const cut = cuts.get(device) ?? { rows: 0, firstLine: 0, total: 0 };
        cut.total += 1;
        // the action is reached through a menu or a menu's button another device cell names ("Retry button", "in
        // Pause and Settings"): every device reaches that menu. Not the action that opens the menu, never from Notes
        const viaUi = !menuAction && reachCols.some((k) => k !== at && UI_REACH_RE.test(plain(row[k] ?? '')));
        if (CUT_CELL_RE.test(plain(row[at] ?? '')) && !lines[j].text.includes(FOOTNOTE) && !pointer && !viaUi) {
          cut.rows += 1;
          cut.firstLine ||= lines[j].line;
        }
        cuts.set(device, cut);
      }
    }
    i = j - 1;
  }
  return [...cuts].filter(([, c]) => c.rows > 0);
}

/**
 * The device or phone support a scope line names, or null. A line whose only device phrase is phone play and that names
 * one orientation ("Portrait phone play: the diagonal needs a wide view") is an orientation lock, not a cut device.
 */
function deviceNamed(text: string) {
  // only a device that is the thing cut: "same-keyboard versus" cuts a play mode, not the keyboard
  const found = [...text.matchAll(DEVICE_RE)].filter((m) => !QUALIFIER_BEFORE_RE.test(text.slice(0, m.index)) && !MODE_AFTER_RE.test(text.slice(m.index + m[0].length))).map((m) => m[1]);
  const alone = ALONE_RE.exec(text);
  if (alone) found.unshift(alone[1]);
  if (!found.length) return null;
  const said = new Set([...text.matchAll(ORIENTATION_WORDS_RE)].map((m) => m[1].toLowerCase().split(/[\s-]/)[0]));
  const lock = said.size > 0 && !(said.has('portrait') && said.has('landscape'));
  return lock && found.every((d) => PHONE_RE.test(d)) ? null : found[0];
}

export function lintRules(ctx: InputLintContext): InputFinding[] {
  const project = ctx?.project ?? null;
  if ((project?.platform ?? 'web') !== 'web') return [];
  const severity = ctx.finishing && project?.mode !== 'existing' ? 'error' : 'warning';
  const out: InputFinding[] = [];
  const baseline = 'keyboard and mouse, a standard gamepad and touch are the web baseline (the starters ship all four) and are never cut for time or budget';

  const controls = bodyLines(ctx, CONTROLS);
  if (controls) {
    for (const [device, cut] of deviceCuts(controls)) {
      out.push({
        path: CONTROLS,
        line: cut.firstLine,
        rule: 'controls-device-cut',
        severity,
        message: `${device} is n/a or empty in ${cut.rows} of ${count(cut.total, 'input-map row')} without a ${FOOTNOTE} footnote: ${baseline}; fill the ${device} column from the game's bindings, or quote the user's own request to drop it with ${FOOTNOTE}`,
      });
    }
    const orientation = section(controls, 'Orientation');
    if (!orientation) {
      out.push({
        path: CONTROLS,
        rule: 'controls-orientation-missing',
        severity,
        message: 'No "## Orientation" section: add one line, "Orientation: landscape", "portrait" or "any", chosen from the camera (landscape for wide or diagonal scrolling, portrait for a tall view), and record it with pixelriver scaffold --orientation <o> (before or after the scaffold: it sets VIEW.orientation in src/core/constants.ts, pixelriver/project.json and the phone sizes of pixelriver/scenarios and pixelriver/audit)',
      });
    } else if (orientation) {
      const said = orientation.lines
        .filter((l) => !/TODO\(pixelriver\)/.test(l.text))
        .map((l) => /\borientation\s*:\s*\**\s*(any|landscape|portrait)\b/i.exec(l.text))
        .find(Boolean);
      const orientationRecorded = project?.orientation;
      const recorded = typeof orientationRecorded === 'string' && ORIENTATIONS.includes(orientationRecorded) ? orientationRecorded : null;
      if (said && recorded && said[1].toLowerCase() !== recorded) {
        out.push({
          path: CONTROLS,
          line: orientation.line,
          rule: 'orientation-mismatch',
          severity: 'warning',
          message: `The Orientation line says ${said[1].toLowerCase()} but pixelriver/project.json records ${recorded}: make them agree (pixelriver scaffold --orientation <o> records it and sets VIEW.orientation and the phone sizes of pixelriver/scenarios and pixelriver/audit)`,
        });
      }
    }
  }

  const scope = bodyLines(ctx, SCOPE);
  const outSection = scope ? section(scope, 'Out') : null;
  for (const l of outSection?.lines ?? []) {
    if (l.text.includes(FOOTNOTE) || EXTRA_RE.test(l.text) || /TODO\(pixelriver\)/.test(l.text)) continue;
    const device = deviceNamed(l.text);
    if (!device) continue;
    out.push({
      path: SCOPE,
      line: l.line,
      rule: 'scope-device-cut',
      severity,
      message: `## Out cuts ${device.toLowerCase()} ("${l.text.trim().replace(/^[-*]\s*/, '').slice(0, 80)}") without a ${FOOTNOTE} footnote: ${baseline}, and so is phone support; move it to ## In, or quote the user's own request to drop it with ${FOOTNOTE}`,
    });
  }

  // a starter fix reaches new games; an existing game gets this warning naming it
  const texts = sourceTexts(ctx.root);
  const focusOnly = focusOnlyMenu(texts);
  if (focusOnly) {
    out.push({
      path: focusOnly.path,
      line: focusOnly.line,
      rule: 'menu-focus-only',
      severity: 'warning',
      message: `${focusOnly.path}:${focusOnly.line} picks the menu row from document.activeElement: after a blur (a click outside the menu, an alt-tab, a pad reconnecting) pad A or Enter acts on the primary button instead of the highlighted row (Settings highlighted, A starts the game). Keep the highlighted row per screen in game state: copy src/ui/menu.ts (MenuSelection) from your engine's starter in the PixelRiver plugin (templates/games/<engine>/src/ui/menu.ts), route moveFocus, activate and stepSlider through it (a confirm activates that row; restore the focus on it), then add the pad-menu-*.json scenarios (blur then A, held directions, reconnect; the plugin's templates/scenarios/<engine>/) to pixelriver/scenarios`,
    });
  }
  // In-game editor UI: its menus and Edit mode take keys and the pointer, but a gamepad is read by the game itself.
  const padRead = inputTakenMissing(texts);
  if (padRead) {
    out.push({
      path: padRead.path,
      line: padRead.line,
      rule: 'input-taken',
      severity: 'warning',
      message: `${padRead.path}:${padRead.line} reads the gamepad, and the game has in-game editor UI (menus, settings or Edit mode), but nothing asks the kit's inputTaken(): while a menu is open, its A and B also act in play. While inputTaken() is true keep reading the pad but act on nothing, and treat buttons still held when it turns false as needing a release first (the B that closed the menu must not also act); skip polled keys too. The kit's inputTaken() export answers it, and so does globalThis[Symbol.for('game-editor.input-taken')]?.() without an import, as the starters' src/core/input.ts does in pollPad (the plugin's templates/games/<engine>/)`,
    });
  }
  return out;
}
