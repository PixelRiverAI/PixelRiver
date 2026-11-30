// pixel-kit-style.mts - the dither style the pixel kit starts in. This is the plugin's own copy: heavy, the style the
// kit's tests and the Moody Dithered Pixel studio were proven in. A game never gets this file: `pixelriver pixel add`
// writes the game's own from its recorded style (pixel-tools.mts kitStyleSource).
import type { KitStyle } from './pixel-kit.mts';

export const KIT_STYLE: KitStyle = { id: null, name: null, dither: 'heavy', gate: 'band' };
