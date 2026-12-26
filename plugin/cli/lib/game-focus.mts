// The Play window's focus hold: the script that puts it into every game page the window serves (the hold itself is
// installFocusHold in game-focus.page.mjs, whose text ships). The window (play-page.page.mjs) puts it on with
// `__pixelriverFocus.hold(true)` while the owner writes a note, so a game that pauses itself when it loses the focus
// stays as the note found it.
import { installFocusHold } from './game-focus.page.mjs';

export { installFocusHold };
export type { FocusHold } from './game-focus.page.mjs';

/** The script element that installs the hold: inline (the game page's CSP allows inline script), before the game's own. */
export const FOCUS_HOLD_SCRIPT = `<script data-pixelriver-focus>(${installFocusHold.toString()})(window)</script>`;
