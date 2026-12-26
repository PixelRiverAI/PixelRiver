// The UI kit: the one place a colour, a size, a face, an icon path or the mark is written. Every page the CLI renders
// takes its tokens and shared components from here. It imports no module of this project (only node:fs, to read the
// vendored title font), so any module may import it without a cycle. No CSS string here holds a product name, a web
// address or a comment: a page that may show neither can inline `UI_CSS` whole.
import { readFileSync } from 'node:fs';

// The creator preview reproduces both screens of the handheld app. Its colours stay fixed
// in light and dark mode. Keep the surrounding desktop page on its normal theme.
export const HANDHELD_PREVIEW = Object.freeze({
  sea: '#071729',
  base: '#080a10',
  fade: '#080a10f7',
  panel: '#0d121c',
  sky: '#123354',
  raised: '#192231',
  scroll: '#677188',
  mint: '#7de4c3',
  blue: '#82d7ff',
  soft: '#acbbce',
  link: '#b5e8ff',
  ink: '#e8edf5',
  gold: '#ffd08d',
});

/**
 * The tokens, name (without `--`) to value: `shared` holds in both themes, `dark` is the default theme and `light`
 * the one for `prefers-color-scheme: light`. The surfaces are four steps (`bg`, `surface-1` to `surface-3`); the app
 * windows' CSS names the same steps by role (`chrome`, `surface`, `well`, `raised`), and `font` and `mono` are
 * `font-ui` and `font-code`.
 */
export const TOKENS = Object.freeze({
  shared: Object.freeze({
    // faces: titles and names in the bold mono, sentences in the sans, machine text in the lighter mono
    'font-brand': '"Courier Prime","Cascadia Code",Consolas,"Courier New",monospace',
    'font-ui': 'ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif',
    'font-code': '"Cascadia Mono","Cascadia Code",Consolas,ui-monospace,monospace',
    font: 'ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif',
    mono: '"Cascadia Mono","Cascadia Code",Consolas,ui-monospace,monospace',
    'fs-micro': '11px', 'fs-small': '12px', 'fs-ui': '13px', 'fs-read': '15px', 'fs-title': '18px', 'fs-head': '22px',
    'fs-display': 'clamp(26px,2.4vw + 16px,40px)',
    // long reading (a wiki page's prose): 16px on a laptop, 17px from 1440 wide
    'fs-long': 'clamp(16px,.625vw + 8px,17px)',
    'sp-1': '4px', 'sp-2': '8px', 'sp-3': '12px', 'sp-4': '16px', 'sp-5': '24px', 'sp-6': '32px', 'sp-7': '48px',
    'r-sm': '3px', 'r-md': '5px', 'r-lg': '8px', 'r-pill': '99px',
    'h-sm': '28px', 'h-md': '32px', 'h-lg': '36px', 'h-touch': '44px',
    't-press': '90ms', 't-fast': '120ms', 't-base': '180ms', ease: 'cubic-bezier(.22,1,.36,1)', 'ease-pop': 'cubic-bezier(.2,1.4,.4,1)',
    // the app shell and the widest page column
    'top-h': '60px', 'tools-h': '52px', 'act-h': '56px', 'panel-w': '340px', 'strip-w': '184px', 'page-w': '1120px',
    // a take's thumbnail in the Workshop's river at its largest (the river shrinks it until its columns fit)
    thumb: '46px',
    // the brand: the mark and the strip only
    violet: '#6d28d9', indigo: '#4f46e5', cyan: '#38bdf8',
    strip: 'linear-gradient(90deg,#6d28d9 0%,#4f46e5 50%,#38bdf8 100%)',
    // the top bar stays night in both themes
    'bar-bg': '#14101f', 'bar-text': '#a89fc7', 'bar-strong': '#ece8f5', 'bar-live': '#67e8f9', 'bar-fill': '#1c1730', 'bar-line': '#44386b',
    'bar-glow': '0 0 6px rgba(56,189,248,.8)',
    // the one filled button, and the danger button
    accent: '#6d28d9', 'accent-hover': '#7c3aed', 'accent-active': '#5b21b6', 'accent-ink': '#ffffff',
    'rej-fill': '#be123c', 'rej-fill-hover': '#d11a4a', 'rej-ink': '#ffffff',
    // a label chip over a picture, and a toast: night in both themes
    tag: 'rgba(10,10,12,.74)', toast: '#2a2245', 'toast-fg': '#ece8f5', 'toast-muted': '#a89fc7',
  }),
  dark: Object.freeze({
    bg: '#0d0a18', 'surface-1': '#14101f', 'surface-2': '#1c1730', 'surface-3': '#2a2245',
    chrome: '#0d0a18', surface: '#14101f', well: '#1c1730', raised: '#2a2245', stage: '#0a0a0c',
    hover: 'rgba(167,139,250,.1)', press: 'rgba(167,139,250,.18)',
    'line-soft': '#1f1830', line: '#2d2548', 'line-strong': '#44386b', 'line-field': '#766c99',
    text: '#ece8f5', muted: '#a89fc7', faint: '#837d99', code: '#c4d8ff',
    'accent-text': '#a78bfa', 'accent-edge': 'rgba(167,139,250,.6)', 'accent-soft': 'rgba(109,40,217,.25)', 'accent-line': '#a78bfa',
    link: '#38bdf8', live: '#67e8f9', focus: '#38bdf8',
    acc: '#22c55e', 'acc-ink': '#052e16', 'acc-soft': 'rgba(34,197,94,.1)', 'acc-line': 'rgba(34,197,94,.36)',
    edt: '#fbbf24', 'edt-ink': '#2a1900', 'edt-soft': 'rgba(245,158,11,.1)', 'edt-line': 'rgba(245,158,11,.4)',
    rej: '#ffb4c8', 'rej-edge': '#f0527f', 'rej-soft': 'rgba(240,82,127,.13)', 'rej-line': 'rgba(240,82,127,.42)',
    info: '#67e8f9', 'info-soft': 'rgba(56,189,248,.08)', 'info-line': 'rgba(56,189,248,.34)',
    tgt: '#a78bfa', 'tgt-soft': 'rgba(167,139,250,.12)', 'tgt-line': 'rgba(167,139,250,.36)', gold: '#fbbf24',
    'heat-1': 'rgba(167,139,250,.08)', 'heat-2': 'rgba(167,139,250,.16)', 'heat-3': 'rgba(167,139,250,.26)', 'heat-4': 'rgba(167,139,250,.38)', 'heat-5': 'rgba(167,139,250,.52)',
    'wash-a': 'rgba(109,40,217,.1)', 'wash-b': 'rgba(56,189,248,.06)',
    shadow: '0 1px 2px rgba(10,5,25,.4)', pop: '0 16px 48px rgba(10,5,25,.65)',
    'shadow-sm': '0 2px 6px rgba(10,5,25,.4)', 'shadow-md': '0 8px 24px rgba(10,5,25,.5)', 'shadow-lg': '0 16px 48px rgba(10,5,25,.65)',
    'glow-cyan': '0 0 12px rgba(56,189,248,.35)', 'glow-violet': '0 0 18px rgba(109,40,217,.3)',
    overlay: 'rgba(6,4,14,.66)', 'pane-line': 'rgba(255,255,255,.07)', glass: 'rgba(20,16,31,.9)', 'check-a': '#1c1730', 'check-b': '#2a2245',
    // the stream: the brand's run from violet to cyan in the theme's readable steps (the Workshop's lines)
    'stream-a': '#a78bfa', 'stream-b': '#6f6af0', 'stream-c': '#38bdf8',
  }),
  light: Object.freeze({
    bg: '#f6f3fc', 'surface-1': '#ffffff', 'surface-2': '#f1edfa', 'surface-3': '#e5def5',
    chrome: '#f6f3fc', surface: '#ffffff', well: '#f1edfa', raised: '#e5def5', stage: '#e5def5',
    hover: 'rgba(109,40,217,.07)', press: 'rgba(109,40,217,.12)',
    'line-soft': '#ebe6f6', line: '#dad2ee', 'line-strong': '#b9addb', 'line-field': '#7b70a3',
    text: '#1a1333', muted: '#51487a', faint: '#685f90', code: '#3a2a8f',
    'accent-text': '#6d28d9', 'accent-edge': 'rgba(109,40,217,0)', 'accent-soft': 'rgba(109,40,217,.1)', 'accent-line': '#8b5cf6',
    link: '#03649b', live: '#0b6a8c', focus: '#0284c7',
    acc: '#15733a', 'acc-ink': '#ffffff', 'acc-soft': 'rgba(21,128,61,.09)', 'acc-line': 'rgba(21,128,61,.38)',
    edt: '#8a4d00', 'edt-ink': '#ffffff', 'edt-soft': 'rgba(217,119,6,.11)', 'edt-line': 'rgba(180,96,0,.42)',
    rej: '#a8123f', 'rej-edge': '#c81e52', 'rej-soft': 'rgba(190,18,60,.07)', 'rej-line': 'rgba(190,18,60,.36)',
    info: '#03649b', 'info-soft': 'rgba(2,132,199,.08)', 'info-line': 'rgba(2,132,199,.36)',
    tgt: '#6d28d9', 'tgt-soft': 'rgba(109,40,217,.08)', 'tgt-line': 'rgba(109,40,217,.34)', gold: '#8a4d00',
    'heat-1': 'rgba(109,40,217,.08)', 'heat-2': 'rgba(109,40,217,.16)', 'heat-3': 'rgba(109,40,217,.26)', 'heat-4': 'rgba(109,40,217,.38)', 'heat-5': 'rgba(109,40,217,.52)',
    'wash-a': 'rgba(109,40,217,.07)', 'wash-b': 'rgba(56,189,248,.08)',
    shadow: '0 1px 2px rgba(42,20,102,.08)', pop: '0 16px 48px rgba(42,20,102,.18)',
    'shadow-sm': '0 2px 6px rgba(42,20,102,.08)', 'shadow-md': '0 8px 24px rgba(42,20,102,.12)', 'shadow-lg': '0 16px 48px rgba(42,20,102,.18)',
    'glow-cyan': '0 0 12px rgba(2,132,199,.3)', 'glow-violet': '0 0 18px rgba(109,40,217,.22)',
    overlay: 'rgba(26,19,51,.42)', 'pane-line': 'rgba(26,19,51,.1)', glass: 'rgba(255,255,255,.88)', 'check-a': '#f6f3fc', 'check-b': '#e5def5',
    'stream-a': '#6d28d9', 'stream-b': '#4f46e5', 'stream-c': '#0284c7',
  }),
});

const decl = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `--${k}:${v}`).join(';');

/**
 * The token block: dark by default, light for `prefers-color-scheme: light`. `data-theme="dark"` or `"light"` on the
 * root element forces one.
 */
export const UI_TOKENS = `:root{color-scheme:dark;accent-color:var(--accent);${decl(TOKENS.shared)};${decl(TOKENS.dark)}}
@media (prefers-color-scheme:light){:root:not([data-theme="dark"]){color-scheme:light;${decl(TOKENS.light)}}}
:root[data-theme="light"]{color-scheme:light;${decl(TOKENS.light)}}`;

/** The title face (Courier Prime 700, Latin; ../vendor/courier-prime/), inside the CSS as a `data:` URL. */
export const UI_FONT = `@font-face{font-family:"Courier Prime";font-style:normal;font-weight:700;font-display:swap;src:url(data:font/woff2;base64,${readFileSync(new URL('../vendor/courier-prime/courier-prime-latin-700-normal.woff2', import.meta.url)).toString('base64')}) format("woff2")}`;

/** A checkerboard behind a picture with transparency (`--check-a` / `--check-b`): declarations, `size` px per square pair. */
export const CHECKER = (size: number) => `background-color:var(--check-a);background-image:linear-gradient(45deg,var(--check-b) 25%,transparent 25%,transparent 75%,var(--check-b) 75%),linear-gradient(45deg,var(--check-b) 25%,transparent 25%,transparent 75%,var(--check-b) 75%);background-size:${size}px ${size}px;background-position:0 0,${size / 2}px ${size / 2}px`;

/** Reset, the page ground with its two washes, the focus ring, `[hidden]`, `.sr`, `.tnum`, `.muted`, reduced motion. */
export const UI_BASE = `*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;background-color:var(--bg);background-image:radial-gradient(circle at 15% 0%,var(--wash-a),transparent 55%),radial-gradient(circle at 100% 100%,var(--wash-b),transparent 55%);background-repeat:no-repeat;color:var(--text);font-family:var(--font-ui);font-size:var(--fs-ui);font-weight:400;line-height:1.45;-webkit-font-smoothing:antialiased}
::selection{background:var(--violet);color:#fff}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px;border-radius:var(--r-sm)}
[hidden]{display:none!important}
.sr{position:absolute!important;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap}
.tnum{font-variant-numeric:tabular-nums}
.muted,.mute{color:var(--muted)}
svg.ic{flex:none;display:block}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}`;

/**
 * The components every layer uses: `.eyebrow`, the `.btn` family, `.pill`, `.stamp` (a fixed label), `.kbd`, `.code` and
 * `.host`, `.esc`, `.notice`, `.card`, the closing screen, the rows of a list (`.rows`), the agent's state (`.agent`),
 * a task list (`.marks`), a question (`.ask`) and the compare frame (`.cmp`; on a table the same class is the
 * comparison table of the document layer). A tint is always painted over `--surface-1`, so it reads the same on the
 * page and inside a card. The title face is a typewriter face, whose space is as wide as a letter: wherever it sets
 * more than one word, `word-spacing` closes the gap to a word's width and `letter-spacing` draws the letters together.
 */
export const UI_COMPONENTS = `.eyebrow{margin:0;font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:var(--h-md);margin:0;padding:0 14px;border-radius:var(--r-md);border:1px solid var(--line-strong);background:var(--surface-2);color:var(--text);font:600 var(--fs-ui)/1 var(--font-ui);white-space:nowrap;text-decoration:none;cursor:pointer;transition:background var(--t-fast) var(--ease),border-color var(--t-fast) var(--ease),color var(--t-fast) var(--ease),box-shadow var(--t-base) var(--ease),transform var(--t-press) var(--ease)}
.btn:hover,.btn.is-hover{background:var(--surface-3);border-color:var(--line-field)}
.btn:active{transform:translateY(1px)}
.btn:focus-visible,.btn.is-focus{outline:2px solid var(--focus);outline-offset:2px;border-radius:var(--r-md);box-shadow:var(--glow-cyan)}
.btn:disabled,.btn[aria-disabled="true"]{opacity:.45;box-shadow:none;transform:none;cursor:not-allowed}
.btn-primary{background:var(--accent);border-color:transparent;color:var(--accent-ink);box-shadow:inset 0 0 0 1px var(--accent-edge)}
.btn-primary:hover,.btn-primary.is-hover{background:var(--accent-hover);border-color:transparent;box-shadow:inset 0 0 0 1px var(--accent-edge),var(--glow-cyan);transform:translateY(-1px)}
.btn-primary:active{background:var(--accent-active);transform:none}
.btn-primary:focus-visible,.btn-primary.is-focus{box-shadow:inset 0 0 0 1px var(--accent-edge),var(--glow-cyan)}
.btn-primary:disabled:not(.is-busy),.btn-primary[aria-disabled="true"]:not(.is-busy){opacity:1;background:var(--surface-3);border-color:var(--line);color:var(--muted);box-shadow:none;transform:none}
.btn-danger{background:var(--rej-fill);border-color:transparent;color:var(--rej-ink)}
.btn-danger:hover,.btn-danger.is-hover{background:var(--rej-fill-hover);border-color:transparent}
.btn-quiet,.btn-ghost{background:transparent;border-color:transparent;color:var(--muted)}
.btn-quiet:hover,.btn-quiet.is-hover,.btn-ghost:hover{background:var(--surface-2);border-color:var(--line);color:var(--text)}
.btn-sm{min-height:var(--h-sm);padding:0 10px;font-size:var(--fs-small)}
.btn-lg{min-height:var(--h-lg);padding:0 16px}
.btn-touch{min-height:var(--h-touch);padding:0 20px;font-size:var(--fs-read)}
.btn-icon{width:var(--h-md);padding:0}.btn-sm.btn-icon{width:var(--h-sm)}.btn-lg.btn-icon{width:var(--h-lg)}
.btn-block{width:100%}
.btn.is-busy,form:valid .btn-submit:focus:not(:focus-visible){opacity:.75;cursor:progress}
.btn.is-busy::before,form:valid .btn-submit:focus:not(:focus-visible)::before{content:"";width:14px;height:14px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:spin .8s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
@media (pointer:coarse){.btn{min-height:var(--h-touch)}.btn-icon{min-width:var(--h-touch)}}
.pill{display:inline-flex;align-items:center;gap:5px;height:22px;padding:0 9px;border-radius:var(--r-pill);border:1px solid var(--line);background:var(--surface-1);color:var(--muted);font:600 var(--fs-small)/1 var(--font-ui);white-space:nowrap;font-variant-numeric:tabular-nums}
.pill-lg{height:26px;padding:0 11px}
.pill.k-acc{border-color:var(--acc-line);background:linear-gradient(var(--acc-soft),var(--acc-soft)),var(--surface-1);color:var(--acc)}
.pill.k-warn{border-color:var(--edt-line);background:linear-gradient(var(--edt-soft),var(--edt-soft)),var(--surface-1);color:var(--edt)}
.pill.k-rej{border-color:var(--rej-line);background:linear-gradient(var(--rej-soft),var(--rej-soft)),var(--surface-1);color:var(--rej)}
.pill.k-info{border-color:var(--info-line);background:linear-gradient(var(--info-soft),var(--info-soft)),var(--surface-1);color:var(--info)}
.pill.k-tgt{border-color:var(--tgt-line);background:linear-gradient(var(--tgt-soft),var(--tgt-soft)),var(--surface-1);color:var(--tgt)}
.pill.k-todo{border-color:var(--line-strong);background:transparent}
.pill.k-live::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--live);box-shadow:var(--glow-cyan)}
.stamp{display:inline-flex;align-items:center;height:20px;padding:1px 6px 0;border:1px solid var(--line);border-radius:var(--r-sm);background:var(--surface-2);color:var(--muted);font:700 var(--fs-small)/1 var(--font-brand);letter-spacing:.06em;word-spacing:-.2em;text-transform:uppercase;white-space:nowrap}
.kbd{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 5px;border-radius:var(--r-sm);border:1px solid var(--line-strong);background:var(--surface-2);color:var(--muted);font:600 var(--fs-micro)/1 var(--font-code)}
.code,.host{font-family:var(--font-code);font-size:.92em;border-radius:var(--r-sm);padding:1px 5px;background:var(--surface-2);color:var(--code);overflow-wrap:anywhere;-webkit-box-decoration-break:clone;box-decoration-break:clone}
.host{display:inline-block;max-width:100%;vertical-align:baseline;color:var(--text);box-shadow:inset 0 0 0 1px var(--line-strong)}
.esc{border:1px solid var(--rej-line);border-radius:var(--r-sm);padding:0 2px;background:linear-gradient(var(--rej-soft),var(--rej-soft)),var(--surface-1);color:var(--rej);font-family:var(--font-code);font-size:.85em}
.notice{position:relative;margin:var(--sp-4) 0;padding:var(--sp-3) var(--sp-4) var(--sp-3) 19px;border:1px solid var(--n-line,var(--line));border-radius:var(--r-md);background:linear-gradient(var(--n-soft,transparent),var(--n-soft,transparent)),var(--surface-1);color:var(--text);overflow-wrap:anywhere}
.notice::before{content:"";position:absolute;left:-1px;top:-1px;bottom:-1px;width:3px;border-radius:var(--r-md) 0 0 var(--r-md);background:var(--n-rail,var(--line-strong))}
.notice>strong:first-of-type,.notice-title{color:var(--n-ink,var(--text));font-weight:700}
.notice>p{margin:var(--sp-1) 0 0}
.notice>:last-child{margin-bottom:0}
.notice.has-ic{padding-left:46px}
.notice.has-ic>svg.ic{position:absolute;left:18px;top:13px;color:var(--n-rail)}
.notice-detail{color:var(--muted);font:400 var(--fs-small)/1.5 var(--font-code)}
.notice.warn{--n-soft:var(--edt-soft);--n-line:var(--edt-line);--n-ink:var(--edt);--n-rail:var(--edt)}
.notice.err{--n-soft:var(--rej-soft);--n-line:var(--rej-line);--n-ink:var(--rej);--n-rail:var(--rej-edge)}
.notice.ok{--n-soft:var(--acc-soft);--n-line:var(--acc-line);--n-ink:var(--acc);--n-rail:var(--acc)}
.notice.info{--n-soft:var(--info-soft);--n-line:var(--info-line);--n-ink:var(--info);--n-rail:var(--link)}
.card{margin:var(--sp-4) 0;padding:var(--sp-4);border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1)}
.card>:first-child{margin-top:0}.card>:last-child{margin-bottom:0}
.card-head{position:relative;display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--sp-2) var(--sp-3);margin:0 0 var(--sp-4);padding:0 0 var(--sp-3)}
.card-head::after{content:"";position:absolute;left:0;right:0;bottom:0;height:1px;background:var(--line)}
.card-head.strip::after{height:2px;background:var(--strip)}
.card-head .card-title{margin:0;font:700 var(--fs-read)/1.3 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em;color:var(--text)}
.card-head .card-sub{margin:0;color:var(--muted);font-size:var(--fs-ui)}
.pr-mark{flex:none;display:block}
.closing{--c-soft:var(--acc-soft);--c-line:var(--acc-line);--c-ink:var(--acc)}
.closing.k-tie,.closing.k-warn{--c-soft:var(--edt-soft);--c-line:var(--edt-line);--c-ink:var(--edt)}
.closing.k-err{--c-soft:var(--rej-soft);--c-line:var(--rej-line);--c-ink:var(--rej)}
.closing-icon{position:relative;display:grid;place-items:center;width:56px;height:56px;margin:0 0 var(--sp-4);border:1px solid var(--c-line);border-radius:var(--r-lg);background:linear-gradient(var(--c-soft),var(--c-soft)),var(--surface-1);color:var(--c-ink);font:700 var(--fs-head)/1 var(--font-brand);animation:closing-in var(--t-base) var(--ease)}
.closing.k-closed .closing-icon{border-color:var(--line);background:var(--surface-2);color:var(--muted)}
.closing.k-win .closing-icon{margin-top:var(--sp-4);border-color:transparent;background:var(--acc);color:var(--acc-ink);animation:closing-pop .5s var(--ease-pop)}
.closing-crown{position:absolute;left:50%;top:-18px;margin-left:-12px;color:var(--gold)}
.closing .eyebrow{margin:0 0 var(--sp-2)}
.closing h1{margin:0 0 var(--sp-3);font:700 var(--fs-display)/1.1 var(--font-brand);letter-spacing:-.03em;word-spacing:-.22em;text-wrap:balance}
.closing-lead{margin:0;max-width:688px;color:var(--muted);font-size:var(--fs-read);line-height:1.55}
.closing-meta{display:flex;flex-wrap:wrap;gap:var(--sp-2);margin-top:var(--sp-4)}
.closing-body{margin-top:var(--sp-5)}
.closing-next{margin:var(--sp-6) 0 0;font-size:var(--fs-read);font-weight:600}
.closing-actions{display:flex;flex-wrap:wrap;gap:var(--sp-3);margin-top:var(--sp-3)}
@keyframes closing-in{from{opacity:0;transform:scale(.96)}}
.closing-icon .draw{stroke-dasharray:24;animation:closing-draw .4s var(--ease) .1s backwards}
@keyframes closing-pop{from{opacity:0;transform:scale(.5) rotate(-10deg)}}
@keyframes closing-draw{from{stroke-dashoffset:24}}
.rows{margin:var(--sp-3) 0 0;padding:0;list-style:none;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface-1)}
.row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:var(--sp-1) var(--sp-4);padding:var(--sp-3) var(--sp-4)}
.row+.row{border-top:1px solid var(--line-soft)}
.row-thumb{display:flex;gap:2px;width:96px;height:48px;border-radius:var(--r-sm);overflow:hidden;background:var(--stage)}
.row-thumb img{flex:1 1 0;min-width:0;height:100%;object-fit:cover}
.row-icon{display:grid;place-items:center;width:48px;height:48px;border-radius:var(--r-md);background:var(--surface-2);color:var(--muted)}
.row-title{margin:0;font-size:var(--fs-read);font-weight:600}
.row-detail{margin:2px 0 0;color:var(--muted);font-size:var(--fs-ui)}
.rows.trail{border:0;background:none}
.rows.trail .row{grid-template-columns:56px 88px minmax(0,1fr) 16px;padding:var(--sp-2) 0;font-size:var(--fs-ui)}
.rows.trail .row>:first-child{color:var(--faint);font-variant-numeric:tabular-nums}
.rows.trail .row>:nth-child(2){color:var(--muted);font-weight:600}
a.row{color:inherit;text-decoration:none}a.row:hover{background:var(--hover)}
.agent{display:inline-flex;align-items:center;gap:6px;color:var(--muted);font-size:var(--fs-ui)}
.agent::before{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:var(--live);box-shadow:var(--glow-cyan)}
.agent.is-quiet::before{background:var(--faint);box-shadow:none}
.marks{margin:0;padding:0;list-style:none}
.marks li{display:grid;grid-template-columns:16px minmax(0,1fr);gap:var(--sp-2);padding:2px 0}
.marks .is-done svg{color:var(--acc)}.marks .is-now svg{color:var(--accent-text)}.marks .is-todo svg{color:var(--faint)}
.ask{padding:var(--sp-3);border:1px solid var(--tgt-line);border-radius:var(--r-md);background:linear-gradient(var(--tgt-soft),var(--tgt-soft)),var(--surface-1)}
.ask .eyebrow{color:var(--tgt)}
.cmp:not(.table){position:relative;overflow:hidden;border-radius:var(--r-sm);background:var(--stage);touch-action:pan-y}
.cmp img{display:block;width:100%;height:auto}
.cmp-top{position:absolute;inset:0;clip-path:inset(0 0 0 var(--at,50%))}
.cmp-handle{position:absolute;top:0;bottom:0;left:var(--at,50%);width:2px;margin-left:-1px;background:#fff;box-shadow:var(--shadow-sm);cursor:ew-resize}
.cmp-handle::after{content:"";position:absolute;top:50%;left:50%;width:28px;height:28px;margin:-14px;border-radius:50%;background:#fff;box-shadow:var(--shadow-md)}
.cmp-cap{position:absolute;bottom:var(--sp-2);padding:2px 8px;border-radius:var(--r-pill);background:var(--tag);color:#fff;font-size:var(--fs-small);font-weight:600}
.cmp-cap.a{left:var(--sp-2)}.cmp-cap.b{right:var(--sp-2)}
@media (max-width:560px){.row{grid-template-columns:minmax(0,1fr)}.row-thumb,.row-icon{display:none}.row .btn{width:100%;margin-top:var(--sp-2)}.rows.trail .row{grid-template-columns:56px minmax(0,1fr)}.rows.trail .row>:nth-child(2),.rows.trail .row>:nth-child(4){display:none}}`;

/**
 * The document layer, for a page read top to bottom (`<body class="doc">`): the night top bar with the strip, the
 * column, headings, lists, links, code, `.table` (`.stack` turns each row into a block under 560 px), `.kv`, form
 * fields, `.actions`, the script-free disclosure (`.more`) and the footer. Element rules sit in `:where()`, so any
 * class rule wins over them. The body is a column as tall as the window: a short page keeps its footer at the bottom,
 * and a closing screen that is alone in the column sits in the middle of the height. A field is filled with the step
 * lighter than a card in either theme: `--surface-2` as declared, and `light-dark()` inside `@supports` where the
 * browser has it (white on a light page). An empty one reads as editable.
 */
export const DOC_CSS = `body.doc{display:flex;flex-direction:column;font-size:var(--fs-read);line-height:1.55}
.pr-bar{position:relative;background:var(--bar-bg);color:var(--bar-text)}
.pr-bar::after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--strip)}
.pr-bar-in{display:flex;align-items:center;gap:10px;height:46px}
.pr-name{color:var(--bar-strong);font:700 var(--fs-read)/1 var(--font-brand);letter-spacing:-.02em}
.pr-where{display:inline-flex;align-items:center;gap:var(--sp-2);margin-left:auto;font:700 var(--fs-small)/1 var(--font-brand);word-spacing:-.2em;text-align:right;white-space:nowrap}
.pr-where b{color:var(--bar-live);font-weight:700}
.pr-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--cyan);box-shadow:var(--bar-glow)}
.pr-bar .stamp{border-color:var(--bar-line);background:var(--bar-fill);color:var(--bar-text)}
:where(.doc) main,.pr-bar-in,.pr-foot{max-width:720px;margin-left:auto;margin-right:auto;padding-left:var(--sp-4);padding-right:var(--sp-4)}
.doc.w-900 main,.doc.w-900 .pr-bar-in,.doc.w-900 .pr-foot{max-width:900px}
.doc.w-1120 main,.doc.w-1120 .pr-bar-in,.doc.w-1120 .pr-foot{max-width:var(--page-w)}
:where(.doc) main{flex:1 0 auto;width:100%;padding-top:var(--sp-6);padding-bottom:var(--sp-6)}
:where(.doc) main:has(>.closing):not(:has(>:not(.closing,style,script))){display:grid;align-content:center;padding-bottom:var(--sp-7)}
:where(.doc) h1{margin:0 0 var(--sp-2);font:700 var(--fs-head)/1.2 var(--font-brand);letter-spacing:-.02em;word-spacing:-.22em;text-wrap:balance}
:where(.doc) h2{margin:var(--sp-6) 0 var(--sp-3);font:700 var(--fs-title)/1.25 var(--font-brand);letter-spacing:-.02em;word-spacing:-.2em;text-wrap:balance}
:where(.doc) h3{margin:var(--sp-5) 0 var(--sp-2);font:700 var(--fs-read)/1.3 var(--font-brand);letter-spacing:-.01em;word-spacing:-.2em}
:where(.doc) p{margin:var(--sp-2) 0}
:where(.doc) ul:not([class]),:where(.doc) ol:not([class]){margin:var(--sp-2) 0;padding-left:20px}
:where(.doc) :not([class])>li{margin:var(--sp-1) 0}
:where(.doc) a{color:var(--link);text-underline-offset:2px}
:where(.doc) a:hover{text-decoration-thickness:2px}
:where(.doc) code{font-family:var(--font-code);font-size:.92em;border-radius:var(--r-sm);padding:1px 5px;background:var(--surface-2);color:var(--code);overflow-wrap:anywhere}
:where(.doc) pre{margin:var(--sp-2) 0;padding:var(--sp-3);border-radius:var(--r-md);border:1px solid var(--line);background:var(--surface-2);color:var(--code);font:var(--fs-ui)/1.5 var(--font-code);white-space:pre-wrap;overflow-wrap:anywhere;user-select:all}
:where(.doc) pre code,.lead code,.closing-lead code,.footnote code{padding:0;background:none}
.h1-row{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2) var(--sp-3);margin:0 0 var(--sp-2)}
.h1-row h1{margin:0}
.lead{margin:0 0 var(--sp-5);max-width:688px;color:var(--muted)}
.footnote{max-width:688px;margin-top:var(--sp-6);color:var(--muted);font-size:var(--fs-ui)}
.kv{margin:var(--sp-3) 0}
.kv>div{display:grid;grid-template-columns:120px minmax(0,1fr);gap:var(--sp-4);padding:6px 0;border-bottom:1px solid var(--line-soft);font-size:var(--fs-ui)}
.kv>div:last-child{border-bottom:0}
.kv dt{color:var(--muted)}
.kv dd{margin:0;overflow-wrap:anywhere}
.kv dd>code{padding:0;background:none}
.table{width:100%;border-collapse:collapse;font-size:var(--fs-ui);line-height:1.45}
.table th,.table td{padding:10px var(--sp-3) 10px 0;border-bottom:1px solid var(--line-soft);text-align:left;vertical-align:top;overflow-wrap:anywhere}
.table th{padding-top:0;padding-bottom:var(--sp-2);border-bottom-color:var(--line);color:var(--muted);font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase;white-space:nowrap}
.table th:last-child,.table td:last-child{padding-right:0}
.table tr:last-child td{border-bottom:0}
.table td.n,.table th.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.table .sub{display:block;margin-top:2px;color:var(--muted);font-size:var(--fs-small)}
.notice .table{margin-top:var(--sp-3)}
.keep{white-space:nowrap}
@media (max-width:560px){
.table.stack thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.table.stack,.table.stack tbody,.table.stack tr,.table.stack td{display:block}
.table.stack tr{padding:var(--sp-3) 0;border-bottom:1px solid var(--line-soft)}
.table.stack tr:first-child{padding-top:0}
.table.stack tr:last-child{border-bottom:0;padding-bottom:0}
.table.stack td{position:relative;padding:3px 0;border:0;white-space:normal}
.table.stack td:first-child{font-weight:600}
.table.stack td[data-label],.table.cmp td+td{padding-left:128px;min-height:1.45em}
.table.stack td[data-label]::before,.table.cmp td+td::before{position:absolute;left:0;top:6px;width:124px;white-space:nowrap;color:var(--muted);font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase}
.table.stack td[data-label]::before{content:attr(data-label)}
.table.cmp td:nth-child(2)::before{content:"Built-in card"}
.table.cmp td:nth-child(3)::before{content:"This card"}
.kv>div{grid-template-columns:1fr;gap:0}
}
.doc .field{margin:0 0 var(--sp-4)}
.doc .field>label{display:block;margin:0 0 6px;font:600 var(--fs-micro)/1.2 var(--font-ui);letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.input{display:block;width:100%;height:var(--h-touch);margin:0;padding:0 var(--sp-3);border:1px solid var(--line-field);border-radius:var(--r-md);background:var(--surface-2);box-shadow:inset var(--shadow);color:var(--text);font:400 16px/1.2 var(--font-code);transition:border-color var(--t-fast) var(--ease),box-shadow var(--t-base) var(--ease)}
@supports (color:light-dark(currentColor,currentColor)){.input{background:light-dark(var(--surface-1),var(--surface-2))}}
select.input{font-family:var(--font-ui)}
.input::placeholder{color:var(--muted);font-family:var(--font-ui)}
.input:hover,.input.is-hover{border-color:var(--muted)}
.input:focus-visible,.input.is-focus{border-color:var(--accent-line);outline:2px solid var(--focus);outline-offset:2px;border-radius:var(--r-md);box-shadow:var(--glow-cyan)}
.input[aria-invalid="true"]{border-color:var(--rej-edge);box-shadow:inset 0 0 0 1px var(--rej-edge)}
.input[aria-invalid="true"]:focus-visible{outline-color:var(--rej-edge)}
.input:disabled{background:var(--surface-2);box-shadow:none;opacity:.45;cursor:not-allowed}
.field-hint{margin:6px 0 0;color:var(--muted);font-size:var(--fs-ui)}
.field-error{display:flex;align-items:flex-start;gap:6px;margin:6px 0 0;color:var(--rej);font-size:var(--fs-ui);font-weight:600}
.field-error svg.ic{margin-top:1px;color:var(--rej-edge)}
.check{display:flex;align-items:flex-start;gap:var(--sp-2);margin:var(--sp-4) 0;font-weight:400}
.check input{flex:none;width:18px;height:18px;margin:2px 0 0}
.actions{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-3) var(--sp-4);margin-top:var(--sp-5)}
.actions-note{flex:1 1 220px;margin:0;color:var(--muted);font-size:var(--fs-ui)}
input[type="hidden"]+.actions{margin-top:0}
@media (max-width:420px){.actions .btn-touch{flex:1 1 100%}}
.more{margin:var(--sp-4) 0;border-top:1px solid var(--line)}
.more>summary{display:flex;align-items:baseline;gap:var(--sp-3);padding:var(--sp-3) 0;font-weight:600;cursor:pointer;list-style:none}
.more>summary::-webkit-details-marker{display:none}
.more>summary::before{content:"▸";color:var(--muted);margin-right:var(--sp-2)}
.more[open]>summary::before{content:"▾"}
.more>summary>span:first-of-type{margin-right:auto}
.more>summary>span+span{color:var(--muted);font-size:var(--fs-ui);font-weight:400;text-align:right}
.doc .step-n{display:inline-grid;place-items:center;width:24px;height:24px;margin-right:var(--sp-2);padding-top:1px;border:1px solid var(--line);border-radius:var(--r-sm);background:var(--surface-2);font:700 var(--fs-ui)/1 var(--font-brand);letter-spacing:0;vertical-align:2px}
.pr-foot{position:relative;display:flex;flex:none;flex-wrap:wrap;align-items:baseline;gap:6px var(--sp-3);width:100%;padding-top:var(--sp-4);padding-bottom:var(--sp-5);color:var(--faint);font-size:var(--fs-small)}
.pr-foot::before{content:"";position:absolute;left:var(--sp-4);right:var(--sp-4);top:0;border-top:1px solid var(--line-soft)}
.pr-foot b{color:var(--muted);font:700 var(--fs-small)/1 var(--font-brand)}
.pr-foot .sp{flex:1 1 auto}
@media (max-width:359px){.pr-where .where-long{display:none}}`;

/** Everything a page inlines: the title face, the tokens, the base, the components and the document layer. */
export const UI_CSS = `${UI_FONT}\n${UI_TOKENS}\n${UI_BASE}\n${UI_COMPONENTS}\n${DOC_CSS}`;

/**
 * The icon paths: line icons on a 20 px grid (stroke 1.75, round caps and joins, `currentColor`); `{ fill: [...] }` is
 * a solid one. Server-rendered pages draw them with `iconSvg`, the browser kit with its `ic`.
 */
export const ICON = Object.freeze({
  check: 'M4.5 10.5l3.5 3.5 7.5-8',
  'check-circle': ['M10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15z', 'M6.8 10.3l2.2 2.2 4.2-4.6'],
  x: ['M5.5 5.5l9 9', 'M14.5 5.5l-9 9'],
  left: 'M12 4.5L6.5 10l5.5 5.5',
  right: 'M8 4.5l5.5 5.5L8 15.5',
  up: 'M4.5 12.5L10 7l5.5 5.5',
  down: 'M4.5 7.5L10 13l5.5-5.5',
  chev: 'M5.5 8l4.5 4.5L14.5 8',
  side: ['M2.5 5h6.5v10H2.5z', 'M11 5h6.5v10H11z'],
  flip: ['M3.5 7.5h12', 'M12.5 4.5l3 3-3 3', 'M16.5 12.5h-12', 'M7.5 9.5l-3 3 3 3'],
  single: 'M3 4.5h14v11H3z',
  zin: ['M8.5 3.5a5 5 0 1 0 0 10 5 5 0 0 0 0-10z', 'M12.2 12.2l4.3 4.3', 'M8.5 6.3v4.4', 'M6.3 8.5h4.4'],
  zout: ['M8.5 3.5a5 5 0 1 0 0 10 5 5 0 0 0 0-10z', 'M12.2 12.2l4.3 4.3', 'M6.3 8.5h4.4'],
  link: ['M8.6 11.4l2.8-2.8', 'M7.2 9.4l-1.6 1.6a2.6 2.6 0 0 0 3.7 3.7l1.6-1.6', 'M12.8 10.6l1.6-1.6a2.6 2.6 0 0 0-3.7-3.7L9.1 6.9'],
  pen: ['M13.6 3.9a1.9 1.9 0 0 1 2.7 2.7L7.5 15.4 4 16l.6-3.5z', 'M12.2 5.3l2.5 2.5'],
  box: ['M4 5h12v10H4z'],
  line: 'M3.5 13.5c2-4 4-5.5 5.5-3.5s3.5 2.5 7.5-4',
  pin: ['M10 17.5s5-4.6 5-8.6a5 5 0 1 0-10 0c0 4 5 8.6 5 8.6z', 'M10 10.4a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z'],
  undo: ['M7.5 4.5L4 8l3.5 3.5', 'M4.5 8H12a4 4 0 0 1 0 8h-2'],
  redo: ['M12.5 4.5L16 8l-3.5 3.5', 'M15.5 8H8a4 4 0 0 0 0 8h2'],
  info: ['M10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15z', 'M10 9.2v4.6', 'M10 6.4v.1'],
  send: ['M3.5 10h12', 'M11 5.5l4.5 4.5-4.5 4.5'],
  wand: ['M4 16l8.5-8.5', 'M11 6l3 3', 'M14.5 2.5v2.5', 'M15.75 3.75h-2.5', 'M5.5 3v2', 'M6.5 4h-2', 'M16 11.5v2', 'M17 12.5h-2'],
  refresh: ['M15.5 8.5A5.8 5.8 0 0 0 5 6.3', 'M4.5 3.5v3.2h3.2', 'M4.5 11.5A5.8 5.8 0 0 0 15 13.7', 'M15.5 16.5v-3.2h-3.2'],
  history: ['M3.6 10a6.4 6.4 0 1 0 1.9-4.5', 'M3.5 3.5v3.3h3.3', 'M10 7v3.3l2.3 1.4'],
  clock: ['M10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15z', 'M10 6v4.3l2.8 1.7'],
  trash: ['M4 6h12', 'M8 6V4.5h4V6', 'M5.5 6l.8 9.5h7.4l.8-9.5'],
  eye: ['M2 10s3-5.5 8-5.5 8 5.5 8 5.5-3 5.5-8 5.5S2 10 2 10z', 'M10 12.4a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8z'],
  eyeoff: ['M3 3l14 14', 'M8.4 4.7A8 8 0 0 1 10 4.5c5 0 8 5.5 8 5.5a14.6 14.6 0 0 1-2.4 3.1', 'M5.6 6.3C3.3 7.8 2 10 2 10s3 5.5 8 5.5a8 8 0 0 0 3.5-.8', 'M8.3 8.3a2.4 2.4 0 0 0 3.4 3.4'],
  kbd: ['M2.5 5.5h15v9h-15z', 'M5.5 8.5h.01', 'M8.5 8.5h.01', 'M11.5 8.5h.01', 'M14.5 8.5h.01', 'M6.5 11.5h7'],
  rail: ['M3 4.5h14v11H3z', 'M8 4.5v11'],
  plus: ['M10 4.5v11', 'M4.5 10h11'],
  chat: 'M3.5 4.5h13v9h-7l-3.5 3v-3h-2.5z',
  message: ['M3 4.5h14v9H9l-4 3v-3H3z'],
  note: ['M5 3h7l3 3v11H5z', 'M8 9h4', 'M8 12.5h4'],
  alert: ['M10 3.2l7.3 13H2.7z', 'M10 8.4v3.6', 'M10 14.2v.1'],
  'alert-circle': ['M10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15z', 'M10 6.5v4.5', 'M10 13.6v.1'],
  frames: ['M3 7h10v8.5H3z', 'M6.5 4.5H17V13'],
  star: 'M10 3.2l2.1 4.3 4.7.7-3.4 3.3.8 4.7-4.2-2.2-4.2 2.2.8-4.7-3.4-3.3 4.7-.7z',
  merge: ['M5 3.5v3.5a3 3 0 0 0 3 3h4a3 3 0 0 1 3 3v3.5', 'M15 3.5v3.5a3 3 0 0 1-3 3', 'M2.8 14.3L5 16.5l2.2-2.2'],
  split: ['M10 16.5V10', 'M10 10L5 5', 'M10 10l5-5', 'M5 8.5V5h3.5', 'M15 8.5V5h-3.5'],
  crown: ['M4 15h12', 'M4 12.8L2.9 6.4l4.3 3.2L10 4.4l2.8 5.2 4.3-3.2L16 12.8z'],
  trophy: ['M6.5 3.5h7v4.5a3.5 3.5 0 0 1-7 0z', 'M6.5 5H4v1.2A2.8 2.8 0 0 0 6.6 9', 'M13.5 5H16v1.2A2.8 2.8 0 0 1 13.4 9', 'M10 11.5v3', 'M7 16.5h6'],
  target: ['M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M10 13.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z', 'M10 10v.01'],
  game: ['M2.5 4.5h15v11h-15z', 'M5 7.2h3', 'M12 7.2h3', 'M7.5 12.8h5'],
  gamepad: ['M6.5 6h7a4.5 4.5 0 0 1 4.4 5.4l-.5 2.4a2 2 0 0 1-3.5.9L12.5 13h-5l-1.4 1.7a2 2 0 0 1-3.5-.9l-.5-2.4A4.5 4.5 0 0 1 6.5 6z', 'M6.5 8.5v3', 'M5 10h3'],
  image: ['M3 4.5h14v11H3z', 'M3 13l4-4 3 3 2-2 5 5', 'M13 7.5v.01'],
  play: { fill: ['M6.6 4.3v11.4c0 .7.8 1.1 1.3.7l8.4-5.7c.5-.3.5-1.1 0-1.4L7.9 3.6c-.5-.4-1.3 0-1.3.7z'] },
  stop: { fill: ['M6.6 5h6.8c.9 0 1.6.7 1.6 1.6v6.8c0 .9-.7 1.6-1.6 1.6H6.6c-.9 0-1.6-.7-1.6-1.6V6.6C5 5.7 5.7 5 6.6 5z'] },
  pause: { fill: ['M6.4 4.5h1.9c.6 0 1.1.5 1.1 1.1v8.8c0 .6-.5 1.1-1.1 1.1H6.4c-.6 0-1.1-.5-1.1-1.1V5.6c0-.6.5-1.1 1.1-1.1z', 'M11.7 4.5h1.9c.6 0 1.1.5 1.1 1.1v8.8c0 .6-.5 1.1-1.1 1.1h-1.9c-.6 0-1.1-.5-1.1-1.1V5.6c0-.6.5-1.1 1.1-1.1z'] },
  move: ['M10 2.5v15', 'M2.5 10h15', 'M7.5 5L10 2.5 12.5 5', 'M7.5 15l2.5 2.5 2.5-2.5', 'M5 7.5L2.5 10 5 12.5', 'M15 7.5l2.5 2.5-2.5 2.5'],
  rotate: ['M15.6 7.2A6.2 6.2 0 1 0 16.2 10', 'M16.2 3.8v3.6h-3.6'],
  resize: ['M3.5 16.5l13-13', 'M10.5 3.5h6v6', 'M9.5 16.5h-6v-6'],
  pointer: ['M5 3l10.5 6.2-4.6 1.2-2.2 4.6z'],
  grid: ['M3.5 3.5h13v13h-13z', 'M3.5 8h13', 'M3.5 12h13', 'M8 3.5v13', 'M12 3.5v13'],
  ruler: ['M7 2.5h6v15H7z', 'M7 5.5h3', 'M7 8.5h2', 'M7 11.5h3', 'M7 14.5h2'],
  tiles: ['M3.5 3.5h5.5v5.5h-5.5z', 'M11 3.5h5.5v5.5H11z', 'M3.5 11h5.5v5.5h-5.5z', 'M11 11h5.5v5.5H11z'],
  magnet: ['M5 4v6a5 5 0 0 0 10 0V4', 'M5 7.5h3', 'M12 7.5h3', 'M8 4v6a2 2 0 0 0 4 0V4'],
  globe: ['M10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15z', 'M2.5 10h15', 'M10 2.5c2.2 2 3.2 4.6 3.2 7.5s-1 5.5-3.2 7.5c-2.2-2-3.2-4.6-3.2-7.5s1-5.5 3.2-7.5z'],
  step: { fill: ['M5.5 4.8v10.4c0 .6.7 1 1.2.6l7-5.2c.4-.3.4-.9 0-1.2l-7-5.2c-.5-.4-1.2 0-1.2.6z', 'M14.6 4.5h1.2c.4 0 .7.3.7.7v9.6c0 .4-.3.7-.7.7h-1.2c-.4 0-.7-.3-.7-.7V5.2c0-.4.3-.7.7-.7z'] },
  playall: ['M3 5h8', 'M3 9h8', 'M3 13h4.5', 'M11.5 11v6l5-3z'],
  wave: ['M2.5 10h1', 'M5.5 7.5v5', 'M8.5 4.5v11', 'M11.5 7v6', 'M14.5 5.5v9', 'M17.5 9v2'],
  sound: ['M3 7.5h3l4.5-3.5v12L6 12.5H3z', 'M13.5 7.5a3.5 3.5 0 0 1 0 5', 'M15.7 5.3a6.6 6.6 0 0 1 0 9.4'],
  muted: ['M3 7.5h3l4.5-3.5v12L6 12.5H3z', 'M13.5 8l4 4', 'M17.5 8l-4 4'],
  download: ['M10 3.5v9', 'M6.5 9.5L10 13l3.5-3.5', 'M4 16.5h12'],
  cube: ['M10 2.8l6.5 3.6v7.2L10 17.2l-6.5-3.6V6.4z', 'M3.5 6.4L10 10l6.5-3.6', 'M10 10v7.2'],
  film: ['M3 4.5h14v11H3z', 'M8.2 7.6v4.8l4.1-2.4z'],
  file: ['M5 2.5h6.5L15 6v11.5H5z', 'M11.5 2.5V6H15'],
  flag: ['M5 17V3', 'M5 4h9l-1.5 3L14 10H5'],
  circle: ['M10 16a6 6 0 1 0 0-12 6 6 0 0 0 0 12z'],
  scale: ['M10 3.5v13', 'M6.5 16.5h7', 'M4.5 6.5h11', 'M4.5 6.5l-2.3 5.2a2.5 2.5 0 0 0 4.6 0z', 'M15.5 6.5l-2.3 5.2a2.5 2.5 0 0 0 4.6 0z'],
  shield: ['M10 2.8l6 2.2v4.7c0 3.6-2.6 6.2-6 7.5-3.4-1.3-6-3.9-6-7.5V5z', 'M7.3 10l1.9 1.9 3.6-3.8'],
  lock: ['M5 9h10v8H5z', 'M7 9V6.5a3 3 0 0 1 6 0V9'],
  key: ['M12.5 11.5a4 4 0 1 0-3.8-2.7L3 14.5V17h2.5v-2H8v-2l1.2-1.2a4 4 0 0 0 3.3-.3z', 'M13.5 6.5v.1'],
  home: ['M3 9.5 10 3l7 6.5', 'M5 8v9h10V8', 'M8.5 17v-5h3v5'],
  sparkle: ['M10 2.5l1.7 4.3 4.3 1.7-4.3 1.7L10 14.5l-1.7-4.3L4 8.5l4.3-1.7z', 'M15.5 13v3.5', 'M13.75 14.75h3.5'],
  search: ['M8.8 3.5a5.3 5.3 0 1 0 0 10.6 5.3 5.3 0 0 0 0-10.6z', 'M12.7 12.7l3.8 3.8'],
  tack: ['M7 3.5h6', 'M8.2 3.5v4.3L5.8 11h8.4l-2.4-3.2V3.5', 'M10 11v5.5'],
  grip: { fill: ['M7.4 4.4a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z', 'M12.6 4.4a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z', 'M7.4 8.7a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z', 'M12.6 8.7a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z', 'M7.4 13a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z', 'M12.6 13a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z'] },
  desktop: ['M2.5 4h15v9.5h-15z', 'M7 16.5h6', 'M10 13.5v3'],
  phone: ['M7 2.5h6a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 16V4A1.5 1.5 0 0 1 7 2.5z', 'M9.2 14.8h1.6'],
  phonel: ['M2.5 7a1.5 1.5 0 0 1 1.5-1.5h12A1.5 1.5 0 0 1 17.5 7v6a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 13z', 'M14.8 9.2v1.6'],
  fit: ['M3 7.5V3h4.5', 'M12.5 3H17v4.5', 'M17 12.5V17h-4.5', 'M7.5 17H3v-4.5'],
  fold: ['M6 3.5l4 3.5 4-3.5', 'M6 16.5l4-3.5 4 3.5'],
  unfold: ['M6 7l4-3.5L14 7', 'M6 13l4 3.5 4-3.5'],
  bolt: ['M11.2 2.5L4.8 11.2h4.7l-1 6.3 6.7-8.9h-4.8z'],
  more: { fill: ['M4.5 8.6a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8z', 'M10 8.6a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8z', 'M15.5 8.6a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8z'] },
  copy: ['M7 7h9.5v9.5H7z', 'M13 7V3.5H3.5V13H7'],
  book: ['M10 5.5C8.5 4.3 6.3 3.8 3 4v11.5c3.3-.2 5.5.3 7 1.5', 'M10 5.5c1.5-1.2 3.7-1.7 7-1.5v11.5c-3.3-.2-5.5.3-7 1.5', 'M10 5.5V17'],
  folder: ['M2.5 5.5a1 1 0 0 1 1-1h4l1.8 2h7.2a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z'],
  external: ['M11.5 3.5h5v5', 'M16.5 3.5l-7 7', 'M14.5 11.5v4a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h4'],
  toc: ['M3.5 5.5h.01', 'M7 5.5h9.5', 'M5.5 10h.01', 'M9 10h7.5', 'M5.5 14.5h.01', 'M9 14.5h7.5'],
  hash: ['M8.3 3.5l-1.6 13', 'M13.3 3.5l-1.6 13', 'M4 7.5h12.5', 'M3.5 12.5h12.5'],
  half: ['M10 16a6 6 0 1 0 0-12 6 6 0 0 0 0 12z', 'M10 7.2a2.8 2.8 0 0 1 0 5.6z'],
  quote: ['M4 15c2.3-.9 3.5-2.9 3.5-5.5V5.5H4V10h3.5', 'M11.5 15c2.3-.9 3.5-2.9 3.5-5.5V5.5h-3.5V10H15'],
  volume: ['M3.5 7.5h3l4-3.5v12l-4-3.5h-3z', 'M13.5 7.5a3.5 3.5 0 0 1 0 5', 'M15.6 5.4a6.5 6.5 0 0 1 0 9.2'],
  queue: ['M3.5 5h13', 'M3.5 10h8', 'M3.5 15h8', 'M14 11.5v5l3.5-2.5z'],
  prev: ['M5 4.5v11', 'M15.5 4.5L8 10l7.5 5.5z'],
  next: ['M15 4.5v11', 'M4.5 4.5L12 10l-7.5 5.5z'],
  'image-off': ['M3 3l14 14', 'M7.5 4.5h8a1 1 0 0 1 1 1v8', 'M15.5 15.5h-11a1 1 0 0 1-1-1v-10', 'M3.5 13.5l3.5-3.5 3 3'],
  swatch: ['M3.5 4.5h5v11h-5z', 'M8.5 6.3l4.4-2 3 6.6-7.4 3.4', 'M8.5 15.5h8', 'M6 12.5h.01'],
  // who did it: a person, the agent; and a run that branches off another (the Workshop)
  person: ['M10 10a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z', 'M3.8 17c.8-3 3.1-4.5 6.2-4.5s5.4 1.5 6.2 4.5'],
  paw: ['M10 17.2c-2.6 0-4.4-1.5-4.4-3.3 0-1.9 2-3.7 4.4-3.7s4.4 1.8 4.4 3.7c0 1.8-1.8 3.3-4.4 3.3z', 'M4.6 9.6a1.4 1.7 0 1 0 0-3.4 1.4 1.7 0 0 0 0 3.4z', 'M8.1 6.6a1.4 1.7 0 1 0 0-3.4 1.4 1.7 0 0 0 0 3.4z', 'M11.9 6.6a1.4 1.7 0 1 0 0-3.4 1.4 1.7 0 0 0 0 3.4z', 'M15.4 9.6a1.4 1.7 0 1 0 0-3.4 1.4 1.7 0 0 0 0 3.4z'],
  agent: ['M10 3.2v2.6', 'M5 6.3h10a1.3 1.3 0 0 1 1.3 1.3v6.2a1.3 1.3 0 0 1-1.3 1.3H5a1.3 1.3 0 0 1-1.3-1.3V7.6A1.3 1.3 0 0 1 5 6.3z', 'M7.6 10.1v1.4', 'M12.4 10.1v1.4'],
  fork: ['M5.6 3v14', 'M5.6 7.5c0 3.8 2.5 5 6.2 5h2.6', 'M12 10l2.5 2.5-2.5 2.5'],
});

/**
 * An icon as inline SVG (no `xmlns`: inline SVG in HTML needs none), `size` px square, with class `ic` and any `cls`.
 * A name that is not in `ICON` throws.
 */
export function iconSvg(name: string, size: number = 16, cls: string = ''): string {
  const def = Object.hasOwn(ICON, name) ? ICON[name as keyof typeof ICON] : null;
  if (!def) throw new Error(`ui-kit: no icon named "${name}"`);
  const solid = !Array.isArray(def) && typeof def === 'object';
  const paint = solid ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"';
  const paths = ([] as string[]).concat(solid ? def.fill : def).map((d) => `<path d="${d}"/>`).join('');
  return `<svg class="ic${cls ? ` ${cls}` : ''}" width="${size}" height="${size}" viewBox="0 0 20 20" ${paint} aria-hidden="true" focusable="false">${paths}</svg>`;
}

/**
 * The drawing of the mark: plugin/brand/pixelriver-logo.svg as inline SVG content, its ids renamed from `prl-` to `prm-`,
 * its title and comments left out, and `href` for `xlink:href`. A faceted drop in violet, indigo and cyan, drawn twice
 * (first with a wide stroke, so no hairline shows between neighbouring facets), and the black river through it.
 */
const MARK_BODY = '<defs><clipPath id="prm-drop"><path d="M128.1 13.3C141.4 26.8 155 40.1 168.4 53.5C179.7 64.8 192.8 77 201.9 89.9C214.3 107.4 221.2 128.2 220.3 149.7C220.1 153 219.6 156.1 219.2 159.4C219.2 160.1 219.2 160.9 219.1 161.6C218.2 166.5 215.5 176.2 213.2 180.5C212.6 181.6 211.3 182.5 210.9 183.7C210.4 184.8 210.5 186.2 210.1 187.3C208.1 192.2 202.8 199.7 199.4 203.9C181.5 226.3 154.8 238.8 126.1 238.4C98.9 238.1 73.7 224.7 56.6 203.9C47.3 192.6 40.6 178.4 37.6 164.1C32.2 137.4 38.7 110.8 54.9 89C57 86.1 59.5 83.5 61.8 80.7C70.2 70.5 79.7 61.2 89.2 51.9C102.2 39.1 114.9 26 128.1 13.3Z"/></clipPath><clipPath id="prm-in"><path d="M128 15.1C142.2 29.7 157.1 43.5 171.2 58.1C179.8 67 189.1 75.4 196.7 85.2C216.6 110.5 224.8 141.3 214.9 172.5C214.1 175 213.3 178.2 211.9 180.4C211.2 181.3 210 182.1 209.6 183.1C209.1 184.2 209.5 185.5 208.9 186.7C206.1 193.4 201.3 199.9 196.5 205.4C179.2 225.4 153.1 238.3 126.4 237.2C98.4 236.2 72.4 223.2 55.6 200.5C44.1 185 38 167.1 37 148C34.9 107.5 63.3 78.9 90.1 52.7C102.9 40.3 115.4 27.7 128 15.1Z"/></clipPath><linearGradient id="prm-g01" gradientUnits="userSpaceOnUse" x1="113.5" y1="26.4" x2="132.8" y2="42"><stop offset="0" stop-color="#603ddf"/><stop offset="0.5" stop-color="#6a48e1"/><stop offset="1" stop-color="#6158eb"/></linearGradient><linearGradient id="prm-g02" gradientUnits="userSpaceOnUse" x1="90.7" y1="48.7" x2="125.6" y2="56.1"><stop offset="0" stop-color="#7635d8"/><stop offset="0.5" stop-color="#7154ed"/><stop offset="1" stop-color="#557bf7"/></linearGradient><linearGradient id="prm-g03" gradientUnits="userSpaceOnUse" x1="119.6" y1="32.4" x2="163.2" y2="57.5"><stop offset="0" stop-color="#664ef1"/><stop offset="0.333" stop-color="#5a66f1"/><stop offset="0.667" stop-color="#4481f5"/><stop offset="1" stop-color="#2f91fa"/></linearGradient><linearGradient id="prm-g04" gradientUnits="userSpaceOnUse" x1="63.9" y1="70" x2="106.9" y2="72.2"><stop offset="0" stop-color="#341d96"/><stop offset="0.5" stop-color="#3a1e98"/><stop offset="1" stop-color="#4424a6"/></linearGradient><linearGradient id="prm-g05" gradientUnits="userSpaceOnUse" x1="109.6" y1="69.6" x2="130.9" y2="74.1"><stop offset="0" stop-color="#4a38c7"/><stop offset="0.5" stop-color="#4748d1"/><stop offset="1" stop-color="#404ed0"/></linearGradient><linearGradient id="prm-g07" gradientUnits="userSpaceOnUse" x1="154.5" y1="65" x2="171.8" y2="84.2"><stop offset="0" stop-color="#24b0fe"/><stop offset="1" stop-color="#358afc"/></linearGradient><linearGradient id="prm-g08" gradientUnits="userSpaceOnUse" x1="122.5" y1="80.8" x2="97.6" y2="82.1"><stop offset="0" stop-color="#4632ba"/><stop offset="1" stop-color="#4a2ab2"/></linearGradient><linearGradient id="prm-g09" gradientUnits="userSpaceOnUse" x1="79.1" y1="83.9" x2="58.6" y2="104.4"><stop offset="0" stop-color="#6c3dd3"/><stop offset="0.5" stop-color="#643bcc"/><stop offset="1" stop-color="#5934c0"/></linearGradient><linearGradient id="prm-g10" gradientUnits="userSpaceOnUse" x1="146.5" y1="73.7" x2="160.7" y2="117.5"><stop offset="0" stop-color="#3e30b4"/><stop offset="0.333" stop-color="#3d39b6"/><stop offset="0.667" stop-color="#374cc2"/><stop offset="1" stop-color="#3a51ce"/></linearGradient><linearGradient id="prm-g11" gradientUnits="userSpaceOnUse" x1="94.2" y1="93.4" x2="85.6" y2="134.3"><stop offset="0" stop-color="#944dee"/><stop offset="1" stop-color="#532fc2"/></linearGradient><linearGradient id="prm-g12" gradientUnits="userSpaceOnUse" x1="59.9" y1="107.1" x2="31.7" y2="135.2"><stop offset="0" stop-color="#4c2eb7"/><stop offset="1" stop-color="#2e1d8f"/></linearGradient><linearGradient id="prm-g13" gradientUnits="userSpaceOnUse" x1="167.7" y1="55.2" x2="215.3" y2="162.2"><stop offset="0" stop-color="#2bbcfe"/><stop offset="0.25" stop-color="#2fbbfe"/><stop offset="0.5" stop-color="#4097fd"/><stop offset="0.75" stop-color="#614edb"/><stop offset="1" stop-color="#5321ae"/></linearGradient><linearGradient id="prm-g14" gradientUnits="userSpaceOnUse" x1="74.8" y1="116.6" x2="67.4" y2="163.5"><stop offset="0" stop-color="#5031bb"/><stop offset="1" stop-color="#2f1c8f"/></linearGradient><linearGradient id="prm-g15" gradientUnits="userSpaceOnUse" x1="175.5" y1="94.2" x2="171.6" y2="170.1"><stop offset="0" stop-color="#1f7de4"/><stop offset="0.333" stop-color="#277fe7"/><stop offset="0.667" stop-color="#405dd6"/><stop offset="1" stop-color="#4e3ac3"/></linearGradient><linearGradient id="prm-g16" gradientUnits="userSpaceOnUse" x1="102.1" y1="85" x2="116.2" y2="219.4"><stop offset="0" stop-color="#33b5fe"/><stop offset="0.2" stop-color="#2dc0fe"/><stop offset="0.4" stop-color="#3aa8fe"/><stop offset="0.6" stop-color="#4875ef"/><stop offset="0.8" stop-color="#4642c5"/><stop offset="1" stop-color="#422aae"/></linearGradient><linearGradient id="prm-g17" gradientUnits="userSpaceOnUse" x1="77.3" y1="122.4" x2="34.1" y2="197.2"><stop offset="0" stop-color="#5948e9"/><stop offset="0.333" stop-color="#472eb6"/><stop offset="0.667" stop-color="#322295"/><stop offset="1" stop-color="#2f2194"/></linearGradient><linearGradient id="prm-g18" gradientUnits="userSpaceOnUse" x1="96.5" y1="90.9" x2="81.5" y2="233.2"><stop offset="0" stop-color="#258ff9"/><stop offset="0.25" stop-color="#328df9"/><stop offset="0.5" stop-color="#4858db"/><stop offset="0.75" stop-color="#532bb7"/><stop offset="1" stop-color="#5b2abb"/></linearGradient><linearGradient id="prm-g19" gradientUnits="userSpaceOnUse" x1="104.2" y1="189.2" x2="204.3" y2="210.5"><stop offset="0" stop-color="#635ff2"/><stop offset="0.25" stop-color="#5274f0"/><stop offset="0.5" stop-color="#4196f8"/><stop offset="0.75" stop-color="#32b3fe"/><stop offset="1" stop-color="#2cb4fd"/></linearGradient><linearGradient id="prm-g20" gradientUnits="userSpaceOnUse" x1="197.8" y1="206.9" x2="99.1" y2="233.3"><stop offset="0" stop-color="#2668d7"/><stop offset="0.25" stop-color="#345ace"/><stop offset="0.5" stop-color="#3d3fbc"/><stop offset="0.75" stop-color="#462bb1"/><stop offset="1" stop-color="#4826ad"/></linearGradient><g id="prm-s" stroke-linejoin="round"><path fill="url(#prm-g01)" stroke="url(#prm-g01)" d="M133.5 10.8L128 14L128 51.8L110.2 34.2L102.7 39.4L98.5 34.5L128.1 6.5L133.5 10.8Z"/><path fill="url(#prm-g02)" stroke="url(#prm-g02)" d="M98.5 34.5L84.8 48.2L88.1 51.6L108 71.9L128 51.8L110.2 34.2L102.7 39.4L98.5 34.5Z"/><path fill="url(#prm-g03)" stroke="url(#prm-g03)" d="M133.5 10.8L128 14L128 51.8L148.1 71.9L167.9 51.6L171.5 48.5L133.5 10.8Z"/><path fill="url(#prm-g04)" stroke="url(#prm-g04)" d="M84.8 48.2L56.5 77.5L60.2 81C62.2 82.8 65.7 82.7 68.1 83C69 83.1 69.9 83.2 70.9 83.3C71.4 83.3 72.8 83.5 72.3 83.5C71.4 83.5 70.5 83.4 69.5 83.4L77 84L95.8 86.2L95.2 84.8L108 71.9L88.1 51.6L84.8 48.2Z"/><path fill="url(#prm-g05)" stroke="url(#prm-g05)" d="M129.9 91.2L128.2 95.5L123 93.5L125.1 89.4L108 71.9L128 51.8L129.9 91.2Z"/><path fill="#3c5ad8" stroke="#3c5ad8" d="M128 51.8L148.1 71.9L129.9 91.2L128 51.8Z"/><path fill="url(#prm-g07)" stroke="url(#prm-g07)" d="M171.5 48.5L167.9 51.6L148.1 71.9L167.5 91.5L167.5 53L172.5 49.5L171.5 48.5Z"/><path fill="url(#prm-g08)" stroke="url(#prm-g08)" d="M95.8 86.2L123 93.5L125.1 89.4L108 71.9L95.2 84.8L95.8 86.2Z"/><path fill="url(#prm-g09)" stroke="url(#prm-g09)" d="M69.5 83.4C73.9 85.3 78.4 86.9 82.9 88.8L87 90.6L66.5 112.9L49.5 95.8L44.5 93L56.5 77.5L60.2 81C62.2 82.8 65.7 82.7 68.1 83C69 83.1 69.9 83.2 70.9 83.3C71.4 83.3 72.8 83.5 72.3 83.5C71.4 83.5 70.5 83.4 69.5 83.4Z"/><path fill="url(#prm-g10)" stroke="url(#prm-g10)" d="M129.9 91.2L128.2 95.5C139.7 99.9 148.5 108.3 152.5 119.8L163 119.8C163.7 119.8 164.6 119.7 165.1 119.1C167.1 116.9 167.6 97.9 167.6 94.1C167.6 93.2 167.5 92.5 167.5 91.5L148.1 71.9L129.9 91.2Z"/><path fill="url(#prm-g11)" stroke="url(#prm-g11)" d="M66.5 112.9L86 135.8C92 131.5 99.1 128.5 104.6 123.7C122 108.5 99.8 96.2 87 90.6L66.5 112.9Z"/><path fill="url(#prm-g12)" stroke="url(#prm-g12)" d="M44.5 93C35.7 104.3 26.4 126.7 28.2 141.2L36 143L66.5 112.9L49.5 95.8L44.5 93Z"/><path fill="url(#prm-g13)" stroke="url(#prm-g13)" d="M167.5 91.5C182.1 106.2 197.2 120.5 193.4 143.4C192.1 150.8 188.9 157.9 183.7 163.4C180.9 166.3 174.7 168.6 174.2 172.8L173 184.8C180.2 184.8 187.2 183.7 194.1 181.5C204.1 178.2 211.7 172.2 222.5 176.5C233.5 147.2 228 114.8 209.6 89.6C198.9 74.9 185.3 62.3 172.5 49.5L167.5 53L167.5 91.5Z"/><path fill="url(#prm-g14)" stroke="url(#prm-g14)" d="M66.5 112.9L86 135.8C75.9 142.8 67.8 152.7 64 164.5L66.5 112.9Z"/><path fill="url(#prm-g15)" stroke="url(#prm-g15)" d="M167.5 91.5C182.1 106.2 197.2 120.5 193.4 143.4C192.1 150.8 188.9 157.9 183.7 163.4C180.9 166.3 174.7 168.6 174.2 172.8L173 184.8C159.1 184.6 142.9 180 135.2 167.5C133.4 164.7 131.9 161.1 132.2 157.8C133.3 147.1 142.4 138.6 147.8 130C149.8 126.7 151.1 123.3 152.5 119.8L163 119.8C163.7 119.8 164.6 119.7 165.1 119.1C167.1 116.9 167.6 97.9 167.6 94.1C167.6 93.2 167.5 92.5 167.5 91.5Z"/><path fill="url(#prm-g16)" stroke="url(#prm-g16)" d="M69.5 83.4C73.9 85.3 78.4 86.9 82.9 88.8C87.3 89.2 85.8 89.1 87.8 89.2C88.3 89.2 88.9 89.1 89.5 89.2C97 90.5 109.7 96.5 115.6 101.3C137.1 118.8 111 131.7 100 143.4C91.4 152.5 84.7 164 85.6 176.9C85.7 178 86.8 183.3 86.6 183.8C86.4 184.8 87.6 184.4 86.1 183.7C92.1 199.3 101.8 211.7 118.2 217.2C120.3 217.9 124.1 219.6 126.2 218.2C128.1 216.9 128.4 212.5 129.5 210.5C110.6 199.4 100.3 176.5 112.1 156.4C113.6 153.8 114.7 150.6 118 150.5L132.2 157.8C133.3 147.1 142.4 138.6 147.8 130C149.8 126.7 151.1 123.3 152.5 119.8C148.5 108.3 139.7 99.9 128.2 95.5L123 93.5L95.8 86.2L77 84L69.5 83.4Z"/><path fill="url(#prm-g17)" stroke="url(#prm-g17)" d="M66.5 112.9L36 143L28.2 141.2C26.9 147 27.8 153.4 28.7 159.1C33.2 188 52.1 212.8 75.5 229.5L78.8 225.2C80.5 223 79.7 221.9 78 219.9C65.6 205.1 58 183.6 64 164.5L66.5 112.9Z"/><path fill="url(#prm-g18)" stroke="url(#prm-g18)" d="M82.9 88.8C87.3 89.2 85.8 89.1 87.8 89.2C88.3 89.2 88.9 89.1 89.5 89.2C97 90.5 109.7 96.5 115.6 101.3C137.1 118.8 111 131.7 100 143.4C91.4 152.5 84.7 164 85.6 176.9C85.7 178 86.8 183.3 86.6 183.8C86.4 184.8 87.6 184.4 86.1 183.7C87.5 198.8 94 213.1 105 223.8C107.3 226 123.8 237.3 123.9 237.5C124 238.1 124.1 238.8 124 239.5L123 246C105.7 245.3 89.6 239.6 75.5 229.5L78.8 225.2C80.5 223 79.7 221.9 78 219.9C65.6 205.1 58 183.6 64 164.5C67.8 152.7 75.9 142.8 86 135.8C92 131.5 99.1 128.5 104.6 123.7C122 108.5 99.8 96.2 87 90.6L82.9 88.8Z"/><path fill="url(#prm-g19)" stroke="url(#prm-g19)" d="M203.8 208.2L199.2 205.5C196.5 203.8 196.6 204.8 194.2 206.4C174.5 219.4 150.5 222.8 129.5 210.5C110.6 199.4 100.3 176.5 112.1 156.4C113.6 153.8 114.7 150.6 118 150.5L132.2 157.8C131.9 161.1 133.4 164.7 135.2 167.5C142.9 180 159.1 184.6 173 184.8C180.2 184.8 187.2 183.7 194.1 181.5C204.1 178.2 211.7 172.2 222.5 176.5C218.2 188.1 212.1 198.9 203.8 208.2Z"/><path fill="url(#prm-g20)" stroke="url(#prm-g20)" d="M203.8 208.2L199.2 205.5C196.5 203.8 196.6 204.8 194.2 206.4C174.5 219.4 150.5 222.8 129.5 210.5C128.4 212.5 128.1 216.9 126.2 218.2C124.1 219.6 120.3 217.9 118.2 217.2C101.8 211.7 92.1 199.3 86.1 183.7C87.5 198.8 94 213.1 105 223.8C107.3 226 123.8 237.3 123.9 237.5C124 238.1 124.1 238.8 124 239.5L123 246C157 247.3 181.4 233.1 203.8 208.2Z"/></g></defs><g clip-path="url(#prm-in)"><rect width="256" height="256" fill="#4f46e5"/><use href="#prm-s" stroke-width="3"/></g><g clip-path="url(#prm-drop)"><use href="#prm-s" stroke-width="0"/><path fill="#070707" d="M50.6 80.2C55.4 80.6 60.2 81.3 65.1 81.7C66.5 81.8 67.9 81.5 69.3 81.5C72.2 81.4 75.2 81.7 78.1 81.9C98 83.8 167.9 92.1 164.1 121.6C162.4 134 147.1 141.9 148.9 154.4C149.6 158.9 152.5 162.6 156 165.2C167.2 173.4 185.4 173.2 198.3 169.7C207.3 167.3 215.2 162.9 223.3 158.3C222.2 161.2 216.5 178.6 215.6 179.8C214.8 181 212.7 181.9 211.6 182.7C203.7 188.3 195.9 193.3 186.5 196C170.5 200.6 152.5 199.1 137.6 191.6C128.5 187 120.2 179.6 116.5 169.8C105.4 140.2 149.3 132.8 138.3 111.2C133.9 102.7 123.5 98.1 115 94.9C100 89.1 84.4 86.7 68.7 83.8C62.6 82.7 56.6 81.4 50.6 80.2Z"/></g>';

/**
 * The mark: the PixelRiver logo as inline SVG (no `xmlns`, no image). Its ids (`prm-drop`, `prm-in`, `prm-s` and the
 * gradients `prm-g01`…) are the same in every copy, so several marks on one page share them; a copy shown while the
 * first is not drawn renames its own (home-page.mts does for a review's top bar).
 * @param [size] px
 * @param [title] already-escaped text read out for the mark; without it the mark is hidden from readers
 */
export const MARK_SVG = (size: number = 24, title: string = ''): string => `<svg class="pr-mark" width="${size}" height="${size}" viewBox="0 0 256 256" ${title ? `role="img" aria-label="${title}"` : 'aria-hidden="true"'}>${MARK_BODY}</svg>`;

/** What the top bar says of a page when its caller names nothing: where it runs. */
const LOCAL_WHERE = '<span class="where-long">Local page</span><b>127.0.0.1</b>';

/**
 * The top bar of a document page, first in `<body class="doc">`: the mark, the name, and on the right a live dot and
 * what the page is.
 * @param [whereHtml] already-escaped HTML; a part in `<span class="where-long">` is dropped on the narrowest screens
 */
export const brandHeader = (whereHtml: string = LOCAL_WHERE): string =>
  `<header class="pr-bar"><div class="pr-bar-in">${MARK_SVG(26)}<span class="pr-name">PixelRiver</span><span class="pr-where"><i class="pr-dot"></i>${whereHtml}</span></div></header>`;

/**
 * The footer of a document page, last in `<body class="doc">`: the name, where the page runs, and on the right
 * `rightHtml` (until when the page stays open, for one).
 * @param [rightHtml] already-escaped HTML
 */
export const brandFooter = (rightHtml: string = ''): string =>
  `<footer class="pr-foot"><b>PixelRiver</b><span>Local page on this computer</span>${rightHtml ? `<span class="sp"></span><span>${rightHtml}</span>` : ''}</footer>`;
