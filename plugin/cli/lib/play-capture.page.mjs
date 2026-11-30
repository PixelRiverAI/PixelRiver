// The playtest window's snapshot of the game page: a function whose text ships into the page (./play-page.mts writes
// `${captureGamePage.toString()}` into the window's script, beside playApp). Node strips a .mts file's types by blanking
// them with spaces, so a typed function would ship the gaps: it stays JavaScript, typed by play-capture.page.d.mts beside
// it and checked by tsconfig.page.json as page code. ./play-capture.mts imports and re-exports it (its header comment
// describes the technique).

/**
 * Snapshot a same-origin game page (`win`: its window) as a PNG data URL at device pixels, the longer side at most
 * `maxSide`. Self-contained (sent as source text): nothing outside this function is in scope when it runs.
 */
export const captureGamePage = async function captureGamePage(win, { maxSide = 2048 } = {}) {
  const t0 = performance.now();
  const timings = {};
  const notes = [];
  const mark = (k) => { timings[k] = Math.round(performance.now() - t0); };
  let sandbox = null;
  try {
    const doc = win && win.document;
    if (!doc || !doc.documentElement || !doc.body) return { url: null, why: 'no game document' };

    const HTML_NS = 'http://www.w3.org/1999/xhtml';
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const BAD_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
    const VALID_ATTR = /^[A-Za-z_][\w.-]*$/;
    const URL_RE = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)"'\s]*))\s*\)/g;
    const SKIP_PROP = /^(?:--|animation|transition|cursor$|view-transition)/;
    const INHERITED = /^(?:color|cursor|direction|visibility|quotes|orphans|widows|hyphens|hyphenate-.*|speak|font.*|text-.*|letter-spacing|word-.*|line-.*|white-space.*|writing-mode|list-style.*|tab-size|overflow-wrap|caret-.*|accent-color|color-scheme|image-rendering|pointer-events|fill.*|stroke.*|marker.*|paint-order|shape-rendering|clip-rule|color-interpolation.*|color-rendering|dominant-baseline|border-collapse|border-spacing|empty-cells|caption-side|ruby-.*|math-.*|forced-color-adjust|print-color-adjust|interpolate-size|dynamic-range-limit|-webkit-.*)$/;
    const ALWAYS = new Set(['display', 'position', 'width', 'height', 'box-sizing', 'font-family', 'font-size', 'font-weight', 'line-height', 'color']);
    // colour longhands that only matter when their style longhand is not 'none'
    const COLOR_GUARD = {
      'border-top-color': 'border-top-style', 'border-right-color': 'border-right-style',
      'border-bottom-color': 'border-bottom-style', 'border-left-color': 'border-left-style',
      'border-block-start-color': 'border-block-start-style', 'border-block-end-color': 'border-block-end-style',
      'border-inline-start-color': 'border-inline-start-style', 'border-inline-end-color': 'border-inline-end-style',
      'outline-color': 'outline-style', 'column-rule-color': 'column-rule-style', 'text-decoration-color': 'text-decoration-line',
    };
    const SKIP_TAGS = new Set(['script', 'noscript', 'style', 'link', 'meta', 'template', 'source', 'track', 'audio', 'base', 'title', 'head', 'dialog-backdrop']);
    const SVG_RAW = new Set(['defs', 'symbol', 'linearGradient', 'radialGradient', 'pattern', 'clipPath', 'mask', 'filter', 'marker', 'style', 'title', 'desc', 'metadata']);

    const hostDoc = (typeof document !== 'undefined' && document && document !== doc) ? document : null;
    const workDoc = hostDoc || doc; // only used to create detached canvases / images, never attached to the game
    const mkCanvas = (w, h) => { const c = workDoc.createElement('canvas'); c.width = Math.max(1, w); c.height = Math.max(1, h); return c; };
    const withTimeout = (p, ms, label) => new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error(label + ' timed out after ' + ms + ' ms')), ms);
      p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
    });

    const W = Math.max(1, Math.round(win.innerWidth || doc.documentElement.clientWidth));
    const H = Math.max(1, Math.round(win.innerHeight || doc.documentElement.clientHeight));
    const dpr = win.devicePixelRatio || 1;
    const scale = Math.max(0.05, Math.min(dpr, maxSide / Math.max(W, H)));
    const cw = Math.max(1, Math.round(W * scale));
    const ch = Math.max(1, Math.round(H * scale));
    const sx = win.scrollX || 0, sy = win.scrollY || 0;

    // ---------- resources: fetch once, inline as data: URLs ----------
    const resCache = new Map(); // abs url -> Promise<dataURL|null>
    const resolved = new Map(); // abs url -> dataURL|null
    const toAbs = (u, base) => { try { return new URL(u, base || doc.baseURI).href; } catch { return null; } };
    const blobToDataUrl = (blob) => new Promise((res, rej) => {
      const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(fr.error || new Error('FileReader failed')); fr.readAsDataURL(blob);
    });
    const fetchDataUrl = (abs) => {
      if (!abs) return Promise.resolve(null);
      if (abs.startsWith('data:')) return Promise.resolve(abs);
      let p = resCache.get(abs);
      if (p) return p;
      p = (async () => {
        const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const t = setTimeout(() => ctl && ctl.abort(), 1500);
        try {
          const r = await fetch(abs, { cache: 'force-cache', credentials: 'same-origin', signal: ctl ? ctl.signal : undefined });
          if (!r.ok) throw new Error('HTTP ' + r.status);
          let d = await blobToDataUrl(await r.blob());
          if (/\.svg(?:[?#]|$)/i.test(abs) && !/^data:image\/svg\+xml/.test(d)) d = d.replace(/^data:[^;,]*/, 'data:image/svg+xml');
          return d;
        } catch (e) {
          notes.push('not inlined: ' + abs.slice(0, 120) + ' (' + ((e && e.name === 'AbortError') ? 'timeout' : (e && e.message) || e) + ')');
          return null;
        } finally { clearTimeout(t); }
      })().then((d) => { resolved.set(abs, d); return d; });
      resCache.set(abs, p);
      return p;
    };
    const unq = (s) => s.replace(/\\(.)/g, '$1');
    const scanUrls = (css, base) => {
      if (css.indexOf('url(') < 0) return;
      URL_RE.lastIndex = 0; let m;
      while ((m = URL_RE.exec(css))) {
        const raw = unq(m[1] != null ? m[1] : m[2] != null ? m[2] : m[3] || '');
        if (!raw || raw[0] === '#' || raw.startsWith('data:')) continue;
        fetchDataUrl(toAbs(raw, base));
      }
    };
    const replaceUrls = (css, base) => {
      if (css.indexOf('url(') < 0) return css;
      return css.replace(URL_RE, (all, a, b, c) => {
        const raw = unq(a != null ? a : b != null ? b : c || '');
        if (!raw || raw[0] === '#' || raw.startsWith('data:')) return all;
        const d = resolved.get(toAbs(raw, base));
        return d ? 'url("' + d + '")' : 'url("data:,")'; // never leave an external reference in the SVG
      });
    };

    // ---------- default computed styles per tag (sandbox outside the game) ----------
    const cs0 = win.getComputedStyle(doc.documentElement);
    const names = [];
    for (let i = 0; i < cs0.length; i++) { const n = cs0[i]; if (!SKIP_PROP.test(n)) names.push(n); }
    const NN = names.length;
    const isInh = names.map((n) => INHERITED.test(n));
    const isAlways = names.map((n) => ALWAYS.has(n));
    const isColor = names.map((n) => /-color$/.test(n));
    const guardIdx = names.map((n) => (COLOR_GUARD[n] ? names.indexOf(COLOR_GUARD[n]) : -1));

    let sbWin = null, sbDoc = null, sbSvg = null;
    if (hostDoc) {
      try {
        sandbox = hostDoc.createElement('iframe');
        sandbox.setAttribute('aria-hidden', 'true');
        sandbox.tabIndex = -1;
        sandbox.style.cssText = 'position:fixed;left:-30000px;top:0;width:1031px;height:617px;border:0;visibility:hidden;pointer-events:none';
        (hostDoc.body || hostDoc.documentElement).appendChild(sandbox);
        sbWin = sandbox.contentWindow; sbDoc = sbWin.document;
        sbDoc.open(); sbDoc.write('<!DOCTYPE html><html><head></head><body></body></html>'); sbDoc.close();
      } catch (e) { sbWin = sbDoc = null; notes.push('no style sandbox: ' + e.message); }
    }
    const defCache = new Map();
    const EMPTY = new Array(NN).fill('\u0000'); // never equal -> write everything
    const defaultsFor = (ns, name) => {
      const key = ns + '|' + name;
      let d = defCache.get(key);
      if (d) return d;
      d = EMPTY;
      if (sbDoc) {
        try {
          const el = sbDoc.createElementNS(ns, name);
          let host = sbDoc.body;
          if (ns === SVG_NS && name !== 'svg') { if (!sbSvg) { sbSvg = sbDoc.createElementNS(SVG_NS, 'svg'); sbDoc.body.appendChild(sbSvg); } host = sbSvg; }
          host.appendChild(el);
          const cs = sbWin.getComputedStyle(el);
          d = new Array(NN);
          for (let i = 0; i < NN; i++) d[i] = cs.getPropertyValue(names[i]);
          el.remove();
        } catch { d = EMPTY; }
      }
      defCache.set(key, d);
      return d;
    };

    // ---------- style serialisation ----------
    const readVals = (cs) => { const v = new Array(NN); for (let i = 0; i < NN; i++) v[i] = cs.getPropertyValue(names[i]); return v; };
    const buildCss = (vals, def, parentVals) => {
      const colorIdx = names.indexOf('color');
      const colorDiffers = vals[colorIdx] !== def[colorIdx];
      let css = '';
      for (let i = 0; i < NN; i++) {
        const v = vals[i];
        if (!v) continue;
        const g = guardIdx[i];
        if (g >= 0 && (vals[g] === 'none' || vals[g] === 'hidden')) continue;
        if (isAlways[i] || v !== def[i] || (isInh[i] && v !== parentVals[i]) || (colorDiffers && isColor[i])) css += names[i] + ':' + v + ';';
      }
      return css;
    };
    const famCache = new Map();
    const usedFamilies = new Set();
    const normFam = (f) => f.trim().replace(/^["']|["']$/g, '').toLowerCase();
    const splitTop = (s) => {
      const parts = []; let depth = 0, q = null, cur = '';
      for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (q) { cur += c; if (c === '\\' && i + 1 < s.length) { cur += s[++i]; } else if (c === q) q = null; continue; }
        if (c === '"' || c === "'") { q = c; cur += c; continue; }
        if (c === '(') depth++; else if (c === ')') depth--;
        if (c === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; continue; }
        cur += c;
      }
      if (cur.trim()) parts.push(cur.trim());
      return parts;
    };
    const famIdx = names.indexOf('font-family');
    const noteFamilies = (ff) => {
      if (!ff || famCache.has(ff)) return;
      famCache.set(ff, true);
      for (const f of splitTop(ff)) usedFamilies.add(normFam(f));
    };
    const codepoints = new Set();
    const addChars = (t) => { for (const c of t) codepoints.add(c.codePointAt(0)); };

    // ---------- root background propagation ----------
    const hasBg = (cs) => cs && (cs.backgroundImage !== 'none' || !/^(?:transparent|rgba\(0, 0, 0, 0\))$/.test(cs.backgroundColor));
    const htmlCs = win.getComputedStyle(doc.documentElement);
    const bodyCs = win.getComputedStyle(doc.body);
    const rootBgEl = hasBg(htmlCs) ? doc.documentElement : (doc.body.localName === 'body' && hasBg(bodyCs) ? doc.body : null);
    const BG_PROPS = ['background-color', 'background-image', 'background-position-x', 'background-position-y', 'background-size', 'background-repeat', 'background-origin', 'background-clip', 'background-attachment', 'background-blend-mode'];
    let rootBgCss = '';
    if (rootBgEl) { const rcs = win.getComputedStyle(rootBgEl); for (const p of BG_PROPS) rootBgCss += p + ':' + rcs.getPropertyValue(p) + ';'; scanUrls(rootBgCss, doc.baseURI); }
    const htmlOverflowVisible = htmlCs.overflowX === 'visible' && htmlCs.overflowY === 'visible';

    // ---------- phase 1 (inside one animation frame): copy canvases, clone + inline styles ----------
    const out = workDoc.implementation.createHTMLDocument('');
    const styled = [];    // [cloneEl, css]
    const imgSrcs = [];   // [cloneEl, attrName, absUrl, liveImgEl]
    const canvasJobs = []; // [cloneEl, copyCanvas, label, pixelated]
    const pseudoRules = [];
    let pseudoId = 0, elCount = 0;

    const copyDrawable = (src, w, h, cssW, cssH, pixelated) => {
      if (!w || !h) return null;
      const k = Math.min(1, Math.max((cssW * scale) / w, (cssH * scale) / h));
      const copy = mkCanvas(Math.round(w * k), Math.round(h * k));
      const ctx = copy.getContext('2d');
      ctx.imageSmoothingEnabled = !pixelated;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, 0, 0, copy.width, copy.height);
      return copy;
    };

    const trIdx = names.indexOf('translate');
    const addTranslate = (t, dx, dy) => {
      if (!t || t === 'none') return dx + 'px ' + dy + 'px';
      const p = t.split(' ');
      return 'calc(' + p[0] + ' + ' + dx + 'px) calc(' + (p[1] || '0px') + ' + ' + dy + 'px)' + (p[2] ? ' ' + p[2] : '');
    };
    // shift = [scrollLeft, scrollTop] of a scrolled parent: an SVG image cannot scroll, so children are translated instead
    const cloneTree = (node, parentVals, shift) => {
      if (node.nodeType === 3) {
        const t = node.data.replace(BAD_XML, ''); addChars(t);
        const tn = out.createTextNode(t);
        if (!shift || !t.trim()) return tn;
        const sp = out.createElementNS(HTML_NS, 'span');
        sp.setAttribute('style', 'position:relative;left:' + (-shift[0]) + 'px;top:' + (-shift[1]) + 'px;');
        sp.appendChild(tn);
        return sp;
      }
      if (node.nodeType !== 1) return null;
      const el = node;
      const name = el.localName;
      const ns = el.namespaceURI || HTML_NS;
      if (ns === HTML_NS && SKIP_TAGS.has(name)) return null;
      if (ns === SVG_NS && SVG_RAW.has(name)) return out.importNode(el, true); // referenced by url(#id) / <use>
      const cs = win.getComputedStyle(el);
      if (cs.display === 'none') {
        if (ns === SVG_NS && name === 'svg') { const raw = out.importNode(el, true); raw.setAttribute('style', 'display:none'); return raw; } // icon sprite sheets
        return null;
      }
      if (ns !== HTML_NS && ns !== SVG_NS) return null; // MathML etc: skip
      elCount++;
      let tag = name, kind = '';
      if (ns === HTML_NS) {
        if (name === 'html' || name === 'body') { tag = 'div'; kind = name; }
        else if (name === 'canvas') { tag = 'img'; kind = 'canvas'; }
        else if (name === 'video') { tag = 'img'; kind = 'video'; }
        else if (name === 'iframe' || name === 'frame' || name === 'object' || name === 'embed') { tag = 'div'; kind = 'iframe'; }
        else if (name === 'img') kind = 'img';
        else if (name === 'input' || name === 'textarea' || name === 'select' || name === 'option') kind = name;
        else if (!/^[a-z][a-z0-9-]*$/.test(name)) tag = 'span';
      } else if (name === 'image') kind = 'svgimage';
      const c = out.createElementNS(ns, tag);
      for (const a of el.attributes) {
        const an = a.name;
        if (an === 'style' || an === 'xmlns' || an.startsWith('xmlns:') || /^on/i.test(an)) continue;
        if (kind === 'canvas' || kind === 'video' || kind === 'iframe') { if (an !== 'class' && an !== 'id' && !an.startsWith('data-') && !an.startsWith('aria-')) continue; }
        if (kind === 'img' && /^(?:src|srcset|sizes|loading|decoding|crossorigin|fetchpriority)$/.test(an)) continue;
        if (kind === 'svgimage' && (a.localName === 'href')) continue;
        if (kind === 'option' && an === 'selected') continue;
        if ((kind === 'input') && (an === 'value' || an === 'checked')) continue;
        try {
          if (a.namespaceURI) c.setAttributeNS(a.namespaceURI, an, a.value.replace(BAD_XML, ''));
          else if (VALID_ATTR.test(an)) c.setAttribute(an, a.value.replace(BAD_XML, ''));
        } catch { /* invalid attribute name: drop */ }
      }
      const vals = readVals(cs);
      noteFamilies(vals[famIdx]);
      let css = buildCss(vals, defaultsFor(ns, tag), parentVals);
      if (el === rootBgEl) css += 'background-color:transparent;background-image:none;';
      if (kind === 'html') css += 'overflow:visible;';
      if (kind === 'body' && htmlOverflowVisible) css += 'overflow:visible;';
      if (shift && cs.position !== 'fixed') css += 'translate:' + addTranslate(vals[trIdx], -shift[0], -shift[1]) + ';';
      let childShift = null;
      if (kind !== 'html' && kind !== 'body' && ns === HTML_NS && /auto|scroll|hidden/.test(cs.overflowX + cs.overflowY)) {
        // live scrollbars that take no space (hidden / overlay / not needed) must not appear in the clone either
        const vbar = el.offsetWidth - el.clientWidth - (parseFloat(cs.borderLeftWidth) || 0) - (parseFloat(cs.borderRightWidth) || 0);
        const hbar = el.offsetHeight - el.clientHeight - (parseFloat(cs.borderTopWidth) || 0) - (parseFloat(cs.borderBottomWidth) || 0);
        if (vbar < 1 && hbar < 1) css += 'scrollbar-width:none;';
        else if (cs.boxSizing !== 'border-box') { // Chrome's resolved content-box width/height leave the scrollbar out
          if (vbar >= 1 && cs.width.endsWith('px')) css += 'width:' + (parseFloat(cs.width) + vbar) + 'px;';
          if (hbar >= 1 && cs.height.endsWith('px')) css += 'height:' + (parseFloat(cs.height) + hbar) + 'px;';
        }
        if (el.scrollLeft || el.scrollTop) childShift = [el.scrollLeft, el.scrollTop];
      }
      styled.push([c, css]);
      scanUrls(css, doc.baseURI);

      if (kind === 'canvas' || kind === 'video') {
        const r = el.getBoundingClientRect();
        let copy = null;
        const pix = /pixelated|crisp-edges/.test(cs.imageRendering);
        try {
          const w = kind === 'canvas' ? el.width : el.videoWidth, h = kind === 'canvas' ? el.height : el.videoHeight;
          if (r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && (kind === 'canvas' || el.readyState >= 2)) copy = copyDrawable(el, w, h, parseFloat(cs.width) || r.width, parseFloat(cs.height) || r.height, pix);
        } catch (e) { notes.push(kind + ' not copied: ' + e.message); }
        if (copy) canvasJobs.push([c, copy, kind + (el.id ? '#' + el.id : ''), pix]);
        else if (kind === 'video' && el.poster) imgSrcs.push([c, 'src', toAbs(el.poster), null]);
        c.setAttribute('alt', '');
        return c;
      }
      if (kind === 'img') {
        const abs = el.currentSrc || el.src;
        if (abs) { imgSrcs.push([c, 'src', abs, el]); fetchDataUrl(abs); }
        return c;
      }
      if (kind === 'svgimage') {
        const href = el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
        if (href) { const abs = toAbs(href); imgSrcs.push([c, 'href', abs, null]); fetchDataUrl(abs); }
        return c;
      }
      if (kind === 'iframe') return c;
      if (kind === 'input') {
        const type = (el.type || '').toLowerCase();
        if (type === 'checkbox' || type === 'radio') { if (el.checked) c.setAttribute('checked', ''); }
        else if (type !== 'file') c.setAttribute('value', String(el.value).replace(BAD_XML, ''));
        return c;
      }
      if (kind === 'textarea') { c.textContent = String(el.value).replace(BAD_XML, ''); addChars(el.value); return c; }
      if (kind === 'option' && el.selected) c.setAttribute('selected', '');

      // ::before / ::after
      if (ns === HTML_NS) {
        for (const pseudo of ['::before', '::after']) {
          const pcs = win.getComputedStyle(el, pseudo);
          const content = pcs.getPropertyValue('content');
          if (!content || content === 'none' || content === 'normal' || pcs.getPropertyValue('display') === 'none') continue;
          const pv = readVals(pcs);
          noteFamilies(pv[famIdx]);
          const pcss = buildCss(pv, defaultsFor(HTML_NS, 'span'), vals);
          const cls = '__dcp' + (++pseudoId);
          c.setAttribute('class', ((c.getAttribute('class') || '') + ' ' + cls).trim());
          pseudoRules.push('.' + cls + pseudo + '{' + pcss + (pcss.indexOf('content:') < 0 ? 'content:' + content + ';' : '') + '}');
          scanUrls(pcss, doc.baseURI);
          addChars(content.replace(/^["']|["']$/g, ''));
        }
      }
      for (let ch2 = el.firstChild; ch2; ch2 = ch2.nextSibling) {
        const cc = cloneTree(ch2, vals, childShift);
        if (cc) c.appendChild(cc);
      }
      return c;
    };

    const phase1 = (viaRaf) => {
      mark('frame');
      const rootParent = defaultsFor(HTML_NS, 'div');
      const root = cloneTree(doc.documentElement, rootParent);
      mark('cloned');
      return { root, viaRaf };
    };
    const { root } = await new Promise((resolve, reject) => {
      let done = false;
      const run = (viaRaf) => { if (done) return; done = true; try { resolve(phase1(viaRaf)); } catch (e) { reject(e); } };
      win.requestAnimationFrame(() => run(true));
      setTimeout(() => { if (!done) { notes.push('requestAnimationFrame did not fire within 1 s (hidden/throttled page): WebGL canvases may read blank'); run(false); } }, 1000);
    });
    if (!root) return { url: null, why: 'nothing visible to capture', ms: Math.round(performance.now() - t0) };

    // ---------- phase 2: encode canvases, fonts, resources ----------
    // Synchronous toDataURL on purpose: Chrome runs toBlob encodes in idle time, and a running game leaves
    // almost none (measured 1.1-1.4 s per encode vs 65-140 ms).
    // Big, fully opaque, non-pixel-art canvases (typical 3D scenes) go in as JPEG q0.92: ~6x smaller than PNG,
    // which cuts encode, SVG size and decode time. Anything with transparency or crisp pixels stays PNG.
    for (const [c, copy, label, pixelated] of canvasJobs) {
      try {
        let type = 'image/png';
        if (!pixelated && copy.width * copy.height >= 400000) {
          const px = copy.getContext('2d').getImageData(0, 0, copy.width, copy.height).data;
          let opaque = true;
          for (let i = 3; i < px.length; i += 4) if (px[i] !== 255) { opaque = false; break; }
          if (opaque) type = 'image/jpeg';
        }
        c.setAttribute('src', copy.toDataURL(type, 0.92));
      } catch (e) { notes.push(label + ' unreadable (tainted?): ' + ((e && e.message) || e)); }
    }
    mark('canvases');

    // @font-face rules from same-origin stylesheets, only families that are used and ranges that are hit
    const fontJobs = [];
    const cssFamilies = new Set();
    const rangeHit = (ur) => {
      for (const tok of ur.split(',')) {
        const t = tok.trim().replace(/^u\+/i, '');
        let lo, hi;
        if (t.includes('?')) { lo = parseInt(t.replace(/\?/g, '0'), 16); hi = parseInt(t.replace(/\?/g, 'F'), 16); }
        else if (t.includes('-')) { const [a, b] = t.split('-'); lo = parseInt(a, 16); hi = parseInt(b, 16); }
        else { lo = hi = parseInt(t, 16); }
        if (isNaN(lo) || isNaN(hi)) return true;
        for (const cp of codepoints) if (cp >= lo && cp <= hi) return true;
      }
      return false;
    };
    const pickSrc = (src) => {
      let first = null;
      for (const part of splitTop(src)) {
        URL_RE.lastIndex = 0;
        const m = URL_RE.exec(part);
        if (!m) continue;
        const u = unq(m[1] != null ? m[1] : m[2] != null ? m[2] : m[3] || '');
        const f = /format\(\s*["']?([^"')]+)/i.exec(part);
        const cand = { u, fmt: f ? f[1] : '' };
        if (/woff2/i.test(cand.fmt) || /\.woff2(?:[?#]|$)/i.test(u)) return cand;
        if (!first) first = cand;
      }
      return first;
    };
    const visitRules = (list, base) => {
      for (const r of list) {
        if (r.type === 5) { // CSSFontFaceRule
          const st = r.style;
          const fam = normFam(st.getPropertyValue('font-family'));
          cssFamilies.add(fam);
          if (!usedFamilies.has(fam)) continue;
          const ur = st.getPropertyValue('unicode-range');
          if (ur && !rangeHit(ur)) continue;
          const pick = pickSrc(st.getPropertyValue('src'));
          if (!pick) continue;
          let decl = '';
          for (let i = 0; i < st.length; i++) { const n = st[i]; if (n !== 'src' && n !== 'font-display') decl += n + ':' + st.getPropertyValue(n) + ';'; }
          const abs = toAbs(pick.u, base);
          fontJobs.push(fetchDataUrl(abs).then((d) => (d ? '@font-face{' + decl + 'font-display:block;src:url("' + d + '")' + (pick.fmt ? ' format("' + pick.fmt + '")' : '') + '}' : '')));
        } else if (r.type === 3) { // @import
          try { if (r.styleSheet) visitRules(r.styleSheet.cssRules, r.styleSheet.href || base); } catch { /* cross-origin */ }
        } else if (r.cssRules) {
          try { visitRules(r.cssRules, base); } catch { /* ignore */ }
        }
      }
    };
    const sheets = [];
    try { for (const s of doc.styleSheets) sheets.push(s); } catch { /* ignore */ }
    try { for (const s of (doc.adoptedStyleSheets || [])) sheets.push(s); } catch { /* ignore */ }
    for (const s of sheets) {
      let list = null;
      try { list = s.cssRules; } catch { notes.push('cross-origin stylesheet skipped (its fonts are not embedded): ' + s.href); continue; }
      if (list) visitRules(list, s.href || doc.baseURI);
    }
    try {
      for (const f of doc.fonts) {
        const fam = normFam(f.family);
        if (f.status === 'loaded' && usedFamilies.has(fam) && !cssFamilies.has(fam)) { notes.push('font "' + f.family + '" was added with the FontFace API; it cannot be embedded, text falls back'); cssFamilies.add(fam); }
      }
    } catch { /* ignore */ }

    const fontCss = (await withTimeout(Promise.all(fontJobs), 1800, 'font fetch')).join('');
    await withTimeout(Promise.all([...resCache.values()]), 1800, 'resource fetch');
    mark('resources');

    for (const [c, css] of styled) c.setAttribute('style', replaceUrls(css, doc.baseURI));
    for (const [c, attr, abs, live] of imgSrcs) {
      let d = abs ? resolved.get(abs) : null;
      if (!d && live && live.complete && live.naturalWidth) { // fallback: re-encode the decoded image
        try { const cv = mkCanvas(live.naturalWidth, live.naturalHeight); cv.getContext('2d').drawImage(live, 0, 0); d = cv.toDataURL('image/png'); } catch { /* tainted */ }
      }
      if (d) c.setAttribute(attr, d);
    }

    // ---------- assemble the SVG ----------
    const wrap = out.createElementNS(HTML_NS, 'div');
    // Scaling to device pixels is done by the SVG viewBox. (Tried CSS zoom on this wrapper instead: system-font text
    // then matched the live page worse at DPR 2, and web-font advances were no better.)
    wrap.setAttribute('style', replaceUrls('position:relative;overflow:hidden;margin:0;padding:0;border:0;width:' + W + 'px;height:' + H + 'px;' + rootBgCss, doc.baseURI));
    const styleEl = out.createElementNS(HTML_NS, 'style');
    styleEl.textContent = fontCss + replaceUrls(pseudoRules.join(''), doc.baseURI);
    wrap.appendChild(styleEl);
    const mid = out.createElementNS(HTML_NS, 'div');
    mid.setAttribute('style', 'position:absolute;margin:0;padding:0;border:0;left:' + (-sx) + 'px;top:' + (-sy) + 'px;width:' + W + 'px;height:' + H + 'px;');
    mid.appendChild(root);
    wrap.appendChild(mid);
    const xml = new XMLSerializer().serializeToString(wrap);
    const svg = '<svg xmlns="' + SVG_NS + '" width="' + cw + '" height="' + ch + '" viewBox="0 0 ' + W + ' ' + H + '">'
      + '<foreignObject x="0" y="0" width="' + W + '" height="' + H + '">' + xml + '</foreignObject></svg>';
    mark('serialized');

    // Render from a data: URL. (A blob: URL SVG with <foreignObject> taints the canvas in Chromium; data: does not.)
    const img = hostDoc ? new Image() : new win.Image();
    try {
      const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await withTimeout(new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('SVG image failed to load')); img.src = src; }), 3000, 'SVG decode');
      if (img.decode) await withTimeout(img.decode().catch(() => {}), 1000, 'SVG decode');
    } catch (e) {
      let detail = '';
      try { const pe = new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('parsererror'); if (pe) detail = ': ' + pe.textContent.slice(0, 200); } catch { /* ignore */ }
      return { url: null, why: e.message + detail, ms: Math.round(performance.now() - t0) };
    }
    mark('decoded');
    const outCv = mkCanvas(cw, ch);
    const ctx = outCv.getContext('2d');
    ctx.fillStyle = '#fff'; // what an un-styled top-level page shows behind the game
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(img, 0, 0, cw, ch);
    let url;
    try { url = outCv.toDataURL('image/png'); }
    catch (e) { return { url: null, why: 'output canvas tainted: ' + e.message, ms: Math.round(performance.now() - t0) }; }
    mark('encoded');
    const res = { url, w: cw, h: ch, method: 'dom', ms: Math.round(performance.now() - t0), elements: elCount, svgBytes: svg.length, timings };
    if (notes.length) res.notes = notes;
    return res;
  } catch (e) {
    return { url: null, why: 'capture failed: ' + ((e && e.message) || e), ms: Math.round(performance.now() - t0) };
  } finally {
    if (sandbox) { try { sandbox.remove(); } catch { /* ignore */ } }
  }
};
