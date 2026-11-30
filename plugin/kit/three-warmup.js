// Shader warm-up for three.js (copied into the game with the playtest kit, where the copy stays Game Code, copyright
// Pixel River Inc., under the licence the notice file and kit.json beside it name: use and change it inside this game,
// never offer it on its own). A WebGL program links the first time a material is drawn with a given light count,
// render target and variant, and the link blocks the frame: hundreds of ms per lit program, seconds at Play or when an
// explosion first shows. warmUp() links them all before play, while a loading state shows:
//   - every material in the scene, hidden objects included (lights keep their visibility: a light count changed for
//     the warm-up would link programs for a count the game never draws), plus `effects`: a hidden instance of every
//     effect the game shows later (debris, scorch, sparks, muzzle flash);
//   - from the real camera, with the composer's render target bound (`target`): programs differ between drawing to the
//     screen (tone mapping, output colour space) and into a render target;
//   - compileAsync (parallel compile where the driver has it), then one real draw into the target, so shadow-depth
//     variants link and every texture and buffer is uploaded (initTexture first).
// lightPool() is the other half: lights made once at boot and never added, removed or hidden after it (set intensity 0
// instead), so the light count, which is part of every lit program, never changes in play.
// relinkWatch() proves it (game.gl): the programs warmUp linked are kept by identity, and every program seen after that
// is a late link, named, kept after its material is disposed. Load every model before warmUp; after a later load (a
// level, a section), await warmUp again with the same { watch }.
// Duck-typed on three's objects (no import): WebGLRenderer (compileAsync / compile, initTexture, render,
// setRenderTarget, getRenderTarget, info.programs), Scene, Camera, Object3D (traverse, visible, add, remove).

const TEXTURE_KEYS = ['map', 'alphaMap', 'aoMap', 'bumpMap', 'displacementMap', 'emissiveMap', 'envMap', 'lightMap', 'metalnessMap', 'normalMap', 'roughnessMap', 'specularMap', 'gradientMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'sheenColorMap', 'sheenRoughnessMap', 'transmissionMap', 'thicknessMap', 'iridescenceMap', 'iridescenceThicknessMap', 'anisotropyMap', 'specularColorMap', 'specularIntensityMap', 'matcap'];

/** The visible light count by type (point, spot, directional, hemisphere, rect area): part of every lit program. */
export function lightCounts(scene) {
  const n = { point: 0, spot: 0, directional: 0, hemisphere: 0, rectArea: 0, shadows: 0 };
  const visit = (o) => {
    if (o.visible === false) return;
    if (o.isLight) {
      if (o.isPointLight) n.point++;
      else if (o.isSpotLight) n.spot++;
      else if (o.isDirectionalLight) n.directional++;
      else if (o.isHemisphereLight) n.hemisphere++;
      else if (o.isRectAreaLight) n.rectArea++;
      if (o.castShadow) n.shadows++;
    }
    for (const c of o.children ?? []) visit(c);
  };
  visit(scene);
  return n;
}

/**
 * A fixed pool of lights, made once (at boot, before warmUp) and added to `parent` (the scene): acquire() hands out a
 * free one (null when all are lit), release() turns it back off (intensity 0, still in the scene and visible).
 * @param {any} parent the scene (or a root that is never hidden)
 * @param {{ count: number, make: () => any }} opts `make`: e.g. () => new THREE.PointLight(0xffaa66, 0, 6, 2)
 */
export function lightPool(parent, { count, make }) {
  const lights = [];
  for (let i = 0; i < count; i++) {
    const l = make();
    l.intensity = 0;
    l.visible = true;
    parent.add(l);
    lights.push({ light: l, busy: false });
  }
  return {
    lights: lights.map((e) => e.light),
    /** A free light (set its intensity, colour and position), or null when every one is in use. */
    acquire() {
      const e = lights.find((x) => !x.busy);
      if (!e) return null;
      e.busy = true;
      return e.light;
    },
    /** Turn a light off and give it back (it stays in the scene: the light count never changes). */
    release(light) {
      const e = lights.find((x) => x.light === light);
      if (!e) return;
      e.busy = false;
      light.intensity = 0;
    },
    get free() {
      return lights.filter((x) => !x.busy).length;
    },
  };
}

/** A program's name in a late-link list: its material type, and the material's name when it has one. */
const programName = (p) => `${p?.type || 'program'}${p?.name ? ` "${p.name}"` : ''}`;

/** "point 3 -> 4" for the light counts that differ between two lightCounts() readings ("" when none do). */
function lightChange(a, b) {
  return Object.keys(b)
    .filter((k) => k !== 'shadows' && a?.[k] !== b[k])
    .map((k) => `${k} ${a?.[k] ?? 0} -> ${b[k]}`)
    .join(', ');
}

/**
 * The programs linked after the warm-up, by identity (three's renderer.info.programs: each WebGLProgram has its own id,
 * and three drops one from the list when its last material is disposed, so a count would read a disposal as a relink
 * fixed and a relink plus a disposal as none). mark() takes every program linked now as warmed (warmUp calls it with
 * { watch, scene }, which also keeps the scene's light counts); sample() (call it after each render) notes any program
 * not warmed, and whether the scene's light count differs from the warm-up's then (a light added, removed or hidden:
 * every lit program links again, and the fix is lightPool, not more warm-up); state() is game.gl: { programs (live),
 * warmed, relinked (late links seen, disposed ones included), late ("none", or their names, with "(light count
 * changed: point 3 -> 4)" on links that came with one) }. A program linked again after its material was freed is a new
 * link and counts.
 * @param {any} renderer WebGLRenderer
 * @param {{ names?: number }} [opts] `names`: how many late programs state() names (default 6)
 */
export function relinkWatch(renderer, { names = 6 } = {}) {
  const warmed = new Set();
  const late = new Map();
  let marked = false;
  let scene = null;
  let lightsAt = null;
  const list = () => {
    const ps = renderer?.info?.programs;
    return Array.isArray(ps) ? ps : [];
  };
  const key = (p) => (p && (p.id ?? p.cacheKey)) ?? p;
  const watch = {
    /** Every program linked now is warmed (after warmUp: it calls this with { scene }, whose light counts it keeps). */
    mark(opts = {}) {
      for (const p of list()) warmed.add(key(p));
      marked = true;
      if (opts?.scene) {
        scene = opts.scene;
        lightsAt = lightCounts(scene);
      }
      return warmed.size;
    },
    /** Note the programs linked since the last mark (cheap: run it after every render). */
    sample() {
      if (!marked) return;
      let change = null;
      for (const p of list()) {
        const k = key(p);
        if (warmed.has(k) || late.has(k)) continue;
        // the scene's lights are read only when a late link shows up
        if (change === null) change = scene && lightsAt ? lightChange(lightsAt, lightCounts(scene)) : '';
        late.set(k, change ? `${programName(p)} (light count changed: ${change})` : programName(p));
      }
    },
    /** game.gl: warmed and relinked are null until the first mark(). */
    state() {
      watch.sample();
      const all = [...late.values()];
      const counts = new Map();
      for (const n of all) counts.set(n, (counts.get(n) ?? 0) + 1);
      const shown = [...counts].slice(0, names).map(([n, c]) => (c > 1 ? `${n} x${c}` : n));
      const more = counts.size > names ? `, ${counts.size - names} more` : '';
      return { programs: list().length, warmed: marked ? warmed.size : null, relinked: marked ? late.size : null, late: marked ? (all.length ? shown.join(', ') + more : 'none') : null };
    },
  };
  return watch;
}

/** Every texture a material holds (its maps, and uniforms of a ShaderMaterial). */
function texturesOf(material, out) {
  for (const m of Array.isArray(material) ? material : [material]) {
    if (!m) continue;
    for (const k of TEXTURE_KEYS) if (m[k]?.isTexture) out.add(m[k]);
    for (const u of Object.values(m.uniforms ?? {})) if (u?.value?.isTexture) out.add(u.value);
  }
}

/**
 * Link every program the game will draw, before play. Show a loading state while it runs (the playtest kit's
 * setReady(false) / setReady(true) around it keeps scenario runs waiting too).
 * @param {any} renderer WebGLRenderer
 * @param {any} scene the scene the game draws
 * @param {any} camera the camera the game draws it with
 * @param {{ target?: any, effects?: any[], draw?: boolean, textures?: boolean, watch?: ReturnType<typeof relinkWatch>|null }} [opts]
 *   `target`: the render target the scene is drawn into (an EffectComposer's: composer.readBuffer), null for the screen;
 *   `effects`: objects shown later, added for the warm-up only when they have no parent; `draw` (default true): one real
 *   full-size draw into `target` itself (its contents are overwritten), for shadow-depth variants and uploads; `watch`: a relinkWatch
 *   (programs linked before the warm-up are sampled first, so a late link is never taken as warmed; then marked)
 * @returns {Promise<{ ms: number, programs: number|null, linked: number|null, textures: number, shown: number, effects: number, lights: ReturnType<typeof lightCounts> }>}
 */
export async function warmUp(renderer, scene, camera, { target = null, effects = [], draw = true, textures = true, watch = null } = {}) {
  const t0 = globalThis.performance?.now?.() ?? Date.now();
  watch?.sample();
  const before = renderer.info?.programs?.length ?? null;
  const lightsBefore = lightCounts(scene);
  const restore = [];
  // effects not in the scene join it for the warm-up
  const added = effects.filter((o) => o && !o.parent);
  for (const o of added) scene.add(o);
  // every hidden object is shown (and kept from culling) except lights, which keep exactly the visibility they draw with
  const effectiveLights = new Map();
  const markLights = (o, visible) => {
    const v = visible && o.visible !== false;
    if (o.isLight) effectiveLights.set(o, v);
    for (const c of o.children ?? []) markLights(c, v);
  };
  markLights(scene, true);
  let shown = 0;
  const tex = new Set();
  scene.traverse((o) => {
    if (o.isLight) return;
    if (o.visible === false) {
      restore.push(() => (o.visible = false));
      o.visible = true;
      shown++;
    }
    if (o.material) texturesOf(o.material, tex);
    if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.frustumCulled !== false) {
      restore.push(() => (o.frustumCulled = true));
      o.frustumCulled = false;
    }
  });
  for (const [l, v] of effectiveLights) {
    if (!v && l.visible !== false) {
      restore.push(() => (l.visible = true));
      l.visible = false;
    }
  }
  if (scene.environment?.isTexture) tex.add(scene.environment);
  if (scene.background?.isTexture) tex.add(scene.background);
  const prevTarget = typeof renderer.getRenderTarget === 'function' ? renderer.getRenderTarget() : null;
  try {
    if (textures && typeof renderer.initTexture === 'function') for (const t of tex) renderer.initTexture(t);
    if (typeof renderer.setRenderTarget === 'function') renderer.setRenderTarget(target);
    if (typeof renderer.compileAsync === 'function') await renderer.compileAsync(scene, camera);
    else if (typeof renderer.compile === 'function') renderer.compile(scene, camera);
    if (draw && typeof renderer.render === 'function') {
      // the real draw: shadow-depth programs, buffers and textures, into the game's target; on the screen through a
      // one-pixel scissor, so the hidden objects shown for it never flash (shadow maps draw into their own targets)
      if (renderer.shadowMap) renderer.shadowMap.needsUpdate = true;
      const scissor = target === null && typeof renderer.setScissorTest === 'function' && typeof renderer.getScissor === 'function';
      const prev = { x: 0, y: 0, z: 0, w: 0, copy(v) {
        Object.assign(this, { x: v.x, y: v.y, z: v.z, w: v.w });
        return this;
      } };
      const was = scissor && typeof renderer.getScissorTest === 'function' ? renderer.getScissorTest() : false;
      if (scissor) {
        renderer.getScissor(prev);
        renderer.setScissor(0, 0, 1, 1);
        renderer.setScissorTest(true);
      }
      try {
        renderer.render(scene, camera);
      } finally {
        if (scissor) {
          renderer.setScissor(prev.x, prev.y, prev.z, prev.w);
          renderer.setScissorTest(was);
        }
      }
    }
  } finally {
    if (typeof renderer.setRenderTarget === 'function') renderer.setRenderTarget(prevTarget);
    for (const undo of restore.reverse()) undo();
    for (const o of added) scene.remove(o);
  }
  const after = renderer.info?.programs?.length ?? null;
  watch?.mark({ scene });
  const lights = lightCounts(scene);
  return {
    ms: Math.round((globalThis.performance?.now?.() ?? Date.now()) - t0),
    programs: after,
    linked: after !== null && before !== null ? after - before : null,
    textures: tex.size,
    shown,
    effects: added.length,
    lights: JSON.stringify(lights) === JSON.stringify(lightsBefore) ? lights : { ...lights, changedDuringWarmUp: true },
  };
}
