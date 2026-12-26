// The browser code of ./review-media.mts, sent as source text inside a page's one script (./review-page.mts sends
// both, ./play-page.mts sends modelKit). Plain JavaScript: Node would blank a .mts file's types with spaces, so a typed
// function would ship the gaps. Typed by ./review-media.page.d.mts beside it; tsconfig.page.json checks it.
//   modelKit(K, nonce, urlOf)  the vendored three.js viewer loaded on first use, a studio scene, a model's framing and
//                              facts, and the small previews of models (a file list's rows, a review's strip)
//   reviewMedia(K, M, host)    one view per kind (animation, model, audio, video, font, text, palette) and an item's
//                              thumbnail for the strip

/* eslint-disable no-inner-declarations */
/**
 * The 3D viewer's shared parts. The vendored three.js viewer (vendor/three-viewer, served as m/three-viewer.mjs) loads
 * on first use, as a module script carrying the page's nonce.
 * @param K the review kit
 * @param nonce the page script's CSP nonce
 * @param urlOf the address of a file that names none itself (`f.url`)
 */
export const modelKit = function modelKit(K, nonce, urlOf) {
  'use strict';
  const { h, ic, fill } = K;
  let threeP = null;
  function loadThree() {
    if (window.__pixelriverThree) return Promise.resolve(window.__pixelriverThree);
    if (threeP) return threeP;
    threeP = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.type = 'module';
      s.src = 'm/three-viewer.mjs';
      s.nonce = nonce;
      window.addEventListener('pixelriver-three-ready', () => resolve(window.__pixelriverThree), { once: true });
      s.addEventListener('error', () => reject(new Error('the 3D viewer could not load')));
      document.head.append(s);
    });
    threeP.catch(() => {
      threeP = null;
    });
    return threeP;
  }
  const cssVar = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();
  /** A scene lit like a photo studio (three's RoomEnvironment as the environment map), so PBR materials read true. */
  function studioScene(T, renderer) {
    const scene = new T.Scene();
    const pmrem = new T.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new T.RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    return scene;
  }
  function loadGltf(T, f) {
    const loader = new T.GLTFLoader();
    loader.setMeshoptDecoder(T.MeshoptDecoder);
    return loader.loadAsync(f.url || urlOf(f));
  }
  /** Point `camera` (and `controls`) at all of `obj`, from the front-right and a little above. */
  function frameModel(T, camera, controls, obj) {
    const box = new T.Box3().setFromObject(obj);
    const sphere = box.isEmpty() ? new T.Sphere(new T.Vector3(), 1) : box.getBoundingSphere(new T.Sphere());
    const r = sphere.radius || 1;
    const dist = (r / Math.sin(T.MathUtils.degToRad(camera.fov / 2))) * 1.1;
    camera.position.copy(sphere.center).addScaledVector(new T.Vector3(0.8, 0.5, 1.2).normalize(), dist);
    camera.near = Math.max(dist / 1000, 0.0005);
    camera.far = dist * 100;
    camera.updateProjectionMatrix();
    if (controls) {
      controls.target.copy(sphere.center);
      controls.minDistance = r * 0.02;
      controls.maxDistance = dist * 25;
      controls.update();
    } else camera.lookAt(sphere.center);
    return box.isEmpty() ? null : box.getSize(new T.Vector3());
  }
  function modelStats(obj, gltf, size) {
    let meshes = 0;
    let triangles = 0;
    const mats = new Set();
    const texs = new Set();
    obj.traverse((o) => {
      if (!o.isMesh) return;
      meshes += 1;
      const g = o.geometry;
      triangles += Math.round((g.index ? g.index.count : g.attributes.position ? g.attributes.position.count : 0) / 3) * (o.isInstancedMesh ? o.count : 1);
      for (const m of [].concat(o.material || [])) {
        mats.add(m);
        for (const k of Object.keys(m)) if (m[k] && m[k].isTexture) texs.add(m[k]);
      }
    });
    const r3 = (v) => Math.round(v * 1000) / 1000;
    return { meshes, triangles, materials: mats.size, textures: texs.size, animations: (gltf.animations || []).map((a) => a.name || 'unnamed').slice(0, 30), ...(size ? { size: [r3(size.x), r3(size.y), r3(size.z)] } : {}) };
  }
  function disposeModel(obj) {
    obj.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      for (const m of [].concat(o.material || [])) {
        for (const k of Object.keys(m)) if (m[k] && m[k].isTexture) m[k].dispose();
        m.dispose();
      }
    });
  }

  // previews (a file list's rows, a review's strip): one at a time, 160 px, cached for the page's life with the facts
  // of the model they show (its triangles and size), which a page can show beside a preview (thumbStats)
  const thumbs = new Map();
  const thumbFacts = new Map();
  const thumbQueue = [];
  let thumbBusy = false;
  let thumbKit = null;
  /** Counts stopThumbs: a preview begun before a stop makes no renderer, marks nothing and fills nothing after it. */
  let thumbGen = 0;
  function fillThumb(el, p) {
    const t = thumbs.get(p);
    fill(el, t && t !== 'failed' ? h('img', { src: t, alt: '' }) : ic('cube', 18));
    el.title = t === 'failed' ? 'No preview: the viewer could not open this model' : '';
  }
  function wantThumb(f) {
    if (thumbs.has(f.path) || thumbQueue.some((q) => q.path === f.path)) return;
    thumbQueue.push(f);
    pumpThumbs();
  }
  /**
   * Make the preview of `f`, begun in stop generation `gen`: true once made, false when the viewer could not open the
   * model, null when the previews were stopped while it was made (its model is given back unrendered).
   */
  async function makeThumb(f, gen) {
    let obj = null;
    try {
      const T = await loadThree();
      if (gen !== thumbGen) return null;
      if (!thumbKit) {
        const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
        renderer.setPixelRatio(1);
        renderer.setSize(160, 160, false);
        renderer.outputColorSpace = T.SRGBColorSpace;
        renderer.toneMapping = T.ACESFilmicToneMapping;
        thumbKit = { renderer, scene: studioScene(T, renderer), camera: new T.PerspectiveCamera(32, 1, 0.01, 1000) };
      }
      const kit = thumbKit;
      const gltf = await loadGltf(T, f);
      obj = gltf.scene;
      if (gen !== thumbGen) return null;
      kit.scene.add(obj);
      try {
        const size = frameModel(T, kit.camera, null, obj);
        kit.renderer.render(kit.scene, kit.camera);
        thumbs.set(f.path, kit.renderer.domElement.toDataURL('image/png'));
        thumbFacts.set(f.path, modelStats(obj, gltf, size));
      } finally {
        kit.scene.remove(obj);
      }
      return true;
    } catch {
      return gen === thumbGen ? false : null;
    } finally {
      if (obj) disposeModel(obj);
    }
  }
  async function pumpThumbs() {
    if (thumbBusy) return;
    const f = thumbQueue.shift();
    if (!f) return;
    thumbBusy = true;
    const made = await makeThumb(f, thumbGen);
    // stopped while it was made (the page that wanted it closed): it stays unmade, never failed, so it is made when it
    // is asked for again; the pump is free already, and what is queued now is the next page's
    if (made === null) return;
    if (!made) thumbs.set(f.path, 'failed');
    thumbBusy = false;
    // each preview of it is filled, and told (a page that shows its facts beside it reads them then)
    for (const el of document.querySelectorAll('[data-model]')) {
      if (el.getAttribute('data-model') !== f.path) continue;
      fillThumb(el, f.path);
      el.dispatchEvent(new Event('pixelriver-still'));
    }
    pumpThumbs();
  }
  /** The facts of a model whose preview is made (its triangles and size), else null. */
  function thumbStats(p) {
    return thumbFacts.get(p) || null;
  }
  /** Forget the previews that wait to be made: the list they were for is gone. */
  function dropThumbs() {
    thumbQueue.length = 0;
  }
  /**
   * Stop making previews and give their renderer back: one being made is dropped unmarked (wantThumb makes it again),
   * and a later wantThumb starts afresh.
   */
  function stopThumbs() {
    thumbGen += 1;
    thumbQueue.length = 0;
    thumbBusy = false;
    if (thumbKit) {
      if (thumbKit.scene.environment) thumbKit.scene.environment.dispose();
      thumbKit.renderer.dispose();
      thumbKit.renderer.forceContextLoss();
      thumbKit = null;
    }
  }
  /** The weights view's ramp, cold to hot: a weight of 0 (dark blue) through cyan, green and yellow to 1 (red). */
  const RAMP = [[0.12, 0.16, 0.42], [0.1, 0.6, 0.9], [0.2, 0.8, 0.3], [1, 0.85, 0.1], [0.95, 0.2, 0.1]];
  const ramp = (t) => {
    const x = Math.max(0, Math.min(1, t)) * (RAMP.length - 1);
    const i = Math.min(RAMP.length - 2, Math.floor(x));
    return RAMP[i].map((c, k) => c + (RAMP[i + 1][k] - c) * (x - i));
  };
  /**
   * The colours of the weights view's faults: no joint moves the vertex; its weights do not sum to 1; neither; not
   * checked (the file's own weights were not kept).
   */
  const UNWEIGHTED = [1, 0, 1], OFF_SUM = [1, 0.7, 0], SOUND = [0.55, 0.57, 0.6], UNCHECKED = [0.25, 0.26, 0.29];
  /**
   * The skin weights each file gives (WEIGHTS_0), by its loader's parser and accessor index. Three's loader scales each
   * vertex's weights to add up to 1 as it makes a skinned mesh, in place, and gives a vertex with none all to its first
   * joint, which hides both faults the weights view shows; keepWeights copies them before any mesh is made.
   */
  const fileWeights = new WeakMap();
  /** Have `loader` keep the skin weights of each file it loads as the file gives them (skinWeights reads them). */
  function keepWeights(loader) {
    loader.register((parser) => ({
      name: 'pixelriver_file_weights',
      // before the scene: the accessor is decoded as the mesh will have it (its type, stride, sparse values, meshopt)
      async beforeRoot() {
        const kept = new Map();
        fileWeights.set(parser, kept);
        for (const mesh of Array.isArray(parser.json.meshes) ? parser.json.meshes : []) {
          for (const p of Array.isArray(mesh.primitives) ? mesh.primitives : []) {
            const i = p.attributes && p.attributes.WEIGHTS_0;
            // a Draco primitive's weights are in its compressed data, not in the accessor
            if (typeof i !== 'number' || kept.has(i) || (p.extensions && p.extensions.KHR_draco_mesh_compression)) continue;
            const a = await parser.getDependency('accessor', i);
            if (!a || a.itemSize !== 4) continue;
            const w = new Float32Array(a.count * 4);
            for (let v = 0; v < a.count; v++) w.set([a.getX(v), a.getY(v), a.getZ(v), a.getW(v)], v * 4);
            kept.set(i, w);
          }
        }
      },
    }));
  }
  /**
   * What the weights view paints, once per geometry the model's skinned meshes draw (a shared one with each mesh that
   * draws it): four joints and weights per vertex, the weights as three moves the mesh by (`weights`) and as the file
   * gives them where keepWeights kept them (`file`, else null).
   */
  function skinWeights(gltf) {
    const by = new Map();
    const parser = gltf.parser;
    gltf.scene.traverse((mesh) => {
      if (!mesh.isSkinnedMesh) return;
      const g = mesh.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
      if (!si || !sw) return;
      if (by.has(g)) return by.get(g).meshes.push(mesh);
      const n = sw.count;
      const joints = new Float32Array(n * 4), weights = new Float32Array(n * 4);
      for (let v = 0; v < n; v++) {
        joints.set([si.getX(v), si.getY(v), si.getZ(v), si.getW(v)], v * 4);
        weights.set([sw.getX(v), sw.getY(v), sw.getZ(v), sw.getW(v)], v * 4);
      }
      const ref = parser && parser.associations.get(mesh);
      const p = ref && parser.json.meshes && parser.json.meshes[ref.meshes] && parser.json.meshes[ref.meshes].primitives[ref.primitives];
      const kept = p && p.attributes && fileWeights.get(parser)?.get(p.attributes.WEIGHTS_0);
      by.set(g, { geometry: g, meshes: [mesh], joints, weights, file: kept && kept.length === n * 4 ? kept : null });
    });
    return [...by.values()];
  }
  /**
   * A skinned mesh's colours for the weights view (skinWeights' four joints and weights per vertex): with a joint (its
   * index in the mesh's skeleton; -2 for one the skeleton lacks, which moves nothing here), each vertex by the weight it
   * moves by on the ramp; with none (-1), the file's faults: weighted to no joint (magenta), weights that do not add up
   * to 1 (amber), else grey; a mesh whose file weights were not kept is not checked (dark grey: three's own weights,
   * scaled to add up to 1, would pass it). Writes three values per vertex into `out` and gives how many vertices the
   * joint moves, how many have each fault and how many were not checked.
   */
  function weightPaint(s, joint, out) {
    const { joints } = s;
    const weights = joint === -1 && s.file ? s.file : s.weights;
    const vertices = Math.floor(Math.min(joints.length, weights.length) / 4);
    if (joint === -1 && !s.file) {
      for (let v = 0; v < vertices; v++) for (let k = 0; k < 3; k++) out[v * 3 + k] = UNCHECKED[k];
      return { vertices, moved: 0, unweighted: 0, offSum: 0, unchecked: vertices };
    }
    let moved = 0, unweighted = 0, offSum = 0;
    for (let v = 0; v < vertices; v++) {
      let sum = 0, mine = 0;
      for (let k = v * 4; k < v * 4 + 4; k++) {
        sum += weights[k];
        if (joints[k] === joint) mine += weights[k];
      }
      const none = sum <= 1e-4;
      const off = !none && Math.abs(sum - 1) > 0.01;
      if (none) unweighted++;
      if (off) offSum++;
      if (mine > 0.001) moved++;
      const c = joint !== -1 ? ramp(mine) : none ? UNWEIGHTED : off ? OFF_SUM : SOUND;
      out[v * 3] = c[0];
      out[v * 3 + 1] = c[1];
      out[v * 3 + 2] = c[2];
    }
    return { vertices, moved, unweighted, offSum, unchecked: 0 };
  }
  // the weights view's colours, for its key
  const weightKey = { ramp: RAMP, unweighted: UNWEIGHTED, offSum: OFF_SUM, unchecked: UNCHECKED };
  /**
   * A name from a model's file (a clip's, a joint's) as a note may send it, else null: as recipe requests take one, at
   * most 120 characters (MAX_CLIP_CHARS), not blank, no control or format characters. A name that does not fit is left
   * out of the note, never the reason it is refused.
   */
  const sentName = (v) => (typeof v === 'string' && v.length <= 120 && v.trim() !== '' && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(v) ? v : null);
  /**
   * What a note says the viewer showed: its view (`skeleton` or `weights`, none for null) and, when a joint is picked,
   * that joint by its file's name (sentName). A joint picked in the weights view whose name cannot be sent leaves the
   * view out too: the weights view with no joint reads as its faults, which the owner was not looking at.
   */
  function noteSeen(view, picked, name) {
    if (!view) return {};
    const joint = picked ? sentName(name) : null;
    if (view === 'weights' && picked && !joint) return {};
    return { modelView: view, ...(joint ? { modelJoint: joint } : {}) };
  }
  /**
   * Show a model's clip on its mixer (null: the rest pose), paused at `time` or playing from its start; its action, else
   * null. A clip of no length is a pose, held paused at 0: three's loop divides by a clip's length, so a 0 s clip that
   * plays has the time NaN, which no note can send.
   */
  function startClip(mixer, clip, time = null) {
    mixer.stopAllAction();
    if (!clip) {
      mixer.update(0);
      return null;
    }
    const action = mixer.clipAction(clip);
    action.reset().play();
    const at = clip.duration > 0 ? time : 0;
    if (at !== null) {
      action.paused = true;
      action.time = at;
      mixer.update(0);
    }
    return action;
  }
  /**
   * The markers a held model carries: its empties named grip, muzzle, support or fore, the ones `pixelriver model shot`
   * draws (model-stage.mts markerNodes), each with the name its file gives it.
   */
  const MARKER = /grip|muzzle|bore|barrel.?end|support|handguard|^fore$|fore[_.\s-]?end|forehand|off.?hand/i;
  function markerNodes(gltf) {
    const { nodes = [], skins = [] } = gltf.parser.json;
    const joints = new Set(skins.flatMap((s) => s.joints || []));
    const found = new Map();
    gltf.scene.traverse((object) => {
      const at = gltf.parser.associations.get(object)?.nodes;
      const node = nodes[at];
      if (!node || found.has(at) || typeof node.name !== 'string' || !MARKER.test(node.name)) return;
      if (!Number.isInteger(node.mesh) && !Number.isInteger(node.camera) && !joints.has(at)) found.set(at, { object, name: node.name });
    });
    return [...found.values()];
  }
  return { loadThree, cssVar, studioScene, loadGltf, frameModel, modelStats, disposeModel, fillThumb, wantThumb, thumbStats, dropThumbs, stopThumbs, keepWeights, skinWeights, weightPaint, weightKey, sentName, noteSeen, startClip, markerNodes };
};

/**
 * The views of a review's items by kind. Each `VIEWS[kind](im)` returns { n, el, ctl, stop(), snap(), key(k), goTo(at),
 * layout(), swipe }: `el` fills the stage, `ctl` is its row of controls under it, snap() resolves { url, w, h, at?,
 * items?, context? } (the PNG frame, where in the item, points to start the note with), key(k) handles Space, ',' and
 * '.', goTo(at) shows a note's place.
 * @param K the review kit
 * @param M `modelKit`'s parts
 * @param host what the page gives; ground: the colour of the stage behind a model (default: the stage token)
 */
export const reviewMedia = function reviewMedia(K, M, host) {
  'use strict';
  const { h, ic, fill, vis, clamp, plural } = K;
  const { loadThree, cssVar, frameModel, modelStats, disposeModel, fillThumb, wantThumb, keepWeights, skinWeights, weightPaint, weightKey, sentName, noteSeen, startClip, markerNodes } = M;
  const { url: imageUrl, frameUrl, name: imageName, word: itemWord } = host;
  /** The light and dark grounds a font's game samples are set on: [ground, ink]. */
  const GROUND = host.grounds;
  const KIND_WORD = { image: 'Image', animation: 'Animation', model: 'Model', audio: 'Audio', video: 'Video', font: 'Font', text: 'Text', palette: 'Palette' };
  const KIND_ICON = { image: 'image', animation: 'frames', model: 'cube', audio: 'wave', video: 'film', font: 'file', text: 'file', palette: 'grid' };
  const kindOf = (im) => (im && im.kind) || 'image';
  /** How many of a model's clips any page offers (the viewer's list and a page's own clip buttons alike): the first ones. */
  const CLIP_MOST = 40;
  const clock = K.clock;
  /**
   * The times of a sound `d` seconds long, said one way wherever they are named (its view's time, range and ruler, its
   * facts, a question about a part of it), by its length: under a second in milliseconds ("70 ms"), under 2 s in
   * seconds with hundredths ("1.25 s"), under 10 s with tenths ("3.4 s"), else as a clock ("1:04"). `at(t)` is a
   * moment's number, `text(t)` it with its unit, `span(t0, t1)` a range: its two ends never read alike, it takes as
   * many more places as it needs (at most three) for that.
   */
  function soundTimes(d) {
    const ms = d > 0 && d < 1;
    const secs = d >= 1 && d < 10;
    const dp0 = secs ? (d < 2 ? 2 : 1) : 0;
    const unit = ms ? ' ms' : secs ? ' s' : '';
    const num = (t, dp) => {
      const v = Math.max(0, Number(t) || 0);
      return ms ? (v * 1000).toFixed(dp) : secs ? v.toFixed(dp) : clock(v, dp);
    };
    return {
      unit,
      at: (t) => num(t, dp0),
      text: (t) => num(t, dp0) + unit,
      span(t0, t1) {
        if (!(t1 > t0)) return num(t0, dp0) + unit;
        let dp = dp0;
        while (dp < dp0 + 3 && num(t0, dp) === num(t1, dp)) dp += 1;
        return num(t0, dp) + '–' + num(t1, dp) + unit;
      },
    };
  }
  const sizeText = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : b >= 1024 ? `${Math.round(b / 1024)} KB` : `${b} B`);
  /** A canvas as a PNG data URL, or null (a lost or tainted canvas). */
  const pngOf = (c) => {
    try {
      return c.toDataURL('image/png');
    } catch {
      return null;
    }
  };
  const ctlBtn = (icon, label, run, cls = 'tbtn') => h('button', { class: cls, type: 'button', title: label, 'aria-label': label, on: { click: run } }, ic(icon, 16));
  function ctlToggle(icon, label, on, run) {
    // named for assistive tech and the tip both: where the word folds away, the button keeps its name
    const b = h('button', { class: 'tbtn', type: 'button', 'aria-pressed': String(on), 'aria-label': label, title: label }, ic(icon, 15), h('span', { class: 'lbl', text: label }));
    b.addEventListener('click', () => b.setAttribute('aria-pressed', String(Boolean(run()))));
    return b;
  }
  const ctlSep = () => h('span', { class: 'tsep' });
  const failNote = (text) => h('div', { class: 'callout c-warn rv-fail' }, ic('alert', 16), h('div', { text }));
  const fetchBuf = (url) => fetch(url, { credentials: 'same-origin' }).then((r) => {
    if (!r.ok) throw new Error(`the file did not load (HTTP ${r.status})`);
    return r.arrayBuffer();
  });
  const texts = {};
  function textOf(im) {
    if (!texts[im.n]) {
      texts[im.n] = fetchBuf(imageUrl(im.n)).then((b) => new TextDecoder('utf-8').decode(b));
      texts[im.n].catch(() => { delete texts[im.n]; });
    }
    return texts[im.n];
  }
  const fonts = {};
  /** A font item as a FontFace of this page (from its bytes: the page loads no font by URL); resolves its family name. */
  function loadFont(im) {
    if (!fonts[im.n]) {
      fonts[im.n] = fetchBuf(imageUrl(im.n)).then(async (buf) => {
        const face = new FontFace(`pixelriver-review-font-${im.n}`, buf);
        await face.load();
        document.fonts.add(face);
        return face.family;
      });
      fonts[im.n].catch(() => { delete fonts[im.n]; });
    }
    return fonts[im.n];
  }
  /** The waveforms read so far (by item): a sound's strip thumbnail draws its own once the stage has decoded it. */
  const waves = {};
  function paintWaveThumb(im) {
    const cols = waves[im.n];
    const strip = host.strip();
    const slot = strip && strip.querySelector(`.rthumb[data-n="${im.n}"] .rthumb-ico`);
    if (!cols || !slot || slot.querySelector('canvas')) return;
    const c = h('canvas', { class: 'rthumb-wave', width: 160, height: 56 });
    K.paintWaveThumb(c, cols);
    slot.replaceChild(c, slot.firstChild);
  }
  const VIEWS = { animation: animView, model: modelView, audio: audioView, video: videoView, font: fontView, text: textView, palette: paletteView };

  /** Frame k of a sprite sheet (a grid) or an atlas (its rectangles: trimmed, maybe rotated) drawn at 0,0 of `g`. */
  function drawSheetFrame(g, img, a, k) {
    if (a.type === 'sheet') {
      const c = k % a.cols;
      const r = Math.floor(k / a.cols);
      g.drawImage(img, c * a.w, r * a.h, a.w, a.h, 0, 0, a.w, a.h);
      return;
    }
    const f = a.rects[k];
    if (!f) return;
    const [x, y, w, hh, ox, oy, , , , rot] = f;
    if (rot) {
      // stored turned 90° clockwise in the sheet: turn it back
      g.save();
      g.translate(ox, oy + hh);
      g.rotate(-Math.PI / 2);
      g.drawImage(img, x, y, hh, w, 0, 0, hh, w);
      g.restore();
    } else g.drawImage(img, x, y, w, hh, ox, oy, w, hh);
  }
  /** What the window decodes of a GIF at most (RGBA, every frame): more plays natively, without pause and step. */
  const GIF_MAX_BYTES = 256 * 1024 * 1024;
  const tooBig = () => Object.assign(new Error('too large to decode here'), { native: true });
  /** A GIF's frames, decoded here (LZW, disposal, transparency, interlacing) so the player can pause and step. */
  function decodeGif(u, expect = 0) {
    const r16 = (p) => u[p] | (u[p + 1] << 8);
    if (u[0] !== 0x47 || u[1] !== 0x49 || u[2] !== 0x46) throw new Error('not a GIF');
    const W = r16(6);
    const H = r16(8);
    if (!W || !H || W * H * 4 * Math.max(1, expect) > GIF_MAX_BYTES) throw tooBig();
    let p = 13;
    let gct = null;
    if (u[10] & 0x80) {
      const n = 2 << (u[10] & 7);
      gct = u.subarray(p, p + n * 3);
      p += n * 3;
    }
    const frames = [];
    const screen = new Uint8ClampedArray(W * H * 4);
    let gce = { disposal: 0, delay: 0, trans: -1 };
    while (p < u.length) {
      const b = u[p++];
      if (b === 0x3b) break;
      if (b === 0x21) {
        const label = u[p++];
        if (label === 0xf9) gce = { disposal: (u[p + 1] >> 2) & 7, delay: r16(p + 2) * 10, trans: u[p + 1] & 1 ? u[p + 4] : -1 };
        while (p < u.length && u[p]) p += u[p] + 1;
        p += 1;
        continue;
      }
      if (b !== 0x2c) break;
      const fx = r16(p);
      const fy = r16(p + 2);
      const fw = r16(p + 4);
      const fh = r16(p + 6);
      const f = u[p + 8];
      p += 9;
      let ct = gct;
      if (f & 0x80) {
        const n = 2 << (f & 7);
        ct = u.subarray(p, p + n * 3);
        p += n * 3;
      }
      const min = u[p++];
      if (min < 2 || min > 11) throw Object.assign(new Error('corrupt image data'), { native: true });
      if ((frames.length + 2) * W * H * 4 > GIF_MAX_BYTES) throw tooBig();
      let len = 0;
      for (let q = p; q < u.length && u[q]; q += u[q] + 1) len += u[q];
      const data = new Uint8Array(len);
      let o = 0;
      while (p < u.length && u[p]) {
        const n = u[p++];
        data.set(u.subarray(p, p + n), o);
        o += n;
        p += n;
      }
      p += 1;
      const px = lzw(min, data, fw * fh);
      const before = gce.disposal === 3 ? screen.slice() : null;
      const rows = [];
      if (f & 0x40) for (const [start, stepY] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let y = start; y < fh; y += stepY) rows.push(y);
      else for (let y = 0; y < fh; y++) rows.push(y);
      if (ct) {
        rows.forEach((y, i) => {
          const sy = fy + y;
          if (sy >= H) return;
          for (let x = 0; x < fw; x++) {
            const sx = fx + x;
            const c = px[i * fw + x];
            if (sx >= W || c === gce.trans || c * 3 + 2 >= ct.length) continue;
            const d = (sy * W + sx) * 4;
            screen[d] = ct[c * 3];
            screen[d + 1] = ct[c * 3 + 1];
            screen[d + 2] = ct[c * 3 + 2];
            screen[d + 3] = 255;
          }
        });
      }
      frames.push({ rgba: screen.slice(), delay: gce.delay > 10 ? gce.delay : 100 });
      if (gce.disposal === 2) {
        for (let y = fy; y < Math.min(H, fy + fh); y++) screen.fill(0, (y * W + fx) * 4, (y * W + Math.min(W, fx + fw)) * 4);
      } else if (before) screen.set(before);
      gce = { disposal: 0, delay: 0, trans: -1 };
    }
    return { w: W, h: H, frames };
  }
  function lzw(minSize, data, count) {
    if (!(minSize >= 2 && minSize <= 11)) throw new Error('corrupt image data');
    const out = new Uint8Array(count);
    const clear = 1 << minSize;
    const eoi = clear + 1;
    const prefix = new Uint16Array(4096);
    const suffix = new Uint8Array(4096);
    const stack = new Uint8Array(4097);
    for (let i = 0; i < clear; i++) suffix[i] = i;
    let size = minSize + 1;
    let mask = (1 << size) - 1;
    let next = eoi + 1;
    let prev = -1;
    let first = 0;
    let acc = 0;
    let bits = 0;
    let dp = 0;
    let op = 0;
    while (op < count) {
      while (bits < size) {
        if (dp >= data.length) return out;
        acc |= data[dp++] << bits;
        bits += 8;
      }
      const code = acc & mask;
      acc >>>= size;
      bits -= size;
      if (code === clear) {
        size = minSize + 1;
        mask = (1 << size) - 1;
        next = eoi + 1;
        prev = -1;
        continue;
      }
      if (code === eoi) break;
      if (prev === -1) {
        out[op++] = suffix[code];
        prev = code;
        first = code;
        continue;
      }
      let sp = 0;
      let c = code;
      if (code >= next) {
        stack[sp++] = first;
        c = prev;
      }
      while (c >= clear && sp < 4096) {
        stack[sp++] = suffix[c];
        c = prefix[c];
      }
      stack[sp++] = c;
      first = c;
      while (sp && op < count) out[op++] = stack[--sp];
      if (next < 4096) {
        prefix[next] = prev;
        suffix[next] = first;
        next += 1;
        if (next === mask + 1 && size < 12) {
          size += 1;
          mask = (1 << size) - 1;
        }
      }
      prev = code;
    }
    return out;
  }
  const loadImg = (src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('the image did not load'));
    img.src = src;
  });
  /** Zoom levels of the animation player and the image tools: Fit (a whole-number scale once it is 2x or more), 1-8x. */
  /** @type {Array<[number, string]>} */
  const ZOOMS = [[0, 'Fit'], [1, '1×'], [2, '2×'], [4, '4×'], [8, '8×']];

  /** An animation: a GIF (decoded here), a sprite sheet, an atlas with clips, or a frame sequence. */
  function animView(im) {
    const a = im.anim;
    const cv = h('canvas', { class: 'rv-anim', width: Math.max(1, a.w || 1), height: Math.max(1, a.h || 1), role: 'img', 'aria-label': `${itemWord(im)}: ${imageName(im)}` });
    const g = cv.getContext('2d');
    const box = h('div', { class: 'rv-fitbox' }, cv);
    const el = h('div', { class: 'rv-view-in' }, box, h('div', { class: 'empty rv-loading' }, h('span', { class: 'spin' }), 'Loading the frames…'));
    const all = Array.from({ length: a.frames }, (_, k) => k);
    const st = { i: 0, playing: false, loop: true, fps: a.fps || 12, custom: false, zoom: 0, clip: null, raf: 0, acc: 0, last: 0, src: null, alive: true, native: null, pending: null };
    /** What is drawn on the stage: the canvas, or a GIF too large to decode playing natively in an image element. */
    let pic = cv;
    const seq = () => (st.clip ? st.clip.frames : all);
    const durOf = (k) => (!st.custom && st.src && st.src.dur && st.src.dur(k)) || 1000 / st.fps;
    const counter = h('span', { class: 'rv-count', title: 'Frame' });
    function draw() {
      const list = seq();
      st.i = clamp(st.i, 0, list.length - 1);
      if (st.src) {
        g.clearRect(0, 0, cv.width, cv.height);
        st.src.draw(g, list[st.i]);
      }
      counter.textContent = `${st.i + 1} / ${list.length}`;
    }
    function tick(t) {
      if (!st.playing || !st.alive) return;
      st.raf = requestAnimationFrame(tick);
      const dt = st.last ? Math.min(250, t - st.last) : 0;
      st.last = t;
      st.acc += dt;
      const list = seq();
      let moved = false;
      for (let guard = 0; guard < 64 && st.acc >= durOf(list[st.i]); guard++) {
        st.acc -= durOf(list[st.i]);
        if (st.i + 1 >= list.length) {
          if (!st.loop) {
            setPlaying(false);
            break;
          }
          st.i = 0;
        } else st.i += 1;
        moved = true;
      }
      if (moved) draw();
    }
    const playBtn = ctlBtn('play', 'Play (Space)', () => setPlaying(!st.playing));
    function setPlaying(on) {
      cancelAnimationFrame(st.raf);
      st.playing = Boolean(on) && Boolean(st.src);
      if (st.playing) {
        if (!st.loop && st.i >= seq().length - 1) st.i = 0;
        st.last = 0;
        st.acc = 0;
        st.raf = requestAnimationFrame(tick);
      }
      fill(playBtn, ic(st.playing ? 'pause' : 'play', 16));
      playBtn.setAttribute('aria-label', st.playing ? 'Pause (Space)' : 'Play (Space)');
      playBtn.title = playBtn.getAttribute('aria-label');
      return st.playing;
    }
    function step(d) {
      setPlaying(false);
      const n = seq().length;
      st.i = (st.i + d + n) % n;
      draw();
    }
    const fpsSel = h('select', { class: 'rv-sel', 'aria-label': 'Speed', title: 'Speed (frames per second)' },
      h('option', { value: '0', text: `${Math.round(a.fps)} fps (as made)` }), [4, 6, 8, 10, 12, 15, 20, 24, 30, 60].filter((f) => f !== Math.round(a.fps)).map((f) => h('option', { value: String(f), text: `${f} fps` })));
    fpsSel.addEventListener('change', () => {
      const f = Number(fpsSel.value);
      st.custom = f > 0;
      st.fps = f > 0 ? f : a.fps || 12;
    });
    const clips = a.clips || [];
    const clipSel = clips.length ? h('select', { class: 'rv-sel', 'aria-label': 'Clip', title: 'Clip (the atlas tags)' }, h('option', { value: '', text: `All ${a.frames} frames` }), clips.map((c, i) => h('option', { value: String(i), text: `${c.name} (${c.frames.length})` }))) : null;
    if (clipSel) clipSel.addEventListener('change', () => setClip(clipSel.value === '' ? null : clips[Number(clipSel.value)]));
    function setClip(c) {
      st.clip = c || null;
      st.i = 0;
      st.acc = 0;
      if (clipSel) clipSel.value = c ? String(clips.indexOf(c)) : '';
      draw();
    }
    const zseg = h('div', { class: 'seg rv-zoom', role: 'group', 'aria-label': 'Zoom' }, ZOOMS.map(([z, label]) => h('button', { class: 'seg-btn', type: 'button', 'data-z': String(z), 'aria-pressed': String(z === 0), on: { click: () => { st.zoom = z; layout(); } } }, label)));
    const ctl = h('div', { class: 'rv-ctl-in' },
      ctlBtn('step', 'Previous frame (,)', () => step(-1), 'tbtn flip'), playBtn, ctlBtn('step', 'Next frame (.)', () => step(1)), counter, ctlSep(),
      fpsSel, ctlToggle('refresh', 'Loop', true, () => (st.loop = !st.loop)), clipSel ? [ctlSep(), clipSel] : null, h('span', { class: 'grow' }), zseg);
    function layout() {
      const W = el.clientWidth;
      const H = el.clientHeight;
      if (!W || !H) return;
      const pad = W < 600 ? 10 : 24;
      let s = st.zoom || Math.min((W - pad * 2) / cv.width, (H - pad * 2) / cv.height);
      if (!st.zoom && s >= 2) s = Math.floor(s);
      pic.style.width = `${Math.max(1, Math.round(cv.width * s))}px`;
      pic.style.height = `${Math.max(1, Math.round(cv.height * s))}px`;
      pic.classList.toggle('px', s > 1.2);
      for (const b of zseg.querySelectorAll('[data-z]')) b.setAttribute('aria-pressed', String(Number(b.getAttribute('data-z')) === st.zoom));
    }
    (async () => {
      try {
        let src;
        if (a.type === 'gif') {
          // the decoded pixels go once they are on canvases: only the canvases and the delays are kept
          const { w: gw, h: gh, frames: decoded } = decodeGif(new Uint8Array(await fetchBuf(imageUrl(im.n))), a.frames);
          const canv = decoded.map((f) => {
            const c = document.createElement('canvas');
            c.width = gw;
            c.height = gh;
            c.getContext('2d').putImageData(new ImageData(f.rgba, gw, gh), 0, 0);
            return c;
          });
          const delays = decoded.map((f) => f.delay);
          src = { w: gw, h: gh, count: canv.length, draw: (gg, k) => canv[k] && gg.drawImage(canv[k], 0, 0), dur: (k) => (k < delays.length ? delays[k] : 100) };
        } else if (a.type === 'frames') {
          // six at a time (the page server answers one request after another), the first ones first
          const imgs = new Array(all.length);
          const busyNote = el.querySelector('.rv-loading');
          await /** @type {Promise<void>} */ (new Promise((resolve, reject) => {
            let next = 0;
            let busy = 0;
            let done = 0;
            const pump = () => {
              if (!st.alive || done === all.length) return resolve();
              while (busy < 6 && next < all.length) {
                const k = next++;
                busy += 1;
                loadImg(frameUrl(im, k)).then((img) => {
                  imgs[k] = img;
                  busy -= 1;
                  done += 1;
                  if (busyNote) busyNote.lastChild.textContent = `Loading the frames… ${done} / ${all.length}`;
                  pump();
                }, reject);
              }
            };
            pump();
          }));
          if (!st.alive) return;
          src = { w: imgs[0].naturalWidth, h: imgs[0].naturalHeight, count: imgs.length, draw: (gg, k) => imgs[k] && gg.drawImage(imgs[k], 0, 0), dur: null };
        } else {
          const img = await loadImg(imageUrl(im.n));
          src = { w: a.w, h: a.h, count: a.frames, draw: (gg, k) => drawSheetFrame(gg, img, a, k), dur: a.type === 'atlas' ? (k) => (a.rects[k] ? a.rects[k][8] : 0) : null };
        }
        if (!st.alive) return;
        st.src = src;
        if (src.w && src.h && (src.w !== cv.width || src.h !== cv.height)) {
          cv.width = src.w;
          cv.height = src.h;
        }
        const busy = el.querySelector('.rv-loading');
        if (busy) busy.remove();
        draw();
        layout();
        // a note's frame asked for while loading: shown, paused on it
        if (st.pending) {
          applyAt(st.pending);
          st.pending = null;
        } else setPlaying(true);
      } catch (err) {
        if (!st.alive) return;
        if (err && err.native && a.type === 'gif') return playNative();
        fill(el, failNote(`This animation could not be played here (${err && err.message ? err.message : 'unknown error'}). You can still note it.`));
      }
    })();
    /** A GIF too large (or too odd) to decode here: the browser plays it; pause, step and speed are off. */
    function playNative() {
      st.native = h('img', { class: 'rv-anim', src: imageUrl(im.n), alt: `${itemWord(im)}: ${imageName(im)}`, draggable: 'false' });
      pic = st.native;
      fill(box, pic);
      const busy = el.querySelector('.rv-loading');
      if (busy) busy.remove();
      for (const b of ctl.querySelectorAll('button:not(.seg-btn), select')) b.disabled = true;
      counter.textContent = 'as made';
      counter.title = 'Too large to step frame by frame here: it plays as the browser plays it';
      pic.addEventListener('load', layout);
      layout();
    }
    function applyAt(at) {
      // a note on all the frames leaves the clip shown
      setClip(at.clip ? clips.find((c) => c.name === at.clip) || null : null);
      setPlaying(false);
      st.i = (at.frame || 1) - 1;
      draw();
    }
    draw();
    return {
      n: im.n, kind: 'animation', el, ctl, layout,
      get swipe() { return st.zoom === 0; },
      stop() {
        st.alive = false;
        cancelAnimationFrame(st.raf);
      },
      key(k) {
        if (k === ' ') setPlaying(!st.playing);
        else if (k === ',' || k === '.') step(k === ',' ? -1 : 1);
        else return false;
        return true;
      },
      goTo(at) {
        if (!st.src) st.pending = at;
        else applyAt(at);
      },
      state: () => ({ frame: st.i + 1, frames: seq().length, playing: st.playing, clip: st.clip ? st.clip.name : null, loaded: Boolean(st.src || st.native), native: Boolean(st.native) }),
      snap() {
        if (st.native) {
          // the frame the browser shows now (no frame number: it plays as made)
          const c = document.createElement('canvas');
          c.width = cv.width;
          c.height = cv.height;
          c.getContext('2d').drawImage(st.native, 0, 0, c.width, c.height);
          return { url: pngOf(c), w: c.width, h: c.height, context: { animation: { native: true, frames: a.frames } } };
        }
        if (!st.src) return null;
        setPlaying(false);
        draw();
        const list = seq();
        // a small sprite is snapped larger (whole pixels), so marks on it can be precise
        const k = clamp(Math.floor(512 / Math.max(cv.width, cv.height)), 1, 64);
        const c = document.createElement('canvas');
        c.width = cv.width * k;
        c.height = cv.height * k;
        const cg = c.getContext('2d');
        cg.imageSmoothingEnabled = false;
        cg.drawImage(cv, 0, 0, c.width, c.height);
        return { url: pngOf(c), w: c.width, h: c.height, at: { frame: st.i + 1, ...(st.clip ? { clip: st.clip.name } : {}) }, context: { animation: { frame: st.i + 1, frames: list.length, sheetFrame: list[st.i] + 1, fps: st.custom ? st.fps : a.fps, clip: st.clip ? st.clip.name : null, scale: k } } };
      },
    };
  }

  // The model's front: a flat arrow on the floor from under its middle to past its front edge along +Z, the way glTF
  // and three.js face a model (Object3D.lookAt turns +Z to its target), so a model turned the wrong way in its file
  // shows at once. It is in the scene (the model hides what is under it, and a note's picture shows it); its word is
  // drawn over the canvas as the skeleton is. Shown with the floor.
  function frontView(T, scene, obj, camera, el, canvas, extent, colour, shown) {
    const box = new T.Box3().setFromObject(obj);
    if (box.isEmpty()) return null;
    const mid = box.getCenter(new T.Vector3());
    const size = box.getSize(new T.Vector3());
    const reach = size.z / 2 + extent * 0.2;
    const thick = extent * 0.012, head = extent * 0.07;
    const mat = new T.MeshBasicMaterial({ color: colour, toneMapped: false });
    const geos = [];
    const bar = (length, x, z, turn) => {
      const g = new T.BoxGeometry(thick, thick * 0.2, length);
      geos.push(g);
      const m = new T.Mesh(g, mat);
      m.position.set(x, thick * 0.1, z);
      m.rotation.y = turn;
      return m;
    };
    const arrow = new T.Group();
    arrow.position.set(mid.x, 0, mid.z);
    arrow.add(bar(reach, 0, reach / 2, 0));
    // the head: two bars back from the tip, each 35 degrees off the shaft
    for (const side of [-1, 1]) {
      const a = side * (Math.PI - (35 * Math.PI) / 180);
      arrow.add(bar(head, (Math.sin(a) * head) / 2, reach + (Math.cos(a) * head) / 2, a));
    }
    scene.add(arrow);
    const svg = K.sv('svg', { class: 'v3d-front', 'data-front': '' });
    const word = K.sv('text', { 'text-anchor': 'middle', 'dominant-baseline': 'middle' });
    word.textContent = 'Front';
    svg.append(word);
    el.insertBefore(svg, el.querySelector('.v3d-rig'));
    const label = new T.Vector3(mid.x, 0, mid.z + reach + head * 1.3);
    const p = new T.Vector3();
    return {
      arrow,
      draw() {
        const on = shown();
        arrow.visible = on;
        p.copy(label).project(camera);
        const w = canvas.clientWidth, height = canvas.clientHeight;
        const x = (p.x + 1) * w / 2, y = (1 - p.y) * height / 2;
        const inside = on && Math.abs(p.z) <= 1 && x >= 0 && x <= w && y >= 0 && y <= height;
        svg.style.display = inside ? '' : 'none';
        if (!inside) return;
        word.setAttribute('x', x.toFixed(1));
        word.setAttribute('y', y.toFixed(1));
      },
      dispose() {
        for (const g of geos) g.dispose();
        mat.dispose();
      },
    };
  }

  // The markers of a held model (its grip, its muzzle), each a small cross where the hand or the shot goes, seen through
  // the model, with its name beside it. The crosses are in the scene, so a note's picture shows them, and follow the
  // nodes as a clip moves them; the names are drawn over the canvas as the front's word is.
  function markersView(T, scene, gltf, camera, el, canvas, extent, colour, shown) {
    const marks = markerNodes(gltf);
    if (!marks.length) return null;
    const arm = extent * 0.1, thick = extent * 0.006;
    const mat = new T.MeshBasicMaterial({ color: colour, toneMapped: false, depthTest: false, transparent: true });
    const bars = [[arm, thick, thick], [thick, arm, thick], [thick, thick, arm]].map((size) => new T.BoxGeometry(...size));
    const pins = marks.map(({ object, name }) => {
      const cross = new T.Group();
      for (const g of bars) {
        const bar = new T.Mesh(g, mat);
        bar.renderOrder = 1;
        cross.add(bar);
      }
      scene.add(cross);
      const word = h('span', { class: 'v3d-marker', text: name });
      el.append(word);
      return { object, cross, word };
    });
    const p = new T.Vector3();
    return {
      /** The crosses at their nodes, for the frame about to be drawn. */
      place() {
        for (const { object, cross } of pins) {
          cross.visible = shown();
          object.getWorldPosition(cross.position);
        }
      },
      draw() {
        const w = canvas.clientWidth, height = canvas.clientHeight;
        for (const { cross, word } of pins) {
          p.copy(cross.position).project(camera);
          const x = (p.x + 1) * w / 2, y = (1 - p.y) * height / 2;
          const inside = cross.visible && Math.abs(p.z) <= 1 && x >= 0 && x <= w && y >= 0 && y <= height;
          word.style.display = inside ? '' : 'none';
          // up and right of the cross, inside the stage near its right edge and its top
          if (inside) word.style.transform = 'translate(' + Math.min(x + 12, w - word.offsetWidth - 4).toFixed(1) + 'px,' + Math.max(y - 28, 4).toFixed(1) + 'px)';
        }
      },
      dispose() {
        for (const g of bars) g.dispose();
        mat.dispose();
      },
    };
  }

  // The renderer has already updated world matrices for this pose. Project the skin's actual
  // joints over the canvas so a limb behind the mesh remains visible and pickable.
  function skeletonView(T, gltf, camera, el, canvas, pause) {
    const bones = new Set();
    gltf.scene.traverse((node) => {
      if (node.isSkinnedMesh) for (const bone of node.skeleton.bones) bones.add(bone);
    });
    if (!bones.size) return null;
    const svg = K.sv('svg', { class: 'v3d-bones', 'aria-hidden': 'true' });
    const outline = K.sv('path', { class: 'v3d-outline' });
    const edges = K.sv('path', { class: 'v3d-links' });
    const leader = K.sv('path', { class: 'v3d-leader' });
    svg.append(outline, edges, leader);
    const points = new Map();
    const joints = [...bones].map((bone, i) => {
      // The loader may have removed punctuation from the name used in the source file.
      const node = gltf.parser.associations.get(bone)?.nodes;
      const original = gltf.parser.json.nodes[node]?.name;
      const name = typeof original === 'string' && original.trim() ? original : bone.name || 'Joint ' + (i + 1);
      const dot = K.sv('circle', { r: 4 });
      const pos = new T.Vector3();
      points.set(bone, pos);
      svg.append(dot);
      // Some rigs have unweighted transform nodes between two skin joints.
      let parent = bone.parent;
      while (parent && !bones.has(parent)) parent = parent.parent;
      // a note names the joint only by the name its file gives it, and only one a request takes: never a made-up one
      return { bone, parent, pos, dot, name, original, value: String(i) };
    });
    const label = h('span', { class: 'v3d-joint-name', hidden: true });
    const pick = h('select', { class: 'rv-sel v3d-joint', 'aria-label': 'Selected joint', title: 'Choose a joint or tap it on the model' },
      h('option', { value: '', text: joints.length + ' ' + plural(joints.length, 'joint') }),
      joints.map(({ name, value }) => h('option', { value, text: name })));
    // The weights view: the skinned meshes painted by the selected joint's weight, or with no joint selected by their
    // file's faults (weightPaint), in one unlit material; their own materials and vertex colours come back when it is
    // off. The colours go in an attribute of three's own float kind (a box's position: the bundle exports no other).
    const Floats = new T.BoxGeometry(0, 0, 0).attributes.position.constructor;
    const swatch = (rgb) => 'rgb(' + rgb.map((c) => Math.round(c * 255)).join(',') + ')';
    const say = h('p', { class: 'v3d-weights-say', role: 'status', hidden: true });
    // each geometry's numbers, its own colours and the view's, made the first time it shows and kept: a geometry two
    // meshes draw is painted once, keeps its own colours however often the view is turned on, and gets one buffer
    let skins = null;
    // while it shows: the material that paints every skinned mesh, and each mesh's own
    let weighing = null;
    const paint = () => {
      if (!weighing) return;
      const joint = selected();
      const sum = { vertices: 0, moved: 0, unweighted: 0, offSum: 0, unchecked: 0 };
      for (const s of skins) {
        const at = joint ? s.meshes.map((m) => m.skeleton.bones.indexOf(joint.bone)).find((i) => i >= 0) ?? -2 : -1;
        const got = weightPaint(s, at, s.colors.array);
        // the ramp is in display (sRGB) colours; three takes vertex colours as linear
        const a = s.colors.array;
        for (let i = 0; i < a.length; i++) a[i] = a[i] <= 0.04045 ? a[i] / 12.92 : ((a[i] + 0.055) / 1.055) ** 2.4;
        s.colors.needsUpdate = true;
        for (const k of Object.keys(sum)) sum[k] += got[k];
      }
      el.dataset.weights = joint ? joint.name : 'faults';
      if (joint) {
        fill(say, h('b', { text: joint.name }), ' moves ' + sum.moved.toLocaleString() + ' of ' + sum.vertices.toLocaleString() + ' ' + plural(sum.vertices, 'vertex', 'vertices') + ' ',
          h('span', { class: 'v3d-ramp', 'aria-hidden': 'true', style: 'background:linear-gradient(90deg,' + weightKey.ramp.map(swatch).join(',') + ')' }), ' 0 to 1');
      } else {
        // never the all-clear while a mesh went unchecked
        const faults = [{ n: sum.unweighted, words: 'weighted to no joint', rgb: weightKey.unweighted }, { n: sum.offSum, words: 'with weights that do not add up to 1', rgb: weightKey.offSum },
          { n: sum.unchecked, words: 'not checked: the file\'s own weights could not be read', rgb: weightKey.unchecked }].filter((x) => x.n > 0);
        fill(say, faults.length
          ? faults.map(({ n, words, rgb }, i) => [i ? ' · ' : null, h('i', { class: 'v3d-key', style: 'background:' + swatch(rgb) }), n.toLocaleString() + ' ' + plural(n, 'vertex', 'vertices') + ' ' + words])
          : 'Every vertex is weighted, its weights adding up to 1. Select a joint to see what it moves.');
      }
    };
    const setWeights = (on) => {
      if (on && !weighing) {
        skins ??= skinWeights(gltf).map((s) => ({ ...s, own: s.geometry.attributes.color || null, colors: new Floats(new Float32Array((s.joints.length / 4) * 3), 3) }));
        // unlit and not tone-mapped, so each colour is its key's swatch in any light; it still skins. The wireframe
        // toggle holds while the weights show, and back again
        const material = new T.MeshBasicMaterial({ vertexColors: true, toneMapped: false, wireframe: [].concat(skins[0]?.meshes[0].material)[0]?.wireframe === true });
        weighing = { material, own: new Map() };
        for (const s of skins) {
          s.geometry.setAttribute('color', s.colors);
          for (const mesh of s.meshes) {
            weighing.own.set(mesh, mesh.material);
            mesh.material = material;
          }
        }
      } else if (!on && weighing) {
        const wire = weighing.material.wireframe;
        for (const [mesh, own] of weighing.own) {
          mesh.material = own;
          for (const m of [].concat(own)) m.wireframe = wire;
        }
        for (const s of skins) {
          if (s.own) s.geometry.setAttribute('color', s.own);
          else s.geometry.deleteAttribute('color');
        }
        weighing.material.dispose();
        weighing = null;
        delete el.dataset.weights;
      }
      weightsBtn.setAttribute('aria-pressed', String(Boolean(weighing)));
      say.hidden = !weighing;
      paint();
    };
    const weightsBtn = h('button', { type: 'button', class: 'btn btn-sm v3d-weights', 'aria-pressed': 'false',
      title: 'Paint the mesh by the selected joint\'s weight; with no joint selected, show the vertices weighted wrongly', on: { click: () => setWeights(!weighing) } },
      ic('half', 14), h('span', null, 'Weights'));
    const overlay = h('div', { class: 'v3d-rig', hidden: true }, svg, label, pick, weightsBtn, say);
    el.setAttribute('role', 'group');
    el.append(overlay);
    let hovered = null, down = null, active = null;
    const selected = () => pick.value ? joints[Number(pick.value)] : null;
    const toggle = h('button', { type: 'button', class: 'btn btn-sm', 'aria-label': 'Skeleton', 'aria-pressed': 'false',
      title: 'Show joints and bones. Select a joint to inspect it.', on: { click: () => {
        overlay.hidden = !overlay.hidden;
        toggle.setAttribute('aria-pressed', String(!overlay.hidden));
        hovered = down = null;
        pick.value = '';
        if (overlay.hidden) setWeights(false);
      } } }, ic('person', 14), h('span', null, 'Skeleton'));
    const hit = (e) => {
      const box = canvas.getBoundingClientRect();
      let distance = e.pointerType === 'touch' ? 20 : 10;
      let best = null;
      for (const joint of joints) {
        const p = joint.pos;
        if (Math.abs(p.z) > 1) continue;
        const d = Math.hypot(e.clientX - box.left - p.x, e.clientY - box.top - p.y);
        if (d < distance) { distance = d; best = joint; }
      }
      return best;
    };
    canvas.addEventListener('pointermove', (e) => {
      if (!overlay.hidden) hovered = e.buttons || e.pointerType === 'touch' ? null : hit(e);
    });
    canvas.addEventListener('pointerleave', () => { hovered = null; });
    canvas.addEventListener('pointerdown', (e) => {
      down = !overlay.hidden && e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY, joint: hit(e) } : null;
    });
    canvas.addEventListener('pointercancel', () => { down = null; });
    canvas.addEventListener('pointerup', (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) {
        pick.value = down.joint && selected() !== down.joint ? down.joint.value : '';
        if (pick.value) pause();
        paint();
      }
      down = null;
    });
    pick.addEventListener('change', () => {
      if (pick.value) pause();
      paint();
    });
    let labelWidth = 0, lastWidth = 0;
    const draw = () => {
      if (overlay.hidden) return;
      const w = canvas.clientWidth, height = canvas.clientHeight;
      for (const { bone, pos, dot } of joints) {
        pos.setFromMatrixPosition(bone.matrixWorld).project(camera);
        pos.x = (pos.x + 1) * w / 2;
        pos.y = (1 - pos.y) * height / 2;
        dot.style.display = Math.abs(pos.z) <= 1 ? '' : 'none';
        dot.setAttribute('cx', pos.x.toFixed(1));
        dot.setAttribute('cy', pos.y.toFixed(1));
      }
      let path = '';
      for (const { pos, parent } of joints) {
        const to = points.get(parent);
        if (to && Math.abs(pos.z) <= 1 && Math.abs(to.z) <= 1) path += 'M' + pos.x + ' ' + pos.y + 'L' + to.x + ' ' + to.y;
      }
      edges.setAttribute('d', path);
      outline.setAttribute('d', path);
      const focus = hovered || selected();
      const changed = active !== focus;
      if (changed) {
        active?.dot.classList.remove('is-picked');
        active = focus;
        active?.dot.classList.add('is-picked');
        label.textContent = focus?.name || '';
      }
      const p = focus?.pos;
      const wasHidden = label.hidden;
      label.hidden = !(p && Math.abs(p.z) <= 1 && p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= height);
      if (label.hidden) leader.removeAttribute('d');
      else {
        if (changed || wasHidden || w !== lastWidth) labelWidth = label.offsetWidth;
        lastWidth = w;
        const space = Math.min(70, w * 0.13);
        const right = p.x < space + labelWidth || (p.x > w / 2 && p.x + space + labelWidth < w);
        const x = clamp(p.x + (right ? space : -space - labelWidth), 4, w - labelWidth - 4);
        const y = clamp(p.y - 32, 4, height - 32);
        leader.setAttribute('d', 'M' + p.x + ' ' + p.y + 'L' + (right ? x : x + labelWidth) + ' ' + (y + 14));
        label.style.left = x + 'px';
        label.style.top = y + 'px';
      }
    };
    // what a note made now saw (noteSeen): the weights view, the skeleton, or neither, and the joint selected in it
    const seen = () => noteSeen(overlay.hidden ? null : weighing ? 'weights' : 'skeleton', Boolean(selected()), selected()?.original);
    // off: the model's own materials back before it is disposed
    return { toggle, draw, count: joints.length, seen, off: () => setWeights(false) };
  }

  /** Fit the actual silhouette to the opening view. The sphere leaves wide, flat models very small. */
  function openingFit(T, obj, camera, controls) {
    const center = controls.target;
    const eye = camera.position.clone().sub(center).normalize();
    const side = camera.up.clone().cross(eye).normalize();
    const up = eye.clone().cross(side);
    const slope = Math.tan(T.MathUtils.degToRad(camera.fov / 2)) * 0.84;
    const point = new T.Vector3();
    let width = 0;
    let height = 0;
    let nearest = 0;
    const include = () => {
      point.sub(center);
      const depth = point.dot(eye);
      width = Math.max(width, Math.abs(point.dot(side)) / slope);
      height = Math.max(height, Math.abs(point.dot(up)) / slope + depth);
      nearest = Math.max(nearest, depth);
    };
    obj.traverseVisible((mesh) => {
      if (!mesh.isMesh) return;
      const count = mesh.geometry.attributes.position?.count;
      if (!count) return;
      // Animated, instanced and very large meshes use conservative bounds instead of traversing all vertices.
      if (mesh.isSkinnedMesh || mesh.isInstancedMesh || count > 200000) {
        const box = new T.Box3().setFromObject(mesh);
        if (!box.isEmpty()) for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
          point.set(x, y, z);
          include();
        }
      } else for (let i = 0; i < count; i++) {
        mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
        include();
      }
    });
    // Keep only three extents. A narrow view fits the widest cross-section at the nearest depth.
    return (aspect) => Math.max(height, width / aspect + nearest);
  }
  /** A 3D model in the vendored viewer: orbit, zoom, pinch; turntable; light presets; wireframe; its clips. */
  function modelView(im) {
    // lean (modelAt): a viewer for a page that is no review: compact controls, no light
    // presets, no facts line, no hint; turned by the arrow keys too; it stops itself once its page drops it
    const lean = Boolean(im.lean);
    let review = null;
    const el = lean
      ? h('div', { class: 'rv-view-in rv-3d v3d-lean', 'data-noswipe': '', tabindex: '0', role: 'img', 'aria-label': 'The model: drag or use the arrow keys to turn it' }, h('div', { class: 'empty' }, h('span', { class: 'spin', 'aria-label': 'Opening the model' })))
      : h('div', { class: 'rv-view-in rv-3d', 'data-noswipe': '' }, h('div', { class: 'empty' }, h('span', { class: 'spin' }), 'Opening the model…'));
    const ctl = lean ? h('div', { class: 'rv-ctl-in v3d-lean' }) : h('div', { class: 'rv-ctl-in' }, h('span', { class: 'rv-time', text: 'Opening…' }));
    // failed: the viewer or the model could not be opened (state() says so, so a caller waiting for it stops waiting)
    const st = { alive: true, failed: false, renderer: null, scene: null, camera: null, controls: null, obj: null, mixer: null, action: null, clip: null, raf: 0, ro: null, stats: null, envs: [], home: null, wait: 0 };
    const r1 = (v) => Math.round(v * 10) / 10;
    function viewNow() {
      const off = st.camera.position.clone().sub(st.controls.target);
      const dist = off.length() || 1;
      return { yaw: r1((Math.atan2(off.x, off.z) * 180) / Math.PI), pitch: r1((Math.asin(clamp(off.y / dist, -1, 1)) * 180) / Math.PI), dist: Number(dist.toPrecision(4)) };
    }
    // it cannot open: said once in place of the stage, its controls gone, and state() says so (a caller waiting for it
    // stops waiting). A lean view says "Cannot open", the reason in its tip, and tells its page (a "viewfail" event); the
    // notes viewer says the reason and that it can still be noted. Neither prints an address: the reason drops it.
    const fail = (why, note = null) => {
      if (st.failed) return;
      st.failed = true;
      clearTimeout(st.wait);
      if (!st.alive) return;
      const reason = String(why || 'unknown error').replace(/\s*(?:for\s+)?"?https?:\/\/[^\s"]+"?/gi, '').replace(/\.$/, '');
      if (lean) {
        el.dataset.failed = '1';
        fill(el, h('div', { class: 'callout c-warn rv-fail', title: reason }, ic('alert', 16), h('div', { text: 'Cannot open' })));
        el.dispatchEvent(new Event('viewfail'));
      } else fill(el, failNote(note || `The viewer could not open this model (${reason}). You can still note it.`));
      fill(ctl);
    };
    // a model that does not answer in 20 s is said as one that cannot open (one that comes later is put away)
    st.wait = setTimeout(() => fail('no answer in 20 s'), 20000);
    (async () => {
      let T;
      try {
        T = await loadThree();
      } catch (err) {
        fail(err.message, err.message);
        return;
      }
      if (!st.alive || st.failed) return;
      const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = T.SRGBColorSpace;
      renderer.toneMapping = T.ACESFilmicToneMapping;
      const scene = new T.Scene();
      const pm = new T.PMREMGenerator(renderer);
      const studio = pm.fromScene(new T.RoomEnvironment(), 0.04).texture;
      const flatScene = new T.Scene();
      flatScene.background = new T.Color(0.78, 0.78, 0.8);
      const flat = pm.fromScene(flatScene, 0).texture;
      pm.dispose();
      st.envs = [studio, flat];
      // the stage's ground as the theme has it now: read at each change of light, and again when the scheme changes
      const stageBg = () => (host.ground ? host.ground() : cssVar('--stage'));
      // three light presets, all from environment maps: a studio, flat even light (albedo), and low light
      const LIGHTS = { studio: { env: studio, k: 1, bg: stageBg }, flat: { env: flat, k: 1.1, bg: stageBg }, low: { env: studio, k: 0.22, bg: () => GROUND.dark[0] } };
      let light = 'studio';
      let contrast = false;
      const setLight = (id) => {
        light = id;
        const l = LIGHTS[id];
        scene.environment = l.env;
        scene.environmentIntensity = l.k;
        scene.background = new T.Color(l.bg());
        if (contrast) scene.background.set(scene.background.getHSL({}).l > 0.3 ? GROUND.dark[0] : GROUND.light[0]);
        if (lightSeg) for (const b of lightSeg.querySelectorAll('[data-light]')) b.setAttribute('aria-pressed', String(b.getAttribute('data-light') === id));
      };
      const camera = new T.PerspectiveCamera(35, 1, 0.01, 1000);
      // The asset viewer has no floor or rig overlays. Draw only the visible edges, independent of the
      // model's materials and lights. The first pass writes the hull's depth to hide the far side.
      const wireInk = cssVar('--bar-live');
      const wireDark = cssVar('--bar-fill');
      const wireLight = cssVar('--bar-strong');
      const draw = () => {
        st.markers?.place();
        if (!scene.overrideMaterial) return renderer.render(scene, camera);
        const background = scene.background;
        const edges = scene.overrideMaterial;
        const dark = background.getHSL({}).l < 0.3;
        edges.color.set(dark ? wireInk : wireDark);
        st.hull.color.set(dark ? wireDark : wireLight);
        scene.overrideMaterial = st.hull;
        renderer.render(scene, camera);
        scene.overrideMaterial = edges;
        scene.background = null;
        renderer.autoClear = false;
        renderer.render(scene, camera);
        renderer.autoClear = true;
        scene.background = background;
      };
      const controls = new T.OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.autoRotateSpeed = 2.2;
      Object.assign(st, { renderer, scene, camera, controls });
      let gltf;
      try {
        const loader = new T.GLTFLoader();
        loader.setMeshoptDecoder(T.MeshoptDecoder);
        // the Workshop's weights view reads the file's own skin weights
        if (review) keepWeights(loader);
        gltf = await loader.loadAsync(im.src || imageUrl(im.n));
      } catch (err) {
        const draco = /draco/i.test(String(err && err.message));
        fail(draco ? 'Draco compression' : err && err.message, draco ? 'This model uses Draco compression, which the viewer cannot open yet. You can still note it.' : null);
        return;
      }
      if (!st.alive || st.failed) {
        disposeModel(gltf.scene);
        return;
      }
      clearTimeout(st.wait);
      st.obj = gltf.scene;
      scene.add(gltf.scene);
      renderer.domElement.className = 'v3d-canvas';
      // the canvas fills its view at any pixel ratio: a canvas keeps its drawing buffer's size (the view's size times the
      // ratio) as its own unless told otherwise, and on a HiDPI screen it would show the model too large and cut off
      Object.assign(renderer.domElement.style, { display: 'block', width: '100%', height: '100%' });
      const touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
      fill(el, renderer.domElement, lean ? null : h('div', { class: 'v3d-hint' }, touch ? 'Drag to turn · pinch to zoom · two fingers to pan' : 'Drag to turn · scroll to zoom · right-drag to pan'));
      let fit = null;
      // Preserve the user's orbit and relative zoom across resizes. Reset uses the new viewport too.
      const refit = () => {
        if (!fit) return;
        const distance = fit(camera.aspect);
        const previous = st.home.pos.distanceTo(st.home.target);
        if (!Number.isFinite(distance) || distance <= camera.near || previous === distance || previous === 0) return;
        st.home.pos.sub(st.home.target).setLength(distance).add(st.home.target);
        camera.position.sub(controls.target).multiplyScalar(distance / previous).add(controls.target);
        controls.update();
      };
      const size = () => {
        const w = Math.max(1, el.clientWidth);
        const hh = Math.max(1, el.clientHeight);
        renderer.setSize(w, hh, false);
        camera.aspect = w / hh;
        camera.updateProjectionMatrix();
        if (el.clientWidth && el.clientHeight) refit();
        // A note expanding below the preview resizes the WebGL buffer after the last animation
        // frame. Paint it again before the browser presents the cleared canvas.
        if (st.alive && st.stats) {
          draw();
          st.rig?.draw();
          st.front?.draw();
          st.markers?.draw();
        }
      };
      st.ro = new ResizeObserver(size);
      st.ro.observe(el);
      size();
      if (window.matchMedia) {
        st.scheme = window.matchMedia('(prefers-color-scheme: dark)');
        st.onScheme = () => setLight(light);
        st.scheme.addEventListener('change', st.onScheme);
      }
      const dims = frameModel(T, camera, controls, gltf.scene);
      st.home = { pos: camera.position.clone(), target: controls.target.clone() };
      if (lean && !review) {
        fit = openingFit(T, gltf.scene, camera, controls);
        refit();
      }
      st.stats = modelStats(gltf.scene, gltf, dims);
      const extent = Math.max(dims?.y || 0, dims?.x || 0, dims?.z || 0) || 1;
      // with the Workshop's floor, which can hide them, or by themselves where there is none
      st.markers = markersView(T, scene, gltf, camera, el, renderer.domElement, extent, cssVar('--accent-text'), () => !st.grid || st.grid.visible);
      const clips = gltf.animations || [];
      const first = review && clips.slice(0, CLIP_MOST).find((c) => Number.isFinite(c.duration) && c.duration > 0);
      const rate = first ? h('select', { class: 'rv-sel v3d-rate', 'aria-label': 'Playback speed', title: 'Playback speed' },
        [0.25, 0.5, 1, 1.5, 2].map((n) => h('option', { value: String(n), text: n + '×', selected: n === 1 }))) : null;
      const clock = first ? h('span', { class: 'rv-time v3d-clock' }) : null;
      const marks = first ? h('div', { class: 'v3d-marks', 'aria-hidden': 'true' }) : null;
      const tracks = first ? h('span', { class: 'rv-time v3d-tracks', title: 'Animated property tracks in this clip' }) : null;
      const seconds = (t) => (Math.round(t * 1000) / 1000).toFixed(3);
      const showTime = (at) => {
        scrub.value = String(at);
        if (clock) {
          const text = st.clip ? seconds(at) + ' / ' + seconds(st.clip.duration) + ' s' : '—';
          if (clock.textContent !== text) clock.textContent = text;
        }
      };
      if (clips.length) st.mixer = new T.AnimationMixer(gltf.scene);
      let last = performance.now();
      const loop = () => {
        if (!st.alive) return;
        // a lean view its page dropped (shown once, now out of the document) gives its renderer back
        if (lean && el.isConnected) st.seen = true;
        else if (lean && st.seen) {
          stop();
          return;
        }
        st.raf = requestAnimationFrame(loop);
        // a lean view says what it shows on its element, for its page and its checks: drawn, the clip, playing
        if (lean) {
          const clipName = st.clip ? st.clip.name || 'unnamed' : '';
          const playing = String(Boolean(st.action && !st.action.paused));
          if (el.dataset.clip !== clipName) el.dataset.clip = clipName;
          if (el.dataset.playing !== playing) el.dataset.playing = playing;
        }
        const now = performance.now();
        const dt = Math.min(0.1, (now - last) / 1000);
        last = now;
        if (st.mixer && st.action && !st.action.paused) {
          st.mixer.update(rate ? dt * Number(rate.value) : dt);
          if (scrub && st.clip) showTime(st.action.time % (st.clip.duration || 1));
        }
        controls.update();
        draw();
        st.rig?.draw();
        st.front?.draw();
        st.markers?.draw();
        if (lean && !el.dataset.drawn) el.dataset.drawn = '1';
      };
      let wire = false;
      const lightSeg = lean ? null : h('div', { class: 'seg', role: 'group', 'aria-label': 'Light' }, [['studio', 'Studio'], ['flat', 'Flat'], ['low', 'Low light']].map(([id, label]) => h('button', { class: 'seg-btn', type: 'button', 'data-light': id, 'aria-pressed': 'false', title: `Light: ${label}`, on: { click: () => setLight(id) } }, label)));
      setLight('studio');
      let scrub = null;
      let clipPlay = null;
      const buttons = [];
      const syncPlay = () => {
        const playing = st.action && !st.action.paused;
        fill(clipPlay, ic(playing ? 'pause' : 'play', 16));
        if (first) clipPlay.setAttribute('aria-label', playing ? 'Pause animation' : 'Play animation');
        for (const [i, button] of buttons.entries()) {
          const active = clips[i] === st.clip;
          button.setAttribute('aria-pressed', String(active));
          const verb = active && playing ? 'Pause' : 'Play';
          button.setAttribute('aria-label', verb + ' ' + names[i]);
          fill(button.firstElementChild, ic(verb === 'Pause' ? 'pause' : 'play', 13));
        }
      };
      const seek = (at) => {
        if (!st.action) return;
        st.action.paused = true;
        // a note sends this time, so one that is not a number (a clip whose length is not) is 0
        st.action.time = Math.min(st.clip.duration, Math.max(0, at)) || 0;
        st.mixer.update(0);
        showTime(st.action.time);
        syncPlay();
      };
      st.pausePose = () => {
        if (!st.action) return {};
        seek(st.action.time);
        // The loader invents names for unnamed actions. Only send a name the source file actually contains.
        const name = sentName(gltf.parser.json.animations[clips.indexOf(st.clip)]?.name);
        return { modelTimeMs: Math.round(st.action.time * 1000), ...(name ? { modelClip: name } : {}) };
      };
      // GLB clips have continuous time and may have unevenly spaced keys. Step by a fixed interval.
      const back = first ? ctlBtn('step', 'Back 1/30 s', () => seek(st.action.time - 1 / 30), 'tbtn flip') : null;
      const forward = first ? ctlBtn('step', 'Forward 1/30 s', () => seek(st.action.time + 1 / 30)) : null;
      // a clip's name as words, not as its file has it (`Casual_Walk`: "Casual walk"); the name itself in its tooltip
      const clipWords = (n) => {
        const s = String(n || '').split('|').pop().replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_.-]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
        return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
      };
      const names = clips.slice(0, CLIP_MOST).map((c, i) => clipWords(c.name) || `Clip ${i + 1}`);
      const clipSel = clips.length ? h('select', { class: 'rv-sel', 'aria-label': 'Animation clip', title: 'Animation clip' },
        h('option', { value: '', text: 'Rest pose' }), names.map((name, i) => {
          // Different actions can share a suffix such as “Layer 0”. Keep their full names in that case.
          const full = clips[i].name;
          const text = names.indexOf(name) !== names.lastIndexOf(name) ? `${i + 1}. ${full || name}` : name;
          return h('option', { value: String(i), title: full || null, text });
        })) : null;
      const setClip = (c, time = null) => {
        st.clip = c || null;
        st.action = startClip(st.mixer, st.clip, time);
        // a clip of no length is a pose: it has nothing to play, step or scrub
        const plays = Boolean(c && c.duration > 0);
        clipSel.value = c ? String(clips.indexOf(c)) : '';
        scrub.disabled = !plays;
        clipPlay.disabled = !plays;
        scrub.max = String(plays ? c.duration : 1);
        for (const control of [back, forward, rate]) if (control) control.disabled = !plays;
        if (first) {
          tracks.textContent = c ? c.tracks.length + ' ' + plural(c.tracks.length, 'track') : '';
          fill(marks, c ? [0, 1, 2, 3, 4].map((i) => {
            const ms = Math.round(c.duration * 250 * i);
            return h('span', { text: c.duration < 1 ? ms + ' ms' : ms / 1000 + ' s' });
          }) : null);
        }
        showTime(time || 0);
        syncPlay();
      };
      if (clipSel) {
        scrub = h('input', { type: 'range', class: 'rv-range', min: '0', max: '1', step: first ? '0.001' : '0.01', value: '0', 'aria-label': 'Clip time', disabled: true });
        clipPlay = ctlBtn('play', 'Play or pause the clip (Space)', () => {
          if (!st.action) return;
          st.action.paused = !st.action.paused;
          syncPlay();
        });
        clipPlay.disabled = true;
        clipSel.addEventListener('change', () => setClip(clipSel.value === '' ? null : clips[Number(clipSel.value)]));
        scrub.addEventListener('input', () => seek(Number(scrub.value)));
      }
      st.setClip = clipSel ? setClip : null;
      st.applyView = (at) => {
        const y = (at.view.yaw * Math.PI) / 180;
        const p = (at.view.pitch * Math.PI) / 180;
        const d = at.view.dist;
        camera.position.set(controls.target.x + d * Math.cos(p) * Math.sin(y), controls.target.y + d * Math.sin(p), controls.target.z + d * Math.cos(p) * Math.cos(y));
        controls.autoRotate = false;
        controls.update();
        // a nameless clip is anchored as 'unnamed' (snap below)
        if (st.setClip) st.setClip(at.clip ? clips.find((c) => (c.name || 'unnamed') === at.clip) || null : null, at.clip ? at.time || 0 : null);
      };
      st.clips = clips;
      st.clipPlay = () => clipPlay && clipPlay.click();
      const s = st.stats;
      const cameraTools = [
        ctlBtn('refresh', 'Reset view', () => { camera.position.copy(st.home.pos); controls.target.copy(st.home.target); controls.update(); }),
        ctlToggle('rotate', 'Turntable', false, () => (controls.autoRotate = !controls.autoRotate)),
        ctlToggle('box', 'Wireframe', false, () => {
          wire = !wire;
          if (lean && !review) {
            st.hull ??= new T.MeshBasicMaterial({ toneMapped: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
            st.edges ??= new T.MeshBasicMaterial({ wireframe: true, toneMapped: false });
            scene.overrideMaterial = wire ? st.edges : null;
          } else gltf.scene.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material || [])) m.wireframe = wire; });
          return wire;
        }),
      ];
      if (lean) cameraTools[0].append(h('span', { class: 'lbl', text: 'Reset view' }));
      // The Workshop's view of any model, with a clip or none: the camera angles, the floor with the model's front and,
      // on a rigged model, its skeleton and weights above it; with a clip, its actions and the clip's controls too
      if (review) {
        const rig = skeletonView(T, gltf, camera, el, renderer.domElement, () => { if (st.action) seek(st.action.time); });
        st.rig = rig;
        if (first) {
          for (const [i, name] of names.entries()) {
            const clip = clips[i];
            const label = names.indexOf(name) === i ? name : clip.name;
            buttons.push(h('button', { type: 'button', title: clip.name || name, on: { click: () => {
              if (st.clip === clip) clipPlay.click();
              else setClip(clip);
            } } }, h('span'), h('b', { text: label }), h('span', { text: clip.duration.toFixed(2) + ' s' })));
          }
          fill(review.actions, h('div', { class: 'bn-acts-head' }, h('b', { text: 'Actions · ' + buttons.length }),
            h('span', { text: rig ? rig.count + ' ' + plural(rig.count, 'joint') : 'Node animation' })),
            h('div', { class: 'bn-acts-list', role: 'group', 'aria-label': 'Character actions' }, buttons));
          st.showPose = (name, ms) => {
            const i = gltf.parser.json.animations.findIndex((a) => a.name === name);
            if (i >= 0 && clips[i]) setClip(clips[i], Math.min(ms / 1000, clips[i].duration));
          };
        }
        // The horizontal grid is fixed at model-space y=0 so sliding and floating feet stay visible.
        const grid = new T.GridHelper(extent * 3, 24, cssVar('--accent-text'), cssVar('--muted'));
        grid.material.transparent = true;
        grid.material.opacity = 0.24;
        grid.material.depthWrite = false;
        scene.add(grid);
        st.grid = grid;
        st.front = frontView(T, scene, gltf.scene, camera, el, renderer.domElement, extent, cssVar('--accent-text'), () => grid.visible);
        const floor = h('button', { class: 'btn btn-sm', type: 'button', 'aria-label': 'Floor', 'aria-pressed': 'true', title: 'Show the ground plane at Y = 0' + (st.markers ? ', the model\'s front (+Z) and its markers' : ' and the model\'s front (+Z)'), on: { click: () => {
          grid.visible = !grid.visible;
          floor.setAttribute('aria-pressed', String(grid.visible));
        } } }, ic('grid', 14), h('span', null, 'Floor'));
        const angles = h('select', { 'aria-label': 'Camera angle', title: 'Inspect the silhouette from a fixed angle', class: 'rv-sel' },
          ['Orbit', 'Front', 'Side', 'Back'].map((name) => h('option', { value: name, text: name })));
        const resetTurn = () => {
          if (controls.autoRotate) cameraTools[1].click();
          angles.value = 'Orbit';
        };
        // A joint tap also starts an OrbitControls gesture. Keep the angle until the camera moves.
        controls.addEventListener('start', () => { if (controls.autoRotate) resetTurn(); });
        controls.addEventListener('change', () => { if (angles.value !== 'Orbit') angles.value = 'Orbit'; });
        cameraTools[0].addEventListener('click', resetTurn);
        cameraTools[1].addEventListener('click', () => { angles.value = 'Orbit'; });
        angles.addEventListener('change', () => {
          const angle = angles.value;
          if (controls.autoRotate) cameraTools[1].click();
          if (angle === 'Orbit') return cameraTools[0].click();
          const dir = angle === 'Side' ? new T.Vector3(1, 0, 0) : new T.Vector3(0, 0, angle === 'Front' ? 1 : -1);
          const dist = controls.getDistance();
          controls.target.copy(st.home.target);
          camera.position.copy(controls.target).addScaledVector(dir, dist);
          controls.update();
          angles.value = angle;
        });
        fill(review.tools, angles, floor, rig?.toggle, first && review.note ? h('button', { class: 'btn btn-sm', type: 'button', 'data-fk': 'bench-pose-note', 'aria-label': 'Note on pose', title: 'Mark this pose for your agent (F2)', on: { click: review.note } }, ic('pen', 14), h('span', null, 'Note on pose')) : null);
        // the tools above the model, the controls in a bar below it; a model with no clip that plays (none, or each 0 s
        // long: a pose its list still offers) gets a small bar of its camera's controls
        ctl.classList.add('v3d-review');
        ctl.classList.toggle('v3d-still', !first);
        el.classList.add('v3d-character');
        fill(ctl, first ? [h('label', { class: 'v3d-action' }, h('span', { text: 'Action' }), clipSel), h('div', { class: 'v3d-steps' }, back, clipPlay, forward), clock, tracks, rate] : clipSel,
          h('div', { class: 'v3d-camera' }, cameraTools), first ? h('div', { class: 'v3d-timeline' }, scrub, marks) : null);
        if (first) {
          setClip(first, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : null);
          if (st.pose) st.showPose(st.pose.name, st.pose.ms);
        }
      } else fill(ctl, cameraTools, ctlToggle('circle', 'Contrast ground', false, () => {
        contrast = !contrast;
        setLight(light);
        return contrast;
      }), lightSeg ? [ctlSep(), lightSeg] : null,
        clipSel ? [ctlSep(), clipSel, clipPlay, scrub] : null,
        lean ? null : h('span', { class: 'grow' }),
        lean ? null : h('span', { class: 'rv-time rv-facts', title: `${s.meshes} ${plural(s.meshes, 'mesh', 'meshes')} · ${s.materials} ${plural(s.materials, 'material')} · ${s.textures} ${plural(s.textures, 'texture')}`, text: `${s.triangles.toLocaleString()} triangles${s.size ? ` · ${s.size.map((v) => +v.toFixed(2)).join(' × ')}` : ''}` }));
      if (lean) {
        // the arrow keys turn it a step about its middle (left and right) and tilt it (up and down); Space plays or pauses its clip
        el.addEventListener('keydown', (ev) => {
          if (ev.target !== el) return;
          const turn = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
          if (ev.key === ' ' && st.action) st.clipPlay();
          else if (first && st.action && (ev.key === ',' || ev.key === '.')) seek(st.action.time + (ev.key === ',' ? -1 : 1) / 30);
          else if (!turn) return;
          else {
            controls.dispatchEvent({ type: 'start' });
            const off = camera.position.clone().sub(controls.target);
            if (turn[0]) off.applyAxisAngle(new T.Vector3(0, 1, 0), (turn[0] * Math.PI) / 12);
            else {
              const side = new T.Vector3(0, 1, 0).cross(off).normalize();
              const tilted = off.clone().applyAxisAngle(side, (turn[1] * Math.PI) / 18);
              if (Math.abs(tilted.clone().normalize().y) < 0.97) off.copy(tilted);
            }
            camera.position.copy(controls.target).add(off);
            controls.update();
          }
          ev.preventDefault();
        });
      }
      loop();
      // a note's view asked for while the model opened
      if (st.pending) {
        st.applyView(st.pending);
        st.pending = null;
      }
    })().catch((err) => {
      // anything else that stops it opening (no WebGL here: the renderer cannot be made) is said in its place, as a
      // model that does not load is, and state() says it failed, so a caller waiting for it stops waiting
      fail(err && err.message);
    });
    function stop() {
      st.alive = false;
      clearTimeout(st.wait);
      cancelAnimationFrame(st.raf);
      if (st.ro) st.ro.disconnect();
      if (st.scheme) st.scheme.removeEventListener('change', st.onScheme);
      if (st.controls) st.controls.dispose();
      st.rig?.off();
      if (st.obj) disposeModel(st.obj);
      if (st.grid) st.grid.dispose();
      st.hull?.dispose();
      st.edges?.dispose();
      st.front?.dispose();
      st.markers?.dispose();
      for (const e of st.envs) e.dispose();
      if (st.renderer) {
        st.renderer.dispose();
        st.renderer.forceContextLoss();
      }
    }
    function renderFrame() {
      st.renderer.render(st.scene, st.camera);
      const canvas = st.renderer.domElement;
      return { url: pngOf(canvas), w: canvas.width, h: canvas.height };
    }
    return {
      n: im.n, kind: 'model', el, ctl, swipe: false, stop,
      enableClipReview(tools, note, actions) { if (lean) review = { tools, note, actions }; },
      showPose(name, ms) {
        if (!st.showPose) st.pose = { name, ms };
        else st.showPose(name, ms);
      },
      freezePose() {
        if (!st.alive || st.failed || !st.pausePose || st.renderer.getContext().isContextLost()) return null;
        const pose = st.pausePose();
        // Keep the displayed camera angle. A controls update here would advance the turntable.
        const { url, w, h } = renderFrame();
        return url?.startsWith('data:image/png;') ? { url, w, h, ...pose, ...st.rig?.seen() } : null;
      },
      key(k) {
        if (k !== ' ' || !st.action) return false;
        st.clipPlay();
        return true;
      },
      goTo(at) {
        if (!at.view) return;
        if (!st.stats) {
          st.pending = at;
          return;
        }
        st.applyView(at);
      },
      state: () => (st.stats ? { view: viewNow(), loaded: true, triangles: st.stats.triangles, clip: st.clip ? st.clip.name : null, playing: Boolean(st.action && !st.action.paused), stopped: !st.alive } : { loaded: false, failed: st.failed, stopped: !st.alive }),
      snap() {
        if (!st.renderer || !st.obj) return null;
        st.controls.update();
        const frame = renderFrame();
        const r3 = (v) => Math.round(v * 1000) / 1000;
        const model = { camera: { position: st.camera.position.toArray().map(r3), target: st.controls.target.toArray().map(r3), fov: st.camera.fov }, ...st.stats };
        return { ...frame, at: { view: viewNow(), ...(st.clip ? { clip: st.clip.name || 'unnamed', time: Math.round(st.action.time * 1000) / 1000 } : {}) }, context: { model } };
      },
    };
  }

  /** A sound: its waveform with a playhead; click to move it, drag to select a range; play, loop, peak level. `lean` (soundAt): no words of the range. */
  function audioView(im) {
    const url = im.src || imageUrl(im.n);
    const wave = h('canvas', { class: 'rv-wave', 'data-noswipe': '', role: 'img', 'aria-label': 'Waveform: click to move the playhead, drag to select a range' });
    const el = h('div', { class: 'rv-view-in rv-audio' }, h('div', { class: 'rv-wavebox' }, wave, h('div', { class: 'empty rv-loading' }, h('span', { class: 'spin' }), 'Reading the sound…')));
    const audio = new Audio();
    audio.preload = 'auto';
    audio.src = url;
    const st = { alive: true, cols: null, dur: im.duration || 0, peak: null, sel: null, drag: null, loop: false, raf: 0 };
    const timeOut = h('span', { class: 'rv-time' });
    const selOut = h('span', { class: 'rv-sel-out' });
    const playBtn = ctlBtn('play', 'Play (Space)', () => toggle());
    const loopBtn = ctlToggle('refresh', 'Loop', false, () => {
      st.loop = !st.loop;
      audio.loop = st.loop && !st.sel;
      return st.loop;
    });
    const clearBtn = ctlBtn('x', 'Clear the range', () => setSel(null), 'tbtn');
    const peakOut = h('span', { class: 'rv-time', title: 'The loudest sample, in dB below full scale' });
    const ctl = h('div', { class: 'rv-ctl-in' }, playBtn, loopBtn, ctlSep(), timeOut, h('span', { class: 'grow' }), im.lean ? null : [selOut, clearBtn, ctlSep()], peakOut);
    const dur = () => st.dur || audio.duration || 0;
    // the kit's waveform keeps a ruler of this height under the sound, and draws a note's picture at this scale
    const RULER = 26;
    const SNAP_SCALE = 1.7;
    /** The waveform, the played part, the range, the playhead and a time ruler, on any canvas (the stage or a snapshot). */
    function paint(c, W, H, { snapshot = false } = {}) {
      const d = dur();
      K.paintWave(c, W, H, { cols: st.cols, duration: d, at: d ? (audio.currentTime || 0) / d : 0, sel: st.sel, snapshot });
      if (d) ruler(c, W, H, d, snapshot);
    }
    /** Ruler steps in seconds: a tick every 1, 2, 5, 10… ms up to every 10 min. */
    const STEPS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    /**
     * The ruler under the waveform, drawn again in the sound's own times (the view's time and range say them so): a
     * 70 ms sound ticks every 10 ms ("0 … 70 ms"), never "0:00.0" alone. At most 8 ticks, and no closer than 64 px.
     */
    function ruler(c, W, H, d, snapshot) {
      const g = c.getContext('2d');
      const dpr = snapshot ? SNAP_SCALE : Math.min(window.devicePixelRatio || 1, 2);
      const band = RULER * dpr;
      const top = H - band;
      // the colours of the wave above it (paintWave): where the canvas sits, a snapshot's the page's
      const css = getComputedStyle(c.isConnected ? c : document.body);
      const v = (name) => css.getPropertyValue(name).trim() || getComputedStyle(document.body).getPropertyValue(name).trim();
      g.setTransform(1, 0, 0, 1, 0, 0);
      if (snapshot) {
        g.fillStyle = v('--surface-1');
        g.fillRect(0, top, W, band);
      } else g.clearRect(0, top, W, band);
      const most = Math.max(1, Math.min(8, Math.floor(W / dpr / 64)));
      const step = STEPS.find((s) => d / s <= most) || 600;
      const T = soundTimes(d);
      g.fillStyle = v('--muted');
      g.font = `${11 * dpr}px ui-sans-serif, system-ui, sans-serif`;
      g.textBaseline = 'middle';
      const n = Math.floor(d / step + 1e-6);
      for (let i = 0; i <= n; i++) {
        const t = i * step;
        const x = (t / d) * W;
        g.fillRect(x, top, Math.max(1, dpr), 5 * dpr);
        g.textAlign = i === 0 ? 'left' : x > W - 30 * dpr ? 'right' : 'center';
        // the unit once, on the last tick: "0  10  20 … 70 ms"
        g.fillText(T.at(t) + (i === n ? T.unit : ''), clamp(x, 2 * dpr, W - 2 * dpr), top + band / 2 + 2 * dpr);
      }
    }
    function draw() {
      const W = Math.max(1, Math.round(wave.clientWidth * Math.min(window.devicePixelRatio || 1, 2)));
      const H = Math.max(1, Math.round(wave.clientHeight * Math.min(window.devicePixelRatio || 1, 2)));
      if (wave.width !== W || wave.height !== H) {
        wave.width = W;
        wave.height = H;
      }
      paint(wave, W, H);
      const d = dur();
      // in the sound's own times, as its ruler: "12 / 70 ms", "Range 10–14 ms", "0.20 / 1.00 s", never "0:00.1–0:00.2"
      const T = soundTimes(d);
      timeOut.textContent = `${T.at(audio.currentTime || 0)} / ${d ? T.text(d) : '…'}`;
      selOut.textContent = st.sel ? `Range ${T.span(st.sel[0], st.sel[1])}` : 'Drag on the waveform to select a range';
      selOut.classList.toggle('idle', !st.sel);
      clearBtn.hidden = !st.sel;
    }
    function tick() {
      if (!st.alive) return;
      if (st.sel && audio.currentTime >= st.sel[1]) {
        if (st.loop) audio.currentTime = st.sel[0];
        else {
          audio.pause();
          audio.currentTime = st.sel[1];
        }
      }
      draw();
      if (!audio.paused) st.raf = requestAnimationFrame(tick);
    }
    function toggle() {
      if (!audio.paused) return audio.pause();
      if (st.sel && (audio.currentTime < st.sel[0] || audio.currentTime >= st.sel[1] - 0.01)) audio.currentTime = st.sel[0];
      audio.play().catch(() => {});
    }
    function setSel(sel) {
      // a range is kept once it can be seen: 4 px of the waveform (a drag's least), or 1% of the sound; a sound effect
      // of 0.06 s is mostly ranges under 20 ms
      const d = dur();
      const span = sel ? sel[1] - sel[0] : 0;
      const px = d > 0 ? (span / d) * wave.clientWidth : 0;
      st.sel = span > 0 && (span >= 0.02 || px >= 3.5 || (d > 0 && span >= d * 0.01)) ? sel : null;
      audio.loop = st.loop && !st.sel;
      draw();
    }
    function applyAt(at) {
      setSel(at.t1 > at.t0 ? [at.t0, at.t1] : null);
      audio.currentTime = at.t0;
      draw();
    }
    /** A note's range asked for before the sound was read: shown once it is. */
    function applyPending() {
      if (!st.pending || !st.alive) return;
      const at = st.pending;
      st.pending = null;
      applyAt(at);
    }
    audio.addEventListener('play', () => { el.dispatchEvent(new CustomEvent('viewplay', { bubbles: true })); fill(playBtn, ic('pause', 16)); playBtn.title = 'Pause (Space)'; playBtn.setAttribute('aria-label', 'Pause (Space)'); cancelAnimationFrame(st.raf); tick(); });
    audio.addEventListener('pause', () => { fill(playBtn, ic('play', 16)); playBtn.title = 'Play (Space)'; playBtn.setAttribute('aria-label', 'Play (Space)'); cancelAnimationFrame(st.raf); draw(); });
    audio.addEventListener('loadedmetadata', () => { if (!st.dur && Number.isFinite(audio.duration)) st.dur = audio.duration; draw(); applyPending(); });
    const timeAt = (ev) => {
      const r = wave.getBoundingClientRect();
      return clamp((ev.clientX - r.left) / r.width, 0, 1) * dur();
    };
    wave.addEventListener('pointerdown', (ev) => {
      if (!dur()) return;
      ev.preventDefault();
      wave.setPointerCapture(ev.pointerId);
      st.drag = { id: ev.pointerId, x: ev.clientX, t: timeAt(ev) };
    });
    wave.addEventListener('pointermove', (ev) => {
      if (!st.drag || ev.pointerId !== st.drag.id || Math.abs(ev.clientX - st.drag.x) < 4) return;
      const t = timeAt(ev);
      st.sel = [Math.min(st.drag.t, t), Math.max(st.drag.t, t)];
      draw();
    });
    wave.addEventListener('pointerup', (ev) => {
      const d = st.drag;
      st.drag = null;
      if (!d || ev.pointerId !== d.id) return;
      if (Math.abs(ev.clientX - d.x) < 4) {
        // a click: the playhead goes there (and the range stays when the click is inside it)
        if (st.sel && (d.t < st.sel[0] || d.t > st.sel[1])) st.sel = null;
        audio.currentTime = d.t;
        draw();
      } else setSel(st.sel);
    });
    wave.addEventListener('pointercancel', () => { st.drag = null; });
    const ro = new ResizeObserver(() => draw());
    ro.observe(wave);
    fetchBuf(url).then((buf) => {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ac = new AC();
      return ac.decodeAudioData(buf).finally(() => ac.close().catch(() => {}));
    }).then((ab) => {
      if (!st.alive) return;
      // drawn to the loudest sample: a quiet sound still shows its shape
      const { cols, peak, duration } = K.waveCols(ab);
      st.cols = cols;
      st.dur = duration;
      st.peak = peak;
      waves[im.n] = cols;
      paintWaveThumb(im);
      peakOut.textContent = peak > 0 ? `Peak ${(20 * Math.log10(peak)).toFixed(1)} dB` : 'Silent';
      const busy = el.querySelector('.rv-loading');
      if (busy) busy.remove();
      draw();
      applyPending();
    }).catch(() => {
      if (!st.alive) return;
      const busy = el.querySelector('.rv-loading');
      if (busy) fill(busy, 'The waveform could not be drawn (this browser cannot decode the file); it may still play.');
      draw();
    });
    requestAnimationFrame(draw);
    return {
      n: im.n, kind: 'audio', el, ctl, layout: draw,
      stop() {
        st.alive = false;
        cancelAnimationFrame(st.raf);
        ro.disconnect();
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      },
      pause: () => audio.pause(),
      key(k) {
        if (k !== ' ') return false;
        toggle();
        return true;
      },
      goTo(at) {
        if (typeof at.t0 !== 'number') return;
        if (!st.cols && audio.readyState < 1) {
          st.pending = at;
          return;
        }
        applyAt(at);
      },
      select(t0, t1) {
        setSel([t0, t1]);
      },
      state: () => ({ loaded: Boolean(st.cols), duration: dur(), sel: st.sel, time: audio.currentTime || 0, peak: st.peak }),
      snap() {
        if (!dur()) return null;
        const c = document.createElement('canvas');
        c.width = 1600;
        c.height = 400;
        paint(c, 1600, 400, { snapshot: true });
        const d = dur();
        const r3 = (x) => Math.round(x * 1000) / 1000;
        const sel = st.sel ? [r3(st.sel[0]), r3(st.sel[1])] : null;
        const t = r3(audio.currentTime || 0);
        // the range as a box on the waveform: the note's first point says what to change in it
        const box = sel ? [clamp(sel[0] / d, 0, 1), 0.02, clamp(sel[1] / d, 0, 1), (400 - RULER * SNAP_SCALE) / 400 - 0.02] : null;
        return { url: pngOf(c), w: 1600, h: 400, at: sel ? { t0: sel[0], t1: sel[1] } : { t0: t, t1: t }, items: box ? [{ tags: [], text: '', mark: { kind: 'change', shape: 'box', box } }] : null, context: { audio: { duration: r3(d), peak: st.peak, range: sel, time: t } } };
      },
    };
  }

  /** A video (a cutscene, VFX or UI motion): play, pause, step a frame (1/30 s), loop, scrub. */
  function videoView(im) {
    const vid = h('video', { class: 'rv-video', playsinline: '', preload: 'auto' });
    vid.src = imageUrl(im.n);
    const el = h('div', { class: 'rv-view-in rv-vid' }, vid);
    const timeOut = h('span', { class: 'rv-time' });
    const scrub = h('input', { type: 'range', class: 'rv-range wide', min: '0', max: '1', step: '0.001', value: '0', 'aria-label': 'Time' });
    const playBtn = ctlBtn('play', 'Play (Space)', () => (vid.paused ? vid.play().catch(() => {}) : vid.pause()));
    let raf = 0;
    const show = () => {
      const d = Number.isFinite(vid.duration) ? vid.duration : 0;
      timeOut.textContent = `${clock(vid.currentTime || 0, 2)} / ${d ? clock(d, 2) : '…'}`;
      scrub.max = String(d || 1);
      if (document.activeElement !== scrub) scrub.value = String(vid.currentTime || 0);
    };
    const tick = () => {
      show();
      if (!vid.paused) raf = requestAnimationFrame(tick);
    };
    const step = (d) => {
      vid.pause();
      vid.currentTime = clamp((vid.currentTime || 0) + d / 30, 0, Number.isFinite(vid.duration) ? vid.duration : 0);
    };
    vid.addEventListener('play', () => { fill(playBtn, ic('pause', 16)); playBtn.title = 'Pause (Space)'; playBtn.setAttribute('aria-label', 'Pause (Space)'); tick(); });
    vid.addEventListener('pause', () => { fill(playBtn, ic('play', 16)); playBtn.title = 'Play (Space)'; playBtn.setAttribute('aria-label', 'Play (Space)'); cancelAnimationFrame(raf); show(); });
    vid.addEventListener('seeked', show);
    vid.addEventListener('loadedmetadata', show);
    vid.addEventListener('error', () => fill(el, failNote('This video could not be played in this browser (WebM and MP4 with H.264 play almost everywhere). You can still note it.')));
    scrub.addEventListener('input', () => { vid.pause(); vid.currentTime = Number(scrub.value); });
    const ctl = h('div', { class: 'rv-ctl-in' }, ctlBtn('step', 'Back one frame (,)', () => step(-1), 'tbtn flip'), playBtn, ctlBtn('step', 'Forward one frame (.)', () => step(1)), ctlToggle('refresh', 'Loop', false, () => (vid.loop = !vid.loop)), ctlSep(), scrub, timeOut);
    show();
    return {
      n: im.n, kind: 'video', el, ctl,
      stop() {
        cancelAnimationFrame(raf);
        vid.pause();
        vid.removeAttribute('src');
        vid.load();
      },
      key(k) {
        if (k === ' ') vid.paused ? vid.play().catch(() => {}) : vid.pause();
        else if (k === ',' || k === '.') step(k === ',' ? -1 : 1);
        else return false;
        return true;
      },
      goTo(at) {
        if (typeof at.time !== 'number') return;
        vid.pause();
        if (vid.readyState >= 1) vid.currentTime = at.time;
        else vid.addEventListener('loadedmetadata', () => { vid.currentTime = at.time; }, { once: true });
      },
      state: () => ({ loaded: vid.readyState >= 2, failed: Boolean(vid.error), time: vid.currentTime, duration: vid.duration, paused: vid.paused }),
      snap() {
        if (vid.readyState < 2 || !vid.videoWidth) return null;
        vid.pause();
        const big = Math.max(vid.videoWidth, vid.videoHeight);
        const s = big > 2048 ? 2048 / big : 1;
        const c = document.createElement('canvas');
        c.width = Math.round(vid.videoWidth * s);
        c.height = Math.round(vid.videoHeight * s);
        c.getContext('2d').drawImage(vid, 0, 0, c.width, c.height);
        const t = Math.round(vid.currentTime * 1000) / 1000;
        return { url: pngOf(c), w: c.width, h: c.height, at: { time: t }, context: { video: { time: t, duration: Number.isFinite(vid.duration) ? Math.round(vid.duration * 1000) / 1000 : null, size: [vid.videoWidth, vid.videoHeight] } } };
      },
    };
  }

  /** What a font is shown with: its letters, sizes 12-72 px, and lines a game would set in it, light and dark. */
  const FONT_SAMPLE = {
    rows: [['Upper case', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'], ['Lower case', 'abcdefghijklmnopqrstuvwxyz'], ['Digits', '0123456789  ½ ¼ ¾ × ÷ ±'], ['Punctuation', '! ? . , : ; … \' " ‘ ’ “ ” ( ) [ ] { } - – — + = * / \\ & % $ € £ # @ _ ~ < > | © ® ™ ★ ♥ ♪ → ←']],
    sizes: [12, 16, 24, 36, 48, 72],
    pangram: 'The quick brown fox jumps over the lazy dog',
    game: /** @type {Array<[string, string, number]>} */ ([['Title', 'PRESS START', 44], ['Menu', 'Continue  ·  New game  ·  Options', 22], ['HUD', 'SCORE 012,450   HI 98,200   ×3   02:47.30   HP 87/120', 20], ['Dialogue', '“You came back,” she said. “I kept the lantern lit.”', 20]]),
  };
  function fontView(im) {
    const sheet = h('div', { class: 'rv-font' }, h('div', { class: 'empty' }, h('span', { class: 'spin' }), 'Loading the font…'));
    const el = h('div', { class: 'rv-view-in rv-doc-wrap' }, sheet);
    const st = { family: null, alive: true, failed: false };
    loadFont(im).then((fam) => {
      if (!st.alive) return;
      st.family = fam;
      const ff = `"${fam}", ui-sans-serif, system-ui, sans-serif`;
      const sample = (cls, text, px) => h('div', { class: cls, style: `font-family:${ff};font-size:${px}px`, text });
      fill(sheet,
        h('div', { class: 'rf-head' }, sample('rf-big', 'Aa Gg Rr', 64), h('div', { class: 'rf-name' }, h('b', { text: imageName(im) }), h('span', { text: `${KIND_WORD.font} ${im.n}${im.bytes ? ` · ${sizeText(im.bytes)}` : ''}` }))),
        FONT_SAMPLE.rows.map(([label, text]) => h('section', { class: 'rf-row' }, h('span', { class: 'eyebrow', text: label }), sample('rf-chars', text, 30))),
        h('section', { class: 'rf-row' }, h('span', { class: 'eyebrow', text: 'Sizes' }), FONT_SAMPLE.sizes.map((px) => h('div', { class: 'rf-size' }, h('span', { class: 'rf-px', text: `${px}` }), sample('rf-line', FONT_SAMPLE.pangram, px)))),
        h('section', { class: 'rf-row' }, h('span', { class: 'eyebrow', text: 'In a game, light and dark' }),
          h('div', { class: 'rf-panels' }, ['light', 'dark'].map((tone) => h('div', { class: `rf-panel ${tone}` }, FONT_SAMPLE.game.map(([label, text, px]) => h('div', { class: 'rf-game' }, h('span', { class: 'rf-label', text: label }), sample('rf-line', text, px))))))));
    }).catch((err) => {
      st.failed = true;
      if (st.alive) fill(sheet, failNote(`This font could not be loaded (${err && err.message ? err.message : 'the browser refused it'}). You can still note it.`));
    });
    return {
      n: im.n, kind: 'font', el, ctl: null,
      stop() { st.alive = false; },
      state: () => ({ loaded: Boolean(st.family), failed: st.failed, family: st.family }),
      async snap() {
        if (!st.family) return null;
        const W = 1400;
        const ff = `"${st.family}", sans-serif`;
        // the face of the sheet's own labels (the sizes, "On light", "On dark"), not the font under review
        const LABEL_FACE = ['600', '13px', 'ui-sans-serif, system-ui, sans-serif'].join(' ');
        const c = document.createElement('canvas');
        const lay = [];
        let y = 40;
        const css = getComputedStyle(document.body);
        const txt = css.getPropertyValue('--text').trim();
        const mut = css.getPropertyValue('--muted').trim();
        const put = (text, px, opts = {}) => {
          lay.push({ text, px, y: y + px, x: opts.x || 48, font: opts.label ? LABEL_FACE : `${px}px ${ff}`, color: opts.color || (opts.label ? mut : txt), fill: opts.fill || null });
          y += px + (opts.gap ?? 14);
        };
        put(imageName(im), 13, { label: true, gap: 10 });
        put('Aa Gg Rr Qq 0123', 64, { gap: 24 });
        for (const [label, text] of FONT_SAMPLE.rows) {
          put(label.toUpperCase(), 13, { label: true, gap: 6 });
          put(text, 30, { gap: 20 });
        }
        put('SIZES', 13, { label: true, gap: 8 });
        for (const px of FONT_SAMPLE.sizes) put(`${px}  ${FONT_SAMPLE.pangram}`, px, { gap: 10 });
        y += 14;
        const panelTop = y;
        const half = (W - 48 * 2 - 24) / 2;
        let py = 0;
        for (const [, text, px] of FONT_SAMPLE.game) py += px + 22;
        const panelH = py + 40;
        lay.push({ rect: [48, panelTop, half, panelH], color: GROUND.light[0] }, { rect: [48 + half + 24, panelTop, half, panelH], color: GROUND.dark[0] });
        [GROUND.light[1], GROUND.dark[1]].forEach((color, i) => {
          let yy = panelTop + 26;
          for (const [, text, px] of FONT_SAMPLE.game) {
            lay.push({ text, px, y: yy + px, x: 48 + 20 + i * (half + 24), font: `${px}px ${ff}`, color, max: half - 40 });
            yy += px + 22;
          }
        });
        y = panelTop + panelH + 40;
        c.width = W;
        c.height = Math.ceil(y);
        const g = c.getContext('2d');
        g.fillStyle = css.getPropertyValue('--surface').trim();
        g.fillRect(0, 0, W, c.height);
        g.textBaseline = 'alphabetic';
        for (const o of lay) {
          if (o.rect) {
            g.fillStyle = o.color;
            g.fillRect(.../** @type {[number, number, number, number]} */ (o.rect));
            continue;
          }
          g.font = o.font;
          g.fillStyle = o.color;
          g.fillText(o.text, o.x, o.y - Math.round(o.px * 0.22), o.max || W - o.x - 40);
        }
        return { url: pngOf(c), w: c.width, h: c.height, context: { font: { family: imageName(im) } } };
      },
    };
  }

  /** A text (dialogue, lore, item text, store copy): readable, with line numbers; select lines to anchor a note. */
  function textView(im) {
    const MAX_SHOWN = 5000;
    const list = h('div', { class: 'rv-lines' });
    const doc = h('div', { class: 'rv-doc' }, list);
    const el = h('div', { class: 'rv-view-in rv-doc-wrap rv-text' }, doc);
    const info = h('span', { class: 'rv-time' });
    const selOut = h('span', { class: 'rv-sel-out' });
    const clearBtn = ctlBtn('x', 'Clear the selection', () => setSel(null));
    const ctl = h('div', { class: 'rv-ctl-in' }, info, h('span', { class: 'grow' }), selOut, clearBtn);
    const st = { lines: null, sel: null, anchor: null, drag: null, alive: true };
    const kindOfLine = (l) => (/^#{1,6}\s/.test(l) ? ' h' : /^\s*([-*+]|\d+[.)])\s/.test(l) ? ' li' : /^>\s?/.test(l) ? ' q' : /^[A-Z][A-Z0-9 .'-]{1,30}:/.test(l) ? ' sp' : '');
    function show() {
      selOut.textContent = st.sel ? (st.sel[0] === st.sel[1] ? `Line ${st.sel[0]} selected` : `Lines ${st.sel[0]}–${st.sel[1]} selected`) : 'Click a line (Shift or drag for more) to note on it';
      selOut.classList.toggle('idle', !st.sel);
      clearBtn.hidden = !st.sel;
      for (const row of list.children) {
        const l = Number(row.getAttribute('data-l'));
        row.classList.toggle('sel', Boolean(st.sel) && l >= st.sel[0] && l <= st.sel[1]);
      }
    }
    function setSel(sel) {
      st.sel = sel ? [Math.min(sel[0], sel[1]), Math.max(sel[0], sel[1])] : null;
      if (!sel) st.anchor = null;
      show();
    }
    /** Select lines and scroll them into view (a third down the stage), on the stage only. */
    function showLines(lines) {
      st.anchor = lines[0];
      setSel(lines);
      requestAnimationFrame(() => {
        const row = list.querySelector(`.tl[data-l="${lines[0]}"]`);
        if (row) el.scrollTop = Math.max(0, row.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - el.clientHeight / 3);
      });
    }
    const lineAt = (t) => {
      const row = t && t.closest ? t.closest('.tl') : null;
      return row ? Number(row.getAttribute('data-l')) : 0;
    };
    list.addEventListener('pointerdown', (ev) => {
      const l = lineAt(ev.target);
      if (!l) return;
      if (ev.pointerType === 'mouse') {
        ev.preventDefault();
        if (ev.shiftKey && st.anchor) setSel([st.anchor, l]);
        else {
          st.anchor = l;
          setSel([l, l]);
        }
        st.drag = { id: ev.pointerId };
      } else st.drag = { id: ev.pointerId, l, x: ev.clientX, y: ev.clientY, touch: true };
    });
    list.addEventListener('pointermove', (ev) => {
      if (!st.drag || st.drag.touch || ev.pointerId !== st.drag.id) return;
      const l = lineAt(document.elementFromPoint(ev.clientX, ev.clientY));
      if (l && st.anchor) setSel([st.anchor, l]);
    });
    const up = (ev) => {
      const d = st.drag;
      st.drag = null;
      if (!d || !d.touch || ev.pointerId !== d.id || Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > 10) return;
      // a tap: one line; a second tap on another line makes the range; a tap after a range starts again
      if (st.sel && st.sel[0] === st.sel[1] && st.anchor && d.l !== st.anchor) setSel([st.anchor, d.l]);
      else {
        st.anchor = d.l;
        setSel([d.l, d.l]);
      }
    };
    list.addEventListener('pointerup', up);
    list.addEventListener('pointercancel', () => { st.drag = null; });
    textOf(im).then((t) => {
      if (!st.alive) return;
      st.lines = t.replace(/\r\n?/g, '\n').split('\n');
      const n = st.lines.length;
      info.textContent = `${n} ${plural(n, 'line')}${/\.md$/i.test(im.file) ? ' · Markdown' : ''}`;
      fill(list, st.lines.slice(0, MAX_SHOWN).map((line, i) => h('div', { class: `tl${kindOfLine(line)}`, 'data-l': String(i + 1) }, h('span', { class: 'tn', text: String(i + 1) }), h('span', { class: 'tt' }, line ? vis(line) : '\u00a0'))));
      if (n > MAX_SHOWN) list.append(h('p', { class: 'sec-hint', text: `The first ${MAX_SHOWN} of ${n} lines are shown.` }));
      show();
      if (st.pending) {
        showLines(st.pending.lines);
        st.pending = null;
      }
    }).catch((err) => {
      if (st.alive) fill(doc, failNote(`This text could not be loaded (${err && err.message ? err.message : 'unknown error'}).`));
    });
    show();
    return {
      n: im.n, kind: 'text', el, ctl,
      stop() { st.alive = false; },
      goTo(at) {
        if (!at.lines) return;
        if (!st.lines) st.pending = at;
        else showLines(at.lines);
      },
      select(a, b) {
        st.anchor = a;
        setSel([a, b]);
      },
      state: () => ({ loaded: Boolean(st.lines), lines: st.lines ? st.lines.length : 0, sel: st.sel }),
      snap() {
        if (!st.lines) return null;
        const n = st.lines.length;
        let from;
        let to;
        if (st.sel) {
          from = Math.max(1, st.sel[0] - 4);
          to = Math.min(n, Math.max(st.sel[1] + 4, from + 11), from + 39);
        } else {
          const first = [...list.children].find((r) => r.offsetTop + r.offsetHeight > el.scrollTop);
          from = first ? Number(first.getAttribute('data-l')) || 1 : 1;
          to = Math.min(n, from + 29);
        }
        const W = 1400;
        const LH = 34;
        const PAD = 28;
        const GUT = 84;
        const c = document.createElement('canvas');
        c.width = W;
        c.height = PAD * 2 + (to - from + 1) * LH;
        const g = c.getContext('2d');
        const css = getComputedStyle(document.body);
        const v = (k) => css.getPropertyValue(k).trim();
        g.fillStyle = v('--surface');
        g.fillRect(0, 0, W, c.height);
        g.textBaseline = 'middle';
        for (let l = from; l <= to; l++) {
          const y = PAD + (l - from) * LH;
          if (st.sel && l >= st.sel[0] && l <= st.sel[1]) {
            g.fillStyle = v('--accent-soft');
            g.fillRect(0, y, W, LH);
          }
          g.fillStyle = v('--muted');
          g.font = '15px ui-monospace, SFMono-Regular, Consolas, monospace';
          g.textAlign = 'right';
          g.fillText(String(l), GUT - 22, y + LH / 2);
          const line = st.lines[l - 1] || '';
          g.textAlign = 'left';
          g.fillStyle = v('--text');
          g.font = `${/^#{1,6}\s/.test(line) ? '700 ' : ''}19px ui-sans-serif, system-ui, sans-serif`;
          let s = line.length > 2000 ? line.slice(0, 2000) : line;
          const max = W - GUT - 30;
          if (g.measureText(s).width > max) {
            // the longest start of the line that fits with an ellipsis
            let lo = 0;
            let hi = Math.min(s.length, Math.ceil(max / 3));
            while (lo < hi) {
              const mid = Math.ceil((lo + hi) / 2);
              if (g.measureText(`${s.slice(0, mid)}…`).width <= max) lo = mid;
              else hi = mid - 1;
            }
            s = `${s.slice(0, lo)}…`;
          }
          g.fillText(s, GUT, y + LH / 2);
        }
        const box = st.sel ? [0.004, (PAD + (st.sel[0] - from) * LH) / c.height, 0.996, (PAD + (st.sel[1] - from + 1) * LH) / c.height] : null;
        return { url: pngOf(c), w: W, h: c.height, at: st.sel ? { lines: st.sel.slice() } : null, items: box ? [{ tags: [], text: '', mark: { kind: 'change', shape: 'box', box } }] : null, context: { text: { lines: n, shown: [from, to], selected: st.sel } } };
      },
    };
  }

  /** A palette: its swatches with hex values (and names or roles when the file gives them). */
  function paletteView(im) {
    const cols = im.palette || [];
    /** White or near-black for a label on a swatch: the one with the higher contrast against it (WCAG). */
    const lum = (hex) => {
      const v = parseInt(hex.slice(1), 16);
      const lin = (c) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
      return 0.2126 * lin((v >> 16) & 255) + 0.7152 * lin((v >> 8) & 255) + 0.0722 * lin(v & 255);
    };
    const DARK_INK = '#0a0a0c';
    const ink = (hex) => (1.05 / (lum(hex) + 0.05) >= (lum(hex) + 0.05) / (lum(DARK_INK) + 0.05) ? '#ffffff' : DARK_INK);
    const grid = h('div', { class: 'rv-pal' }, cols.map((c, i) => h('div', { class: 'sw', style: `background:${c.hex};color:${ink(c.hex)}`, title: `${i + 1}. ${c.hex}${c.name ? ` ${c.name}` : ''}` }, h('b', { text: c.hex.toUpperCase() }), c.name ? h('span', { text: c.name }) : null)));
    const el = h('div', { class: 'rv-view-in rv-pal-view' }, h('div', { class: 'rv-pal-wrap' }, grid));
    return {
      n: im.n, kind: 'palette', el, ctl: null, stop() {},
      state: () => ({ loaded: true, colours: cols.length }),
      snap() {
        if (!cols.length) return null;
        const per = cols.length <= 8 ? cols.length : cols.length <= 32 ? 8 : 16;
        const SW = per <= 8 ? 160 : 110;
        const SH = per <= 8 ? 140 : 100;
        const rows = Math.ceil(cols.length / per);
        const c = document.createElement('canvas');
        c.width = per * SW;
        c.height = rows * SH;
        const g = c.getContext('2d');
        cols.forEach((col, i) => {
          const x = (i % per) * SW;
          const y = Math.floor(i / per) * SH;
          g.fillStyle = col.hex;
          g.fillRect(x, y, SW, SH);
          g.fillStyle = ink(col.hex);
          g.font = '600 15px ui-monospace, SFMono-Regular, Consolas, monospace';
          g.fillText(col.hex.toUpperCase(), x + 10, y + SH - (col.name ? 30 : 12));
          if (col.name) {
            g.font = '13px ui-sans-serif, system-ui, sans-serif';
            g.fillText(col.name.slice(0, 18), x + 10, y + SH - 12);
          }
        });
        return { url: pngOf(c), w: c.width, h: c.height, context: { palette: { colours: cols.length } } };
      },
    };
  }

  /** What a strip thumbnail shows of an item: the image, an animation's first frame, the model (rendered), a sound's length… */
  function thumbEl(im) {
    const k = kindOf(im);
    const a = im.anim;
    if (k === 'image' || (k === 'animation' && (a.type === 'gif' || a.type === 'frames'))) {
      const img = h('img', { src: k === 'animation' && a.type === 'frames' ? frameUrl(im, 0) : imageUrl(im.n), alt: '', decoding: 'async', draggable: 'false' });
      img.addEventListener('load', () => img.classList.toggle('px', img.naturalWidth > 0 && img.naturalWidth < 160));
      return img;
    }
    if (k === 'animation') {
      const c = h('canvas', { class: 'px', width: Math.max(1, a.w || 1), height: Math.max(1, a.h || 1) });
      const img = new Image();
      img.addEventListener('load', () => drawSheetFrame(c.getContext('2d'), img, a, 0));
      img.src = imageUrl(im.n);
      return c;
    }
    if (k === 'model') {
      const key = `review:${im.n}`;
      const t = h('span', { class: 'rthumb-ico', 'data-model': key });
      fillThumb(t, key);
      wantThumb({ path: key, url: imageUrl(im.n), strip: true });
      return t;
    }
    if (k === 'video') {
      // the frame at 0.1 s, drawn to a canvas once it is there (the video element itself is never shown)
      const c = h('canvas', { width: 160, height: 90 });
      const v = document.createElement('video');
      v.muted = true;
      v.preload = 'auto';
      v.addEventListener('seeked', () => {
        if (!v.videoWidth) return;
        c.width = Math.min(320, v.videoWidth);
        c.height = Math.max(1, Math.round((c.width * v.videoHeight) / v.videoWidth));
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        v.removeAttribute('src');
        v.load();
      }, { once: true });
      v.addEventListener('loadedmetadata', () => { v.currentTime = Math.min(0.1, (v.duration || 1) / 2); }, { once: true });
      v.src = imageUrl(im.n);
      return c;
    }
    if (k === 'audio') {
      if (waves[im.n]) queueMicrotask(() => paintWaveThumb(im));
      return h('span', { class: 'rthumb-ico' }, ic('wave', 24), im.duration ? h('span', { class: 'rthumb-cap', text: clock(im.duration) }) : null);
    }
    if (k === 'font') {
      const s = h('span', { class: 'rthumb-font', text: 'Aa' });
      loadFont(im).then((fam) => { s.style.fontFamily = `"${fam}"`; }).catch(() => {});
      return s;
    }
    if (k === 'text') {
      const s = h('span', { class: 'rthumb-text' });
      textOf(im).then((t) => { s.textContent = t.split(/\r\n|\r|\n/).slice(0, 9).join('\n'); }).catch(() => {});
      return s;
    }
    if (k === 'palette') return h('span', { class: 'rthumb-pal' }, (im.palette || []).slice(0, 24).map((c) => h('i', { style: `background:${c.hex}` })));
    return h('span', { class: 'rthumb-ico' }, ic('file', 22));
  }
  return { VIEWS, KIND_WORD, KIND_ICON, kindOf, pngOf, thumbEl, paintWaveThumb, hasWave: (n) => Boolean(waves[n]), soundTimes, clipMost: CLIP_MOST, modelAt: (src) => modelView({ n: -1, kind: 'model', src, lean: true }), soundAt: (src) => audioView({ n: -1, kind: 'audio', src, lean: true }) };
};
