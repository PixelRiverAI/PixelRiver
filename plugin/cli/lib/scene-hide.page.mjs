// The page code of scene-hide.mts, functions whose text ships into the page: scene-hide.mts passes pageHide and
// pageKitCall to page.evaluate (scene-variants.mts evalIn), which sends their text. Node strips a .mts file's types by
// blanking them with spaces, so a typed function would ship the gaps: these stay JavaScript, typed by
// scene-hide.page.d.mts beside them and checked by tsconfig.page.json as page code.

/**
 * The page side, self-contained (stringified into the page): find the scene the game draws (the probe's last drawn
 * scene, else the drawn scene with the most objects), resolve names and paths, hide and show, list children.
 */
export const pageHide = function pageHide(a) {
  const P = window.__pixelriverThree;
  const H = (window.__pixelriverHide = window.__pixelriverHide || { hidden: [], ids: new Map(), next: 1 });
  const drawn = P ? [...(P.rendered || [])] : [];
  const scene = (P && P.last && P.last.scene) || drawn.sort((x, y) => (y.children ? y.children.length : 0) - (x.children ? x.children.length : 0))[0] || null;
  if (!P || !scene) return { three: false, observed: P ? { scenes: P.scenes.length, renderers: P.renderers.length } : null };
  const idOf = (o) => {
    if (!H.ids.has(o)) H.ids.set(o, H.next++);
    return H.ids.get(o);
  };
  const byId = new Map();
  const nameOf = (o, i) => (o.name ? String(o.name) : `#${i}`);
  const label = (o) => `${o.type || 'Object3D'}`;
  const count = (o) => {
    let n = 0;
    const st = [o];
    while (st.length && n < 100000) {
      const x = st.pop();
      n++;
      if (x.children) for (const c of x.children) st.push(c);
    }
    return n;
  };
  const walk = (o, p) => {
    byId.set(idOf(o), { o, p });
    (o.children || []).forEach((c, i) => walk(c, `${p}/${nameOf(c, i)}`));
  };
  (scene.children || []).forEach((c, i) => walk(c, nameOf(c, i)));
  // what draws pixels: a mesh, sprite, points or line (instanced and batched meshes are meshes), or a group holding one
  const drawsItself = (x) => x.isMesh === true || x.isSprite === true || x.isPoints === true || x.isLine === true;
  const draws = (o) => {
    const st = [o];
    let n = 0;
    while (st.length && n++ < 100000) {
      const x = st.pop();
      if (drawsItself(x) && x.isLight !== true) return true;
      if (x.children) for (const c of x.children) st.push(c);
    }
    return false;
  };
  const info = (o) => ({ id: idOf(o), path: byId.get(idOf(o))?.p ?? o.name, name: o.name || null, type: label(o), visible: o.visible !== false, objects: count(o), draws: draws(o), self: drawsItself(o) && o.isLight !== true, light: o.isLight === true, camera: o.isCamera === true });
  const find = (n) => {
    const want = String(n);
    const hits = [];
    for (const { o, p } of byId.values()) if (p === want || p.toLowerCase() === want.toLowerCase()) hits.push(o);
    if (!hits.length) for (const { o } of byId.values()) if (o.name === want) hits.push(o);
    if (!hits.length) for (const { o } of byId.values()) if (o.name && String(o.name).toLowerCase() === want.toLowerCase()) hits.push(o);
    return hits;
  };
  const repaint = () => {
    try {
      if (window.__playtest && typeof window.__playtest.invalidate === 'function') window.__playtest.invalidate();
    } catch {
      // the next frame paints anyway
    }
  };
  if (a.op === 'children') {
    const of = a.id ? byId.get(a.id)?.o : scene;
    if (!of) return { three: true, error: `no object ${a.id}` };
    return { three: true, scene: scene.name || scene.type, children: (of.children || []).map(info).filter((x) => x.visible) };
  }
  if (a.op === 'hide') {
    const objs = [];
    const missing = [];
    for (const n of a.names || []) {
      const h = find(n);
      if (!h.length) missing.push(n);
      objs.push(...h);
    }
    for (const id of a.ids || []) {
      const e = byId.get(id);
      if (e) objs.push(e.o);
    }
    for (const o of objs) {
      if (o.visible === false) continue;
      H.hidden.push(o);
      o.visible = false;
    }
    repaint();
    return { three: true, hidden: objs.map(info), missing };
  }
  if (a.op === 'show') {
    for (const o of H.hidden.splice(0)) o.visible = true;
    repaint();
    return { three: true };
  }
  if (a.op === 'info') return { three: true, scene: scene.name || scene.type, objects: byId.size, top: (scene.children || []).length, revision: P.revision };
  return { three: true, error: `unknown op ${a.op}` };
};

/** In the page: call a method of the playtest kit with its arguments, or say the kit has no such method. */
export const pageKitCall = ({ m: mm, a: aa }) => (window.__playtest && typeof window.__playtest[mm] === 'function' ? window.__playtest[mm](...aa) : { ok: false, error: `no __playtest.${mm}` });
