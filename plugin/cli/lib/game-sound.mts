// The Play window's sound switch: the script that puts it into every game page the window serves (the switch itself is
// installSoundGate in game-sound.page.mjs, whose text ships), and the key the window keeps its choice under in this
// browser. The window (play-page.page.mjs) turns it with `__pixelriverSound.set(on)` and keeps the game's own mute
// (the kit's sound hook, definePlaytest({ sound })) in step with it.
import { installSoundGate } from './game-sound.page.mjs';

export { installSoundGate };
export type { SoundGate } from './game-sound.page.mjs';

/**
 * Where the window keeps Mute in this browser (localStorage, the JSON `true` or `false`): the window's page and the game
 * share one origin, so the game page's first script reads it before the game makes a sound.
 */
export const SOUND_KEY = 'pixelriver-play:muted';

/** The script element that installs the switch: inline (the game page's CSP allows inline script), before the game's own. */
export const SOUND_GATE_SCRIPT = `<script data-pixelriver-sound>(${installSoundGate.toString()})(window, ${JSON.stringify(SOUND_KEY)})</script>`;
