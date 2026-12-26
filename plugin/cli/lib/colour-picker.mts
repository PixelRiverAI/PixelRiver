// PixelRiver's colour picker: its page code is colourKit (./colour-picker.page.mjs, sent to a page as source text, a
// review kind's `uses`), its styles COLOUR_PICKER_CSS below, from the UI kit's tokens, for any page that shows it. A
// small popover: a square of saturation and brightness, a hue slider, a hex field, the recent colours.
export { colourKit } from './colour-picker.page.mjs';
export type { ColourKit, ColourPicker, ColourPickerOpts, Hsv, Rgb } from './colour-picker.page.mjs';

/** The picker's styles (plain CSS, no `<style>` tag): the page that shows it puts them in its own sheet. */
export const COLOUR_PICKER_CSS = `.cp{position:absolute;z-index:30;display:grid;grid-template-columns:minmax(0,1fr);gap:10px;width:232px;padding:12px;border:1px solid var(--line-strong);border-radius:var(--r-lg);background:var(--surface-1);box-shadow:var(--shadow-lg),var(--glow-violet);animation:cp-in var(--t-base) var(--ease)}
@keyframes cp-in{from{opacity:0;transform:translateY(-4px) scale(.98)}}
.cp-sv{--cp-hue:#f00;position:relative;height:144px;border-radius:var(--r-md);background:linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,var(--cp-hue));cursor:crosshair;touch-action:none;box-shadow:inset 0 0 0 1px var(--pane-line)}
.cp-dot{position:absolute;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.45),var(--shadow-sm);pointer-events:none}
.cp-hue{position:relative;height:14px;border-radius:var(--r-pill);background:linear-gradient(90deg,#f00,#ff0 16.67%,#0f0 33.33%,#0ff 50%,#00f 66.67%,#f0f 83.33%,#f00);cursor:ew-resize;touch-action:none;box-shadow:inset 0 0 0 1px var(--pane-line)}
.cp-knob{position:absolute;top:50%;width:18px;height:18px;margin:-9px 0 0 -9px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.45),var(--shadow-sm);pointer-events:none}
.cp-sv:focus-visible,.cp-hue:focus-visible{outline:2px solid var(--focus);outline-offset:2px;box-shadow:var(--glow-cyan)}
.cp-row{display:flex;align-items:center;gap:8px}
.cp-chip{flex:none;width:32px;height:var(--h-sm);border-radius:var(--r-md);box-shadow:inset 0 0 0 1px var(--pane-line)}
.cp-hex{flex:1;min-width:0;height:var(--h-sm);padding:0 8px;border:1px solid var(--line-strong);border-radius:var(--r-md);background:var(--surface-2);color:var(--text);font:500 var(--fs-ui)/1 var(--font-code);text-transform:lowercase}
.cp-hex:focus-visible{outline:2px solid var(--focus);outline-offset:1px;border-color:transparent}
.cp-hex.is-bad{border-color:var(--rej-edge);color:var(--rej)}
.cp-recent{display:grid;grid-template-columns:repeat(8,1fr);gap:4px}
.cp-recent:empty{display:none}
.cp-swatch{aspect-ratio:1;padding:0;border:0;border-radius:var(--r-sm);background:var(--cp-c);box-shadow:inset 0 0 0 1px var(--pane-line);cursor:pointer;transition:transform var(--t-fast) var(--ease)}
.cp-swatch:hover{transform:scale(1.12)}
.cp-swatch:focus-visible{outline:2px solid var(--focus);outline-offset:1px}`;
