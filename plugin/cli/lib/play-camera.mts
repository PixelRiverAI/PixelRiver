// In-game camera controls, built into the Play window with the rest of the editor.
export { cameraTools } from './play-camera.page.mjs';

export const CAMERA_CSS = `<style>
.tools .ecam-btn[aria-pressed=true]{background:var(--accent-soft);color:var(--accent-text)}
.etools-compact .ecam-btn .tl{display:none}
.ecam-sheet,.ecam-dock,.ecam-return{position:absolute;z-index:11;color:var(--text);font-size:var(--fs-small);background:var(--glass);backdrop-filter:blur(20px);box-shadow:var(--pop),0 0 0 1px var(--line-strong);border-radius:var(--r-lg)}
.ecam-sheet{top:12px;right:12px;width:min(272px,calc(100% - 24px));max-height:calc(100% - 24px);overflow:auto;padding:8px}
.ecam-sheet header{display:flex;align-items:center;justify-content:space-between;padding-left:7px;font:700 var(--fs-ui)/1.3 var(--font-brand)}
.ecam-choice{display:flex;align-items:center;gap:11px;text-align:left;width:100%;border-radius:var(--r-md);padding:9px 8px}
.ecam-choice:hover,.ecam-return button:hover{background:var(--hover)}
.ecam-choice .ic{color:var(--accent-text)}
.ecam-choice small,.ecam-sheet p{display:block;color:var(--muted);font-size:var(--fs-small);line-height:1.5}
.ecam-sheet p{padding:1px 7px 6px;margin:0}
.ecam-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px;padding:8px 7px;border-top:1px solid var(--line-soft)}
.ecam-row output,.ecam-dock output{font:600 var(--fs-small)/1.4 var(--mono);font-variant-numeric:tabular-nums;color:var(--accent-text)}
.ecam-row input{width:100%;grid-column:1/-1;accent-color:var(--accent);cursor:ew-resize}
.ecam-pass{position:absolute;inset:0;z-index:10;cursor:grab;touch-action:none;box-shadow:inset 0 0 0 3px var(--accent);outline:none}
.ecam-pass:active{cursor:grabbing}
.gbox.ecam-away :is(.om-card,.om-quick,.eov,.ehud,.estatus,.ering){visibility:hidden}
.ecam-dock{display:flex;align-items:center;justify-content:center;gap:6px;padding:6px;bottom:14px;left:50%;transform:translateX(-50%);width:max-content;max-width:calc(100% - 16px);flex-wrap:wrap}
.ecam-dock output{text-align:center;min-width:42px}
.ecam-dock .ecam-help{padding:0 7px;color:var(--muted)}
.ecam-return{display:flex;gap:4px;align-items:center;top:10px;right:10px;padding:4px}
.ecam-return button{display:flex;align-items:center;gap:6px;padding:5px 8px;border-radius:var(--r-md);font-weight:600}
.ecam-return button:first-child{color:var(--accent-text)}
@media(max-width:1100px){.ecam-dock .ecam-help{display:none}}
</style>`;
