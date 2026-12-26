// The Play window's frame keeper: the script that puts it into every game page the window serves (the keeper itself is
// installFrameKeep in game-frame.page.mjs, whose text ships). Every WebGL canvas of the game then holds the frame on
// screen, so a snap reads it even when the game drew it frames ago.
import { installFrameKeep } from './game-frame.page.mjs';

export { installFrameKeep };
export type { FrameWindow, KeptGetContext } from './game-frame.page.mjs';

/** The script element that installs the keeper: inline (the game page's CSP allows inline script), before the game's own. */
export const FRAME_KEEP_SCRIPT = `<script data-pixelriver-frame>(${installFrameKeep.toString()})(window)</script>`;
