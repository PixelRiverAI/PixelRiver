// The wiki viewer's media module in the browser, a function whose text ships into the Home page: home-page.mts sends
// it as `media` of the app's fourth argument, and the shell (./wiki-view.page.mjs) calls it wherever a page shows a
// picture, a sound, a video, a model, a font or a proof. It stays JavaScript so the text that ships is the text written
// here; wiki-media.page.d.mts declares its types, and tsconfig.page.json checks it as the browser code it is.

/**
 * The wiki's media, run with the review kit (K), Home's review parts (P: the media views, the 3D kit) and the shell's
 * context (ctx). Every media item (MediaRef) loads by its file address from Home's own origin. Pictures are figures
 * whose box is reserved before they load (pixel art at a whole-number scale, on the viewer's ground); sounds are rows
 * with lazily read waveforms that play through the viewer's one audio element and its dock; videos, models and fonts
 * are figures that wake up near the screen (one live 3D view at a time). Look closer is the review shell's light table
 * over the page, always night. Asking about an item goes through the asking module (`ctx.ask`).
 */
export const wikiMedia = function wikiMedia(K, P, ctx) {
  'use strict';
  const { h, fill, ic, clamp } = K;
  /** A sound larger than this is never decoded for its waveform (a flat line instead): it would hold the tab's memory. */
  const DECODE_MAX = 20 * 1024 * 1024;
  /** A list whose every sound is this small is a sound board: short sounds that play over the music. */
  const BOARD_MAX = 150 * 1024;
  /** The rows of a list that read their waveform as soon as they are on screen; later rows wait for a hover or a play. */
  const EAGER_ROWS = 8;
  /** Waveforms read at once. */
  const DECODES = 2;
  /** Pixel art is drawn at the largest whole-number scale that fits, at most this tall (CSS px). */
  const PX_MAX_H = 384;
  /** Any other picture is never drawn larger than this many times its file's size (smooth, so it would only blur). */
  const UP_MAX = 2;
  /** A painted sprite on the hero's sheet is never drawn larger than this (its large one beside it is drawn at ×2). */
  const TILE_UP = 1.5;
  /** A gallery shows this many items before Show all. */
  const SHOWN = 12;
  /** Wall covers read at once. */
  const COVERS = 3;
  /**
   * The hover peek draws a picture with a thumbnail from it on a screen of up to this many pixels per CSS px (a 2×
   * screen), at the size the thumbnail fills there: it never downloads the file.
   */
  const PEEK_RATIO = 2;
  /** The grounds and Look closer's views: each with its word, and the short word it keeps where room is short. */
  const GROUNDS = [['check', 'Checker', 'Check'], ['dark', 'Dark', 'Dark'], ['light', 'Light', 'Light']];
  const ZOOMS = [['fit', 'Fit'], [1, '1×'], [2, '2×'], [4, '4×'], [8, '8×']];
  const MODES = [['one', 'single', 'One', 'One'], ['side', 'side', 'Side by side', 'Side'], ['flip', 'flip', 'Flip', 'Flip']];
  const KINDS = ['image', 'audio', 'video', 'model', 'font'];
  const KIND_ICON = { image: 'image', audio: 'wave', video: 'film', model: 'cube', font: 'file', palette: 'swatch' };
  const KIND_SEG = { image: 'Pictures', audio: 'Sounds', video: 'Videos', model: 'Models', font: 'Fonts' };
  const KIND_WORDS = { image: ['picture', 'pictures'], sprite: ['sprite', 'sprites'], audio: ['sound', 'sounds'], track: ['track', 'tracks'], video: ['video', 'videos'], model: ['model', 'models'], font: ['font', 'fonts'] };
  /** Evidence by kind: its icon and the word the owner reads. */
  const REF = { capture: ['image', 'Picture'], scenario: ['playall', 'Test run'], browser: ['globe', 'Browser check'], perf: ['bolt', 'Speed check'], owner: ['star', 'Your call'] };
  /** Picture formats that may hold transparency: a figure looks once it has loaded, and shows the ground when it does. */
  const MAY_BE_CLEAR = /\.(png|webp|gif|svg|avif)$/i;
  const PANGRAM = 'The quick brown fox jumps over the lazy dog';
  /** How long an Ask waits for a view to load, or a sound's waveform to be read, before it says its picture can't be taken. */
  const SNAP_WAIT = 8000;

  const S = {
    ground: 'check', volume: 1, page: null, repeatList: false, primed: null,
    audio: null, player: null, pendingFrac: null, pausedForVideo: false, raf: 0, fade: 0,
    dock: null, dockMenu: null, dockPop: null, curSeen: new Set(),
    // waveFails: why a sound's waveform could not be read (its strip draws the flat line), by address
    waves: new Map(), waveFails: new Map(), durs: new Map(), wantQ: [], decoding: 0, decodeMost: 0, metaQ: [], probing: 0, coverQ: [], covering: 0,
    lazyIo: null, nearIo: null, seeIo: null, curIo: null, liveIo: null, ro: null,
    onLazy: new WeakMap(), onSee: new WeakMap(), px: new WeakMap(), jus: new WeakMap(), rows: new WeakMap(), fades: new WeakMap(),
    lists: new Set(), folders: [], live: null, videos: new Set(), look: null, seen: [], hero: new Map(), peek: null,
    tris: new Map(), faces: new Map(), n: new Map(), urls: [''], kit: null, M: null, heroes: new WeakMap(), galleries: new WeakMap(), ids: 0,
    // the Asks begun and the button of the one taking its picture; the pages left and closes (an Ask from before is late)
    asks: 0, asking: null, moves: 0,
    // the short sounds playing over the music (a pad, a short sound's chip): closing the wiki stops them
    shots: new Set(),
    // the player's files that did not load, as its error said them (a play that fails with it is not said again)
    told: 0,
    // what stands in a figure's place now, by the figure: the box of one that didn't load, the figure its Try again drew
    swapped: new WeakMap(),
  };

  // ------------------------------------------------------------------------------------------- small helpers
  const pretty = (m) => ctx.pretty(m.name);
  const kb = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : b >= 1024 ? Math.round(b / 1024) + ' KB' : b + ' B');
  const clock0 = (s) => K.clock(s, 0);
  /**
   * A sound's length as the owner reads it, as its view says its times (the media views' one way): a sound effect in
   * milliseconds or seconds ("70 ms", "1.25 s", "3.4 s"), anything longer as "1:04".
   */
  const lengthOf = (s) => kit().soundTimes(s).text(s);
  /**
   * A moment or a range of a video of length `dur`: in seconds with hundredths under 2 s ("0.02–0.06 s"), tenths under
   * 10 s ("1.2–3.4 s"), else as a clock ("0:12–0:18"). A sound's range is said as its view says it (soundTimes).
   */
  function spanOf(t0, t1, dur) {
    const d = dur || Math.max(t0, t1);
    if (d < 10) {
      const p = d < 2 ? 2 : 1;
      return (t1 > t0 ? t0.toFixed(p) + '–' + t1.toFixed(p) : t0.toFixed(p)) + ' s';
    }
    const c = (s) => K.clock(s, t1 - t0 < 2 && t1 > t0 ? 1 : 0);
    return t1 > t0 ? c(t0) + '–' + c(t1) : c(t0);
  }
  const minutes = (s) => Math.max(1, Math.round(s / 60)) + ' min';
  const pageOf = () => S.page || ctx.page();
  const isPx = (m) => Boolean(m && m.kind === 'image' && m.pixel);
  /**
   * The address a picture is drawn from where it shows small (a strip's thumbnail, a chip, a picture a line tall): its
   * thumbnail when the index gives one (MediaRef.thumb). Never pixel art's: pixel art is drawn crisp from its own
   * pixels, and a thumbnail is smoothed.
   */
  const smallUrl = (m) => (m.thumb && !isPx(m) ? m.thumb.url : m.url);
  /**
   * Point a picture drawn at `s` CSS px per pixel of its file (a tile, a Wall cover, a preview) at its thumbnail while
   * the thumbnail has a pixel for each of the screen's there: a srcset of the thumbnail at the density it has at that
   * size (`k` pixels per CSS px) and the file just above it, so the browser takes the thumbnail on a screen of up to `k`
   * pixels per CSS px and the file past that (a 2× screen stays sharp; a zoom or another screen chooses again). The
   * thumbnail is the src too: a browser counts the src as the 1× choice. A thumbnail drawn larger than itself even at 1×
   * is not offered; pixel art and a picture without a thumbnail load the file alone.
   */
  function fitSrc(img, m, s) {
    const t = m.thumb && !isPx(m) && m.w > 0 && s > 0 ? m.thumb : null;
    // two places, rounded down: a tile resized by a pixel keeps its srcset (a millionth over, so a size worked out to
    // give the thumbnail exactly 2 pixels each is not rounded down to 1.99 by the division's last bit)
    const k = t ? Math.floor((100 * t.w) / (m.w * s) + 1e-6) / 100 : 0;
    const set = t && k >= 1 ? t.url + ' ' + k.toFixed(2) + 'x, ' + m.url + ' ' + (k + 0.01).toFixed(2) + 'x' : null;
    const src = set && t ? t.url : m.url;
    if (img.getAttribute('srcset') !== set) {
      if (set) img.setAttribute('srcset', set);
      else img.removeAttribute('srcset');
    }
    if (img.getAttribute('src') !== src) img.setAttribute('src', src);
  }
  /** The CSS px per pixel of its file a picture is drawn at in its img box (by its object-fit, inside its padding); 0 when unknown. */
  function drawnScale(img, m) {
    const cs = getComputedStyle(img);
    const aw = img.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const ah = img.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (!(m.w > 0 && m.h > 0 && aw > 0 && ah > 0)) return 0;
    return cs.objectFit === 'cover' ? Math.max(aw / m.w, ah / m.h) : Math.min(aw / m.w, ah / m.h);
  }
  /**
   * A sprite: pixel art, or a small painted picture in a format that may be see-through (both sides 512 px or less).
   * A set of sprites goes on a contact sheet (pixel art crisp at whole-number scales, painted ones smooth, at most ×2).
   */
  const isSprite = (m) => isPx(m) || Boolean(m && m.kind === 'image' && !m.opaque && m.w && m.h && m.w <= 512 && m.h <= 512 && /\.(png|webp|gif|avif)$/i.test(m.name));
  /**
   * A picture that sits on the viewer's ground: pixel art, and one whose file may be see-through. One the index says no
   * pixel of is see-through (`opaque`: a photo, a frame, a sky) sits in a plain frame instead, never on the checker.
   */
  const onGround = (m) => Boolean(m && !m.opaque && (isPx(m) || MAY_BE_CLEAR.test(m.name)));
  const coarse = () => window.matchMedia('(pointer: coarse)').matches;
  const count = (k, word) => k + ' ' + (KIND_WORDS[word] ? KIND_WORDS[word][k === 1 ? 0 : 1] : word);
  const lastPart = (p) => String(p || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || String(p || '');
  const store = { get: (k) => ctx.store.get(k), set: (k, v) => ctx.store.set(k, v) };
  /** A field the owner types in: the media keys leave it alone. */
  const typing = (t) => t instanceof Element && Boolean(t.closest('input, select, textarea, [contenteditable="true"]'));
  /** What went wrong as the error says it, ending in a full stop ('' when it says nothing). */
  function whyOf(e) {
    const t = e && typeof e.message === 'string' ? e.message.trim() : typeof e === 'string' ? e.trim() : '';
    return t && !/[.!?]$/.test(t) ? t + '.' : t;
  }
  /** The three bars that move while a sound plays. */
  const eqEl = () => h('span', { class: 'wk-eq', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));
  /** Sounds that make a sound board: more than one, each a short sound (as a list draws them; else a playlist). */
  const isBoard = (sounds) => sounds.length > 1 && sounds.every((m) => m.bytes && m.bytes <= BOARD_MAX);
  /** A summary by kind: "16 sprites · 2 sounds"; sounds that make a playlist are its tracks ("13 tracks"). */
  function summary(items) {
    const out = [];
    for (const kind of KINDS) {
      const of = items.filter((m) => m.kind === kind);
      if (!of.length) continue;
      out.push(count(of.length, kind === 'image' && of.every(isPx) ? 'sprite' : kind === 'audio' && !isBoard(of) ? 'track' : kind));
    }
    return out.join(' · ');
  }
  /** A model's triangles: read by its live view, or by the 3D kit when it made its still (0 until one has). */
  function trisOf(m) {
    if (S.tris.has(m.url)) return S.tris.get(m.url);
    const st = S.M ? S.M.thumbStats(modelKey(m)) : null;
    return st && st.triangles ? st.triangles : 0;
  }
  /** What a picture says beside its name: "64×64 · 12 KB", and its scale when it is drawn crisp. */
  function factsOf(m, k) {
    const out = [];
    if (m.w && m.h) out.push(m.w + '×' + m.h);
    // a sound's length as the owner reads it: a sound effect in seconds ("0.07 s"), a track as a clock ("3:12")
    if (S.durs.has(m.url)) out.push(m.kind === 'audio' ? lengthOf(S.durs.get(m.url)) : clock0(S.durs.get(m.url)));
    if (m.kind === 'model' && trisOf(m)) out.push(trisOf(m).toLocaleString() + ' triangles');
    if (m.bytes) out.push(kb(m.bytes));
    if (k && k >= 2) out.push('×' + k);
    return out.join(' · ');
  }

  // ------------------------------------------------------------------------------------------- the review parts
  /** A review item (the media views' `im`) for a media item: one number per file address, kept for the wiki's life. */
  function imOf(m) {
    let n = S.n.get(m.url || m.name);
    if (!n) {
      n = S.urls.length;
      S.urls.push(m.url || '');
      S.n.set(m.url || m.name, n);
    }
    return { n, kind: m.kind, file: m.label, title: pretty(m), w: m.w || 0, h: m.h || 0, bytes: m.bytes || 0, duration: S.durs.get(m.url) || 0, palette: m.palette || null };
  }
  /** The ground a model is drawn on: the viewer's light ground, else the stage of what holds it (Look closer is night). */
  function groundColour() {
    if (S.ground === 'light') return '#fff';
    // Look closer's stage; inline, the night studio's own ground (the still's wash sits on it)
    if (S.look) return getComputedStyle(S.look.el.root).getPropertyValue('--stage').trim();
    return getComputedStyle(S.live ? S.live.stage : document.body).getPropertyValue(S.live ? '--surface-2' : '--stage').trim();
  }
  /** The 3D kit and the media views, made on first use (the grounds come with the index: kept once they have). */
  function kit() {
    if (!S.M) S.M = P.modelKit(K, ctx.env.nonce, (f) => f.url || '');
    if (!S.kit) {
      const shell = ctx.shell();
      const made = P.reviewMedia(K, S.M, {
        url: (n) => S.urls[n] || '',
        frameUrl: () => '',
        name: (im) => im.title,
        word: (im) => im.title,
        strip: () => (S.look ? S.look.el.strip : null),
        grounds: shell ? { light: [...shell.grounds.light], dark: [...shell.grounds.dark] } : { light: ['#fff', '#000'], dark: ['#000', '#fff'] },
        ground: groundColour,
      });
      if (!shell) return made;
      S.kit = made;
    }
    return S.kit;
  }

  // ------------------------------------------------------------------------------------------- watching
  /** Run `fn` once when `el` comes near the screen (600 px ahead). */
  function lazy(el, fn) {
    if (!S.lazyIo) return;
    S.onLazy.set(el, fn);
    S.lazyIo.observe(el);
  }
  /** Run `fn` once when `el` is close to the screen (150 px ahead): what costs bytes or time and is not needed sooner. */
  function near(el, fn) {
    if (!S.nearIo) return;
    S.onLazy.set(el, fn);
    S.nearIo.observe(el);
  }
  /** Run `fn(entry)` each time `el` enters or leaves the screen, until it returns true. */
  function watch(el, fn) {
    if (!S.seeIo) return;
    S.onSee.set(el, fn);
    S.seeIo.observe(el);
  }
  function observers() {
    S.lazyIo = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const fn = S.onLazy.get(e.target);
        S.lazyIo.unobserve(e.target);
        S.onLazy.delete(e.target);
        if (fn) fn();
      }
    }, { rootMargin: '600px 0px' });
    S.nearIo = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const fn = S.onLazy.get(e.target);
        S.nearIo.unobserve(e.target);
        S.onLazy.delete(e.target);
        if (fn) fn();
      }
    }, { rootMargin: '150px 0px' });
    S.seeIo = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const fn = S.onSee.get(e.target);
        if (fn && fn(e) === true) {
          S.seeIo.unobserve(e.target);
          S.onSee.delete(e.target);
        }
      }
    });
    // the playing sound's rows: the dock shows only while none of them is on screen (made by watchCurrent)
    S.curIo = curObserver(0, 0);
    // the live 3D view gives its context back once it leaves the screen
    S.liveIo = new IntersectionObserver((entries) => {
      for (const e of entries) if (!e.isIntersecting && S.live && S.live.stage === e.target) stopLive();
    });
    S.ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        if (S.px.has(e.target)) layoutPx(e.target);
        else if (S.jus.has(e.target)) layoutJustify(e.target);
        else if (S.rows.has(e.target)) paintRow(e.target);
        else if (S.fades.has(e.target)) S.fades.get(e.target)();
      }
    });
  }
  /**
   * A strip that scrolls (a film strip, a row of thumbnails, a seg too wide for its row) fades softly on each side that
   * has more, so an item cut at its edge reads as one of more (as a wide table does on a phone): its sides are marked on
   * a scroll, and again when the strip's size changes. Returns the marking, for a strip whose items change.
   */
  function fades(el) {
    const mark = () => {
      if (!el.isConnected) {
        if (S.ro) S.ro.unobserve(el);
        return;
      }
      const v = el.scrollHeight > el.clientHeight + 2 && el.scrollWidth <= el.clientWidth + 2;
      const at = v ? el.scrollTop : el.scrollLeft;
      const room = v ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
      el.classList.toggle('wk-fade-v', v);
      el.classList.toggle('wk-more-s', room > 2 && at > 2);
      el.classList.toggle('wk-more-e', room > 2 && at < room - 2);
    };
    el.classList.add('wk-fades');
    el.addEventListener('scroll', mark, { passive: true });
    S.fades.set(el, mark);
    if (S.ro) S.ro.observe(el);
    requestAnimationFrame(mark);
    return mark;
  }

  // ------------------------------------------------------------------------------------------- pictures
  /**
   * Pixel art in its box: the largest whole-number scale that fits the width and the height limit (a tile: its square;
   * a stage: its own height), crisp, with its ×N tag; a picture larger than its box scales down smoothly instead. Any
   * other picture on a stage (`smooth`) fits it smoothly, never past ×2.
   */
  function layoutPx(box) {
    const d = S.px.get(box);
    if (!d || !box.isConnected) return;
    const { m, pic, scale } = d;
    const cs = getComputedStyle(box);
    const aw = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    // a tile is a square as wide as its column: its width is its height too (never what its picture made it once)
    const side = box.clientWidth;
    const ah = d.square ? side - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) : d.stage ? box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) : d.maxH || PX_MAX_H;
    const w = m.w || d.nw || 0;
    const hh = m.h || d.nh || 0;
    if (!w || !hh || aw <= 0 || ah <= 0) return;
    if (d.smooth) {
      const f = Math.min(aw / w, ah / hh, d.up || UP_MAX);
      pic.style.width = Math.max(1, Math.round(w * f)) + 'px';
      pic.style.height = Math.max(1, Math.round(hh * f)) + 'px';
      d.k = 0;
      // a tile's picture from its thumbnail while that fills it (a stage's lead is the file itself)
      const img = d.square ? pic.querySelector('img') : null;
      if (img) fitSrc(img, m, f);
      return;
    }
    let k = Math.floor(Math.min(aw / w, ah / hh));
    // a sprite that fits its tile at ×1 once it uses the tile's air is drawn crisp at ×1, not a hair smaller and soft
    if (k < 1 && d.square && side >= w && side >= hh) k = 1;
    const s = k >= 1 ? k : Math.min(aw / w, ah / hh);
    pic.style.width = Math.max(1, Math.round(w * s)) + 'px';
    pic.style.height = Math.max(1, Math.round(hh * s)) + 'px';
    pic.classList.toggle('is-down', k < 1);
    d.k = k;
    if (scale) {
      scale.hidden = k < 2;
      scale.textContent = '×' + k;
    }
  }
  /** Whether a loaded picture has see-through pixels (read from a small copy): it then sits on the ground. */
  function seeThrough(img) {
    try {
      const c = document.createElement('canvas');
      c.width = 24;
      c.height = 24;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, 24, 24);
      const px = g.getImageData(0, 0, 24, 24).data;
      for (let i = 3; i < px.length; i += 4) if (px[i] < 250) return true;
    } catch {
      // a picture that cannot be read keeps its frame
    }
    return false;
  }
  /**
   * The picture element of a figure or a tile: lazy, decoded off the main thread, faded in once loaded. A figure loads
   * the file; a picture drawn small (`small`: a tile, which its layout points at the file where the thumbnail would not
   * fill it, fitSrc; a picture a line tall) starts from its thumbnail.
   */
  function picImg(m, alt, onLoad, small) {
    const img = h('img', { class: 'wk-img' + (isPx(m) ? ' px' : ''), src: small ? smallUrl(m) : m.url, alt: alt || pretty(m), loading: 'lazy', decoding: 'async', draggable: 'false', width: m.w || null, height: m.h || null });
    img.addEventListener('load', () => {
      img.classList.add('in');
      if (onLoad) onLoad(img);
    });
    return img;
  }
  /** A toolbar button: its icon and its word (icons alone on a touch screen, where the words would cover the picture). */
  const tbBtn = (icon, label, run, cls) => h('button', { class: 'tb' + (cls ? ' ' + cls : ''), type: 'button', 'aria-label': label, title: label, on: { click: (ev) => { ev.stopPropagation(); run(ev.currentTarget); } } }, ic(icon, 15), h('span', { class: 'wk-tbl', text: label }));
  /**
   * A figure's toolbar: Look closer, Ask (a picture of the item goes with it) and Mark it up. The figure is no tab stop.
   * It follows the figure's frame: over its top corner on a hover (fine pointers), under it beside the caption on touch,
   * where it would cover the picture's subject.
   */
  function toolbar(m, fig) {
    return h('div', { class: 'wk-figtb' }, tbBtn('fit', 'Look closer', (btn) => lookCloser({ media: m.id }, btn), 'wk-tblook'), tbBtn('pen', 'Ask', (btn) => askAbout(m, fig, btn)), tbBtn('box', 'Mark it up', (btn) => markUp(m, fig, btn)));
  }
  /**
   * A gallery tile's quick asks, shown on a hover: Ask and Mark it up (the tile itself opens Look closer, where E and D
   * ask from the keyboard, so these are no tab stops of their own).
   */
  function tileAsks(m, tile) {
    const b = (icon, label, run) => {
      const btn = tbBtn(icon, label, run, null);
      btn.tabIndex = -1;
      return btn;
    };
    return h('div', { class: 'wk-figtb wk-tiletb' }, b('pen', 'Ask', (btn) => askAbout(m, tile, btn)), b('box', 'Mark it up', (btn) => markUp(m, tile, btn)));
  }
  /** A figure's caption: the picture's words as a bold lead-in with its file, then the rest of its paragraph. */
  function captionOf(alt, label, rest) {
    const lead = alt ? [h('b', { class: 'wk-caplead', text: alt }), ' ', label ? h('span', { class: 'code wk-capfile', text: label }) : null] : null;
    const more = rest && rest.length ? rest : null;
    if (!lead && !more) return null;
    return h('figcaption', null, lead ? h('span', { class: 'wk-caphead' }, lead) : null, more ? h('span', { class: 'wk-captext' }, more) : null);
  }
  /**
   * A picture as a figure: its box reserved from its size, crisp pixel art on the ground, a photo in its frame. On a
   * stage (`o.stage`: the CSS height of the hero's lead) it is laid out in that fixed box, centred: pixel art at its
   * whole-number scale, any other picture fitted smoothly and never past ×2.
   */
  function imageFigure(m, o) {
    const px = isPx(m);
    const stage = typeof o.stage === 'string' ? o.stage : '';
    // a landscape picture from 1100 px wide breaks out of the measure (not inside the hero, which is wide already)
    const wide = o.wide === true || (o.wide !== false && !px && m.w >= 1100 && m.w > (m.h || 0));
    const scale = px ? h('span', { class: 'wk-scale', hidden: true }) : null;
    let fig = null;
    const img = picImg(m, o.alt, (el) => {
      if ((px || stage) && !m.w) {
        const d = S.px.get(frame);
        if (d) Object.assign(d, { nw: el.naturalWidth, nh: el.naturalHeight });
        layoutPx(frame);
      }
      // a picture the index could not vouch for looks once it has loaded (an opaque one is never on the ground)
      if (!px && onGround(m) && seeThrough(el)) {
        fig.classList.replace('photo', 'clear');
        frame.classList.add('wk-ground');
      }
    });
    img.addEventListener('error', () => failed(fig, m, o), { once: true });
    const pic = h('div', { class: 'wk-pic' }, img);
    const frame = h('div', { class: 'wk-frame' + (px && onGround(m) ? ' wk-ground' : ''), style: stage ? 'height:' + stage : null, on: { click: () => lookCloser({ media: m.id }, frame) } }, pic, scale);
    fig = h('figure', { class: 'wk-fig ' + (px ? 'px' : 'photo') + (wide ? ' wk-wide' : '') + (o.cls ? ' ' + o.cls : ''), 'data-m': m.id, 'data-label': m.label }, frame, o.caption || null);
    if (o.tb !== false) frame.after(toolbar(m, fig));
    if (px || stage) {
      S.px.set(frame, { m, pic, scale, maxH: o.maxH || PX_MAX_H, stage: Boolean(stage), smooth: !px });
      if (S.ro) S.ro.observe(frame);
    } else if (m.w && m.h) {
      // the box is reserved before the picture arrives: its own shape, a portrait at most 70% of the window tall
      pic.style.aspectRatio = m.w + ' / ' + m.h;
      pic.style.width = m.h > m.w ? 'min(100%, ' + ((70 * m.w) / m.h).toFixed(3) + 'vh, ' + m.w + 'px)' : 'min(100%, ' + m.w + 'px)';
    } else pic.classList.add('is-free');
    return fig;
  }
  /** A picture that failed to load gives way to the missing box, with Try again and Agent Chat. */
  function failed(fig, m, o) {
    if (!fig || !fig.isConnected) return;
    const box = missingBox(m.label, 'error', () => {
      const again = figure(m, o);
      if (again) {
        if (fig.hasAttribute('data-b')) again.setAttribute('data-b', fig.getAttribute('data-b'));
        box.replaceWith(again);
        S.swapped.set(box, again);
      }
    }, m, '', (btn) => askBroken(m, box, btn));
    if (fig.hasAttribute('data-b')) box.setAttribute('data-b', fig.getAttribute('data-b'));
    fig.replaceWith(box);
    S.swapped.set(fig, box);
  }
  /** What stands where `el` stood (a figure that didn't load: its box; a box tried again: its new figure), else `el`. */
  function inPlace(el) {
    let at = el;
    while (!at.isConnected && S.swapped.has(at)) at = S.swapped.get(at);
    return at;
  }
  /** An image inside running text: a thumbnail a line tall; a click opens Look closer. */
  function inPic(m, alt) {
    const b = h('button', { class: 'wk-inpic', type: 'button', 'data-m': m.id, 'data-alt': alt || '', 'aria-label': 'Look closer at ' + (alt || pretty(m)), title: alt || pretty(m) }, picImg(m, alt, null, true));
    b.addEventListener('click', () => lookCloser({ media: m.id }, b));
    return b;
  }

  /** A figure's extra class (the hero's lead figure, the cover's hero), for every kind alike. */
  const extraCls = (o) => (o.cls ? ' ' + o.cls : '');
  /** A media item as a figure of its kind. */
  function figure(m, o = {}) {
    if (!m) return null;
    if (m.kind === 'audio') return soundFigure(m, o);
    if (m.kind === 'video') return videoFigure(m, o);
    if (m.kind === 'model') return modelFigure(m, o);
    if (m.kind === 'font') return fontFigure(m, o);
    return imageFigure(m, o);
  }

  // ------------------------------------------------------------------------------------------- galleries
  /** A contact sheet of a few large sprites gets tiles as large as its sprites (up to 256 px), not the 112 px minimum. */
  const FEW = 4;
  /**
   * Sprites on a contact sheet: square tiles on the ground, each at a whole-number scale with its faint ×N (tiles of
   * one sheet may differ: a 12 px coin at ×9 beside a 64 px boss at ×1), its name under it.
   */
  function contactSheet(items, o = {}) {
    const tiles = items.map((m) => {
      const px = isPx(m);
      let btn = null;
      // a sprite whose size the index does not know is fitted once it has loaded (a known one is fitted as it is drawn)
      const pic = h('div', { class: 'wk-pic' }, picImg(m, pretty(m), !(m.w && m.h) ? (el) => {
        const d = btn ? S.px.get(btn) : null;
        if (d) Object.assign(d, { nw: el.naturalWidth, nh: el.naturalHeight });
        if (btn) layoutPx(btn);
      } : null, true));
      const scale = px ? h('span', { class: 'wk-scale', hidden: true, 'aria-hidden': 'true' }) : null;
      btn = h('button', { class: 'wk-ctbtn' + (onGround(m) ? ' wk-ground' : ''), type: 'button', 'data-m': m.id, 'data-label': m.label, 'aria-label': (o.pick ? 'Show ' : 'Look closer at ') + pretty(m), title: m.label }, pic, scale);
      // a pick says how it came: a press of Enter or Space on the tile (a click with no pointer) or a pointer's
      btn.addEventListener('click', (ev) => (o.pick ? o.pick(m, ev.detail === 0 ? 'key' : 'pointer') : lookCloser({ media: m.id }, btn)));
      // beside the large one (the hero's sheet), a painted sprite is drawn at most ×1.5: the large one, at ×2, is the
      // closer look
      S.px.set(btn, { m, pic, scale, square: true, smooth: !px, up: o.pick ? TILE_UP : UP_MAX });
      if (S.ro) S.ro.observe(btn);
      // the name under it is shown, not read: the tile's own name says it
      return h('div', { class: 'wk-ctile' }, btn, o.pick ? null : tileAsks(m, btn), h('span', { class: 'wk-cname', 'aria-hidden': 'true', text: pretty(m) }));
    });
    // the hero's sheet is one tab stop: a group that says how many it holds and that the arrows move along it
    const hint = o.pick ? h('span', { class: 'sr', id: 'wk-ctkeys-' + ++S.ids, text: 'Arrow keys move, Home and End go to the ends.' }) : null;
    const sheet = h('div', { class: 'wk-contact' + (o.big ? ' is-big' : ''), role: o.pick ? 'group' : null, 'aria-label': o.pick ? count(items.length, items.every(isPx) ? 'sprite' : 'image') : null, 'aria-describedby': hint ? hint.id : null }, tiles, hint);
    const big = Math.max(0, ...items.map((m) => Math.max(m.w || 0, m.h || 0)));
    if (!o.big && items.length <= FEW && big > 96) sheet.style.gridTemplateColumns = 'repeat(' + items.length + ',minmax(0,' + Math.min(256, big + 16) + 'px))';
    return sheet;
  }
  /** Pictures in justified rows (each row as tall as fits the width), at most 220 px tall (160 on a phone). */
  function justified(items) {
    let wrap = null;
    const tiles = items.map((m) => {
      const px = isPx(m);
      // a picture whose size the index does not know is laid out again once it has loaded
      const img = picImg(m, pretty(m), !(m.w && m.h) ? () => { if (wrap) layoutJustify(wrap); } : null, true);
      // pixel art says its whole-number scale here too, as on a contact sheet: a faint ×N in its corner
      const b = h('button', { class: 'wk-jtile' + (px ? ' is-px' : '') + (onGround(m) ? ' wk-ground' : ''), type: 'button', 'data-m': m.id, 'data-label': m.label, 'aria-label': 'Look closer at ' + pretty(m), title: m.label }, img, px ? h('span', { class: 'wk-scale', hidden: true, 'aria-hidden': 'true' }) : null);
      b.addEventListener('click', () => lookCloser({ media: m.id }, b));
      return b;
    });
    wrap = h('div', { class: 'wk-justify' }, tiles.map((b, i) => h('div', { class: 'wk-jcell' }, b, tileAsks(items[i], b))));
    S.jus.set(wrap, { items, tiles });
    if (S.ro) S.ro.observe(wrap);
    return wrap;
  }
  /**
   * A sprite in a justified tile: the largest whole-number scale that fits it (with a little air when there is room),
   * crisp and centred on the ground; a sprite larger than its tile scales down smoothly instead.
   */
  function pxTile(t, m, tw, th) {
    const img = t.querySelector('img');
    const w = m.w || (img instanceof HTMLImageElement ? img.naturalWidth : 0);
    const hh = m.h || (img instanceof HTMLImageElement ? img.naturalHeight : 0);
    if (!(img instanceof HTMLImageElement) || !w || !hh) return;
    const air = 6;
    let k = Math.floor(Math.min((tw - 2 * air) / w, (th - 2 * air) / hh));
    if (k < 1) k = Math.floor(Math.min(tw / w, th / hh));
    const s = k >= 1 ? k : Math.min(tw / w, th / hh);
    img.style.width = Math.max(1, Math.round(w * s)) + 'px';
    img.style.height = Math.max(1, Math.round(hh * s)) + 'px';
    t.classList.toggle('is-down', k < 1);
    t.setAttribute('data-k', String(k >= 1 ? k : 0));
    const tag = t.querySelector('.wk-scale');
    if (tag instanceof HTMLElement) {
      tag.hidden = k < 2;
      tag.textContent = '×' + k;
    }
  }
  /**
   * Another picture in a justified tile fills it (cropped a little to its box) while that draws it about its own size or
   * smaller. A small one (a painted sprite, a particle) would come out blurred and many times its size there: it sits
   * centred instead, at most ×2, smooth, on the tile's ground.
   */
  function smallTile(t, m, tw, th) {
    const img = t.querySelector('img');
    if (!(img instanceof HTMLImageElement)) return;
    const w = m.w || img.naturalWidth;
    const hh = m.h || img.naturalHeight;
    if (!w || !hh) return;
    const small = Math.max(tw / w, th / hh) > 1.2;
    t.classList.toggle('is-small', small);
    if (!small) {
      img.style.width = '';
      img.style.height = '';
      // it covers its tile: drawn at the larger of the two scales
      fitSrc(img, m, Math.max(tw / w, th / hh));
      return;
    }
    const air = 6;
    const s = Math.max(0.01, Math.min((tw - 2 * air) / w, (th - 2 * air) / hh, UP_MAX));
    img.style.width = Math.max(1, Math.round(w * s)) + 'px';
    img.style.height = Math.max(1, Math.round(hh * s)) + 'px';
    fitSrc(img, m, s);
  }
  /**
   * Justified rows: each row as tall as fills the width. A small picture that is no pixel art (never drawn past ×2)
   * gets a tile about as wide as it is drawn there, its air included, not its own shape at the row's height: its tile
   * hugs it, instead of leaving it a speck in a large empty tile.
   */
  function layoutJustify(wrap) {
    const d = S.jus.get(wrap);
    const W = wrap.clientWidth;
    if (!d || !W) return;
    const target = ctx.size() === 'P' ? 160 : 220;
    const gap = 8;
    const air = 6;
    const aspect = (m) => {
      if (!(m.w && m.h)) return 4 / 3;
      const own = clamp(m.w / m.h, 0.4, 4);
      if (isPx(m) || (target - 2 * air) / m.h <= UP_MAX) return own;
      return clamp((m.w * UP_MAX + 2 * air) / target, 0.2, own);
    };
    let row = [];
    let sum = 0;
    let last = target;
    const put = (list, hh) => list.forEach((i) => {
      const t = d.tiles[i];
      const m = d.items[i];
      const tw = Math.floor(aspect(m) * hh);
      const th = Math.floor(hh);
      t.style.width = tw + 'px';
      t.style.height = th + 'px';
      if (isPx(m)) pxTile(t, m, tw, th);
      else smallTile(t, m, tw, th);
    });
    d.items.forEach((m, i) => {
      row.push(i);
      sum += aspect(m);
      if (sum * target + gap * (row.length - 1) >= W) {
        last = (W - gap * (row.length - 1) - 1) / sum;
        put(row, last);
        row = [];
        sum = 0;
      }
    });
    // a last row that does not fill the width keeps the height of the row above it (no taller orphan)
    if (row.length) put(row, Math.min(target, last));
  }
  /** Other kinds in a list: a card each (its still, its name), opening Look closer. */
  function mediaCards(items) {
    return h('div', { class: 'wk-mcards' }, items.map((m) => {
      const th = thumbOf(m);
      const facts = h('span', { class: 'wk-mcfacts', text: factsOf(m) });
      // a model's card learns its triangles with its still
      th.addEventListener('pixelriver-still', () => { facts.textContent = factsOf(m); });
      const b = h('button', { class: 'wk-mcard', type: 'button', 'data-m': m.id, title: m.label }, h('span', { class: 'wk-mcthumb' }, th), h('span', { class: 'wk-mcname', text: pretty(m) }), facts);
      b.addEventListener('click', () => lookCloser({ media: m.id }, b));
      return b;
    }));
  }
  /**
   * Pictures that go on a contact sheet: all pixel art, or a set of sprites (4 in 5 of them or more: a sprites folder
   * holds a few larger pictures too, each fitted to its tile there).
   */
  const sheetFor = (pics) => pics.every(isPx) || (pics.length > 1 && pics.filter(isSprite).length >= 0.8 * pics.length);
  /**
   * Several media items: pictures tile (a contact sheet when they are sprites), sounds become a playlist (a sound board
   * when all are short), other kinds become cards. More than 12 pictures show 12, then Show all.
   */
  function group(items, o) {
    const pics = items.filter((m) => m.kind === 'image');
    const sounds = items.filter((m) => m.kind === 'audio');
    const others = items.filter((m) => m.kind !== 'image' && m.kind !== 'audio');
    const parts = h('div', { class: 'wk-gparts' });
    const box = h('div', { class: 'wk-gpics' });
    const drawPics = (all) => {
      const list = all ? pics : pics.slice(0, SHOWN);
      const more = pics.length - list.length;
      fill(box, sheetFor(pics) ? contactSheet(list) : justified(list), more > 0 ? h('button', { class: 'linkbtn wk-showall', type: 'button', on: { click: () => { drawPics(true); ctx.relayout(); } } }, ic('grid', 15), 'Show all ' + pics.length) : null);
    };
    if (pics.length) {
      drawPics(false);
      parts.append(box);
      // the files past the first twelve, for showFile: which it holds, and drawing them all
      if (pics.length > SHOWN) S.galleries.set(box, { has: (label) => pics.some((m) => m.label === label), all: () => drawPics(true) });
    }
    if (sounds.length) parts.append(soundList(sounds, { more: o.more || 0 }));
    if (others.length) parts.append(mediaCards(others));
    // a list of sounds says its count in its own head
    const word = o.caption || o.noCaption || (!pics.length && !others.length) ? null : pics.length && !sounds.length && !others.length ? count(pics.length, pics.every(isPx) ? 'sprite' : 'image') : summary(items);
    return h('figure', { class: 'wk-fig wk-gallery wk-gmulti' + (pics.length ? ' wk-wide' : ''), 'data-label': '' }, parts, o.caption ? h('figcaption', null, o.caption) : word ? h('figcaption', { class: 'wk-gcount', text: word }) : null);
  }
  /**
   * The compact file index an asset page's body shows for files its Files hero already shows: a click selects one there.
   * A sound says its length and size ("0.07 s · 2 KB"), its length read once the index comes near.
   */
  function filesIndex(items, page) {
    const ul = h('ul', { class: 'wk-files' }, items.map((m) => h('li', null, h('button', { class: 'wk-fidx', type: 'button', 'data-m': m.id, 'data-src': m.kind === 'audio' ? m.url : null, title: m.label, on: { click: () => heroPick(page, m.id, true) } }, ic(KIND_ICON[m.kind] || 'file', 16), h('span', { class: 'wk-fname', text: pretty(m) }), h('span', { class: 'wk-ffacts', text: factsOf(m) })))));
    const sounds = items.filter((m) => m.kind === 'audio');
    if (sounds.length) lazy(ul, () => sounds.forEach(wantDur));
    return ul;
  }

  // ------------------------------------------------------------------------------------------- sound: waveforms
  /** Read a sound's waveform (at most two at once): its columns are kept by address, the decoded sound is dropped. */
  function wantWave(m, soon) {
    if (!m || m.kind !== 'audio' || S.waves.has(m.url)) return;
    if (m.bytes > DECODE_MAX) {
      S.waves.set(m.url, 'flat');
      paintUrl(m.url);
      return;
    }
    const at = S.wantQ.findIndex((q) => q.url === m.url);
    if (at >= 0 && !soon) return;
    if (at >= 0) S.wantQ.splice(at, 1);
    if (soon) S.wantQ.unshift(m);
    else S.wantQ.push(m);
    pumpWaves();
  }
  function pumpWaves() {
    while (S.decoding < DECODES && S.wantQ.length) {
      const m = S.wantQ.shift();
      if (S.waves.has(m.url)) continue;
      S.decoding += 1;
      S.decodeMost = Math.max(S.decodeMost, S.decoding);
      S.waves.set(m.url, 'reading');
      decodeWave(m).finally(() => {
        S.decoding -= 1;
        pumpWaves();
      });
    }
  }
  /**
   * A sound's waveform read from its file. One that cannot be read draws the flat line, and why is kept (waveFails): an
   * Ask about the sound says it rather than send a picture of a silence the sound may not have.
   */
  async function decodeWave(m) {
    try {
      const res = await fetch(m.url, { credentials: 'same-origin' });
      if (!res.ok) throw new Error('the file did not load (HTTP ' + res.status + ')');
      const buf = await res.arrayBuffer();
      // read at 8 kHz: a waveform needs no more, and a long track stays small while it is read
      const ac = new OfflineAudioContext(1, 1, 8000);
      const ab = await ac.decodeAudioData(buf);
      const { cols, duration } = K.waveCols(ab, 480);
      S.waves.set(m.url, { cols, dur: duration });
      if (!S.durs.has(m.url) && Number.isFinite(duration)) setDur(m.url, duration);
    } catch (e) {
      S.waves.set(m.url, 'flat');
      S.waveFails.set(m.url, whyOf(e));
    }
    paintUrl(m.url);
  }
  /** A sound's length from its metadata alone (at most three asked at once), for rows and a playlist's total. */
  function wantDur(m) {
    if (!m || S.durs.has(m.url) || S.metaQ.some((q) => q.url === m.url)) return;
    S.metaQ.push(m);
    pumpDurs();
  }
  function pumpDurs() {
    while (S.probing < 3 && S.metaQ.length) {
      const m = S.metaQ.shift();
      if (S.durs.has(m.url)) continue;
      S.probing += 1;
      const a = new Audio();
      a.preload = 'metadata';
      const done = () => {
        if (Number.isFinite(a.duration) && a.duration > 0) setDur(m.url, a.duration);
        a.removeAttribute('src');
        a.load();
        S.probing -= 1;
        pumpDurs();
      };
      a.addEventListener('loadedmetadata', done, { once: true });
      a.addEventListener('error', done, { once: true });
      a.src = m.url;
    }
  }
  function setDur(url, s) {
    S.durs.set(url, s);
    const root = ctx.hosts() ? ctx.hosts().root : null;
    if (root) for (const el of root.querySelectorAll('.wk-track[data-src="' + CSS.escape(url) + '"] .wk-dur, .wk-thsound[data-src="' + CSS.escape(url) + '"] .wk-thdur')) el.textContent = lengthOf(s);
    if (root) {
      for (const el of root.querySelectorAll('.wk-fidx[data-src="' + CSS.escape(url) + '"]')) {
        const page = pageOf();
        const m = page ? page.media[Number(el.getAttribute('data-m'))] : null;
        const facts = el.querySelector('.wk-ffacts');
        if (m && m.url === url && facts) facts.textContent = factsOf(m);
      }
    }
    for (const pl of [...S.lists]) {
      if (!pl.el.isConnected) S.lists.delete(pl);
      else listMeta(pl);
    }
  }
  /** A sound's strip on its canvas: thin bars from its columns, the played part in the accent ink, the rest quiet. */
  function paintStrip(canvas, url, at, trim) {
    const known = S.waves.get(url);
    // what the strip shows, for checks: the waveform, the waiting comb, or the flat line of a sound never read
    canvas.setAttribute('data-wave', known === 'flat' ? 'flat' : known && typeof known === 'object' ? 'wave' : 'wait');
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.max(1, Math.round(r.width * dpr));
    const H = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, W, H);
    const css = getComputedStyle(canvas);
    const played = css.getPropertyValue('--accent-text').trim();
    const rest = css.getPropertyValue('--faint').trim();
    const wave = S.waves.get(url);
    const mid = H / 2;
    const step = 3 * dpr;
    const bw = 2 * dpr;
    const n = Math.max(1, Math.floor(W / step));
    if (wave === 'flat') {
      // never read (a file too large to hold, or one that would not decode): a flat line, the played part drawn over it
      g.fillStyle = rest;
      g.fillRect(0, mid - dpr, W, 2 * dpr);
      g.fillStyle = played;
      g.fillRect(0, mid - dpr, W * at, 2 * dpr);
      return;
    }
    if (!wave || typeof wave === 'string') {
      // not read yet (it waits for a hover, a play or its turn): an even, faint comb of bars where the waveform will be
      const waiting = css.getPropertyValue('--line').trim();
      const amp = Math.max(2 * dpr, Math.round(H * 0.42));
      g.beginPath();
      g.fillStyle = waiting;
      for (let i = 0; i < n; i++) if ((i + 0.5) / n > at) g.roundRect(i * step, mid - amp / 2, bw, amp, bw / 2);
      g.fill();
      g.beginPath();
      g.fillStyle = played;
      for (let i = 0; i < n; i++) if ((i + 0.5) / n <= at) g.roundRect(i * step, mid - amp / 2, bw, amp, bw / 2);
      g.fill();
      return;
    }
    const cols = wave.cols;
    // a pad (`trim`, never a position on it) draws its sound without the silence before and after it, as loud as its
    // own loudest: a sound effect's shape across the whole pad, not a spike at its start and a line of dots
    let c0 = 0;
    let c1 = cols.length / 2;
    let norm = 1;
    if (trim) {
      const amp = (j) => ((cols[2 * j + 1] || 0) - (cols[2 * j] || 0)) / 2;
      let top = 0;
      for (let j = 0; j < c1; j++) top = Math.max(top, amp(j));
      if (top > 0) norm = 1 / top;
      // what would draw as the least bar (a tenth of its loudest or less) is the silence round it
      while (c0 < c1 - 1 && amp(c0) < top * 0.1) c0 += 1;
      while (c1 - 1 > c0 && amp(c1 - 1) < top * 0.1) c1 -= 1;
      // never stretched past ten times the sound's own length on the pad
      c1 = Math.min(cols.length / 2, Math.max(c1, c0 + Math.ceil(cols.length / 20)));
    }
    const per = (c1 - c0) / n;
    // a loud, mastered track is eased toward its quiet end so it still shows its shape; a short sound (a sound effect,
    // a pad) is drawn as it decays, each its own shape at a glance
    const ease = wave.dur > 0 && wave.dur < 3 ? 0.8 : 1.7;
    for (const pass of [0, 1]) {
      g.fillStyle = pass ? played : rest;
      g.beginPath();
      for (let i = 0; i < n; i++) {
        if ((i + 0.5) / n <= at ? !pass : pass) continue;
        let lo = 0;
        let hi = 0;
        for (let j = c0 + Math.floor(i * per); j < c0 + Math.max(Math.floor(i * per) + 1, Math.floor((i + 1) * per)); j++) {
          lo = Math.min(lo, cols[2 * j] || 0);
          hi = Math.max(hi, cols[2 * j + 1] || 0);
        }
        const amp = Math.max(2 * dpr, Math.pow(Math.min(1, ((hi - lo) / 2) * norm), ease) * (H - 2 * dpr));
        g.roundRect(i * step, mid - amp / 2, bw, amp, bw / 2);
      }
      g.fill();
    }
  }
  /** A row's strip and its position, as the player stands. */
  function paintRow(row) {
    const d = S.rows.get(row);
    if (!d || !row.isConnected) return;
    const cur = S.player && S.player.url === d.m.url && S.audio;
    const dur = cur && Number.isFinite(S.audio.duration) ? S.audio.duration : S.durs.get(d.m.url) || 0;
    const t = cur ? S.audio.currentTime || 0 : 0;
    const at = dur ? clamp(t / dur, 0, 1) : 0;
    paintStrip(d.canvas, d.m.url, at, Boolean(d.pad));
    d.range.value = String(Math.round(at * 1000));
    d.range.setAttribute('aria-valuetext', dur ? kit().soundTimes(dur).text(t) + ' of ' + lengthOf(dur) : clock0(t) + ' of …');
  }
  function paintUrl(url) {
    const hosts = ctx.hosts();
    if (!hosts) return;
    for (const row of hosts.root.querySelectorAll('.wk-track[data-src="' + CSS.escape(url) + '"], .wk-pad[data-src="' + CSS.escape(url) + '"]')) {
      if (S.rows.has(row)) paintRow(row);
    }
    if (S.look && S.look.el) for (const c of S.look.el.strip.querySelectorAll('canvas[data-src="' + CSS.escape(url) + '"]')) paintStrip(c, url, 0);
    // a Wall card's sound cover draws its waveforms in the accent ink
    for (const c of hosts.col.querySelectorAll('.wk-wsound canvas[data-src="' + CSS.escape(url) + '"]')) paintStrip(c, url, 1);
  }

  // ------------------------------------------------------------------------------------------- sound: rows and lists
  /**
   * A sound as a row: its play button, its name, its waveform (a click seeks), its length and a quiet Ask. The first
   * rows of a list read their waveform once on screen; later ones on a hover (fine pointers) or a play.
   */
  function trackRow(m, list, i, o = {}) {
    const name = pretty(m);
    const playBtn = h('button', { class: 'wk-play', type: 'button', 'aria-label': 'Play ' + name, on: { click: () => playOrToggle(m, list) } }, ic('play', 18));
    const canvas = h('canvas', { class: 'wk-wavec', 'aria-hidden': 'true' });
    const range = h('input', { class: 'sr', type: 'range', min: '0', max: '1000', step: '1', value: '0', 'aria-label': 'Position in ' + name });
    range.addEventListener('input', () => seekTo(m, list, Number(range.value) / 1000));
    const wave = h('div', { class: 'wk-wave' }, canvas, range);
    wave.addEventListener('pointerdown', (ev) => {
      if (ev.button) return;
      const r = wave.getBoundingClientRect();
      if (r.width) seekTo(m, list, clamp((ev.clientX - r.left) / r.width, 0, 1));
    });
    // Ask while the track plays (or waits paused part way) takes the moment with it: "at 0:24"
    const ask = h('button', { class: 'wk-trkask', type: 'button', 'aria-label': 'Ask about ' + name, title: 'Ask', on: { click: (ev) => askAbout(m, row, ev.currentTarget, momentOf(m)) } }, ic('pen', 15));
    // Look closer: its waveform large, a range to ask about, Ask and Mark it up
    const look = h('button', { class: 'wk-trkask wk-trklook', type: 'button', 'aria-label': 'Look closer at ' + name, title: 'Look closer', on: { click: (ev) => lookCloser({ media: m.id }, ev.currentTarget) } }, ic('fit', 15));
    const row = h('div', { class: 'wk-track' + (o.solo ? ' is-solo' : ''), 'data-src': m.url, 'data-m': m.id, 'data-label': m.label },
      playBtn,
      h('span', { class: 'wk-tname' }, o.n ? h('span', { class: 'wk-tn', text: String(o.n) }) : null, eqEl(), h('span', { class: 'wk-tt', text: name, title: m.label })),
      wave,
      h('span', { class: 'wk-dur', text: S.durs.has(m.url) ? lengthOf(S.durs.get(m.url)) : '' }),
      look,
      ask);
    S.rows.set(row, { m, canvas, range, playBtn, list });
    if (S.ro) S.ro.observe(row);
    if (o.eager || i < EAGER_ROWS) watch(row, (e) => {
      if (!e.isIntersecting) return false;
      wantWave(m, false);
      wantDur(m);
      return true;
    });
    else {
      watch(row, (e) => {
        if (!e.isIntersecting) return false;
        wantDur(m);
        return true;
      });
      let timer = 0;
      row.addEventListener('pointerenter', (ev) => {
        if (ev.pointerType === 'mouse' && !coarse()) timer = window.setTimeout(() => wantWave(m, false), 350);
      });
      row.addEventListener('pointerleave', () => clearTimeout(timer));
    }
    stateRow(row);
    return row;
  }
  /** A row's play state: the button's icon and name, the equalizer, the current mark. */
  function stateRow(row) {
    const d = S.rows.get(row);
    if (!d) return;
    const cur = Boolean(S.player && S.player.url === d.m.url);
    const playing = cur && S.audio && !S.audio.paused;
    row.classList.toggle('is-cur', cur);
    row.classList.toggle('is-playing', Boolean(playing));
    if (d.playBtn) {
      const name = pretty(d.m);
      d.playBtn.setAttribute('aria-label', (playing ? 'Pause ' : 'Play ') + name);
      fill(d.playBtn, ic(playing ? 'pause' : 'play', row.classList.contains('wk-pad') ? 14 : 18));
    }
    paintRow(row);
  }
  /** A list's head: "9 tracks · 24 min" once every length is known. */
  function listMeta(pl) {
    const known = pl.items.filter((m) => S.durs.has(m.url));
    const total = known.reduce((a, m) => a + S.durs.get(m.url), 0);
    pl.meta.textContent = count(pl.items.length, 'track') + (known.length === pl.items.length && total ? ' · ' + minutes(total) : '');
  }
  /** Sounds as a playlist (Play all, the tracks' total, Repeat, numbered rows), or a sound board when all are short. */
  function soundList(items, o = {}) {
    if (isBoard(items)) return soundBoard(items, o);
    const meta = h('span', { class: 'wk-plmeta' });
    const repeat = h('button', { class: 'tbtn wk-plrep', type: 'button', 'aria-pressed': String(S.repeatList), title: 'Play the list again from the top when it ends' }, ic('refresh', 15), h('span', { text: 'Repeat' }));
    repeat.addEventListener('click', () => {
      S.repeatList = !S.repeatList;
      const root = ctx.hosts() ? ctx.hosts().root : null;
      if (root) for (const b of root.querySelectorAll('.wk-plrep')) b.setAttribute('aria-pressed', String(S.repeatList));
    });
    const head = h('div', { class: 'wk-plhead' }, h('button', { class: 'btn btn-sm wk-playall', type: 'button', on: { click: () => play(items[0], items, null) } }, ic('playall', 15), 'Play all'), meta, h('span', { class: 'grow' }), repeat);
    const el = h('div', { class: 'wk-playlist' }, head, h('div', { class: 'wk-rows' }, items.map((m, i) => trackRow(m, items, i, { n: i + 1 }))), o.more ? h('p', { class: 'wk-plmore', text: '+' + o.more + ' more in this folder' }) : null);
    const pl = { el, items, meta };
    S.lists.add(pl);
    listMeta(pl);
    // the total fills in from every track's metadata once the list comes near
    lazy(head, () => items.forEach(wantDur));
    return el;
  }
  /**
   * Short sounds as pads: a tap plays one at once over the music (its own one-shot sound); 1 to 9 while it has focus.
   * Each pad has a quiet Look closer in its corner (its waveform, a range to ask about, Ask and Mark it up there). The
   * board is one tab stop: the pad last played (its Look closer the next stop), with ←, →, ↑, ↓, Home and End moving
   * along the pads. Inside the hero, whose head counts the files already, it says only what a pad does.
   */
  function soundBoard(items, o = {}) {
    const cells = items.map((m, i) => {
      const name = pretty(m);
      const canvas = h('canvas', { class: 'wk-wavec', 'aria-hidden': 'true' });
      const key = i < 9 ? K.kbd(String(i + 1)) : null;
      if (key) key.setAttribute('aria-hidden', 'true');
      const pad = h('button', { class: 'wk-pad', type: 'button', tabindex: i ? '-1' : '0', 'data-src': m.url, 'data-m': m.id, title: m.label, 'aria-label': 'Play ' + name, 'aria-keyshortcuts': i < 9 ? String(i + 1) : null }, h('span', { class: 'wk-padname', text: name }), h('span', { class: 'wk-padwave' }, canvas), key);
      const look = h('button', { class: 'wk-padlook', type: 'button', tabindex: i ? '-1' : '0', 'aria-label': 'Look closer at ' + name, title: 'Look closer' }, ic('fit', 14));
      pad.addEventListener('click', () => {
        padTo(board, i, false);
        oneShot(m, pad);
      });
      look.addEventListener('click', () => lookCloser({ media: m.id }, look));
      S.rows.set(pad, { m, canvas, range: h('input'), playBtn: null, list: items, pad: true });
      if (S.ro) S.ro.observe(pad);
      watch(pad, (e) => {
        if (!e.isIntersecting) return false;
        wantWave(m, false);
        return true;
      });
      // the cell names its file: a request's pin sits on the pad (its frame)
      return h('div', { class: 'wk-padcell', 'data-label': m.label }, pad, look);
    });
    const board = h('div', { class: 'wk-board', role: 'group', 'aria-label': 'Sound board' }, h('div', { class: 'wk-bhead' }, o.inHero ? null : h('span', { class: 'eyebrow', text: count(items.length, 'audio') }), h('span', { class: 'wk-bnote', text: 'Short sounds play over the music.' })), h('div', { class: 'wk-pads' }, cells), o.more ? h('p', { class: 'wk-plmore', text: '+' + o.more + ' more in this folder' }) : null);
    board.addEventListener('keydown', (ev) => {
      const t = ev.target;
      if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey || !(t instanceof Element) || !t.classList.contains('wk-pad')) return;
      const pads = [...board.querySelectorAll('.wk-pad')];
      const i = pads.indexOf(t);
      // a row of the grid: the pads that share the first pad's top on the screen (each sits in a cell of its own)
      const cols = rowOf(pads);
      const to = { ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - cols, ArrowDown: i + cols, Home: 0, End: pads.length - 1 }[ev.key];
      if (to === undefined) return;
      ev.preventDefault();
      padTo(board, clamp(to, 0, pads.length - 1), true);
    });
    return board;
  }
  /** How many of a grid's items share its first row (their tops on the screen: each may sit in a cell of its own). */
  function rowOf(els) {
    const top = (el) => Math.round(el.getBoundingClientRect().top);
    const t0 = els.length ? top(els[0]) : 0;
    return Math.max(1, els.filter((el) => Math.abs(top(el) - t0) < 2).length);
  }
  /** The board's one tab stop moves to pad `i` (and its Look closer): focused when `focus`. */
  function padTo(board, i, focus) {
    board.querySelectorAll('.wk-padcell').forEach((cell, j) => {
      for (const b of cell.querySelectorAll('button')) b.tabIndex = j === i ? 0 : -1;
      const pad = cell.querySelector('.wk-pad');
      if (j === i && focus && pad instanceof HTMLElement) pad.focus();
    });
  }
  /**
   * A short sound played once over the music (a pad, a short sound's chip), never in the page: kept among the shots
   * until it ends, so closing the wiki stops it.
   */
  function shotAudio(url) {
    const a = new Audio(url);
    a.volume = S.volume;
    S.shots.add(a);
    for (const e of ['ended', 'error', 'pause']) a.addEventListener(e, () => S.shots.delete(a));
    return a;
  }
  /**
   * A sound the owner played did not play, said in the player's words: its file did not load (the browser found nothing
   * it can play in it), or the browser would not play it (with its reason). A play that a newer play or a pause took
   * the place of (AbortError) went nowhere wrong: nothing is said.
   */
  function cantPlay(m, e) {
    if (!m || (e && e.name === 'AbortError')) return;
    const load = !e || e.name === 'NotSupportedError';
    const why = load ? '' : whyOf(e);
    ctx.toast.show({ text: load ? "This file didn't load." : "This file didn't play.", sub: pretty(m) + (why ? ': ' + why : ''), icon: 'alert', timeout: 4000 });
  }
  function oneShot(m, pad) {
    const a = shotAudio(m.url);
    a.play().catch((e) => {
      S.shots.delete(a);
      cantPlay(m, e);
    });
    pad.classList.remove('is-hit');
    void pad.offsetWidth;
    pad.classList.add('is-hit');
  }
  /** A sound as a figure of its own: one row, its waveform read once on screen. */
  function soundFigure(m, o) {
    const fig = h('figure', { class: 'wk-fig wk-sound' + extraCls(o), 'data-m': m.id, 'data-label': m.label }, trackRow(m, [m], 0, { eager: true, solo: true }), o.caption || null);
    return fig;
  }

  // ------------------------------------------------------------------------------------------- the player
  /** The one audio element, so music keeps playing from page to page inside the wiki. */
  function makeAudio() {
    const a = h('audio', { preload: 'none', class: 'wk-player' });
    a.volume = S.volume;
    a.addEventListener('play', () => {
      // played from outside the page's controls (the system's media keys): the page's first sound is the player's
      if (!S.player && S.primed) {
        S.player = { m: S.primed.m, url: S.primed.m.url, queue: S.primed.list, i: Math.max(0, S.primed.list.indexOf(S.primed.m)), from: S.primed.from, loop: false };
        watchCurrent();
        mediaSession();
      }
      S.pausedForVideo = false;
      tick();
      sync();
    });
    a.addEventListener('pause', sync);
    a.addEventListener('loadedmetadata', () => {
      if (S.player && Number.isFinite(a.duration)) setDur(S.player.url, a.duration);
      if (S.pendingFrac !== null && Number.isFinite(a.duration)) a.currentTime = S.pendingFrac * a.duration;
      S.pendingFrac = null;
      sync();
    });
    a.addEventListener('ended', () => {
      const p = S.player;
      if (!p) return;
      if (p.i < p.queue.length - 1) play(p.queue[p.i + 1], p.queue, null);
      else if (S.repeatList && p.queue.length > 1) play(p.queue[0], p.queue, null);
      else sync();
    });
    a.addEventListener('error', () => {
      if (!S.player) return;
      S.told += 1;
      ctx.toast.show({ text: "This file didn't load.", sub: pretty(S.player.m), icon: 'alert', timeout: 4000 });
      sync();
    });
    return a;
  }
  /**
   * Play the one audio element for the owner. A play that does not start is said (cantPlay), unless the element's own
   * error said it just now (a file that does not load fails its play too): played again, a file that did not load fails
   * at once with no error of its own, and is said again.
   */
  function playNow(a) {
    const told = S.told;
    const m = S.player ? S.player.m : null;
    a.play().catch((e) => {
      sync();
      if (S.told === told) cantPlay(m, e);
    });
  }
  /** Play `m` from `list` (the queue), from the start or from `frac` of its length. */
  function play(m, list, frac) {
    const a = S.audio;
    if (!a || !m) return;
    const queue = list && list.length ? list : [m];
    const page = pageOf();
    const was = S.player;
    const same = Boolean(was && was.url === m.url);
    // the page that queued the list stays its source while the list plays on (the next track, the media keys, the end
    // of a track), wherever the owner reads by then; a list started on another page comes from that page
    const from = was && was.queue === queue ? was.from : page ? { path: page.path, title: page.title } : was ? was.from : null;
    S.player = { m, url: m.url, queue, i: Math.max(0, queue.findIndex((q) => q.url === m.url)), from, loop: was ? was.loop : false };
    S.pausedForVideo = false;
    if (!same) {
      a.src = m.url;
      S.pendingFrac = typeof frac === 'number' ? frac : null;
    } else if (typeof frac === 'number' && Number.isFinite(a.duration)) a.currentTime = frac * a.duration;
    a.loop = S.player.loop;
    a.volume = S.volume;
    playNow(a);
    wantWave(m, true);
    watchCurrent();
    mediaSession();
    sync();
  }
  function playOrToggle(m, list) {
    if (S.player && S.player.url === m.url) togglePlay();
    else play(m, list, null);
  }
  /** A click on a row's waveform: the playing sound seeks; another starts there. */
  function seekTo(m, list, frac) {
    if (S.player && S.player.url === m.url && S.audio) {
      if (Number.isFinite(S.audio.duration)) S.audio.currentTime = frac * S.audio.duration;
      else S.pendingFrac = frac;
      if (S.audio.paused) playNow(S.audio);
      sync();
    } else play(m, list, frac);
  }
  /** M, the dock's button and the media keys: play or pause; before anything was played, the page's first sound starts. */
  function togglePlay() {
    const a = S.audio;
    if (!a) return false;
    if (!S.player) {
      // M always answers: with nothing to play here, it says so
      if (!S.primed) {
        // (a toast is a status of its own: the announcer does not say it again)
        ctx.toast.show({ text: 'No music on this page.', icon: 'info', timeout: 2500 });
        return true;
      }
      play(S.primed.m, S.primed.list, null);
      return true;
    }
    if (a.paused) {
      S.pausedForVideo = false;
      playNow(a);
    } else a.pause();
    sync();
    return true;
  }
  function stepTrack(d) {
    const p = S.player;
    if (!p) return;
    // back to the start of the track before the one before it, as players do
    if (d < 0 && S.audio && S.audio.currentTime > 3) {
      S.audio.currentTime = 0;
      return;
    }
    const next = p.queue[p.i + d];
    if (next) play(next, p.queue, null);
  }
  /**
   * Close player: the sound stops and the dock goes. The focus, when it was in the dock (gone now), moves to a control
   * in sight near it: the played row's play button, else the nav's row of the page on show (W, L) or the thumb bar's
   * Contents (T, P); the page's column only when none is in sight. The announcer says so. The page primes the player
   * again for M.
   */
  function closePlayer() {
    const a = S.audio;
    const hadFocus = Boolean(S.dock && S.dock.root.contains(document.activeElement));
    const was = S.player ? S.player.url : null;
    S.player = null;
    S.pausedForVideo = false;
    closeDockMenu();
    if (a) {
      a.pause();
      a.removeAttribute('src');
      a.load();
    }
    if (S.curIo) S.curIo.disconnect();
    S.curSeen.clear();
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
    S.primed = null;
    prime(ctx.page());
    sync();
    const hosts = ctx.hosts();
    if (hadFocus && hosts) {
      const side = ctx.size() === 'W' || ctx.size() === 'L';
      const seen = (el) => {
        if (!(el instanceof HTMLElement) || !el.checkVisibility() || el.closest('[inert]')) return false;
        const r = el.getBoundingClientRect();
        return r.bottom > 0 && r.top < window.innerHeight;
      };
      const near = [
        was ? hosts.col.querySelector('.wk-track[data-src="' + CSS.escape(was) + '"] .wk-play') : null,
        side ? hosts.nav.querySelector('.wk-navrow[aria-current="page"]') : hosts.bottom.querySelector('.wk-thumb[data-fk="thumb-contents"]'),
      ].find(seen);
      (near instanceof HTMLElement ? near : hosts.col).focus({ preventScroll: true });
    }
    ctx.say('Player closed.');
  }
  /** An observer of the playing sound's rows, seeing the window less `top` px under the bar and `bottom` px over the thumb bar. */
  function curObserver(top, bottom) {
    return new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) S.curSeen.add(e.target);
        else S.curSeen.delete(e.target);
      }
      updateDock();
    }, { rootMargin: '-' + top + 'px 0px -' + bottom + 'px 0px' });
  }
  /**
   * The playing sound's rows on the page: watched, so the dock shows only while none is on screen. A row under the
   * night bar or behind the phone's thumb bar is not on screen: the owner cannot reach its controls there.
   */
  function watchCurrent() {
    if (!S.curIo) return;
    S.curIo.disconnect();
    S.curSeen.clear();
    const hosts = ctx.hosts();
    if (!hosts || !S.player) return;
    const thumbs = hosts.bottom.querySelector('.wk-thumbbar');
    const top = Math.round(hosts.bar.getBoundingClientRect().height);
    const bottom = thumbs instanceof HTMLElement ? Math.round(thumbs.getBoundingClientRect().height) : 0;
    S.curIo = curObserver(top, bottom);
    for (const row of hosts.col.querySelectorAll('.wk-track[data-src="' + CSS.escape(S.player.url) + '"]')) {
      // seen at once (the observer answers a frame later): a row on screen never lets the dock flash in
      const r = row.getBoundingClientRect();
      if (r.bottom > top && r.top < window.innerHeight - bottom && r.width) S.curSeen.add(row);
      S.curIo.observe(row);
    }
  }
  /**
   * Prime the one audio element with the page's first sound (nothing loads: it waits with preload none), so the
   * system's play key, or a play from outside the page's controls, has something to play.
   */
  function prime(page) {
    const hosts = ctx.hosts();
    if (!hosts || !S.audio || S.player) return;
    const el = hosts.col.querySelector('.wk-track[data-src], .wk-chip[data-src]');
    const url = el ? el.getAttribute('data-src') : null;
    const m = url && page ? page.media.find((x) => x.url === url) : null;
    if (!m) {
      S.primed = null;
      return;
    }
    const d = S.rows.get(el);
    S.primed = { m, list: d ? d.list : [m], from: { path: page.path, title: page.title } };
    if (S.audio.getAttribute('src') !== m.url) S.audio.src = m.url;
  }
  /** The playing sound's progress, painted each frame while it plays (information, not decoration). */
  function tick() {
    cancelAnimationFrame(S.raf);
    const step = () => {
      const a = S.audio;
      if (!a || a.paused || !S.player) return;
      const hosts = ctx.hosts();
      if (hosts) for (const row of hosts.root.querySelectorAll('.wk-track[data-src="' + CSS.escape(S.player.url) + '"]')) paintRow(row);
      dockProgress();
      S.raf = requestAnimationFrame(step);
    };
    S.raf = requestAnimationFrame(step);
  }
  /** Every view of the player's state: rows, chips, the dock, the media keys. */
  function sync() {
    const hosts = ctx.hosts();
    if (hosts) {
      for (const row of hosts.root.querySelectorAll('.wk-track')) stateRow(row);
      const url = S.player ? S.player.url : null;
      const on = Boolean(url && S.audio && !S.audio.paused);
      for (const c of hosts.root.querySelectorAll('.wk-chip[data-src]')) {
        const mine = c.getAttribute('data-src') === url;
        c.classList.toggle('is-playing', mine && on);
        c.classList.toggle('is-cur', mine);
      }
    }
    if ('mediaSession' in navigator && S.audio) navigator.mediaSession.playbackState = !S.player ? 'none' : S.audio.paused ? 'paused' : 'playing';
    updateDock();
  }
  /** The system's media keys and lock screen: the track, its page as the album, play, pause, previous, next. */
  function mediaSession() {
    if (!('mediaSession' in navigator) || !S.player) return;
    try {
      const ms = navigator.mediaSession;
      const I = ctx.index();
      ms.metadata = new MediaMetadata({ title: pretty(S.player.m), album: S.player.from ? S.player.from.title : '', artist: I ? I.game.title : '' });
      ms.setActionHandler('play', () => togglePlay());
      ms.setActionHandler('pause', () => togglePlay());
      ms.setActionHandler('previoustrack', () => stepTrack(-1));
      ms.setActionHandler('nexttrack', () => stepTrack(1));
    } catch {
      // a browser without some of these actions plays on without them
    }
  }

  // ------------------------------------------------------------------------------------------- the dock
  /** The dock: what plays, where it came from, previous, play or pause, next, the menu (up next, repeat, volume), close. */
  function dockBuild() {
    const D = {};
    D.title = h('b', { class: 'wk-dtitle' });
    D.from = h('a', { class: 'wk-dfrom' });
    D.sub = h('span', { class: 'wk-dsub' }, 'from ', D.from);
    D.note = h('span', { class: 'wk-dnote', hidden: true, text: 'Paused for a video' });
    D.resume = h('button', { class: 'btn btn-sm wk-dresume', type: 'button', hidden: true, on: { click: () => togglePlay() } }, ic('play', 14), 'Resume');
    D.play = h('button', { class: 'wk-dbtn wk-dplay', type: 'button', 'aria-label': 'Play', title: 'Play or pause (M)', on: { click: () => togglePlay() } }, ic('play', 18));
    D.prev = K.iconBtn('prev', 'Previous track', () => stepTrack(-1), null, 'wk-dbtn wk-dprev');
    D.next = K.iconBtn('next', 'Next track', () => stepTrack(1), null, 'wk-dbtn wk-dnext');
    D.more = h('button', { class: 'wk-dbtn', type: 'button', 'aria-label': 'Up next, repeat and volume', title: 'Up next, repeat and volume', 'aria-expanded': 'false', 'aria-controls': 'wk-dmenu', on: { click: () => (S.dockMenu ? closeDockMenu() : openDockMenu()) } }, ic('more', 16));
    D.close = K.iconBtn('x', 'Close player', () => closePlayer(), null, 'wk-dbtn');
    D.bar = h('i');
    D.cur = h('div', { class: 'wk-dcur' });
    D.upHead = h('p', { class: 'eyebrow', text: 'Up next' });
    D.queue = h('ol', { class: 'wk-dqueue' });
    D.repeat = h('button', { class: 'tbtn wk-drep', type: 'button', 'aria-pressed': 'false', on: { click: () => { if (!S.player) return; S.player.loop = !S.player.loop; S.audio.loop = S.player.loop; sync(); } } }, ic('refresh', 15), h('span', { text: 'Repeat this track' }));
    D.volume = h('input', { class: 'wk-dvol', type: 'range', min: '0', max: '100', step: '1', value: String(Math.round(S.volume * 100)), 'aria-label': 'Volume' });
    D.volume.addEventListener('input', () => {
      S.volume = Number(D.volume.value) / 100;
      if (S.audio) S.audio.volume = S.volume;
      store.set('volume', S.volume);
    });
    D.menu = h('div', { class: 'wk-dmenu', id: 'wk-dmenu', role: 'group', 'aria-label': 'Up next, repeat and volume', hidden: true }, D.cur, D.upHead, D.queue, D.repeat, h('label', { class: 'wk-dvolrow' }, ic('volume', 16), h('span', { text: 'Volume' }), D.volume));
    D.mini = h('button', { class: 'wk-dmini', type: 'button', 'aria-label': 'Now playing', title: 'Now playing', on: { click: () => popDock() } }, eqEl());
    D.root = h('section', { class: 'wk-dock', role: 'region', 'aria-label': 'Now playing' },
      h('span', { class: 'wk-dprog', 'aria-hidden': 'true' }, D.bar),
      h('div', { class: 'wk-din' }, eqEl(), h('div', { class: 'wk-dtext' }, D.title, D.sub, D.note), h('div', { class: 'wk-dctl' }, D.resume, D.prev, D.play, D.next, D.more, D.close)),
      D.menu, D.mini);
    return D;
  }
  function openDockMenu() {
    const D = S.dock;
    if (!D || !S.player) return;
    D.menu.hidden = false;
    D.more.setAttribute('aria-expanded', 'true');
    S.dockMenu = { name: 'popover', close: () => closeDockMenu(true) };
    ctx.layers.push(S.dockMenu);
    drawQueue();
  }
  /**
   * Close the dock's menu. A focus inside it (a row of the queue, Repeat, the volume) goes back to the button that
   * opened it, as does one Esc found nowhere (`fromStack`: the layer stack closed it), never to the page's top.
   */
  function closeDockMenu(fromStack) {
    const D = S.dock;
    const was = Boolean(S.dockMenu);
    if (S.dockMenu && !fromStack) ctx.layers.drop(S.dockMenu);
    S.dockMenu = null;
    if (!D) return;
    const a = document.activeElement;
    const inside = a instanceof Node && D.menu.contains(a);
    const lost = !a || a === document.body || !a.isConnected;
    D.menu.hidden = true;
    D.more.setAttribute('aria-expanded', 'false');
    if (was && D.root.isConnected && (inside || (fromStack && lost))) ctx.focusBack(D.more);
  }
  /** The folded nav's round player button opens the full dock as a popover. */
  function popDock() {
    const D = S.dock;
    if (!D) return;
    if (S.dockPop) {
      ctx.layers.drop(S.dockPop);
      S.dockPop = null;
      D.root.classList.remove('is-pop');
      return;
    }
    S.dockPop = { name: 'popover', close: () => { S.dockPop = null; D.root.classList.remove('is-pop'); } };
    ctx.layers.push(S.dockPop);
    D.root.classList.add('is-pop');
    D.play.focus();
  }
  /**
   * The menu's queue: the track playing (marked), then what plays after it; the tracks played before stay behind
   * Previous. Drawn anew, a row keeps the focus it had: a track picked from the queue keeps it as the one playing.
   */
  function drawQueue() {
    const D = S.dock;
    const p = S.player;
    if (!D || !p) return;
    const item = (m, i) => h('button', { class: 'wk-dq' + (i === p.i ? ' is-cur' : ''), type: 'button', 'data-fk': 'dq-' + i, 'aria-current': i === p.i ? 'true' : null, on: { click: () => play(m, p.queue, null) } }, h('span', { class: 'wk-tn', text: String(i + 1) }), h('span', { class: 'wk-dqname', text: pretty(m) }), S.durs.has(m.url) ? h('span', { class: 'wk-dur', text: lengthOf(S.durs.get(m.url)) }) : null);
    const next = p.queue.map((m, i) => [m, i]).filter((x) => x[1] > p.i);
    K.keepFocus(D.menu, () => {
      fill(D.cur, item(p.m, p.i));
      D.upHead.hidden = !next.length;
      D.queue.hidden = !next.length;
      fill(D.queue, next.map((x) => h('li', null, item(x[0], x[1]))));
    });
  }
  function dockProgress() {
    const D = S.dock;
    const a = S.audio;
    if (!D || !a) return;
    const at = Number.isFinite(a.duration) && a.duration ? a.currentTime / a.duration : 0;
    D.bar.style.transform = 'scaleX(' + clamp(at, 0, 1).toFixed(4) + ')';
  }
  /**
   * The dock shows while a sound is loaded and none of its rows is on screen (it plays from another page, or its row
   * scrolled away): in the nav's foot at W and L (a round button when the nav is folded), in the bottom block at T and P.
   */
  function updateDock() {
    const hosts = ctx.hosts();
    if (!hosts) return;
    const p = S.player;
    const show = Boolean(p && S.curSeen.size === 0);
    if (!show) {
      if (S.dock && S.dock.root.isConnected) {
        closeDockMenu();
        if (S.dockPop) popDock();
        S.dock.root.remove();
      }
      return;
    }
    if (!S.dock) S.dock = dockBuild();
    const D = S.dock;
    const size = ctx.size();
    const side = size === 'W' || size === 'L';
    const host = side ? hosts.navFoot : hosts.dock;
    D.root.classList.toggle('is-side', side);
    D.root.classList.toggle('is-mini', side && ctx.folded());
    if (D.root.parentElement !== host) host.append(D.root);
    const a = S.audio;
    const playing = Boolean(a && !a.paused);
    D.root.classList.toggle('is-playing', playing);
    D.title.textContent = pretty(p.m);
    D.title.title = p.m.label;
    D.sub.hidden = !p.from;
    if (p.from) {
      D.from.textContent = p.from.title;
      D.from.setAttribute('href', ctx.pageHref(p.from.path, null));
    }
    D.note.hidden = !S.pausedForVideo;
    D.resume.hidden = !S.pausedForVideo;
    // paused for a video, Resume is the one way back (the round play button steps aside, and in the nav's card the
    // previous and next buttons too, so every control stays inside it)
    D.root.classList.toggle('is-vpaused', S.pausedForVideo);
    D.play.setAttribute('aria-label', playing ? 'Pause ' + pretty(p.m) : 'Play ' + pretty(p.m));
    fill(D.play, ic(playing ? 'pause' : 'play', 18));
    D.prev.disabled = p.i <= 0 && !(a && a.currentTime > 3);
    D.next.disabled = p.i >= p.queue.length - 1;
    D.repeat.setAttribute('aria-pressed', String(Boolean(p.loop)));
    if (!D.menu.hidden) drawQueue();
    dockProgress();
  }

  // ------------------------------------------------------------------------------------------- video
  /**
   * A video as a figure: a box of its size until it comes within 600 px of the screen, then the video with its frame at
   * 0.1 s as its poster, a round play button, and a slim bar (play, scrub, time, loop, Look closer). It never plays by
   * itself; starting it pauses the music.
   */
  function videoFigure(m, o) {
    const name = pretty(m);
    const box = h('div', { class: 'wk-frame wk-vbox', style: 'aspect-ratio:' + (m.w && m.h ? m.w + ' / ' + m.h : '16 / 9') });
    let vid = null;
    const time = h('span', { class: 'wk-vtime', text: '0:00' });
    const scrub = h('input', { class: 'wk-vscrub', type: 'range', min: '0', max: '1000', step: '1', value: '0', 'aria-label': 'Position in ' + name });
    const pbtn = h('button', { class: 'wk-vbtn', type: 'button', 'aria-label': 'Play video ' + name }, ic('play', 16));
    const loop = h('button', { class: 'wk-vbtn', type: 'button', 'aria-label': 'Loop', title: 'Loop', 'aria-pressed': 'false' }, ic('refresh', 15));
    const look = h('button', { class: 'wk-vbtn', type: 'button', 'aria-label': 'Look closer', title: 'Look closer (frame by frame)' }, ic('fit', 15));
    const bar = h('div', { class: 'wk-vbar' }, pbtn, scrub, time, loop, look);
    const disc = h('button', { class: 'wk-vplay', type: 'button', 'aria-label': 'Play video ' + name }, ic('play', 26));
    const make = () => {
      if (vid) return vid;
      vid = h('video', { class: 'wk-vid', preload: 'metadata', playsinline: '', src: m.url + '#t=0.1' });
      S.videos.add(vid);
      const show = () => {
        const d = Number.isFinite(vid.duration) ? vid.duration : 0;
        time.textContent = clock0(vid.currentTime || 0) + ' / ' + (d ? clock0(d) : '…');
        if (document.activeElement !== scrub) scrub.value = String(d ? Math.round(((vid.currentTime || 0) / d) * 1000) : 0);
      };
      vid.addEventListener('timeupdate', show);
      vid.addEventListener('loadedmetadata', () => {
        show();
        if (Number.isFinite(vid.duration) && vid.duration > 0) {
          S.durs.set(m.url, vid.duration);
          if (facts) facts.textContent = videoFacts(m);
        }
      });
      vid.addEventListener('play', () => {
        box.classList.add('is-on', 'is-playing');
        fill(pbtn, ic('pause', 16));
        pbtn.setAttribute('aria-label', 'Pause video ' + name);
        // a video pauses the music; the music never comes back by itself
        if (S.audio && S.player && !S.audio.paused) {
          S.audio.pause();
          S.pausedForVideo = true;
          sync();
        }
      });
      vid.addEventListener('pause', () => {
        box.classList.remove('is-playing');
        fill(pbtn, ic('play', 16));
        pbtn.setAttribute('aria-label', 'Play video ' + name);
      });
      vid.addEventListener('click', () => (vid.paused ? vid.play().catch(() => {}) : vid.pause()));
      vid.addEventListener('error', () => failed(fig, m, o), { once: true });
      box.prepend(vid);
      return vid;
    };
    // once started, the slim bar holds play, pause and Look closer: the round disc goes (from the page's tab order too,
    // its focus handed to the bar's play button) and so does the toolbar's Look closer
    const start = () => {
      box.classList.add('is-on');
      return make().play().catch(() => {});
    };
    disc.addEventListener('click', () => {
      const had = document.activeElement === disc;
      start();
      if (had) pbtn.focus({ preventScroll: true });
    });
    pbtn.addEventListener('click', () => (vid && !vid.paused ? vid.pause() : start()));
    scrub.addEventListener('input', () => {
      const v = make();
      if (Number.isFinite(v.duration)) v.currentTime = (Number(scrub.value) / 1000) * v.duration;
    });
    loop.addEventListener('click', () => {
      const v = make();
      v.loop = !v.loop;
      loop.setAttribute('aria-pressed', String(v.loop));
    });
    look.addEventListener('click', () => {
      if (vid) vid.pause();
      lookCloser({ media: m.id }, look);
    });
    box.append(disc, bar);
    lazy(box, make);
    // named as every figure is: its name, its length, size and bytes, its file (a caption the page gives stands instead)
    const facts = o.caption ? null : h('span', { class: 'wk-capfacts', text: videoFacts(m) });
    const caption = o.caption || h('figcaption', null, h('span', { class: 'wk-caphead' }, h('b', { class: 'wk-caplead', text: name }), facts, h('span', { class: 'code wk-capfile', text: m.label })));
    const fig = h('figure', { class: 'wk-fig wk-video' + (o.wide !== false && m.w >= 1100 ? ' wk-wide' : '') + extraCls(o), 'data-m': m.id, 'data-label': m.label }, box, caption);
    box.after(toolbar(m, fig));
    return fig;
  }

  /** A video's facts: "4.0 s · 1280×720 · 1.5 MB" (its length once its metadata is read). */
  function videoFacts(m) {
    const out = [];
    if (S.durs.has(m.url)) out.push(lengthOf(S.durs.get(m.url)));
    if (m.w && m.h) out.push(m.w + '×' + m.h);
    if (m.bytes) out.push(kb(m.bytes));
    return out.join(' · ');
  }

  // ------------------------------------------------------------------------------------------- 3D models
  const modelKey = (m) => 'wiki:' + m.url;
  /** A model's still for a strip or a card: the 3D kit's 160 px preview, made one at a time. */
  function modelStill(m) {
    const key = modelKey(m);
    const still = h('span', { class: 'wk-mstill', 'data-model': key });
    kit();
    S.M.fillThumb(still, key);
    // a still costs a 3D renderer and a render: only once it is close, and when the page is idle (never on arrival);
    // by then the wiki may have closed or the page moved on, and a still no one sees would open a renderer for nothing
    near(still, () => idle(() => {
      if (ctx.isOpen() && still.isConnected) S.M.wantThumb({ path: key, url: m.url });
    }));
    return still;
  }
  /** Run `fn` when the page has a moment (within 1.5 s); a browser without idle callbacks runs it a little later. */
  function idle(fn) {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => fn(), { timeout: 1500 });
    else window.setTimeout(fn, 200);
  }
  /**
   * A model as a figure: its 160 px still at its own size on the studio wash (never scaled up), its facts, and Turn it
   * around, which swaps in the live viewer. One live view at a time: another, Look closer, or scrolling it away stops it
   * and leaves its last picture in place of the still.
   */
  function modelFigure(m, o) {
    const facts = h('span', { class: 'wk-mfacts', text: factsOf(m) });
    const turn = h('button', { class: 'btn btn-sm wk-mturn', type: 'button' }, ic('rotate', 15), 'Turn it around');
    // the still's facts: its triangles come with it ("12,480 triangles · 1.2 MB")
    const still = modelStill(m);
    still.addEventListener('pixelriver-still', () => { facts.textContent = factsOf(m); });
    const stage = h('div', { class: 'wk-frame wk-mstage' }, still, h('span', { class: 'wk-mbadge', 'aria-hidden': 'true' }, ic('cube', 14)), h('div', { class: 'wk-mfoot' }, facts, turn));
    const fig = h('figure', { class: 'wk-fig wk-model' + extraCls(o), 'data-m': m.id, 'data-label': m.label }, stage, o.caption || null);
    turn.addEventListener('click', () => turnAround(m, fig, stage));
    stage.after(toolbar(m, fig));
    return fig;
  }
  function turnAround(m, fig, stage) {
    stopLive();
    const view = kit().VIEWS.model(imOf(m));
    const live = h('div', { class: 'wk-mlive' }, h('div', { class: 'rv-view' }, view.el));
    const ctl = h('div', { class: 'rv-ctl wk-mctl' }, view.ctl);
    const before = stage.getBoundingClientRect().height;
    stage.classList.add('is-live');
    stage.append(live);
    stage.after(ctl);
    // going live does not move the page: the stage gives the control row its room (again when the row wraps, as the
    // model's facts arrive)
    const give = () => {
      const room = ctl.getBoundingClientRect().height;
      if (before <= room * 2) return;
      stage.style.aspectRatio = 'auto';
      stage.style.height = Math.round(before - room) + 'px';
    };
    give();
    const ro = new ResizeObserver(give);
    ro.observe(ctl);
    S.live = { m, fig, stage, live, ctl, view, ro };
    if (S.liveIo) S.liveIo.observe(stage);
  }
  /** Stop the live 3D view: its last picture stays where the still was, and its WebGL context is given back. */
  function stopLive() {
    const L = S.live;
    if (!L) return;
    S.live = null;
    if (S.liveIo) S.liveIo.unobserve(L.stage);
    L.ro.disconnect();
    let shot = null;
    try {
      const st = L.view.state();
      if (st && st.triangles) S.tris.set(L.m.url, st.triangles);
      const s = L.view.snap();
      shot = s && s.url ? s.url : null;
    } catch {
      shot = null;
    }
    try {
      L.view.stop();
    } catch {
      // a view that failed to start has little to stop
    }
    L.live.remove();
    L.ctl.remove();
    L.stage.classList.remove('is-live');
    L.stage.style.height = '';
    L.stage.style.aspectRatio = '';
    const still = L.stage.querySelector('.wk-mstill');
    if (still && shot) {
      still.removeAttribute('data-model');
      fill(still, h('img', { class: 'wk-msnap', src: shot, alt: '' }));
    }
    const facts = L.stage.querySelector('.wk-mfacts');
    if (facts) facts.textContent = factsOf(L.m);
  }

  // ------------------------------------------------------------------------------------------- fonts
  /** A font of the page, from its bytes (the page loads no font by address): resolves its family name. */
  function loadFace(m) {
    if (!S.faces.has(m.url)) {
      const p = fetch(m.url, { credentials: 'same-origin' }).then((r) => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.arrayBuffer();
      }).then(async (buf) => {
        const face = new FontFace('pixelriver-wiki-font-' + imOf(m).n, buf);
        await face.load();
        document.fonts.add(face);
        return face.family;
      });
      p.catch(() => S.faces.delete(m.url));
      S.faces.set(m.url, p);
    }
    return S.faces.get(m.url);
  }
  const FALLBACK_FACE = ', ui-sans-serif, system-ui, sans-serif';
  /** A font as a specimen: on light and on night, its letters, the game's title and a pangram, in its own face. */
  function fontFigure(m, o) {
    const I = ctx.index();
    const title = I ? I.game.title : pretty(m);
    const tile = (tone) => h('div', { class: 'wk-ftile is-' + tone }, h('div', { class: 'wk-f1', text: 'Aa Bb Cc 0123' }), h('div', { class: 'wk-f2', text: title }), h('div', { class: 'wk-f3', text: PANGRAM }));
    const spec = h('div', { class: 'wk-frame wk-fspec' }, tile('light'), tile('dark'));
    const fig = h('figure', { class: 'wk-fig wk-font' + extraCls(o), 'data-m': m.id, 'data-label': m.label }, spec, o.caption || h('figcaption', null, h('span', { class: 'wk-caphead' }, h('b', { class: 'wk-caplead', text: pretty(m) }), ' ', h('span', { class: 'code wk-capfile', text: m.label }))));
    spec.after(toolbar(m, fig));
    lazy(spec, () => {
      loadFace(m).then((fam) => {
        spec.style.fontFamily = '"' + fam + '"' + FALLBACK_FACE;
        spec.classList.add('in');
      }).catch(() => failed(fig, m, o));
    });
    return fig;
  }

  // ------------------------------------------------------------------------------------------- chips
  /** The one picture preview chips and evidence show after a .35 s hover (fine pointers): Esc or leaving hides it. */
  function previewOn(el, m) {
    let timer = 0;
    el.addEventListener('pointerenter', (ev) => {
      if (ev.pointerType !== 'mouse' || coarse() || !m || m.kind !== 'image') return;
      timer = window.setTimeout(() => showPeek(el, m), 350);
    });
    el.addEventListener('pointerleave', () => {
      clearTimeout(timer);
      hidePeek();
    });
  }
  function showPeek(el, m) {
    const hosts = ctx.hosts();
    if (!hosts || !el.isConnected) return;
    hidePeek();
    // its address is set once its size is known (below): an address set now would start the file's download
    const img = h('img', { class: 'wk-img in' + (isPx(m) ? ' px' : ''), alt: '', decoding: 'async' });
    const well = h('span', { class: 'wk-mpeekpic' + (onGround(m) ? ' wk-ground' : '') }, img);
    const box = h('div', { class: 'wk-mpeek', 'aria-hidden': 'true' }, well, h('span', { class: 'wk-mpeekcap' }, h('b', { text: pretty(m) }), factsOf(m) ? ' · ' + factsOf(m) : ''));
    const r = el.getBoundingClientRect();
    const below = r.bottom + 260 < window.innerHeight;
    box.style.left = clamp(r.left, 8, window.innerWidth - 256) + 'px';
    box.style.top = (below ? r.bottom + 8 : Math.max(8, r.top - 8 - 260)) + 'px';
    hosts.root.append(box);
    // drawn at most its own size inside the well, at the size set here (its box, whatever file the browser takes: a
    // thumbnail's density says nothing then about how large it shows). A picture with a thumbnail is drawn no larger
    // than the thumbnail fills on this screen, up to a ratio of PEEK_RATIO: the thumbnail then gives a pixel for each
    // of the screen's, so a hover never downloads the file (megabytes, for a picture its thumbnail draws as sharp); a
    // screen past that ratio takes the file at that size. Pixel art has no thumbnail: its file, crisp.
    const cs = getComputedStyle(well);
    const aw = well.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const ah = well.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (m.w && m.h && aw > 0 && ah > 0) {
      const t = m.thumb && !isPx(m) ? m.thumb : null;
      const ratio = clamp(window.devicePixelRatio || 1, 1, PEEK_RATIO);
      const s = Math.min(1, aw / m.w, ah / m.h, t ? t.w / (m.w * ratio) : 1);
      img.style.width = m.w * s + 'px';
      img.style.height = m.h * s + 'px';
      fitSrc(img, m, s);
    } else img.setAttribute('src', m.url);
    S.peek = { el: box, layer: { name: 'peek', close: () => hidePeek(true) } };
    ctx.layers.push(S.peek.layer);
  }
  function hidePeek(fromStack) {
    if (!S.peek) return;
    if (!fromStack) ctx.layers.drop(S.peek.layer);
    S.peek.el.remove();
    S.peek = null;
  }
  /**
   * A media file named in the text: a small pill with its picture or kind, and its name. A sound plays into the dock; a
   * short one (a sound effect, the sound board's size) plays at once over the music, as a pad does, its equalizer
   * moving while it sounds: it never ends the owner's listening nor drops the dock's queue.
   */
  function chip(m) {
    const name = pretty(m);
    const shot = m.kind === 'audio' && m.bytes > 0 && m.bytes <= BOARD_MAX;
    const lead = m.kind === 'image' ? h('img', { class: 'wk-chipimg' + (isPx(m) ? ' px' : ''), src: smallUrl(m), alt: '', loading: 'lazy', decoding: 'async' }) : m.kind === 'font' ? h('span', { class: 'wk-chipaa', text: 'Aa' }) : ic(KIND_ICON[m.kind] || 'file', 14);
    const b = h('button', { class: 'wk-chip', type: 'button', 'data-m': m.id, 'data-src': m.kind === 'audio' && !shot ? m.url : null, 'data-shot': shot ? m.url : null, title: m.label, 'aria-label': (m.kind === 'audio' ? 'Play ' : 'Look closer at ') + name }, h('span', { class: 'wk-chiplead' }, lead, m.kind === 'audio' ? eqEl() : null), h('span', { class: 'wk-chipname', text: name }));
    let sounding = null;
    const done = (a) => {
      if (sounding !== a) return;
      sounding = null;
      b.classList.remove('is-cur', 'is-playing');
    };
    b.addEventListener('click', () => {
      if (m.kind !== 'audio') lookCloser({ media: m.id }, b);
      else if (!shot) playOrToggle(m, [m]);
      else {
        // again while it sounds: from the start
        if (sounding) sounding.pause();
        const a = shotAudio(m.url);
        sounding = a;
        b.classList.add('is-cur', 'is-playing');
        for (const e of ['ended', 'error', 'pause']) a.addEventListener(e, () => done(a));
        a.play().catch((e) => {
          S.shots.delete(a);
          done(a);
          cantPlay(m, e);
        });
      }
    });
    if (m.kind === 'font') loadFace(m).then((fam) => { b.querySelector('.wk-chipaa').setAttribute('style', 'font-family:"' + fam + '"' + FALLBACK_FACE); }).catch(() => {});
    previewOn(b, m);
    return b;
  }
  /**
   * A folder of media named in the text: a chip with its name and count. The first in a paragraph opens its playlist
   * or gallery under the paragraph (the compact file index when the Files hero already shows them); a click toggles it.
   */
  function folderChip(x, page) {
    const items = x.media.map((id) => page.media[id]).filter(Boolean);
    const total = items.length + (x.more || 0);
    const b = h('button', { class: 'wk-chip wk-fchip', type: 'button', 'aria-expanded': 'false', title: x.v }, h('span', { class: 'wk-chiplead' }, ic('folder', 14)), h('span', { class: 'wk-chipname', text: ctx.pretty(lastPart(x.v)) }), h('span', { class: 'wk-chipn', text: String(total) }));
    const rec = { el: b, x, items, page, panel: null };
    b.addEventListener('click', () => toggleFolder(rec));
    if (items.length) S.folders.push(rec);
    else b.disabled = true;
    return b;
  }
  function toggleFolder(rec, auto) {
    if (rec.panel && rec.panel.isConnected) {
      rec.panel.remove();
      rec.panel = null;
      rec.el.setAttribute('aria-expanded', 'false');
      ctx.relayout();
      return;
    }
    const at = rec.el.closest('p, li, td, th, blockquote');
    const blockEl = at && at.tagName === 'P' ? at : at ? at.closest('li, table, blockquote') : null;
    if (!blockEl) return;
    const assets = rec.page.assets || [];
    const inHero = assets.length > 0 && rec.items.every((m) => assets.includes(m.id));
    const body = inHero ? filesIndex(rec.items, rec.page) : group(rec.items, { more: rec.x.more || 0, noCaption: true });
    const id = 'wk-fold-' + Math.random().toString(36).slice(2, 8);
    rec.panel = h('div', { class: 'wk-folderpanel', id, role: 'region', 'aria-label': ctx.pretty(lastPart(rec.x.v)) }, body);
    if (blockEl.hasAttribute('data-b') && blockEl.parentElement && blockEl.parentElement.classList.contains('wk-prose')) rec.panel.setAttribute('data-b', blockEl.getAttribute('data-b'));
    if (blockEl.tagName === 'LI') blockEl.append(rec.panel);
    else blockEl.after(rec.panel);
    rec.el.setAttribute('aria-expanded', 'true');
    rec.el.setAttribute('aria-controls', id);
    if (!auto) ctx.relayout();
  }
  /**
   * Evidence (`capture:`, `scenario:`, …): a pill with its kind's icon and word, then its name. With a picture it opens
   * Look closer; a passed check is a quiet label; a proof that is not on this computer stays calm (dashed, faint).
   */
  function refChip(x, page) {
    const known = REF[x.kind];
    const icon = known ? known[0] : 'flag';
    const word = known ? known[1] : x.kind ? x.kind[0].toUpperCase() + x.kind.slice(1) : 'Proof';
    const raw = x.v.includes(':') ? x.v.slice(x.v.indexOf(':') + 1) : x.v;
    const kids = [ic(icon, 13), h('span', { class: 'wk-refw', text: word }), h('span', { class: 'wk-refn', text: raw.replace(/[-_]+/g, ' ').trim() || raw })];
    const m = typeof x.media === 'number' ? page.media[x.media] : null;
    if (m) {
      const b = h('button', { class: 'wk-ref has-media', type: 'button', 'data-m': m.id, title: x.v, 'aria-label': word + ' ' + raw + ': look closer' }, kids);
      b.addEventListener('click', () => lookCloser({ media: m.id }, b));
      previewOn(b, m);
      return b;
    }
    if (x.ok) return h('span', { class: 'wk-ref is-ok', title: 'Checked by a test run' }, kids);
    // it says so where the owner looks (a word, also on touch) and to a screen reader (the sentence)
    return h('span', { class: 'wk-ref is-gone', title: "This proof isn't on this computer" }, kids, h('span', { class: 'wk-refgone', 'aria-hidden': 'true', text: 'not here' }), h('span', { class: 'sr', text: ". This proof isn't on this computer." }));
  }

  // ------------------------------------------------------------------------------------------- missing files
  /**
   * Ask the agent about a file the page names but the game folder does not have there: to add it, or (`elsewhere`: the
   * one file of that name is at another path) to point the page at it, a change with the path in its words.
   */
  function askMissing(label, near, opener, elsewhere) {
    const page = pageOf();
    if (!page) return;
    const section = ctx.sectionOf(near);
    if (elsewhere) ctx.ask.open({ page: page.path, section, kind: 'change', quote: label, words: 'Please point this to ' + elsewhere + ', where the file is.', from: 'missing-file', opener });
    else ctx.ask.open({ page: page.path, section, kind: 'add', quote: label, from: 'missing-file', opener });
  }
  /** The kind a file's name says it is (a missing file has no index entry to ask): its icon on the missing pill and box. */
  function kindOfName(name) {
    const n = String(name || '');
    if (/\.(wav|mp3|ogg|oga|m4a|aac|flac|opus|weba)$/i.test(n)) return 'audio';
    if (/\.(mp4|webm|mov|m4v|ogv)$/i.test(n)) return 'video';
    if (/\.(glb|gltf)$/i.test(n)) return 'model';
    if (/\.(ttf|otf|woff2?)$/i.test(n)) return 'font';
    return 'image';
  }
  /** A missing file's icon: a picture's crossed-out picture, else its kind's own (a wave, a film, a cube, a file). */
  const missIcon = (name, size) => ic(kindOfName(name) === 'image' ? 'image-off' : KIND_ICON[kindOfName(name)], size);
  /** What a missing file says, by why it is missing: not there, at another path, or failed to load. */
  const MISS_WHY = { missing: 'Not in the game folder yet', elsewhere: 'Not at this path. The file is at', error: "This file didn't load." };
  /**
   * The missing box: a dashed box of the item's shape (a short 16:9 when unknown) with the file's name. A file not in
   * the game folder asks the agent to add it; one at another path (`elsewhere`) says where, and asks the agent to fix
   * the path. One that failed to load names its path (the figure's caption, which named it, is gone with the figure),
   * can be tried again, and (`ask`, given the button) asks the agent about it as a missing file's box does.
   */
  function missingBox(label, why, retry, m, elsewhere, ask) {
    const name = lastPart(label) || label;
    const moved = why !== 'error' && Boolean(elsewhere);
    const btn = (icon, text, run) => h('button', { class: 'btn btn-sm', type: 'button', on: { click: (ev) => run(ev.currentTarget) } }, ic(icon, 14), text);
    const act = why === 'error'
      ? h('span', { class: 'wk-missacts' }, btn('refresh', 'Try again', () => retry && retry()), ask ? btn('pen', 'Agent Chat', ask) : null)
      : btn('pen', 'Agent Chat', (b) => askMissing(label, box, b, moved ? elsewhere : ''));
    // "Not at this path. The file is at src/assets/backdrops/sky-2.webp", the path as code that wraps where it must
    const said = h('span', { class: 'wk-misswhy' }, MISS_WHY[why === 'error' ? 'error' : moved ? 'elsewhere' : 'missing'], moved ? [' ', h('span', { class: 'code wk-missthere', text: elsewhere })] : null);
    const box = h('div', { class: 'wk-missing' + (moved ? ' is-moved' : '') + (why === 'error' ? ' is-error' : ''), 'data-label': label, role: 'group', 'aria-label': name }, h('span', { class: 'wk-missin' }, missIcon(label, 26), h('span', { class: 'code wk-missname', text: why === 'error' ? label : name, title: label }), said, act));
    if (m && m.w && m.h) box.style.aspectRatio = m.w + ' / ' + m.h;
    return box;
  }
  /** The words a request about a file that didn't load starts from. */
  const BROKEN_WORDS = "This file didn't load. Please fix it.";
  /**
   * Ask the agent about a file that didn't load: the composer opens on the file (its label is the request's file),
   * with no picture (none can be taken of it) and words that say so.
   */
  function askBroken(m, near, opener) {
    const page = pageOf();
    if (!page || !m) return;
    ctx.ask.open({ page: page.path, section: sectionFor(m, near), kind: 'change', file: m, picture: null, words: BROKEN_WORDS, from: S.look ? 'look' : 'missing-file', opener });
  }
  /**
   * A missing file inside running text or a list of files: a small dashed pill with its kind's icon; a click asks the
   * agent to add it. One at another path (`elsewhere`) reads so where the owner looks (a link's icon and "wrong path")
   * and asks the agent to point the page at the path where the file is.
   */
  function missingInline(label, alt, elsewhere) {
    const name = lastPart(label) || label;
    const said = elsewhere ? MISS_WHY.elsewhere + ' ' + elsewhere + '.' : MISS_WHY.missing + '.';
    const b = h('button', { class: 'wk-missing is-inline' + (elsewhere ? ' is-moved' : ''), type: 'button', 'data-label': label, 'data-alt': alt || '', 'data-elsewhere': elsewhere || null, title: label + ': ' + said, 'aria-label': (alt || name) + ': ' + said.charAt(0).toLowerCase() + said.slice(1) + ' Agent Chat' }, elsewhere ? ic('link', 13) : missIcon(label, 13), h('span', { class: 'wk-missn', text: alt || name }), elsewhere ? h('span', { class: 'wk-misswrong', 'aria-hidden': 'true', text: 'wrong path' }) : null);
    b.addEventListener('click', () => askMissing(label, b, b, elsewhere || ''));
    return b;
  }

  // ------------------------------------------------------------------------------------------- the asset hero
  /** The hero's state per page: the kind on show and the item selected in each kind. */
  function heroState(page, kinds) {
    let st = S.hero.get(page.path);
    if (!st || !kinds.includes(st.kind)) {
      st = { kind: kinds[0], sel: {} };
      S.hero.set(page.path, st);
    }
    return st;
  }
  /**
   * An asset page's Files hero, between its header and its text: a card with the brand strip, a count by kind, a seg
   * by kind when mixed, the ground for pictures; sprites (pixel art or small painted ones) on a contact sheet beside
   * the selected one large, other pictures as a lead on a stage of one height and a strip, sounds as the playlist or the
   * board, a model and its stills, a font's specimen.
   */
  function hero(page) {
    S.page = page;
    const items = page.assets.map((id) => page.media[id]).filter(Boolean);
    if (!items.length) return null;
    const kinds = KINDS.filter((k) => items.some((m) => m.kind === k));
    const st = heroState(page, kinds);
    const head = h('div', { class: 'card-head strip wk-hhead' });
    const stage = h('div', { class: 'wk-hstage' });
    const el = h('section', { class: 'card wk-hero wk-wide', 'aria-label': 'Media preview', 'data-path': page.path }, head, stage);
    /** The stage drawn now: what selecting an item in it does. */
    let cur = null;
    const draw = () => {
      const of = items.filter((m) => m.kind === st.kind);
      // a seg too wide for a phone's row scrolls, and says so at its edge
      const kindSeg = kinds.length > 1 ? h('div', { class: 'seg', role: 'group', 'aria-label': 'Kind' }, kinds.map((k) => h('button', { class: 'seg-btn', type: 'button', 'aria-pressed': String(k === st.kind), on: { click: () => { st.kind = k; draw(); } } }, KIND_SEG[k] + ' ' + items.filter((m) => m.kind === k).length))) : null;
      fill(head,
        h('span', { class: 'eyebrow', text: 'Preview' }),
        h('span', { class: 'wk-hcount', text: summary(items) }),
        page.media.length > items.length ? h('span', { class: 'wk-hcount', text: '+ ' + (page.media.length - items.length) + ' elsewhere on this page' }) : null,
        h('span', { class: 'grow' }),
        kindSeg,
        // the ground for pictures that may be see-through (a set of opaque ones has none to choose)
        st.kind === 'image' && of.some(onGround) ? groundSeg() : null);
      if (kindSeg) fades(kindSeg);
      cur = heroStage(page, of, st);
      fill(stage, cur.nodes);
      ctx.relayout();
    };
    el.addEventListener('keydown', (ev) => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(ev.key) || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey || typing(ev.target)) return;
      if (ev.target instanceof Element && ev.target.closest('[role="radio"], .seg, .wk-playlist, .wk-board, input')) return;
      const sheet = ev.target instanceof Element ? ev.target.closest('.wk-contact') : null;
      // Home and End only inside the set itself (elsewhere they scroll the page); ↑ and ↓ only on the sheet, a row each
      if ((ev.key === 'Home' || ev.key === 'End') && !(ev.target instanceof Element && ev.target.closest('.wk-hfilm, .wk-contact'))) return;
      if ((ev.key === 'ArrowUp' || ev.key === 'ArrowDown') && !sheet) return;
      const of = items.filter((m) => m.kind === st.kind);
      if (of.length < 2 || st.kind === 'audio' || !cur) return;
      const i = Math.max(0, of.findIndex((m) => m.id === st.sel[st.kind]));
      // a row of the sheet: the tiles that share the first tile's top on the screen
      const cols = sheet ? rowOf([...sheet.querySelectorAll('.wk-ctbtn')]) : 1;
      const to = { Home: 0, End: of.length - 1, ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - cols, ArrowDown: i + cols }[ev.key];
      // at an edge nothing moves; inside the sheet ↑ and ↓ never scroll the page there (elsewhere a key keeps its meaning)
      if (to === undefined || to < 0 || to > of.length - 1 || to === i) {
        if (sheet && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) ev.preventDefault();
        return;
      }
      ev.preventDefault();
      cur.pick(of[to], 'key');
    });
    draw();
    // the body's file index selects here: in place when the kind is on show, else the stage of its kind; `follow` (Look
    // closer closing on an item of this set) selects it only in the kind on show
    S.heroes.set(el, (m, follow) => {
      if (st.kind !== m.kind) {
        if (follow) return;
        st.kind = m.kind;
        st.sel[m.kind] = m.id;
        draw();
      } else if (cur && (!follow || st.sel[st.kind] !== m.id)) cur.pick(m, '');
    });
    return el;
  }
  /** The selected item's actions in the hero: Look closer, Ask and Mark it up. */
  function heroActs(m, near) {
    return h('div', { class: 'wk-hacts' },
      h('button', { class: 'btn btn-sm wk-hlook', type: 'button', on: { click: (ev) => lookCloser({ media: m.id }, ev.currentTarget) } }, ic('fit', 15), 'Look closer'),
      h('button', { class: 'btn btn-sm', type: 'button', on: { click: (ev) => askAbout(m, near, ev.currentTarget) } }, ic('pen', 15), 'Ask'),
      h('button', { class: 'btn btn-sm', type: 'button', on: { click: (ev) => markUp(m, near, ev.currentTarget) } }, ic('box', 15), 'Mark it up'));
  }
  /** A figure taken off the page stops being laid out (the resize observer lets its frames go). */
  function forget(el) {
    if (S.ro) for (const f of el.querySelectorAll('.wk-frame')) S.ro.unobserve(f);
  }
  /** Scroll a strip along (never the page) so its `el` is in sight. */
  function stripTo(strip, el) {
    if (!(strip instanceof HTMLElement) || !(el instanceof HTMLElement)) return;
    const r = el.getBoundingClientRect();
    const s = strip.getBoundingClientRect();
    if (r.left < s.left) strip.scrollLeft -= s.left - r.left + 8;
    else if (r.right > s.right) strip.scrollLeft += r.right - s.right + 8;
  }
  /**
   * A pointer picked `m` of the set `of`: where the large one sits above the sheet or the strip (a phone, a tablet, a
   * narrow hero beside a panel), it is brought in front of the owner at once when less than 60% of it shows between the
   * bar and the bottom block, and the pick is said ("Apple basket, 13 of 16").
   */
  function showLead(el, m, of) {
    const hosts = ctx.hosts();
    if (!(el instanceof HTMLElement) || !el.isConnected || !hosts) return;
    const r = el.getBoundingClientRect();
    const top = Math.max(0, hosts.bar.getBoundingClientRect().bottom);
    const b = hosts.bottom.getBoundingClientRect();
    const bottom = b.height > 0 ? Math.min(window.innerHeight, b.top) : window.innerHeight;
    const seen = Math.max(0, Math.min(r.bottom, bottom) - Math.max(r.top, top));
    if (r.height > 0 && seen / Math.min(r.height, bottom - top) < 0.6) el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    ctx.say(pretty(m) + ', ' + (of.indexOf(m) + 1) + ' of ' + of.length);
  }
  /** A set's one tab stop and its pressed item: the item selected (`id`). */
  function pressIn(box, sel, id) {
    for (const b of box.querySelectorAll(sel)) {
      const on = b.getAttribute('data-m') === String(id);
      b.setAttribute('aria-pressed', String(on));
      if (b instanceof HTMLElement) b.tabIndex = on ? 0 : -1;
    }
  }
  /** Air around a picture on the hero's stage, each side (its padding, `--sp-4`). */
  const STAGE_PAD = 16;
  /**
   * The height of the hero's stage for a set of pictures (a CSS length), the same for every item of it, so the strip
   * under it stays put as the lead changes: as tall as the set's tallest item as the stage draws it (pixel art up to
   * 384 px, another picture at most ×2), and no taller than the set's tallest shape at the stage's width (a landscape
   * set on a phone gets a short stage); at least 15rem, at most 60% of the window and 36rem.
   */
  function stageHeight(of) {
    const sized = of.filter((m) => m.w && m.h);
    if (!sized.length) return 'clamp(15rem,40vh,24rem)';
    const tall = Math.max(...sized.map((m) => (isPx(m) ? Math.max(m.h, Math.min(PX_MAX_H, m.h * Math.floor(PX_MAX_H / m.h))) : m.h * UP_MAX)));
    const shape = Math.max(...sized.map((m) => m.h / m.w));
    const pad = 2 * STAGE_PAD;
    return 'clamp(15rem,min(' + Math.round(tall + pad) + 'px,(100cqw - ' + pad + 'px) * ' + shape.toFixed(4) + ' + ' + pad + 'px),min(60vh,36rem))';
  }
  /**
   * The hero's stage for the items of one kind, and what selecting one does there (in place: the set stays, with its
   * scroll and its focus; only what shows the selected item is drawn anew).
   */
  function heroStage(page, of, st) {
    if (!of.length) return { nodes: null, pick: () => {} };
    const sel = of.find((m) => m.id === st.sel[st.kind]) || of[0];
    st.sel[st.kind] = sel.id;
    if (st.kind === 'audio') return { nodes: soundList(of, { inHero: true }), pick: () => {} };
    if (st.kind === 'image' && (of.every(isPx) || (of.length > 1 && of.every(isSprite)))) {
      let pick = null;
      const sheet = contactSheet(of, { big: true, pick: (m, how) => pick(m, how) });
      // the large one's stage, one height for the set: 20rem, or as tall as a set of small painted sprites is drawn
      // there (at ×2, with its air), at least 12rem, so the one shown fills a fair share of it
      const painted = of.filter((m) => !isPx(m) && m.h);
      const tall = painted.length === of.length ? Math.max(...painted.map((m) => m.h)) * UP_MAX + 2 * STAGE_PAD : 0;
      const leadStage = tall ? 'clamp(12rem,' + Math.round(tall) + 'px,20rem)' : '20rem';
      const side = h('div', { class: 'wk-hsel' });
      const showSel = (m) => {
        // the selected sprite large, on a stage of one height (the sheet beside it never moves as it changes)
        const big = imageFigure(m, { tb: false, cls: 'wk-hbig wk-hpic', wide: false, stage: leadStage });
        const facts = h('p', { class: 'wk-hfacts' }, h('b', { text: pretty(m) }), ' · ', h('span', { text: factsOf(m) }));
        fill(side, big, facts, heroActs(m, big));
        // the facts learn the scale once the sprite is laid out
        requestAnimationFrame(() => {
          const d = S.px.get(big.querySelector('.wk-frame'));
          if (d && d.k) fill(facts, h('b', { text: pretty(m) }), ' · ', h('span', { text: factsOf(m, d.k) }));
        });
      };
      // `how`: 'key' (the focus moves to the tile, kept in sight), 'pointer' (the large one is brought in front of the
      // owner where it sits above the sheet, and said), else nothing more
      pick = (m, how) => {
        st.sel[st.kind] = m.id;
        pressIn(sheet, '.wk-ctbtn', m.id);
        forget(side);
        showSel(m);
        const tile = sheet.querySelector('.wk-ctbtn[data-m="' + m.id + '"]');
        if (how === 'key' && tile instanceof HTMLElement) {
          tile.focus({ preventScroll: true });
          tile.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
        if (how === 'pointer') showLead(side, m, of);
        ctx.relayout();
      };
      pressIn(sheet, '.wk-ctbtn', sel.id);
      showSel(sel);
      return { nodes: h('div', { class: 'wk-hsprites' }, sheet, side), pick };
    }
    // pictures stand on a stage of one height for the whole set, and their thumbnails on the shared ground
    const pics = st.kind === 'image';
    const height = pics ? stageHeight(of) : '';
    const leadOf = (m) => {
      // a model's facts are in its stage already (and learn its triangles there): its caption is its name alone
      const caption = h('figcaption', null, h('span', { class: 'wk-caphead' }, h('b', { class: 'wk-caplead', text: pretty(m) }), m.kind === 'model' ? null : ' ', m.kind === 'model' ? null : h('span', { class: 'wk-hfactsin', text: factsOf(m) })));
      return pics ? imageFigure(m, { cls: 'wk-hlead wk-hpic', wide: false, stage: height, caption }) : figure(m, { cls: 'wk-hlead', wide: false, caption });
    };
    let lead = leadOf(sel);
    const strip = of.length > 1 ? h('div', { class: 'wk-hfilm', role: 'group', 'aria-label': 'Files' }, of.map((m) => {
      const b = h('button', { class: 'wk-hthumb' + (pics && onGround(m) ? ' wk-ground' : ''), type: 'button', 'data-m': m.id, 'aria-label': 'Show ' + pretty(m), title: m.label }, thumbOf(m));
      b.addEventListener('click', (ev) => pick(m, ev.detail === 0 ? 'key' : 'pointer'));
      return b;
    })) : null;
    if (strip) {
      pressIn(strip, '.wk-hthumb', sel.id);
      fades(strip);
    }
    const pick = (m, how) => {
      st.sel[st.kind] = m.id;
      // the lead's place: a lead that didn't load stands there as its box (or the figure its Try again drew)
      const at = inPlace(lead);
      if (at.isConnected) {
        if (S.live && at.contains(S.live.stage)) stopLive();
        forget(at);
        const next = leadOf(m);
        at.replaceWith(next);
        lead = next;
      }
      if (!strip) return;
      pressIn(strip, '.wk-hthumb', m.id);
      const thumb = strip.querySelector('.wk-hthumb[data-m="' + m.id + '"]');
      stripTo(strip, thumb);
      if (how === 'key' && thumb instanceof HTMLElement) thumb.focus({ preventScroll: true });
      if (how === 'pointer') showLead(lead, m, of);
      ctx.relayout();
    };
    // a strip drawn with a selection far along it opens there
    if (strip) requestAnimationFrame(() => stripTo(strip, strip.querySelector('.wk-hthumb[aria-pressed="true"]')));
    return { nodes: [lead, strip], pick };
  }
  /** Select an item in the open page's hero (from the body's file index): it shows, scrolls into view and flashes. */
  function heroPick(page, id, scroll) {
    const m = page.media[id];
    const hosts = ctx.hosts();
    const el = hosts ? hosts.col.querySelector('.wk-hero') : null;
    const select = el ? S.heroes.get(el) : null;
    if (!m || !el || !select) return;
    select(m);
    if (scroll) el.scrollIntoView({ block: 'nearest' });
    const tile = el.querySelector('[data-m="' + id + '"].wk-ctbtn, [data-m="' + id + '"].wk-hthumb, .wk-track[data-m="' + id + '"], .wk-pad[data-m="' + id + '"]');
    if (tile instanceof HTMLElement) {
      tile.classList.remove('wk-flash');
      void tile.offsetWidth;
      tile.classList.add('wk-flash');
      // a pad of the board takes the board's one tab stop with it
      const board = tile.classList.contains('wk-pad') ? tile.closest('.wk-board') : null;
      if (board) padTo(board, [...board.querySelectorAll('.wk-pad')].indexOf(tile), false);
      if (tile.tagName === 'BUTTON') tile.focus({ preventScroll: true });
    }
  }
  /** A small still of any item, for a strip or a card. */
  function thumbOf(m) {
    if (m.kind === 'image') return h('img', { class: 'wk-thimg' + (isPx(m) ? ' px' : ''), src: smallUrl(m), alt: '', loading: 'lazy', decoding: 'async', draggable: 'false' });
    if (m.kind === 'model') return modelStill(m);
    if (m.kind === 'font') {
      const s = h('span', { class: 'wk-thaa', text: 'Aa' });
      loadFace(m).then((fam) => s.setAttribute('style', 'font-family:"' + fam + '"' + FALLBACK_FACE)).catch(() => {});
      return s;
    }
    if (m.kind === 'audio') {
      // its waveform (read once it comes near, behind the page's own), its name and its length: each sound of a strip
      // known at a glance, never a row of nameless combs
      const c = h('canvas', { class: 'wk-thwave', 'data-src': m.url, 'aria-hidden': 'true' });
      requestAnimationFrame(() => paintStrip(c, m.url, 0));
      near(c, () => wantWave(m, false));
      const dur = h('span', { class: 'wk-thdur', text: S.durs.has(m.url) ? lengthOf(S.durs.get(m.url)) : '' });
      if (!S.durs.has(m.url)) near(dur, () => wantDur(m));
      return h('span', { class: 'wk-thsound', 'data-src': m.url }, c, h('span', { class: 'wk-thname', text: pretty(m) }), dur);
    }
    if (m.kind === 'video') return kit().thumbEl(imOf(m));
    return ic(KIND_ICON[m.kind] || 'file', 22);
  }
  /** The viewer's ground for pixel art and see-through pictures, kept per viewer: Checker, Dark or Light. */
  function groundSeg() {
    // its words go short where room is short (Look closer on a phone), never away: each button keeps its name
    return h('div', { class: 'seg wk-gseg', role: 'group', 'aria-label': 'Ground' }, GROUNDS.map(([id, label, short]) => h('button', { class: 'seg-btn', type: 'button', 'data-ground': id, 'aria-pressed': String(S.ground === id), 'aria-label': label, title: label, on: { click: () => setGround(id) } }, h('i', { class: 'wk-gsw g-' + id, 'aria-hidden': 'true' }), h('span', { class: 'lbl', text: label }), h('span', { class: 'wk-lbs', 'aria-hidden': 'true', text: short }))));
  }
  function setGround(id) {
    S.ground = GROUNDS.some((g) => g[0] === id) ? id : 'check';
    store.set('ground', S.ground);
    const hosts = ctx.hosts();
    if (hosts) {
      hosts.root.setAttribute('data-ground', S.ground);
      for (const b of hosts.root.querySelectorAll('.wk-gseg .seg-btn')) b.setAttribute('aria-pressed', String(b.getAttribute('data-ground') === S.ground));
    }
  }

  // ------------------------------------------------------------------------------------------- the Wall
  /** A Wall card's cover, read when it comes near (at most three at once), by the first file's kind. */
  function wantCover(job) {
    S.coverQ.push(job);
    pumpCovers();
  }
  function pumpCovers() {
    while (S.covering < COVERS && S.coverQ.length) {
      const job = S.coverQ.shift();
      S.covering += 1;
      drawCover(job).finally(() => {
        S.covering -= 1;
        pumpCovers();
      });
    }
  }
  /**
   * A page's own files: its Files (`assets`) when it lists them, else the files its text shows or names. The files of a
   * folder it only points to (a folder chip, opened under its paragraph) count only when the page has none of its own.
   */
  function ownMedia(page) {
    if (page.assets.length) return page.assets.map((id) => page.media[id]).filter(Boolean);
    const own = new Set();
    const folder = new Set();
    const walk = (v) => {
      if (Array.isArray(v)) {
        v.forEach(walk);
        return;
      }
      if (!v || typeof v !== 'object') return;
      if (v.t === 'folder' && Array.isArray(v.media)) v.media.forEach((id) => folder.add(id));
      else if ((v.t === 'img' || v.t === 'media') && typeof v.media === 'number') own.add(v.media);
      else if (v.t === 'media' && Array.isArray(v.items)) v.items.forEach((id) => own.add(id));
      for (const k of Object.keys(v)) if (k !== 'media' && k !== 'items' && v[k] && typeof v[k] === 'object') walk(v[k]);
    };
    walk(page.blocks);
    const ids = own.size ? [...own] : [...folder];
    return (ids.length ? ids : page.media.map((m) => m.id)).map((id) => page.media[id]).filter(Boolean);
  }
  async function drawCover({ p, cover, kindLine }) {
    const page = await ctx.loadPage(p.path);
    if (!page || !cover.isConnected) return;
    const items = ownMedia(page);
    if (!items.length) return;
    kindLine.textContent = summary(items);
    const first = items[0];
    let art = null;
    /** The cover's pictures with their img elements: each from its thumbnail while that fills its cell (fitSrc). */
    let pictures = [];
    if (first.kind === 'image') {
      const pics = items.filter((m) => m.kind === 'image').slice(0, 4);
      // each picture in its cell: a see-through one on the ground, an opaque one (a sky, a frame, a photo) filling its
      // cell when its shape is close to the cell's, else whole in a plain frame; lazy too, a cover read near the screen
      // still waits for its pictures until they are close
      const cellShape = (i) => (pics.length === 2 || (pics.length === 3 && i === 0) ? 8 / 9 : 16 / 9);
      const look = (m, i) => (onGround(m) ? ' wk-ground' : m.w && m.h && Math.abs(Math.log(m.w / m.h / cellShape(i))) < Math.log(1.3) ? ' is-fill' : ' is-framed');
      // a cover of see-through pictures only is one ground, as before
      const clear = pics.every(onGround);
      pictures = pics.map((m, i) => ({ m, img: h('img', { class: 'wk-wpic' + (isPx(m) ? ' px' : '') + (clear ? '' : look(m, i)), src: smallUrl(m), alt: '', loading: 'lazy', decoding: 'async' }) }));
      art = h('span', { class: 'wk-wart wk-wcol n' + pics.length + (clear ? ' wk-ground' : '') }, pictures.map((p) => p.img));
    } else if (first.kind === 'audio') {
      // a sound folder's cover: its first three tracks' waveforms in the accent ink (read in their turn, at most two at
      // once, never a file too large to hold), each with its name
      const sounds = items.filter((m) => m.kind === 'audio');
      const strips = sounds.slice(0, 3).map((m) => {
        const c = h('canvas', { class: 'wk-wwave', 'data-src': m.url, 'aria-hidden': 'true' });
        wantWave(m, false);
        return h('span', { class: 'wk-wtrack' }, c, h('span', { class: 'wk-wtname', text: pretty(m) }));
      });
      // a set of short sounds (a sound board) is sounds; a playlist is tracks
      art = h('span', { class: 'wk-wart wk-wsound' }, strips, h('span', { class: 'wk-wsn' }, ic('wave', 14), count(sounds.length, isBoard(sounds) ? 'audio' : 'track')));
      requestAnimationFrame(() => {
        for (const c of art.querySelectorAll('canvas[data-src]')) paintStrip(c, c.getAttribute('data-src'), 1);
      });
    } else if (first.kind === 'model') art = h('span', { class: 'wk-wart wk-wmodel' }, modelStill(first));
    else if (first.kind === 'font') {
      const aa = h('span', { class: 'wk-wart wk-wfont', text: 'Aa' });
      loadFace(first).then((fam) => aa.setAttribute('style', 'font-family:"' + fam + '"' + FALLBACK_FACE)).catch(() => {});
      art = aa;
    }
    if (!art) return;
    cover.append(art);
    // laid out now (before a lazy picture loads): each cell says how large its picture is drawn
    for (const p of pictures) fitSrc(p.img, p.m, drawnScale(p.img, p.m));
    const imgs = [...art.querySelectorAll('img')];
    Promise.all(imgs.map((im) => (im.complete ? null : new Promise((r) => { im.onload = im.onerror = r; })))).then(() => art.classList.add('in'));
  }
  /** A folder's Wall: one card per page (a 16:9 cover, the title, what it holds, the description, open requests). */
  function wall(dir, pages) {
    return h('div', { class: 'wk-wall', 'data-dir': dir }, pages.map((p, i) => {
      const icon = p.tags.includes('audio') ? 'wave' : p.tags.includes('model') ? 'cube' : p.tags.includes('font') ? 'file' : 'image';
      const cover = h('span', { class: 'wk-wcover' }, h('span', { class: 'wk-wph', 'aria-hidden': 'true' }, ic(icon, 32)));
      const kindLine = h('span', { class: 'wk-wkind', text: p.media ? p.media + (p.media === 1 ? ' file' : ' files') : '' });
      const card = h('a', { class: 'wk-wcard', href: ctx.pageHref(p.path, null), style: '--i:' + Math.min(i, 12) },
        cover,
        h('span', { class: 'wk-wbody' }, h('span', { class: 'wk-wtitle', text: p.title }), kindLine, p.description ? h('span', { class: 'wk-wdesc', text: p.description }) : null),
        p.requests ? h('span', { class: 'num wk-wreq', title: p.requests + (p.requests === 1 ? ' open request' : ' open requests') }, String(p.requests), h('span', { class: 'sr', text: p.requests === 1 ? ' open request' : ' open requests' })) : null);
      // a cover is read once its card is close to the screen (a Wall's covers can be large pictures: none is read early)
      near(card, () => wantCover({ p, cover, kindLine }));
      return card;
    }));
  }

  // ------------------------------------------------------------------------------------------- asking about an item
  /** Where an item sits on the open page: the heading above its first figure, row or chip ('' when none). */
  function sectionFor(m, near) {
    if (near && near.isConnected) {
      const s = ctx.sectionOf(near);
      if (s) return s;
    }
    const hosts = ctx.hosts();
    const el = hosts && m ? hosts.col.querySelector('.wk-prose [data-m="' + m.id + '"]') : null;
    return el ? ctx.sectionOf(el) : '';
  }
  /** The moment the player is at in sound `m` (it plays, or waits paused part way through), else null. */
  function momentOf(m) {
    const a = S.audio;
    if (!a || !S.player || S.player.url !== m.url || !(a.currentTime > 0)) return null;
    const t = Math.round(a.currentTime * 1000) / 1000;
    return { t0: t, t1: t };
  }
  /**
   * An Ask's picture, taken by `take` while the button that asked (`opener`) is busy (a model or a video may take
   * seconds): `{ picture, failed }` once it came, `failed` true when it could not be taken (`why`: what went wrong). Null
   * when the owner moved on meanwhile, and nothing is to open: another Ask began, they left the page, Look closer closed
   * or moved to another item, the wiki closed, the focus went into a field they type in (a composer, the find box), or
   * they began writing a request (a composer or the note kit opened: ask.composing), wherever the focus is now.
   */
  async function askPicture(opener, take) {
    const n = ++S.asks;
    const was = { moves: S.moves, look: S.look, cur: S.look ? S.look.cur : null, typing: typing(document.activeElement), composing: ctx.ask.composing() };
    if (S.asking && S.asking !== opener) askBusy(S.asking, false);
    S.asking = opener instanceof HTMLElement ? opener : null;
    askBusy(S.asking, true);
    const got = { picture: null, failed: false, why: '' };
    try {
      got.picture = await take();
    } catch (e) {
      Object.assign(got, { picture: null, failed: true, why: whyOf(e) });
    }
    // a later Ask took over (its button is the busy one now)
    if (n !== S.asks) return null;
    askBusy(S.asking, false);
    S.asking = null;
    const moved = S.moves !== was.moves || !ctx.isOpen() || S.look !== was.look || (S.look ? S.look.cur : null) !== was.cur;
    if (moved || (!was.typing && typing(document.activeElement)) || (!was.composing && ctx.ask.composing())) return null;
    return got;
  }
  /** An Ask whose picture could not be taken says so, and why (`what`: what the picture was of, `then`: what happens now). */
  function noPicture(what, why, then) {
    ctx.toast.show({ text: 'The picture of ' + what + " couldn't be taken.", sub: (why ? why + ' ' : '') + then, icon: 'alert', timeout: 6000 });
  }
  /**
   * Ask: the composer opens on the item, a picture of it attached (the quick path); `at`, a moment or range in it. Its
   * picture is taken first (askPicture: nothing opens once the owner moved on meanwhile). One that could not be taken
   * (none came) is said, with why when known, and the composer opens all the same: the request names the file.
   */
  async function askAbout(m, near, opener, at) {
    const page = pageOf();
    if (!page || !m) return;
    const from = S.look ? 'look' : 'figure';
    const section = sectionFor(m, near);
    const got = await askPicture(opener, () => snap(m, at || null));
    if (!got) return;
    if (got.failed || !got.picture) noPicture(pretty(m), got.why, 'Your request names the file; try Ask again for a picture of it.');
    ctx.ask.open({ page: page.path, section, file: m, picture: got.picture, from, opener });
  }
  /** An Ask's button while its picture is taken: aria-busy, and the kit's busy look (`is-busy`). */
  function askBusy(btn, on) {
    if (!btn) return;
    btn.classList.toggle('is-busy', on);
    if (on) btn.setAttribute('aria-busy', 'true');
    else btn.removeAttribute('aria-busy');
  }
  /** Mark it up: the note kit over the picture (other kinds open Look closer first, and the kit opens over it). */
  function markUp(m, near, opener) {
    const page = pageOf();
    if (!page || !m) return;
    const section = sectionFor(m, near);
    if (m.kind !== 'image' && !(S.look && S.look.cur && S.look.cur.url === m.url)) lookCloser({ media: m.id }, opener);
    ctx.ask.markUp({ page: page.path, section, file: m, from: S.look ? 'look' : 'figure', opener });
  }

  // ------------------------------------------------------------------------------------------- pictures for requests
  /** A canvas's picture as a PNG data URL; it fails, saying so, when the browser will not give one (a tainted canvas). */
  const canvasPng = (c) => {
    try {
      return c.toDataURL('image/png');
    } catch {
      throw new Error('No picture of it could be drawn.');
    }
  };
  /** A still picture drawn to a canvas, at most 2048 px on its longer side; it fails with why when none can be drawn. */
  async function stillSnap(m) {
    const img = new Image();
    img.decoding = 'async';
    img.src = m.url;
    await img.decode();
    const nw = img.naturalWidth || m.w || 1024;
    const nh = img.naturalHeight || m.h || 1024;
    const vector = /\.svg$/i.test(m.name);
    const big = Math.max(nw, nh);
    const s = vector ? Math.min(4, 1600 / big) : big > 2048 ? 2048 / big : 1;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(nw * s));
    c.height = Math.max(1, Math.round(nh * s));
    const g = c.getContext('2d');
    if (!g) throw new Error('The canvas could not be made.');
    g.imageSmoothingEnabled = s < 1 || vector;
    g.drawImage(img, 0, 0, c.width, c.height);
    return { url: canvasPng(c), w: c.width, h: c.height };
  }
  /**
   * A sound's waveform as a picture (its range boxed when one is chosen). A sound whose waveform could not be read, or
   * is still being read after SNAP_WAIT ms, has no picture (its flat line would show a silence it may not have): it
   * fails with why.
   */
  async function waveSnap(m, at) {
    const unread = () => !S.waves.has(m.url) || S.waves.get(m.url) === 'reading';
    if (unread()) {
      wantWave(m, true);
      const until = performance.now() + SNAP_WAIT;
      while (unread() && performance.now() < until) await new Promise((r) => setTimeout(r, 120));
    }
    if (S.waveFails.has(m.url)) throw new Error('Its waveform could not be read' + (S.waveFails.get(m.url) ? ': ' + S.waveFails.get(m.url) : '.'));
    if (unread()) throw new Error('Its waveform was still being read after ' + SNAP_WAIT / 1000 + ' seconds.');
    const wave = S.waves.get(m.url);
    const dur = (wave && typeof wave === 'object' && wave.dur) || S.durs.get(m.url) || 0;
    const c = document.createElement('canvas');
    c.width = 1600;
    c.height = 400;
    const sel = at && typeof at.t0 === 'number' && at.t1 > at.t0 ? [at.t0, at.t1] : null;
    // a moment (where the player was): the part played up to it, in the accent ink
    const point = at && typeof at.t0 === 'number' && !sel && dur ? clamp(at.t0 / dur, 0, 1) : 0;
    K.paintWave(c, 1600, 400, { cols: wave && typeof wave === 'object' ? wave.cols : null, duration: dur, at: point, sel, snapshot: true });
    const where = sel ? { t0: sel[0], t1: sel[1] } : point ? { t0: at.t0, t1: at.t0 } : null;
    return { url: canvasPng(c), w: 1600, h: 400, ...(where ? { at: where } : {}) };
  }
  /**
   * A view's picture once it has loaded (a model, a font, a video frame). It fails with why when the view cannot load,
   * is still loading after SNAP_WAIT ms, or gives no picture once loaded: an Ask says so instead of sending none unsaid.
   */
  async function viewSnap(view) {
    const read = () => {
      try {
        return view.state();
      } catch {
        return null;
      }
    };
    const until = performance.now() + SNAP_WAIT;
    let st = read();
    while (!(st && (st.loaded || st.failed)) && performance.now() < until) {
      await new Promise((r) => setTimeout(r, 150));
      st = read();
    }
    if (st && st.failed) throw new Error('It could not be opened.');
    if (!st || !st.loaded) throw new Error('It had not loaded after ' + SNAP_WAIT / 1000 + ' seconds.');
    const s = await view.snap();
    if (!s || !s.url) throw new Error('Its view gave no picture.');
    return { url: s.url, w: s.w, h: s.h, ...(s.at ? { at: s.at } : {}) };
  }
  /** A view made off the screen for its picture alone, then given back. */
  async function offSnap(m, at) {
    const make = kit().VIEWS[m.kind];
    if (!make) return null;
    stopLive();
    const view = make(imOf(m));
    const box = h('div', { class: 'wk-offstage', 'aria-hidden': 'true' }, h('div', { class: 'rv-view' }, view.el));
    document.body.append(box);
    try {
      if (at && view.goTo) view.goTo(at);
      return await viewSnap(view);
    } finally {
      try {
        view.stop();
      } catch {
        // nothing more to give back
      }
      box.remove();
    }
  }
  /** A picture of `m` for a request: Look closer's or the live view's when they show it, else made here. */
  async function snap(m, at) {
    if (!m) return null;
    const L = S.look;
    if (L && L.cur && L.cur.url === m.url && L.view) return viewSnap(L.view);
    if (S.live && S.live.m.url === m.url) {
      const s = S.live.view.snap();
      if (s && s.url) return { url: s.url, w: s.w, h: s.h, ...(s.at ? { at: s.at } : {}) };
    }
    if (m.kind === 'image') return stillSnap(m);
    if (m.kind === 'audio') return waveSnap(m, at);
    if (m.kind === 'model') {
      const img = document.querySelector('[data-model="' + CSS.escape(modelKey(m)) + '"] img');
      if (img instanceof HTMLImageElement && img.complete && img.naturalWidth && !at) return { url: img.src, w: img.naturalWidth, h: img.naturalHeight };
    }
    return offSnap(m, at);
  }

  // ------------------------------------------------------------------------------------------- Look closer
  /** Look closer's items for a target: the open page's media (with its place), a picture by address, the page's colours. */
  function lookItems(target) {
    const page = pageOf();
    if ('media' in target || 'compare' in target) {
      const id = 'media' in target ? target.media : target.compare.media;
      if (!page || !page.media[id]) return null;
      const items = page.media.slice();
      return { items, i: Math.max(0, items.findIndex((m) => m.id === id)), cmp: 'compare' in target ? target.compare : null };
    }
    if ('url' in target) return { items: [{ id: -1, url: target.url, kind: 'image', name: target.name, label: target.name, bytes: 0, w: target.w || 0, h: target.h || 0 }], i: 0, cmp: null };
    if ('palette' in target) return { items: [{ id: -2, url: '', kind: 'palette', name: 'Palette', label: '', bytes: 0, palette: target.palette.map((c) => ({ hex: c.hex, name: c.label })) }], i: 0, cmp: null };
    return null;
  }
  /**
   * Look closer: the review shell's light table over the page, always night. The page's media in a strip (with the
   * heading each sits under), a picture at a whole-number scale with One, Side by side and Flip, the ground, crisp zoom
   * and the lens on a held Z; other kinds in their review views; what was asked about this file. Everything behind is
   * inert; Esc closes it and the focus goes back where it came from. `state` opens it as it was left (lookState: the
   * view, the picture compared with, the zoom and its scroll, the ground).
   */
  function lookCloser(target, opener, state) {
    const hosts = ctx.hosts();
    if (!hosts || !target) return false;
    const got = lookItems(target);
    if (!got) return false;
    if (S.look) closeLook(false);
    stopLive();
    hidePeek();
    const want = state && typeof state === 'object' ? state : {};
    const from = opener || document.activeElement;
    // opened from the Files hero: closing it, the hero shows the item last on show
    const fromHero = Boolean(from instanceof Element && from.closest('.wk-hero'));
    // the page its items are of (a later answer of it gives a file that didn't load its new address: lookFresh)
    const opened = pageOf();
    const L = { items: got.items, i: got.i, cmp: got.cmp, cur: null, mode: got.cmp ? 'side' : 'one', flipB: false, partner: '', wantWith: '', scrollTo: null, zoom: 'fit', scale: 0, view: null, lens: null, pointer: null, opener: from, fromHero, reqKey: '', reqOpen: false, el: null, layer: null, help: null, pan: null, panned: 0, popped: false, ro: null, mo: null, own: new Set(), covered: false, back: null, markBtn: null, raf: 0, factsTimer: 0, failed: new Set(), path: opened ? opened.path : '' };
    if (MODES.some((x) => x[0] === want.view)) L.mode = want.view;
    if (typeof want.with === 'string') L.wantWith = want.with;
    if (GROUNDS.some((g) => g[0] === want.ground) && want.ground !== S.ground) setGround(want.ground);
    L.el = lookBuild(L);
    // the stack pops this layer before it calls close: nothing above it is left to close then
    L.layer = { name: 'look', modal: true, close: () => { L.popped = true; closeLook(true); }, keys: lookKeys };
    S.look = L;
    hosts.overlay.append(L.el.root);
    ctx.setInert(hosts.overlay);
    ctx.layers.push(L.layer);
    // what another module mounts over Look closer (the note kit) covers its own controls: they go inert under it
    L.own = new Set(L.el.root.children);
    L.mo = new MutationObserver(() => lookCovered(L));
    L.mo.observe(L.el.root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    // a new size lays the picture out at once, and fits the tools row on the next frame (outside the observer's turn:
    // a tools row that wraps changes the stage's size, which would come back to it in the same turn)
    L.ro = new ResizeObserver(() => {
      lookLayout();
      cancelAnimationFrame(L.raf);
      L.raf = requestAnimationFrame(fitTools);
    });
    L.ro.observe(L.el.pic);
    document.addEventListener('keyup', lookKeyUp, true);
    window.addEventListener('blur', lensOff);
    lookShow(L.i);
    // a picture opened again as it was left: its zoom (One and Flip only), the side of a flip, where it was scrolled
    const zoom = ZOOMS.find((z) => z[0] === want.zoom);
    if (L.cur.kind === 'image' && (zoom || want.flipped)) {
      if (zoom && L.mode !== 'side') L.zoom = want.zoom;
      L.flipB = Boolean(want.flipped) && L.mode === 'flip';
      const sc = want.scroll;
      // no place given: its middle, as a zoom step opens it
      if (L.zoom !== 'fit') L.scrollTo = sc && Number.isFinite(sc.x) && Number.isFinite(sc.y) ? { x: Math.max(0, sc.x), y: Math.max(0, sc.y) } : { x: -1, y: -1 };
      lookStage();
    }
    L.el.back.focus({ preventScroll: true });
    return true;
  }
  /** The open Look closer's place, to open it again as it was (lookCloser's `state`), else null. */
  function lookState() {
    const L = S.look;
    if (!L || !L.cur) return null;
    const other = L.cur.kind === 'image' ? partners(L).find((p) => p.id === L.partner) || null : null;
    const view = other ? L.mode : 'one';
    const pic = L.el.pic;
    return { label: L.cur.label || '', view, zoom: L.zoom, ground: S.ground, with: other ? other.src : null, flipped: view === 'flip' && L.flipB, scroll: L.zoom !== 'fit' && !pic.hidden ? { x: Math.round(pic.scrollLeft), y: Math.round(pic.scrollTop) } : null };
  }
  /**
   * A layer of another module mounted in Look closer (the note kit, with its own sheets) is on top: every control of
   * Look closer's own goes inert under it, so the focus and a screen reader stay in that layer, and nothing hidden under
   * it can be pressed. When it goes, they come back, and a focus it could not give back (to a control that was inert
   * then) returns to where it was before.
   */
  function lookCovered(L) {
    if (S.look !== L) return;
    const over = [...L.el.root.children].some((c) => !L.own.has(c) && !(c instanceof HTMLElement && c.hidden));
    if (over === L.covered) return;
    L.covered = over;
    if (over) {
      const a = document.activeElement;
      L.back = a instanceof HTMLElement && [...L.own].some((c) => c.contains(a)) ? a : null;
    }
    for (const c of L.own) if (c instanceof HTMLElement) c.inert = over;
    if (!over) {
      const a = document.activeElement;
      const lost = !a || a === document.body || !a.isConnected;
      // Mark it up gets it back (the note kit gives it there while it is still inert), else what had it before
      const back = L.markBtn && L.markBtn.isConnected ? L.markBtn : L.back;
      L.back = null;
      L.markBtn = null;
      if (lost && back && back.isConnected) back.focus({ preventScroll: true });
    }
  }
  function lensOff() {
    if (S.look && S.look.lens) S.look.lens.close();
  }
  /**
   * Look closer's list of its keys, shown (`on`) or put away: a layer of its own over Look closer, so Esc puts it away
   * first and Look closer stays open; Look closer's keys still work while it shows. A focus it held (or one lost) goes
   * back to its button.
   */
  function lookKeysShow(on) {
    const L = S.look;
    if (!L) return;
    const E = L.el;
    if (on === !E.keys.hidden) return;
    E.keys.hidden = !on;
    E.keysBtn.setAttribute('aria-expanded', String(on));
    if (on) {
      L.help = { name: 'help', modal: true, close: () => { L.help = null; lookKeysShow(false); }, keys: lookKeys };
      ctx.layers.push(L.help);
      return;
    }
    if (L.help) {
      const layer = L.help;
      L.help = null;
      ctx.layers.drop(layer);
    }
    const a = document.activeElement;
    if (!a || a === document.body || !a.isConnected || E.keys.contains(a)) E.keysBtn.focus({ preventScroll: true });
  }
  function lookKeyUp(ev) {
    if (ev.key === 'z' || ev.key === 'Z') lensOff();
  }
  function lookBuild(L) {
    const E = {};
    E.back = h('button', { class: 'btn btn-ghost btn-sm wk-ltback', type: 'button', 'aria-label': 'Back to the page', on: { click: () => closeLook(true) } }, ic('left', 15), h('span', { class: 'lbl', text: 'Back to the page' }));
    E.kind = h('span', { class: 'wk-ltkind', 'aria-hidden': 'true' });
    E.name = h('span', { class: 'wk-ltname' });
    E.count = h('span', { class: 'wk-ltcount' });
    E.prev = K.iconBtn('left', 'Previous', () => lookStep(-1), null, 'btn btn-ghost btn-icon btn-sm');
    E.next = K.iconBtn('right', 'Next', () => lookStep(1), null, 'btn btn-ghost btn-icon btn-sm');
    E.keysBtn = K.iconBtn('kbd', 'Keyboard shortcuts', () => lookKeysShow(E.keys.hidden), null, 'btn btn-ghost btn-icon btn-sm wk-ltkeysbtn');
    E.keysBtn.setAttribute('aria-expanded', 'false');
    E.keysBtn.setAttribute('aria-controls', 'wk-ltkeys');
    E.keysBtn.setAttribute('aria-keyshortcuts', '?');
    const keyRow = (ks, text) => [h('dt', null, ks.map((k) => h('span', { class: 'kbd', text: k }))), h('dd', { text })];
    E.keys = h('div', { class: 'wk-ltkeys', id: 'wk-ltkeys', role: 'group', 'aria-labelledby': 'wk-ltkeys-t', hidden: true }, h('h2', { class: 'eyebrow', id: 'wk-ltkeys-t', text: 'Keyboard shortcuts' }), h('dl', { class: 'keys' },
      keyRow(['←', '→'], 'The previous or next item'), keyRow(['Z'], 'Held: look closer'), keyRow(['Space'], 'Play, pause or flip'),
      keyRow([',', '.'], 'A frame back or on'), keyRow(['1', '2', '3'], 'One, side by side, flip'), keyRow(['+', '−'], 'Zoom'),
      keyRow(['E'], 'Ask about this'), keyRow(['D'], 'Mark it up'), keyRow(['?'], 'These keys'), keyRow(['Esc'], 'Close these keys, then back to the page')));
    const top = h('header', { class: 'shell-top wk-lttop' },
      h('div', { class: 'shell-id' }, E.back, E.kind, E.name, E.count),
      h('div', { class: 'wk-ltnav' }, E.prev, E.next),
      h('div', { class: 'top-actions' }, E.keysBtn));
    E.strip = h('nav', { class: 'shell-strip wk-ltstrip', 'aria-label': "This page's media" });
    E.fade = fades(E.strip);
    E.modes = h('div', { class: 'seg wk-mseg', role: 'group', 'aria-label': 'View' }, MODES.map(([id, icon, label, short]) => h('button', { class: 'seg-btn', type: 'button', 'data-mode': id, 'aria-pressed': 'false', 'aria-label': label, title: label, on: { click: () => setMode(id) } }, ic(icon, 15), h('span', { class: 'lbl', text: label }), h('span', { class: 'wk-lbs', 'aria-hidden': 'true', text: short }))));
    E.withSel = h('select', { class: 'rv-sel', 'aria-label': 'Compare with' });
    E.withSel.addEventListener('change', () => {
      L.partner = E.withSel.value;
      L.flipB = false;
      lookStage();
    });
    E.with = h('label', { class: 'wk-ltwith' }, h('span', { text: 'Compare with' }), E.withSel);
    E.zoom = h('div', { class: 'seg wk-zseg', role: 'group', 'aria-label': 'Zoom' }, ZOOMS.map(([z, label]) => h('button', { class: 'seg-btn', type: 'button', 'data-zoom': String(z), 'aria-pressed': 'false', on: { click: () => setZoom(z) } }, label)));
    E.hint = h('span', { class: 'wk-lthint', 'aria-hidden': 'true' }, 'Hold ', K.kbd('Z'), ' to look closer');
    E.ground = groundSeg();
    const tools = h('div', { class: 'shell-tools wk-lttools' }, E.modes, E.with, E.ground, E.zoom, h('span', { class: 'grow' }), E.hint);
    E.tools = tools;
    E.sizer = h('div', { class: 'wk-ltsizer' });
    E.pic = h('div', { class: 'wk-ltpic wk-ground', tabindex: '-1' }, E.sizer);
    E.view = h('div', { class: 'wk-ltview', hidden: true });
    E.ctl = h('div', { class: 'rv-ctl', hidden: true });
    E.pic.addEventListener('pointermove', (ev) => {
      L.pointer = { x: ev.clientX, y: ev.clientY };
      if (L.lens && L.lens.isOpen()) L.lens.move(ev.clientX, ev.clientY);
    });
    E.pic.addEventListener('pointerleave', () => { L.pointer = null; });
    // a zoomed picture larger than the stage pans with a drag (a mouse or a pen; a finger scrolls it as it is)
    E.pic.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || ev.pointerType === 'touch' || !E.pic.classList.contains('can-pan') || (L.lens && L.lens.isOpen())) return;
      L.pan = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, l: E.pic.scrollLeft, t: E.pic.scrollTop, moved: false };
      E.pic.setPointerCapture(ev.pointerId);
      E.pic.classList.add('is-panning');
      ev.preventDefault();
    });
    E.pic.addEventListener('pointermove', (ev) => {
      const pan = L.pan;
      if (!pan || pan.id !== ev.pointerId) return;
      const dx = ev.clientX - pan.x;
      const dy = ev.clientY - pan.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) pan.moved = true;
      E.pic.scrollLeft = pan.l - dx;
      E.pic.scrollTop = pan.t - dy;
    });
    const panEnd = (ev) => {
      const pan = L.pan;
      if (!pan || pan.id !== ev.pointerId) return;
      L.pan = null;
      E.pic.classList.remove('is-panning');
      // a drag is no click: a flip's picture stays as it was
      if (pan.moved) L.panned = performance.now();
    };
    E.pic.addEventListener('pointerup', panEnd);
    E.pic.addEventListener('pointercancel', panEnd);
    E.pic.addEventListener('click', (ev) => {
      if (L.panned && performance.now() - L.panned < 400) {
        L.panned = 0;
        ev.stopPropagation();
      }
    }, true);
    E.pic.addEventListener('wheel', (ev) => { if (L.lens && L.lens.isOpen()) L.lens.wheel(ev); }, { passive: false });
    // Flip: which picture shows, and how to flip (a press on either name shows that one)
    const flipBtn = (b) => h('button', { class: 'seg-btn', type: 'button', 'aria-pressed': 'false', on: { click: (ev) => { ev.stopPropagation(); flipTo(b); } } });
    E.flipA = flipBtn(false);
    E.flipB = flipBtn(true);
    E.flip = h('div', { class: 'wk-ltflip', hidden: true }, h('div', { class: 'seg', role: 'group', 'aria-label': 'Showing' }, E.flipA, E.flipB), h('span', { class: 'wk-ltfliphint', text: coarse() ? 'Tap the picture to flip' : 'Click the picture or press Space to flip' }));
    const stage = h('div', { class: 'shell-stage wk-ltstage' }, E.pic, E.view, E.ctl, E.flip);
    E.stage = stage;
    stage.addEventListener('pointerup', () => setTimeout(lookAskLabel, 0));
    stage.addEventListener('keyup', () => setTimeout(lookAskLabel, 0));
    E.title = h('span', { class: 'wk-lttitle' });
    E.label = h('span', { class: 'code wk-ltlabel' });
    E.facts = h('span', { class: 'wk-ltfacts' });
    const act = h('div', { class: 'shell-act wk-ltact' }, E.title, E.label, E.facts);
    // a key's hint is shown, not read: the key itself is the button's keyboard shortcut
    const hintKey = (k) => {
      const el = K.kbd(k);
      el.setAttribute('aria-hidden', 'true');
      return el;
    };
    E.ask = h('button', { class: 'btn btn-primary wk-ltask', type: 'button', 'data-fk': 'lt-ask', 'aria-keyshortcuts': 'E', on: { click: (ev) => lookAsk(ev.currentTarget) } }, ic('pen', 16), h('span', { class: 'lbl', text: 'Ask about this' }), hintKey('E'));
    // one label, read and shown once: where room is short its "it" folds away ("Mark up")
    E.mark = h('button', { class: 'btn wk-ltmark', type: 'button', 'data-fk': 'lt-mark', 'aria-label': 'Mark it up', 'aria-keyshortcuts': 'D', title: 'Mark it up', on: { click: (ev) => lookMark(ev.currentTarget) } }, ic('box', 16), h('span', { class: 'lbl' }, 'Mark', h('span', { class: 'wk-lbit', text: ' it' }), ' up'), hintKey('D'));
    E.reqBtn = h('button', { class: 'btn wk-ltreqbtn', type: 'button', 'aria-expanded': 'false', on: { click: () => { L.reqOpen = !L.reqOpen; E.panel.classList.toggle('is-open', L.reqOpen); E.reqBtn.setAttribute('aria-expanded', String(L.reqOpen)); } } }, ic('message', 16), h('span', { class: 'lbl' }), h('span', { class: 'wk-ltreqn', 'aria-hidden': 'true' }));
    E.reqs = h('div', { class: 'wk-ltreqs' });
    E.panel = h('aside', { class: 'shell-panel wk-ltpanel', 'aria-label': 'Ask about this file' }, h('div', { class: 'wk-ltacts' }, E.ask, E.mark, E.reqBtn), h('section', { class: 'wk-ltreqsec' }, h('h2', { class: 'eyebrow', text: 'Requests on this file' }), E.reqs));
    // a press on its empty stage or panel keeps the focus in it (the page behind it never scrolls: its scroll is held)
    E.root = h('div', { class: 'wk-lt shell', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Look closer', tabindex: '-1' }, top, E.strip, tools, stage, act, E.panel, E.keys);
    return E;
  }
  function closeLook(focus) {
    const L = S.look;
    if (!L) return;
    // a layer still over Look closer (the note kit mounted in it) closes first, through the stack, so none is left
    // behind on a page it no longer has, and every key keeps working
    if (!L.popped) for (let i = 0; i < 8 && ctx.layers.top() && ctx.layers.top() !== L.layer; i++) ctx.layers.closeTop();
    if (S.look !== L) return;
    S.look = null;
    if (L.mo) L.mo.disconnect();
    clearTimeout(L.factsTimer);
    lensOff();
    lookStopView(L);
    if (L.ro) L.ro.disconnect();
    cancelAnimationFrame(L.raf);
    document.removeEventListener('keyup', lookKeyUp, true);
    window.removeEventListener('blur', lensOff);
    L.el.root.remove();
    ctx.setInert(null);
    ctx.layers.drop(L.layer);
    // the Files hero it was opened from shows the item last looked at (in the kind it shows), so an Ask or Mark it up
    // from the page is about that one
    const page = pageOf();
    const hosts = ctx.hosts();
    const cur = page && L.cur && L.cur.id >= 0 ? page.media.find((x) => x.label === L.cur.label && x.kind === L.cur.kind) || null : null;
    const heroEl = hosts ? hosts.col.querySelector('.wk-hero') : null;
    const follow = heroEl ? S.heroes.get(heroEl) : null;
    if (!focus) return;
    if (L.fromHero && follow && cur && page && page.assets.includes(cur.id)) follow(cur, true);
    lookFocusBack(L, cur);
  }
  /**
   * Where the focus goes when Look closer closes: the control it was opened from; when that is gone (a send from inside
   * redrew the page), the hero's Look closer it came from, else what shows the item on the page (a tile, a thumbnail, a
   * chip, a pad, a figure's Look closer), else what is read now. Nothing scrolls.
   */
  function lookFocusBack(L, cur) {
    const o = L.opener;
    if (o instanceof HTMLElement && o !== document.body && o.isConnected && !o.closest('[inert]')) {
      o.focus({ preventScroll: true });
      return;
    }
    const hosts = ctx.hosts();
    if (!hosts) return;
    const heroEl = hosts.col.querySelector('.wk-hero');
    const q = cur ? '[data-m="' + cur.id + '"]' : '';
    const seen = (el) => el instanceof HTMLElement && el.isConnected && el.checkVisibility() && !el.closest('[inert]');
    const to = [
      L.fromHero && heroEl ? heroEl.querySelector('.wk-hlook, .wk-hlead .wk-tblook') : null,
      q ? hosts.col.querySelector(':is(.wk-ctbtn, .wk-hthumb, .wk-jtile, .wk-inpic, .wk-chip, .wk-pad, .wk-mcard, .wk-fidx)' + q) : null,
      q ? hosts.col.querySelector(':is(.wk-fig, .wk-track)' + q + ' :is(.wk-tblook, .wk-trklook)') : null,
    ].find(seen);
    ctx.focusBack(to instanceof HTMLElement ? to : hosts.col);
  }
  function lookStopView(L) {
    if (L.view) {
      try {
        L.view.stop();
      } catch {
        // a view that failed to start has little to stop
      }
      L.view = null;
    }
    fill(L.el.view);
    L.el.view.hidden = true;
    fill(L.el.ctl);
    L.el.ctl.hidden = true;
  }
  function lookStep(d) {
    const L = S.look;
    if (!L) return;
    const i = clamp(L.i + d, 0, L.items.length - 1);
    if (i !== L.i) lookShow(i, true);
  }
  /** A picture on Look closer's stage may be see-through: one the index vouches for, or one by its address alone (no index says). */
  const lookClear = (m) => Boolean(m && (m.id === -1 || onGround(m)));
  /** The pictures a picture can be compared with: the other pictures on this page, then the ones opened earlier. */
  function partners(L) {
    const cur = L.cur;
    const out = [];
    // each with whether it may be see-through (the request's marked picture is a copy of this very file)
    if (L.cmp) out.push({ id: 'before', label: L.cmp.labels[0], src: L.cmp.before, clear: lookClear(cur) });
    for (const m of L.items) if (m.kind === 'image' && m.url !== cur.url && m.id >= 0) out.push({ id: 'm' + m.id, label: pretty(m), src: m.url, clear: onGround(m) });
    for (const s of S.seen) if (s.url !== cur.url && !out.some((o) => o.src === s.url)) out.push({ id: 'u' + s.url, label: s.name, src: s.url, clear: s.clear });
    return out;
  }
  function lookShow(i, say) {
    const L = S.look;
    if (!L) return;
    L.i = i;
    const m = L.items[i];
    L.cur = m;
    L.flipB = false;
    L.zoom = 'fit';
    L.scrollTo = null;
    if (m.kind === 'image' && m.url && !S.seen.some((s) => s.url === m.url)) {
      S.seen.unshift({ url: m.url, name: pretty(m), clear: lookClear(m) });
      S.seen.length = Math.min(S.seen.length, 24);
    }
    const E = L.el;
    fill(E.kind, ic(KIND_ICON[m.kind] || 'file', 16));
    E.name.textContent = m.kind === 'palette' ? 'Palette' : m.name;
    E.name.title = m.label || m.name;
    E.count.textContent = L.items.length > 1 ? i + 1 + ' of ' + L.items.length : '';
    const page = L.fromHero && pageOf();
    const extra = page ? L.items.length - page.assets.length : 0;
    E.count.title = extra ? extra + ' more from the rest of this page' : '';
    E.title.title = m.label || m.name;
    E.label.title = m.label || '';
    E.prev.disabled = i <= 0;
    E.next.disabled = i >= L.items.length - 1;
    E.root.classList.toggle('no-strip', L.items.length < 2);
    E.root.classList.toggle('no-tools', m.kind !== 'image');
    E.root.classList.toggle('is-synthetic', m.id < 0);
    E.title.textContent = m.kind === 'palette' ? 'Palette' : pretty(m);
    E.label.textContent = m.label || '';
    E.label.hidden = !m.label;
    E.mark.hidden = m.id < 0;
    E.ask.hidden = m.id === -1;
    // the strip keeps the focus where it was: on the item now on show
    const inStrip = E.strip.contains(document.activeElement);
    lookStrip();
    if (inStrip) {
      const cur = E.strip.querySelector('.wk-ltth[aria-current="true"]');
      if (cur instanceof HTMLElement) cur.focus({ preventScroll: true });
    }
    lookStage();
    lookReqs(true);
    lookAskLabel();
    watchFacts(L, 40);
    // a step says where it went (opening says nothing more than the dialog's own name and its focus)
    if (say && L.items.length > 1) ctx.say(E.title.textContent + ', ' + (i + 1) + ' of ' + L.items.length);
  }
  /** The strip: every item of the page in reading order, under the heading each sits beneath. */
  function lookStrip() {
    const L = S.look;
    const E = L.el;
    if (L.items.length < 2) {
      fill(E.strip);
      return;
    }
    if (!E.strip.firstChild) {
      const hosts = ctx.hosts();
      let last = null;
      const kids = [];
      for (const m of L.items) {
        const at = hosts ? hosts.col.querySelector('.wk-prose [data-m="' + m.id + '"], .wk-hero [data-m="' + m.id + '"]') : null;
        const sec = at ? (at.closest('.wk-hero') ? 'Files' : ctx.sectionOf(at)) || 'Top of the page' : 'On this page';
        if (sec !== last) {
          kids.push(h('div', { class: 'wk-ltsec eyebrow', text: sec }));
          last = sec;
        }
        const b = h('button', { class: 'wk-ltth', type: 'button', 'data-m': m.id, 'data-kind': m.kind, title: m.label, 'aria-label': pretty(m) }, h('span', { class: 'wk-ltthin' + (onGround(m) ? ' wk-ground' : '') }, thumbOf(m)));
        stripFailed(b, m);
        // the item in its place now (a later answer may have given it another address: lookFresh)
        const id = m.id;
        b.addEventListener('click', () => lookShow(L.items.findIndex((x) => x.id === id), true));
        kids.push(b);
      }
      fill(E.strip, kids);
      requestAnimationFrame(E.fade);
    }
    // one tab stop for the whole strip (the item on show): ←, →, Home and End move along it
    for (const b of E.strip.querySelectorAll('.wk-ltth')) {
      const on = b.getAttribute('data-m') === String(L.cur.id);
      b.setAttribute('aria-current', String(on));
      if (b instanceof HTMLElement) b.tabIndex = on ? 0 : -1;
    }
    const cur = E.strip.querySelector('.wk-ltth[aria-current="true"]');
    if (cur instanceof HTMLElement) {
      const r = cur.getBoundingClientRect();
      const s = E.strip.getBoundingClientRect();
      if (r.top < s.top + 40) E.strip.scrollTop -= s.top + 40 - r.top;
      else if (r.bottom > s.bottom - 8) E.strip.scrollTop += r.bottom - s.bottom + 8;
      if (r.left < s.left) E.strip.scrollLeft -= s.left - r.left + 8;
      else if (r.right > s.right) E.strip.scrollLeft += r.right - s.right + 8;
    }
  }
  /**
   * A picture of the strip that didn't load says so in its cell (the crossed-out picture and "Didn't load"; its button
   * names the file and why) and stays a button that shows its item; one that loads after all (Try again, a later
   * answer) is drawn.
   */
  function stripFailed(b, m) {
    const img = m.kind === 'image' ? b.querySelector('.wk-ltthin > img') : null;
    if (!(img instanceof HTMLImageElement)) return;
    const name = pretty(m);
    img.addEventListener('error', () => {
      const L = S.look;
      if (!L || !b.isConnected) return;
      img.setAttribute('data-failed', '');
      L.failed.add(m.label);
      b.classList.add('is-failed');
      const cell = b.querySelector('.wk-ltthin');
      if (cell && !cell.querySelector('.wk-ltthfail')) cell.append(h('span', { class: 'wk-ltthfail', 'aria-hidden': 'true' }, ic('image-off', 18), h('span', { text: "Didn't load" })));
      b.setAttribute('aria-label', name + ": this file didn't load");
      b.title = m.label + ': ' + MISS_WHY.error;
    });
    img.addEventListener('load', () => {
      if (!img.hasAttribute('data-failed')) return;
      img.removeAttribute('data-failed');
      b.classList.remove('is-failed');
      const note = b.querySelector('.wk-ltthfail');
      if (note) note.remove();
      b.setAttribute('aria-label', name);
      b.title = m.label;
    });
  }
  function setMode(id) {
    const L = S.look;
    if (!L || L.cur.kind !== 'image') return;
    L.mode = id;
    L.flipB = false;
    if (id !== 'one') L.zoom = 'fit';
    lookStage();
    // the view it shows now (with nothing to compare with, only One)
    const shown = L.el.modes.querySelector('[aria-pressed="true"]');
    ctx.say('View: ' + (shown ? shown.getAttribute('aria-label') : 'One'));
  }
  function setZoom(z) {
    const L = S.look;
    if (!L || L.cur.kind !== 'image') return;
    // side by side, a zoom step shows the picture alone (Fit keeps both, each fitting its half)
    const alone = L.mode === 'side' && z !== 'fit';
    if (alone) L.mode = 'one';
    L.zoom = z;
    L.scrollTo = null;
    lookStage();
    ctx.say((alone ? 'View: One, ' : '') + (z === 'fit' ? 'Zoom: fit' + (L.scale > 0 ? ', ' + scaleWord(L.scale) : '') : 'Zoom: ' + z + '×'));
    // a zoomed picture opens on its middle
    const pic = L.el.pic;
    pic.scrollLeft = (pic.scrollWidth - pic.clientWidth) / 2;
    pic.scrollTop = (pic.scrollHeight - pic.clientHeight) / 2;
  }
  function zoomStep(d) {
    const L = S.look;
    if (!L) return;
    const order = ZOOMS.map((z) => z[0]);
    let i = order.indexOf(L.zoom);
    if (L.zoom === 'fit') {
      // from Fit, + goes to the next whole scale above the one shown
      const above = order.slice(1).findIndex((z) => Number(z) > (L.scale || 1));
      i = d > 0 ? (above < 0 ? order.length - 1 : above + 1) : 0;
    } else i = clamp(i + d, 0, order.length - 1);
    setZoom(order[i]);
  }
  /** The stage: a picture (alone, side by side, flipped, or the before/after compare) or the item's review view. */
  function lookStage() {
    const L = S.look;
    if (!L) return;
    const E = L.el;
    const m = L.cur;
    const held = E.sizer.contains(document.activeElement);
    lensOff();
    lookStopView(L);
    fill(E.sizer);
    E.flip.hidden = true;
    if (m.kind !== 'image') {
      E.pic.hidden = true;
      const make = kit().VIEWS[m.kind];
      L.view = make ? make(imOf(m)) : null;
      if (L.view) {
        fill(E.view, h('div', { class: 'rv-view' }, L.view.el));
        E.view.hidden = false;
        fill(E.ctl, L.view.ctl || null);
        E.ctl.hidden = !L.view.ctl;
      }
      if (held) E.root.focus({ preventScroll: true });
      return;
    }
    E.pic.hidden = false;
    const list = partners(L);
    // opened again as it was left: the picture it was compared with, found by its address
    if (L.wantWith) {
      const was = list.find((p) => p.src === L.wantWith);
      if (was) L.partner = was.id;
      L.wantWith = '';
    }
    if (!list.some((p) => p.id === L.partner)) L.partner = list.length ? list[0].id : '';
    const other = list.find((p) => p.id === L.partner) || null;
    const mode = other ? L.mode : 'one';
    for (const b of E.modes.querySelectorAll('[data-mode]')) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-mode') === mode));
      b.disabled = b.getAttribute('data-mode') !== 'one' && !other;
    }
    for (const b of E.zoom.querySelectorAll('[data-zoom]')) b.setAttribute('aria-pressed', String(b.getAttribute('data-zoom') === String(L.zoom)));
    // side by side, both pictures fit their halves; the zoom stays where it is (both compare views keep one toolbar,
    // nothing moves as they change), and a zoom step shows the picture alone at that zoom (as + and − do)
    E.zoom.title = mode === 'side' ? 'A zoom step shows this picture alone' : '';
    E.with.hidden = mode === 'one';
    if (mode !== 'one') {
      const key = JSON.stringify(list.map((p) => [p.id, p.label]));
      if (E.withSel.getAttribute('data-key') !== key) {
        E.withSel.setAttribute('data-key', key);
        fill(E.withSel, list.map((p) => h('option', { value: p.id, text: p.label })));
      }
      E.withSel.value = other.id;
    }
    E.pic.classList.toggle('is-side', mode === 'side');
    E.pic.classList.toggle('is-zoom', mode !== 'side' && L.zoom !== 'fit');
    if (mode === 'side' || L.zoom === 'fit') E.pic.classList.remove('can-pan');
    // the ground only where a picture on the stage may be see-through: opaque ones sit on the plain night stage, and
    // the ground's seg (which would change nothing) steps aside
    const clear = lookClear(m) || (mode !== 'one' && Boolean(other && other.clear));
    E.pic.classList.toggle('wk-ground', clear);
    E.ground.hidden = !clear;
    // a see-through picture shows only its own pixels on the ground (no lifted card round its canvas): an opaque one is
    // lifted and framed
    // `item`: the page's item a pane shows (null: a picture by its address alone), `name` what it is called; one that
    // didn't load says so in its place, and one that loads after all is drawn (lookFailed)
    const pane = (src, label, clear, tag, item, name) => {
      const img = h('img', { class: 'wk-ltimg', src, alt: label, draggable: 'false', decoding: 'async' });
      const p = h('div', { class: 'wk-ltpane' + (clear ? ' is-clear' : '') }, img, label && tag ? h('span', { class: 'tag wk-lttag', text: label }) : null);
      lookFailed(p, img, item, name);
      img.addEventListener('load', () => {
        img.classList.add('in');
        lookLayout();
      });
      return p;
    };
    const otherItem = partnerItem(L);
    if (mode === 'side' && L.cmp && other && other.id === 'before') {
      // a fixed picture: the request's marked picture against the file as it is now, on the compare slider
      const frame = h('div', { class: 'wk-ltcmp' });
      K.compare(frame, { a: L.cmp.before, b: m.url, labels: L.cmp.labels, label: 'Compare before and now' });
      const [before, now] = frame.querySelectorAll('img');
      if (before instanceof HTMLImageElement) lookFailed(frame, before, null, L.cmp.labels[0]);
      if (now instanceof HTMLImageElement) lookFailed(frame, now, m, pretty(m));
      E.sizer.append(frame);
    } else if (mode === 'side') E.sizer.append(pane(m.url, pretty(m), lookClear(m), true, m, pretty(m)), pane(other.src, other.label, other.clear, true, otherItem, other.label));
    else if (mode === 'flip') {
      const p = L.flipB ? pane(other.src, other.label, other.clear, false, otherItem, other.label) : pane(m.url, pretty(m), lookClear(m), false, m, pretty(m));
      p.classList.add('is-flip');
      // a press on the box of a picture that didn't load is the box's (its Try again, its Ask), never a flip
      p.addEventListener('click', (ev) => {
        if (!(ev.target instanceof Element && ev.target.closest('.wk-missing'))) flipTo(!L.flipB);
      });
      E.sizer.append(p);
      E.flipA.textContent = pretty(m);
      E.flipB.textContent = other.label;
      E.flipA.setAttribute('aria-pressed', String(!L.flipB));
      E.flipB.setAttribute('aria-pressed', String(L.flipB));
      E.flip.hidden = false;
    } else E.sizer.append(pane(m.url, '', lookClear(m), false, m, pretty(m)));
    fitTools();
    lookLayout();
    // a control on the stage that had the focus (a box's Try again) is gone with the stage drawn anew: the stage has it
    if (held && !E.sizer.contains(document.activeElement)) E.pic.focus({ preventScroll: true });
  }
  /** Flip to the compared picture (`b`) or back, and say which shows. */
  function flipTo(b) {
    const L = S.look;
    if (!L || L.mode !== 'flip' || L.cur.kind !== 'image' || L.flipB === b) return;
    L.flipB = b;
    lookStage();
    const on = L.el.flip.hidden ? null : b ? L.el.flipB : L.el.flipA;
    if (on) ctx.say('Showing ' + on.textContent);
  }
  /** A picture of Look closer's that didn't load: the widest its box is drawn (CSS px). */
  const FAIL_W = 440;
  /**
   * A picture of Look closer's (a pane of the stage, either picture of the compare slider) that didn't load says so in
   * its place (`holder`): the missing box with the file's path, "This file didn't load.", Try again and, for a file of
   * the page, Agent Chat, laid out where the picture would be (failPane), and said to a screen reader. The rest of
   * Look closer stays as it was: the strip, the steps, the tools, Back to the page. One that loads after all (Try
   * again, a later answer) is drawn, and its box goes. `item`: the page's item it shows (null: a picture by its address
   * alone); `name`: what it is called.
   */
  function lookFailed(holder, img, item, name) {
    let box = null;
    img.addEventListener('error', () => {
      const L = S.look;
      if (!L || !holder.isConnected) return;
      img.setAttribute('data-failed', '');
      if (item && item.id >= 0) L.failed.add(item.label);
      holder.classList.add('is-failed');
      if (!box) {
        box = missingBox(item ? item.label : name, 'error', lookRetry, null, '', item && item.id >= 0 ? (btn) => askBroken(item, null, btn) : null);
        box.classList.add('wk-ltfail');
        holder.append(box);
      }
      lookLayout();
      ctx.say(name + ': ' + MISS_WHY.error);
    });
    img.addEventListener('load', () => {
      if (!box) return;
      img.removeAttribute('data-failed');
      const had = box.contains(document.activeElement);
      box.remove();
      box = null;
      // the compare slider shows again once both of its pictures are there
      holder.classList.toggle('is-failed', Boolean(holder.querySelector('img[data-failed]')));
      const L = S.look;
      if (had && L && L.el.root.isConnected) L.el.pic.focus({ preventScroll: true });
      lookLayout();
      ctx.say('Showing ' + name);
    });
  }
  /** Try again: each picture of Look closer that didn't load (the stage's, the strip's) asks for its file again. */
  function lookRetry() {
    const L = S.look;
    if (!L) return;
    for (const im of L.el.root.querySelectorAll('img[data-failed]')) {
      const src = im.getAttribute('src');
      if (src) im.setAttribute('src', src);
    }
  }
  /** A picture that didn't load in its box (a pane's room): its missing box, as wide as the room lets it up to FAIL_W, centred. */
  function failPane(pane, box) {
    const pad = box.w < 600 ? 12 : 28;
    const w = Math.max(1, Math.min(box.w - pad * 2, FAIL_W));
    pane.style.width = w + 'px';
    pane.style.height = '';
    pane.style.left = Math.round(box.x + (box.w - w) / 2) + 'px';
    pane.style.top = Math.round(box.y + Math.max(pad, (box.h - pane.offsetHeight) / 2)) + 'px';
    return 0;
  }
  /**
   * A later answer of the page under Look closer: a file of it that didn't load and has another address now (it changed
   * in the game's folder) is drawn from there, on the stage and in the strip. It keeps its place in Look closer (the
   * strip and the compare choices name it by its id).
   */
  function lookFresh(page) {
    const L = S.look;
    if (!L || !L.failed.size || page.path !== L.path) return;
    const addrOf = (x) => x.url + ' ' + (x.thumb ? x.thumb.url : '');
    let stage = false;
    L.items.forEach((m, i) => {
      if (m.id < 0 || !L.failed.has(m.label)) return;
      const now = page.media.find((x) => x.label === m.label && x.kind === m.kind);
      if (!now || addrOf(now) === addrOf(m)) return;
      const fresh = { ...now, id: m.id };
      L.items[i] = fresh;
      L.failed.delete(m.label);
      for (const s of S.seen) if (s.url === m.url) s.url = fresh.url;
      if (L.cur === m) L.cur = fresh;
      if (L.cur === fresh || L.partner === 'm' + m.id) stage = true;
      const b = L.el.strip.querySelector('.wk-ltth[data-m="' + m.id + '"]');
      const cell = b ? b.querySelector('.wk-ltthin') : null;
      if (b && cell) {
        b.classList.remove('is-failed');
        b.setAttribute('aria-label', pretty(fresh));
        b.title = fresh.label;
        fill(cell, thumbOf(fresh));
        stripFailed(b, fresh);
      }
    });
    if (stage) {
      lookStage();
      lookFacts();
    }
  }
  /** The tools' folds, in order: what goes first as room runs out (each keeps its name for a screen reader). */
  const FOLDS = ['f-hint', 'f-modes', 'f-ground', 'f-with', 'f-wrap'];
  /**
   * The tools row keeps every control in sight at any width: as room runs out the Z hint goes, then the views' and the
   * grounds' words go short ("Side", "Check"), then the "Compare with" word (its picker stays, still so named), and last
   * the row wraps. Side by side and Flip show the same tools, so they fold alike and nothing moves between them.
   */
  function fitTools() {
    const L = S.look;
    if (!L) return;
    const t = L.el.tools;
    if (!t.isConnected || !t.clientWidth) return;
    const was = FOLDS.filter((f) => t.classList.contains(f)).join();
    t.classList.remove(...FOLDS);
    for (const f of FOLDS) {
      if (t.scrollWidth <= t.clientWidth + 1) break;
      t.classList.add(f);
    }
    if (FOLDS.filter((f) => t.classList.contains(f)).join() !== was) lookLayout();
  }
  /** The media item a compared picture is (its pixel flag decides how it is drawn), or null for a picture by address. */
  function partnerItem(L) {
    return L.items.find((m) => 'm' + m.id === L.partner) || null;
  }
  /** A picture's own size in a pane: its file's pixels once loaded, else the size the index knows (0 when neither). */
  function paneSize(pane, m) {
    // a picture that didn't load has no size to fit (its box is laid out by failPane)
    if (pane.classList.contains('is-failed')) return [0, 0];
    const img = pane.querySelector('img');
    const nw = (img instanceof HTMLImageElement && img.naturalWidth) || (m && m.w) || 0;
    const nh = (img instanceof HTMLImageElement && img.naturalHeight) || (m && m.h) || 0;
    return [nw, nh];
  }
  /**
   * The scale that fits a picture in a box at Fit: pixel art at the largest whole-number scale from ×1 up; a vector
   * picture exactly; any other picture smoothly, never past ×2 (as the page draws it: more would only blur it, and the
   * blur would read as a flaw of the art). The zoom steps look closer than that.
   */
  function fitScale(pane, box, m) {
    const [nw, nh] = paneSize(pane, m);
    if (!nw || !nh) return 0;
    const pad = box.w < 600 ? 12 : 28;
    const s = Math.min((box.w - pad * 2) / nw, (box.h - pad * 2) / nh);
    if (m && /\.svg$/i.test(m.name)) return s;
    if (m && m.pixel) return s >= 1 ? Math.floor(s) : s;
    return Math.min(s, UP_MAX);
  }
  /** A scale as Fit names it: "×16", "×2", "×1.4", or "43%" when the picture is drawn smaller than its file. */
  function scaleWord(s) {
    if (!(s > 0)) return '';
    if (s < 0.995) return Math.round(s * 100) + '%';
    const r = Math.round(s * 10) / 10;
    return '×' + (Number.isInteger(r) ? String(r) : r.toFixed(1));
  }
  /**
   * A picture in a box. At Fit, pixel art is drawn at a whole-number scale and crisp; any other picture fits smoothly,
   * as the page draws it (a painted sprite is no mosaic); `at`, a fit scale shared with the picture beside it. A zoom
   * step the owner picks draws it at that scale, crisp, scrolling.
   */
  function fitPane(pane, box, zoom, m, at) {
    const img = pane.querySelector('img');
    if (!img) return 0;
    if (pane.classList.contains('is-failed')) return failPane(pane, box);
    const [nw, nh] = paneSize(pane, m);
    if (!nw || !nh) return 0;
    const vector = Boolean(m && /\.svg$/i.test(m.name));
    const pixel = Boolean(m && m.pixel);
    const pad = box.w < 600 ? 12 : 28;
    const s = zoom === 'fit' ? (at > 0 ? at : fitScale(pane, box, m)) : Number(zoom);
    if (!(s > 0)) return 0;
    const w = Math.max(1, Math.round(nw * s));
    const hh = Math.max(1, Math.round(nh * s));
    pane.style.width = w + 'px';
    pane.style.height = hh + 'px';
    pane.style.left = Math.round(box.x + Math.max(pad, (box.w - w) / 2)) + 'px';
    pane.style.top = Math.round(box.y + Math.max(pad, (box.h - hh) / 2)) + 'px';
    // crisp: pixel art from ×1 up, another picture only at a zoom step above ×1.2; a picture drawn smaller is smooth
    img.classList.toggle('px', !vector && (pixel ? s >= 1 : zoom !== 'fit' && s > 1.2));
    return s;
  }
  function lookLayout() {
    const L = S.look;
    if (!L) return;
    if (L.view && L.view.layout) L.view.layout();
    const E = L.el;
    if (E.pic.hidden) return;
    const W = E.pic.clientWidth;
    const H = E.pic.clientHeight;
    if (!W || !H) return;
    const cmp = E.sizer.querySelector('.wk-ltcmp');
    if (cmp instanceof HTMLElement) {
      // the compare slider keeps the file's own shape, as large as the stage allows; with a picture that didn't load,
      // its missing boxes as wide as a pane's
      const m = L.cur;
      const a = m.w && m.h ? m.w / m.h : 16 / 9;
      const bw = Math.min(W - 48, (H - 48) * a);
      const failed = cmp.classList.contains('is-failed');
      cmp.style.width = Math.round(failed ? Math.max(1, Math.min(W - 24, FAIL_W)) : bw) + 'px';
      cmp.style.height = failed ? '' : Math.round(bw / a) + 'px';
      E.sizer.style.width = W + 'px';
      E.sizer.style.height = H + 'px';
      return;
    }
    const panes = [...E.sizer.querySelectorAll('.wk-ltpane')];
    if (panes.length === 2) {
      const row = W >= H;
      E.sizer.style.width = W + 'px';
      E.sizer.style.height = H + 'px';
      const boxes = [0, 1].map((i) => (row ? { x: (i * W) / 2, y: 0, w: W / 2, h: H } : { x: 0, y: (i * H) / 2, w: W, h: H / 2 }));
      const items = [L.cur, partnerItem(L)];
      // two pictures share one scale, the smaller of their fits, so relative sizes read true (a smaller sprite reads
      // smaller); with pixel art among them it is a whole number, painted art is drawn smooth at it
      const fits = panes.map((p, i) => fitScale(p, boxes[i], items[i]));
      let k = fits.every((f) => f > 0) ? Math.min(...fits) : 0;
      if (k >= 1 && items.some((m) => m && m.pixel)) k = Math.floor(k);
      L.scale = panes.map((p, i) => fitPane(p, boxes[i], 'fit', items[i], k))[0];
      if (row) {
        // side by side they stand on one line, their names at one height
        const base = Math.max(...panes.map((p) => p.offsetTop + p.offsetHeight));
        for (const p of panes) p.style.top = base - p.offsetHeight + 'px';
        const top = Math.min(...panes.map((p) => p.offsetTop));
        for (const p of panes) {
          const tag = p.querySelector('.wk-lttag');
          if (tag instanceof HTMLElement) tag.style.top = 'calc(' + (top - p.offsetTop) + 'px + var(--sp-2))';
        }
      }
      lensState();
      lookFacts();
      return;
    }
    if (!panes.length) return;
    const p = panes[0];
    const m = L.flipB ? partnerItem(L) : L.cur;
    // Flip's bar at the stage's foot keeps its room: the picture fits, and sits, above it
    const room = E.flip.hidden ? H : Math.max(1, H - E.flip.offsetHeight - 24);
    const s = fitPane(p, { x: 0, y: 0, w: W, h: room }, L.zoom, m);
    if (!L.flipB) L.scale = s;
    // Fit names its own scale ("Fit ×16", "Fit ×2", "Fit 43%"): a small sprite's 8× is smaller than its Fit, and reads so
    const fk = fitScale(p, { x: 0, y: 0, w: W, h: room }, m);
    const fitBtn = E.zoom.querySelector('[data-zoom="fit"]');
    const fitWord = 'Fit' + (fk > 0 ? ' ' + scaleWord(fk) : '');
    if (fitBtn && fitBtn.textContent !== fitWord) {
      fitBtn.textContent = fitWord;
      cancelAnimationFrame(L.raf);
      L.raf = requestAnimationFrame(fitTools);
    }
    lensState();
    // the sizer is at least the stage: a small picture sits in the middle, a zoomed one scrolls (and pans with a drag)
    const pad = W < 600 ? 12 : 28;
    const sw = Math.max(W, p.offsetWidth + pad * 2);
    const sh = Math.max(H, p.offsetHeight + pad * 2);
    E.sizer.style.width = sw + 'px';
    E.sizer.style.height = sh + 'px';
    E.pic.classList.toggle('can-pan', L.zoom !== 'fit' && (sw > W + 1 || sh > H + 1));
    p.style.left = Math.round((sw - p.offsetWidth) / 2) + 'px';
    p.style.top = Math.round(p.offsetHeight + pad * 2 <= room ? (room - p.offsetHeight) / 2 : (sh - p.offsetHeight) / 2) + 'px';
    // a zoomed picture opened again goes back to where it was scrolled, once it is laid out at its size
    const img = p.querySelector('img');
    if (L.scrollTo && img instanceof HTMLImageElement && img.naturalWidth) {
      E.pic.scrollLeft = L.scrollTo.x < 0 ? (E.pic.scrollWidth - E.pic.clientWidth) / 2 : L.scrollTo.x;
      E.pic.scrollTop = L.scrollTo.y < 0 ? (E.pic.scrollHeight - E.pic.clientHeight) / 2 : L.scrollTo.y;
      L.scrollTo = null;
    }
    lookFacts();
  }
  /**
   * The facts of the item on show, by its kind: a picture's size, bytes and (pixel art only) its ×N; a sound's or a
   * video's length and bytes; a model's triangles and bytes; a font's family and bytes. Its view's facts come as it loads.
   */
  function lookFacts() {
    const L = S.look;
    if (!L) return;
    const m = L.cur;
    if (m.kind === 'palette') {
      L.el.facts.textContent = m.palette ? m.palette.length + ' colours' : '';
      return;
    }
    if (m.kind === 'image') {
      L.el.facts.textContent = factsOf(m, m.pixel && L.scale >= 2 && Number.isInteger(L.scale) ? L.scale : 0);
      return;
    }
    let st = null;
    try {
      st = L.view ? L.view.state() : null;
    } catch {
      st = null;
    }
    const out = [];
    if (m.kind === 'video' && m.w && m.h) out.push(m.w + '×' + m.h);
    const dur = st && Number.isFinite(st.duration) && st.duration > 0 ? st.duration : S.durs.get(m.url) || 0;
    if ((m.kind === 'audio' || m.kind === 'video') && dur) {
      if (m.kind === 'audio' && !S.durs.has(m.url)) setDur(m.url, dur);
      out.push(lengthOf(dur));
    }
    if (m.kind === 'model' && st && st.triangles) S.tris.set(m.url, st.triangles);
    if (m.kind === 'model' && trisOf(m)) out.push(trisOf(m).toLocaleString() + ' triangles');
    // a font's family as its file names it (the name the viewer loads it under is the viewer's own, never shown)
    if (m.kind === 'font' && st && st.family && !/^pixelriver-/.test(st.family)) out.push(st.family);
    if (m.bytes) out.push(kb(m.bytes));
    L.el.facts.textContent = out.join(' · ');
  }
  /** The facts of a view that loads (a sound, a video, a model, a font): read again until it has, for at most `n` turns. */
  function watchFacts(L, n) {
    clearTimeout(L.factsTimer);
    if (S.look !== L) return;
    lookFacts();
    if (L.cur.kind === 'image' || L.cur.kind === 'palette') return;
    let st = null;
    try {
      st = L.view ? L.view.state() : null;
    } catch {
      st = null;
    }
    if (st && (st.failed || (st.loaded && !(L.cur.kind === 'video' && !Number.isFinite(st.duration))))) return;
    if (n > 0) L.factsTimer = window.setTimeout(() => watchFacts(L, n - 1), 300);
  }
  /**
   * The page as the shell has it now, while it is still the page drawn here: a newer version that changed only its
   * requests (one just sent, an answer) keeps the drawing, and so never comes through a draw of this module's.
   */
  function livePage() {
    const live = ctx.page();
    return live && (!S.page || live.path === S.page.path) ? live : pageOf();
  }
  /** The requests asked about this file, as live cards (refreshed when a poll changes them, a new one included). */
  function lookReqs(force) {
    const L = S.look;
    if (!L) return;
    const page = livePage();
    const m = L.cur;
    const list = page && m.label ? page.requests.filter((r) => r.subject && r.subject.file === m.label) : [];
    const key = JSON.stringify(list.map((r) => [r.n, r.status, r.thread.length]));
    if (!force && key === L.reqKey) return;
    L.reqKey = key;
    K.keepFocus(L.el.reqs, () => fill(L.el.reqs, list.length ? ctx.ask.list(list, { withPage: false }) : h('p', { class: 'wk-ltnone', text: 'No requests on this file yet.' })));
    // on a phone the button keeps its count alone: the one filled button beside it reads in full
    fill(L.el.reqBtn.querySelector('.lbl'), 'Requests (' + list.length + ')');
    fill(L.el.reqBtn.querySelector('.wk-ltreqn'), String(list.length));
    L.el.reqBtn.setAttribute('aria-label', 'Requests (' + list.length + ') on this file');
  }
  /** The primary button names a chosen range or frame: "Ask about 0:12–0:18". */
  function lookAskLabel() {
    const L = S.look;
    if (!L) return;
    let text = 'Ask about this';
    let st = null;
    try {
      st = L.view ? L.view.state() : null;
    } catch {
      st = null;
    }
    // a range of a sound effect names it in seconds ("0.02–0.06 s"), a range of a track as a clock ("0:12–0:18")
    if (st && L.cur.kind === 'audio' && st.sel) text = 'Ask about ' + kit().soundTimes(st.duration).span(st.sel[0], st.sel[1]);
    else if (st && L.cur.kind === 'video' && st.paused && st.time > 0) text = 'Ask about ' + spanOf(st.time, st.time, st.duration);
    fill(L.el.ask.querySelector('.lbl'), text);
  }
  /**
   * Look closer's Ask. A file asks as its figure does (askAbout). The page's colours have no file: the question goes
   * with the palette's picture, taken as an Ask's is (askPicture), and without it nothing would say what the question
   * is about. One that could not be taken opens no composer: it is said, with why, and Look closer stays as it was.
   */
  async function lookAsk(btn) {
    const L = S.look;
    if (!L) return;
    lookKeysShow(false);
    const m = L.cur;
    const page = pageOf();
    if (!page) return;
    if (m.id >= 0) {
      askAbout(m, null, btn);
      return;
    }
    const v = L.view;
    const got = await askPicture(btn, async () => {
      const s = v ? await v.snap() : null;
      if (!s || !s.url) throw new Error('No picture of it could be drawn.');
      return s;
    });
    if (!got) return;
    if (got.failed) {
      noPicture(m.kind === 'palette' ? 'the palette' : pretty(m), got.why, 'Look closer is as you left it; try Ask again.');
      return;
    }
    const s = got.picture;
    ctx.ask.open({ page: page.path, section: '', picture: { url: s.url, w: s.w, h: s.h }, from: 'look', opener: btn });
  }
  function lookMark(btn) {
    const L = S.look;
    if (!L || L.cur.id < 0) return;
    lookKeysShow(false);
    L.markBtn = btn;
    markUp(L.cur, null, btn);
  }
  /**
   * The lens draws at most 4 screen px per picture px (the kit's cap), 2.75 times the stage's own size below it. A
   * picture the stage already shows at ×2.7 or more would come out hardly larger, or smaller: there the lens is not
   * offered (its hint goes, Z does nothing), and the zoom's 4× and 8× look closer instead.
   */
  const LENS_CAP = 4;
  const LENS_MIN = 1.5;
  function lensUseful(L) {
    return !(L.scale > 0) || LENS_CAP / L.scale >= LENS_MIN;
  }
  function lensState() {
    const L = S.look;
    if (!L) return;
    const root = L.el.root;
    const off = L.cur.kind === 'image' && !lensUseful(L);
    if (root.classList.contains('no-lens') === off) return;
    root.classList.toggle('no-lens', off);
    if (off) lensOff();
    // the hint's room is the tools row's to share again
    cancelAnimationFrame(L.raf);
    L.raf = requestAnimationFrame(fitTools);
  }
  function openLens() {
    const L = S.look;
    if (!L || L.cur.kind !== 'image' || !lensUseful(L)) return false;
    // the lens lives on the stage, which never scrolls (a zoomed picture scrolls inside it)
    if (!L.lens) L.lens = K.lens(L.el.stage, 'pixelriver-wiki');
    if (L.lens.isOpen()) return true;
    const pics = [...L.el.sizer.querySelectorAll('.wk-ltpane img')].filter((im) => im instanceof HTMLImageElement && im.naturalWidth).map((im) => ({ box: im, w: im.naturalWidth, h: im.naturalHeight, src: im.currentSrc || im.src, label: im.alt || pretty(L.cur), alone: true }));
    if (!pics.length) return false;
    const r = pics[0].box.getBoundingClientRect();
    const p = L.pointer && L.pointer.x >= r.left && L.pointer.x <= r.right && L.pointer.y >= r.top && L.pointer.y <= r.bottom ? L.pointer : { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    return L.lens.open(pics, p.x, p.y, false);
  }
  /** Look closer's own keys while it is on top (Esc is the layer stack's: it closes Look closer). */
  function lookKeys(ev) {
    const L = S.look;
    if (!L || ev.ctrlKey || ev.metaKey || ev.altKey) return false;
    const k = ev.key;
    const t = ev.target;
    if (k === 'ArrowLeft' || k === 'ArrowRight') {
      if (typing(t) || (t instanceof Element && t.closest('[role="radio"], [role="slider"], input'))) return false;
      lookStep(k === 'ArrowLeft' ? -1 : 1);
      return true;
    }
    // inside the strip (a column beside the stage on a wide screen): ↑ and ↓ step too, Home and End go to its ends
    if (t instanceof Element && t.closest('.wk-ltstrip') && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(k)) {
      if (k === 'Home' || k === 'End') lookShow(k === 'Home' ? 0 : L.items.length - 1, true);
      else lookStep(k === 'ArrowUp' ? -1 : 1);
      return true;
    }
    if (typing(t)) return false;
    if (k === '?') {
      lookKeysShow(L.el.keys.hidden);
      return true;
    }
    if (k === 'z' || k === 'Z') {
      if (!ev.repeat) openLens();
      return true;
    }
    if (k === ' ') {
      // Space flips, also right after Flip was chosen (its button still has the focus); another control keeps its Space
      if (t instanceof Element && t.closest('button, a, select') && !t.closest('[data-mode="flip"]')) return false;
      if (L.view && L.view.key && L.view.key(' ')) return true;
      if (L.mode === 'flip' && L.cur.kind === 'image' && !L.el.flip.hidden) {
        flipTo(!L.flipB);
        return true;
      }
      return false;
    }
    if (k === ',' || k === '.') return Boolean(L.view && L.view.key && L.view.key(k));
    if (k === '1' || k === '2' || k === '3') {
      setMode(MODES[Number(k) - 1][0]);
      return true;
    }
    if (k === '+' || k === '=') {
      zoomStep(1);
      return true;
    }
    if (k === '-' || k === '_') {
      zoomStep(-1);
      return true;
    }
    if ((k === 'e' || k === 'E') && !L.el.ask.hidden) {
      L.el.ask.click();
      return true;
    }
    if ((k === 'd' || k === 'D') && !L.el.mark.hidden) {
      L.el.mark.click();
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------------------------------- after a draw
  /** The first child of a paragraph that is not blank text. */
  function firstKid(p) {
    for (const n of p.childNodes) {
      if (n.nodeType === 3 && !String(n.textContent).trim()) continue;
      return n;
    }
    return null;
  }
  /**
   * The caption pattern: a paragraph that opens with a picture becomes one figure, the picture first and the rest of
   * the paragraph as its caption (the picture's words in bold, then its file). A missing picture becomes its box there;
   * a missing file in a list (a list of files, whose present ones are chips) and a missing sound, video, model or font
   * keep their chip-sized pill, the shape of what they stand for.
   */
  function captions(root, page) {
    for (const p of [...root.querySelectorAll('.wk-prose p')]) {
      const first = firstKid(p);
      if (!(first instanceof HTMLElement) || !(first.classList.contains('wk-inpic') || first.matches('.wk-missing.is-inline'))) continue;
      if (first.matches('.wk-missing.is-inline') && (p.closest('li') || kindOfName(first.getAttribute('data-label')) !== 'image')) continue;
      const rest = [...p.childNodes].slice([...p.childNodes].indexOf(first) + 1);
      while (rest.length && ((rest[0].nodeType === 3 && !String(rest[0].textContent).trim()) || (rest[0] instanceof HTMLElement && rest[0].tagName === 'BR'))) rest.shift();
      const alt = first.getAttribute('data-alt') || '';
      let fig;
      if (first.classList.contains('wk-inpic')) {
        const m = page.media[Number(first.getAttribute('data-m'))];
        if (!m) continue;
        fig = figure(m, { alt, caption: captionOf(alt, m.label, rest) });
      } else {
        const label = first.getAttribute('data-label') || '';
        fig = h('figure', { class: 'wk-fig wk-figmiss', 'data-label': label }, missingBox(label, 'missing', null, null, first.getAttribute('data-elsewhere') || ''), captionOf(alt, label, rest));
      }
      if (!fig) continue;
      if (p.hasAttribute('data-b')) fig.setAttribute('data-b', p.getAttribute('data-b'));
      p.replaceWith(fig);
    }
  }
  /**
   * A chip in running text keeps the punctuation around it on its line: an opening "(" before it, a closing ")", ","
   * or "." after it (the text is split, never rewritten, so a range in it stays where it was).
   */
  function glue(root) {
    for (const el of root.querySelectorAll('.wk-prose .wk-missing.is-inline, .wk-prose .wk-chip, .wk-prose .wk-ref')) {
      const up = el.parentElement;
      if (!up || up.classList.contains('wk-glue')) continue;
      const before = el.previousSibling;
      const after = el.nextSibling;
      const open = before instanceof Text && /[(\[“‘"']$/.test(before.data) ? before.splitText(before.data.length - 1) : null;
      const shut = after instanceof Text ? /^[)\]”’"'.,;:!?]+/.exec(after.data) : null;
      if (shut && after instanceof Text && shut[0].length < after.data.length) after.splitText(shut[0].length);
      if (!open && !shut) continue;
      const g = h('span', { class: 'wk-glue' });
      el.before(g);
      g.append(...[open, el, shut ? after : null].filter(Boolean));
    }
  }
  /** The first folder chip of each paragraph opens its panel under it (the rest wait for a click). */
  function openFolders() {
    const seen = new Set();
    for (const rec of S.folders) {
      if (!rec.el.isConnected || !rec.el.closest('.wk-prose')) continue;
      const at = rec.el.closest('p, li');
      if (!at || seen.has(at)) continue;
      seen.add(at);
      toggleFolder(rec, true);
    }
    S.folders = [];
  }

  // ------------------------------------------------------------------------------------------- what the shell calls
  const api = {
    block(b, page) {
      S.page = page;
      const items = b.items.map((id) => page.media[id]).filter(Boolean);
      if (!items.length) return null;
      const alts = b.alt || [];
      const caption = b.caption && b.caption.length ? ctx.inlines(b.caption, page) : null;
      // a list of the files the Files hero already shows is drawn as its compact index, never a second gallery (a
      // single picture with its words is a figure the text talks about, and stays one)
      if (page.assets.length && items.every((m) => page.assets.includes(m.id)) && (items.length > 1 || !caption)) return h('div', { class: 'wk-gallery wk-dedup' }, filesIndex(items, page));
      if (items.length === 1) {
        const fig = figure(items[0], { alt: alts[0] || '', caption: alts[0] || caption ? captionOf(alts[0] || '', items[0].label, caption) : null });
        // a gallery block of one: the figure, still known as the page's gallery
        fig.classList.add('wk-gallery');
        return fig;
      }
      return group(items, { caption });
    },
    inline(x, page) {
      S.page = page;
      switch (x.t) {
        case 'img': {
          if ('missing' in x) return missingInline(x.missing, x.alt, x.elsewhere || '');
          const m = page.media[x.media];
          if (!m) return missingInline(x.alt || 'picture', x.alt);
          return m.kind === 'image' ? inPic(m, x.alt) : chip(m);
        }
        case 'media': {
          const m = page.media[x.media];
          return m ? chip(m) : missingInline(x.v, '');
        }
        case 'folder': return folderChip(x, page);
        case 'ref': return refChip(x, page);
        default: return null;
      }
    },
    hero,
    coverHero(page) {
      S.page = page;
      const m = page.media.find((x) => x.kind === 'image');
      return m ? imageFigure(m, { wide: true, cls: 'wk-chero' }) : null;
    },
    wall,
    lookCloser,
    lookState,
    look: () => (S.look ? S.look.el.root : null),
    snap,
    frameOf(label) {
      const hosts = ctx.hosts();
      if (!hosts) return null;
      const q = '[data-label="' + CSS.escape(label) + '"]';
      // a sound's frame is its waveform, on its row or its pad: a request's pin, at the frame's corner, sits on the sound
      // and never over its play button or its name
      const waveOf = (el) => (el.classList.contains('wk-track') ? el.querySelector('.wk-wave') : el.classList.contains('wk-padcell') ? el.querySelector('.wk-padwave') : null) || el;
      const fig = hosts.col.querySelector('.wk-fig' + q);
      const frame = fig ? fig.querySelector('.wk-frame, .wk-missing, .wk-track') : null;
      if (frame instanceof HTMLElement) return waveOf(frame);
      // an item of a gallery: its tile is its frame (a request's pin sits on the tile, not under the sheet); a sound of a
      // board or a playlist: its pad or its row. In the text first, else in the Files hero
      const item = ':is(.wk-ctbtn, .wk-jtile, .wk-padcell, .wk-track)' + q;
      const tile = hosts.col.querySelector('.wk-prose ' + item) || hosts.col.querySelector(item);
      return tile instanceof HTMLElement ? waveOf(tile) : null;
    },
    showFile(label) {
      const hosts = ctx.hosts();
      const page = pageOf();
      if (!hosts || !page) return null;
      const m = page.media.find((x) => x.label === label);
      if (m) {
        // the Files hero that holds it leads with it, as a pick of its tile does with no key or pointer: its kind on
        // show, the lead switched, the tile pressed (kept in sight along its own strip), the page's scroll and the
        // focus left alone
        const q = '[data-label="' + CSS.escape(label) + '"]';
        if (page.assets.includes(m.id)) {
          for (const el of hosts.col.querySelectorAll('.wk-hero')) {
            const select = S.heroes.get(el);
            // one leading with it already stays as it is (its lead is not drawn again)
            if (select && !el.querySelector('.wk-fig' + q)) select(m, false);
          }
        }
        // a gallery that holds it past its first twelve draws them all
        for (const box of hosts.col.querySelectorAll('.wk-gpics')) {
          const g = S.galleries.get(box);
          if (g && g.has(label) && !box.querySelector(q)) {
            g.all();
            ctx.relayout();
          }
        }
      }
      return api.frameOf(label);
    },
    marks(label, items) {
      const hosts = ctx.hosts();
      if (!hosts) return;
      for (const old of hosts.root.querySelectorAll('.wk-marks')) old.remove();
      if (!items || !items.length) return;
      const q = '[data-label="' + CSS.escape(label) + '"]';
      const fig = hosts.col.querySelector('.wk-fig' + q) || hosts.col.querySelector('.wk-ctbtn' + q);
      const pic = fig ? fig.querySelector('.wk-pic') : null;
      if (!pic) return;
      const layer = h('div', { class: 'wk-marks', 'aria-hidden': 'true' });
      const pct = (v) => (clamp(Number(v) || 0, 0, 1) * 100).toFixed(2) + '%';
      items.forEach((it, i) => {
        const mk = it && it.mark && typeof it.mark === 'object' ? it.mark : null;
        if (!mk) return;
        let at = null;
        if (mk.shape === 'box' && Array.isArray(mk.box)) {
          const [x0, y0, x1, y1] = mk.box;
          layer.append(h('span', { class: 'wk-markbox', style: 'left:' + pct(x0) + ';top:' + pct(y0) + ';width:' + pct(x1 - x0) + ';height:' + pct(y1 - y0) }));
          at = [x0, y0];
        } else if (mk.shape === 'pen' && Array.isArray(mk.points) && mk.points.length) at = mk.points[0];
        else if (Array.isArray(mk.at)) at = mk.at;
        if (at) layer.append(h('span', { class: 'wk-markn', style: 'left:' + pct(at[0]) + ';top:' + pct(at[1]), text: String(i + 1) }));
      });
      pic.append(layer);
    },
    togglePlay,
    start() {
      S.ground = ['check', 'dark', 'light'].includes(String(store.get('ground'))) ? String(store.get('ground')) : 'check';
      const v = Number(store.get('volume'));
      S.volume = Number.isFinite(v) && store.get('volume') !== null ? clamp(v, 0, 1) : 1;
      observers();
      const hosts = ctx.hosts();
      if (!hosts) return;
      hosts.root.setAttribute('data-ground', S.ground);
      // the one audio element lives in the bottom slot, outside the column: a new page never takes it away
      S.audio = makeAudio();
      hosts.dock.append(S.audio);
    },
    stop() {
      if (S.look) closeLook(false);
      hidePeek();
      stopLive();
      closeDockMenu();
      for (const v of S.videos) v.pause();
      S.videos.clear();
      // the short sounds over the music were never in the page: they stop with it
      for (const a of [...S.shots]) a.pause();
      S.shots.clear();
      // an Ask still taking its picture opens nothing now
      S.moves += 1;
      cancelAnimationFrame(S.raf);
      const a = S.audio;
      S.audio = null;
      S.player = null;
      S.primed = null;
      S.pausedForVideo = false;
      S.dock = null;
      S.dockPop = null;
      S.lists.clear();
      S.folders = [];
      S.wantQ.length = 0;
      S.metaQ.length = 0;
      S.coverQ.length = 0;
      for (const io of [S.lazyIo, S.nearIo, S.seeIo, S.curIo, S.liveIo]) if (io) io.disconnect();
      if (S.ro) S.ro.disconnect();
      S.lazyIo = S.nearIo = S.seeIo = S.curIo = S.liveIo = null;
      S.ro = null;
      S.curSeen.clear();
      if (S.M) S.M.stopThumbs();
      if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = 'none';
      }
      // a sound taken out of the page would play on: it fades over a quarter second, then stops
      if (a && !a.paused) {
        const from = a.volume;
        const t0 = performance.now();
        const step = window.setInterval(() => {
          a.volume = clamp(from * (1 - (performance.now() - t0) / 250), 0, 1);
        }, 25);
        S.fade = window.setTimeout(() => {
          clearInterval(step);
          a.pause();
          a.removeAttribute('src');
          a.load();
        }, 250);
      } else if (a) a.pause();
    },
    onRender(r) {
      const hosts = ctx.hosts();
      if (!hosts) return;
      S.page = r.page || S.page;
      if (r.page) captions(hosts.col, r.page);
      // a file Look closer shows that didn't load, and now has another address
      if (r.page) lookFresh(r.page);
      glue(hosts.col);
      openFolders();
      // what left the page stops: a video playing in it, the live 3D view
      for (const v of [...S.videos]) {
        if (!v.isConnected) {
          v.pause();
          S.videos.delete(v);
        }
      }
      if (S.live && !S.live.stage.isConnected) stopLive();
      for (const pl of [...S.lists]) if (!pl.el.isConnected) S.lists.delete(pl);
      prime(S.page);
      watchCurrent();
      sync();
    },
    onLeave() {
      // an Ask still taking its picture belongs to the page left
      S.moves += 1;
      stopLive();
      hidePeek();
      for (const v of S.videos) v.pause();
    },
    onLayout() {
      // the bar and the thumb bar change with the size: what counts as on screen does too
      watchCurrent();
      updateDock();
      const hosts = ctx.hosts();
      if (hosts) for (const w of hosts.col.querySelectorAll('.wk-justify')) layoutJustify(w);
    },
    onState() {
      if (S.look) lookReqs(false);
    },
    keys(ev) {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return false;
      const t = ev.target;
      // a sound board's pads, 1 to 9, while it has the focus
      if (/^[1-9]$/.test(ev.key) && t instanceof Element && !typing(t)) {
        const board = t.closest('.wk-board');
        const pad = board ? board.querySelectorAll('.wk-pad')[Number(ev.key) - 1] : null;
        if (pad instanceof HTMLElement) {
          pad.click();
          return true;
        }
      }
      return false;
    },
    hooks: () => ({
      player: () => ({ src: S.player ? S.player.url : null, playing: Boolean(S.player && S.audio && !S.audio.paused), queue: S.player ? S.player.queue.map((m) => m.id) : [], docked: Boolean(S.dock && S.dock.root.isConnected) }),
      lookCloser: () => (S.look ? { open: true, n: S.look.cur.id, view: S.look.mode, ground: S.ground, zoom: S.look.zoom } : { open: false, n: null, view: null, ground: S.ground, zoom: null }),
      lookAt: (target, state) => lookCloser(target, null, state || null),
      lookState,
      snapOf: async (id, at) => {
        const page = pageOf();
        const m = page ? page.media[id] : null;
        // the moment the player is at in that sound, when it plays it (as a row's Ask takes it)
        const s = m ? await snap(m, at === 'now' ? momentOf(m) : at || null) : null;
        return s ? { w: s.w, h: s.h, png: /^data:image\/png;base64,/.test(s.url), ...('at' in s && s.at !== undefined ? { at: s.at } : {}) } : null;
      },
      markFigure: (label, items) => {
        api.marks(label, items);
        const hosts = ctx.hosts();
        return hosts ? hosts.root.querySelectorAll('.wk-marks .wk-markn').length : 0;
      },
      frameFor: (label) => {
        const f = api.frameOf(label);
        return f ? f.className : null;
      },
      showFile: (label) => {
        const f = api.showFile(label);
        return f ? f.className : null;
      },
      mediaList: () => {
        const page = pageOf();
        return page ? page.media.map((m) => ({ id: m.id, name: m.name, kind: m.kind, url: m.url })) : [];
      },
      mediaFacts: () => {
        const hosts = ctx.hosts();
        const root = hosts ? hosts.root : null;
        return {
          waves: [...S.waves.values()].filter((w) => w && typeof w === 'object').length,
          decoding: S.decoding,
          decodingMost: S.decodeMost,
          live3d: root ? root.querySelectorAll('.v3d-canvas').length : 0,
          audio: root ? root.querySelectorAll('audio').length : 0,
          scales: root ? [...root.querySelectorAll('.wk-fig.px .wk-scale:not([hidden])')].map((s) => s.textContent) : [],
        };
      },
    }),
  };
  return api;
};
