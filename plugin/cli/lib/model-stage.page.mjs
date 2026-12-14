// The model stage's page code, functions whose text ships into the page: model-stage.mts passes each to page.evaluate,
// which ships its toString(). Node strips a .mts file's types by blanking them with spaces, so a typed function would
// ship the gaps: they stay JavaScript, typed by model-stage.page.d.mts beside them and checked by tsconfig.page.json as
// page code. The page is PixelRiver's own (model-stage.mts serves it from memory): the vendored three.js bundle, the
// model, and for the clip check the kit's animation runtime. The bundle publishes its parts as
// window.__pixelriverThree, the global the three probe also uses, so the probe (when installed) is put back once the
// parts are taken.

/**
 * In the page: load the bundle (`lib`) and the model (`model`), and set up the stage: the room light, the tone mapping,
 * the background, and the model inside a turntable group. Gives the model's clips and meshes, or { error } with the
 * loader's words.
 */
export const stageLoadProbe = async (o) => {
  const probe = Reflect.get(window, '__pixelriverThree');
  let T = null;
  try {
    await import(o.lib);
    T = Reflect.get(window, '__pixelriverThree');
  } catch (e) {
    return { error: `the three.js bundle did not load: ${String((e && e.message) || e).split('\n')[0]}` };
  } finally {
    if (probe) Reflect.set(window, '__pixelriverThree', probe);
  }
  if (!T || !T.GLTFLoader || T === probe) return { error: 'the three.js bundle did not publish its parts' };
  const renderer = new T.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  const scene = new T.Scene();
  scene.background = new T.Color(o.background);
  const pmrem = new T.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new T.RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  const loader = new T.GLTFLoader();
  loader.setMeshoptDecoder(T.MeshoptDecoder);
  let gltf;
  try {
    gltf = await loader.loadAsync(o.model);
  } catch (e) {
    return { error: String((e && e.message) || e).split('\n')[0] || 'no reason given' };
  }
  const root = gltf.scene || (gltf.scenes && gltf.scenes[0]);
  if (!root) return { error: 'the file holds no scene' };
  const turn = new T.Group();
  const offset = new T.Group();
  scene.add(turn);
  turn.add(offset);
  offset.add(root);
  let meshes = 0;
  let skinned = 0;
  root.traverse((n) => {
    if (!n.isMesh) return;
    meshes++;
    // a posed skin reaches past its bind-pose bounds: nothing of the model is culled
    n.frustumCulled = false;
    if (n.isSkinnedMesh) skinned++;
  });
  // the marker nodes to draw, found by the node index the loader made each object from
  const wanted = new Map((o.markers || []).map((m) => [m.node, m.name]));
  const markers = [];
  const assoc = gltf.parser && gltf.parser.associations;
  if (assoc && wanted.size) {
    root.traverse((n) => {
      const a = assoc.get(n);
      const name = a && typeof a.nodes === 'number' ? wanted.get(a.nodes) : undefined;
      if (name !== undefined && !markers.some((m) => m.n === n)) markers.push({ n, name });
    });
  }
  window.__pixelriverStage = { T, renderer, scene, turn, offset, root, gltf, mixer: null, props: null, markers };
  return { clips: (gltf.animations || []).map((c) => ({ name: c.name, seconds: c.duration })), meshes, skinned, markers: markers.map((m) => m.name) };
};

/**
 * In the page: pose the model on `clip` at each of `times` (seconds), its place on the turntable's axis kept as the frame
 * probe set it, and measure its bounds over every pose at `turn` (degrees). Each clip starts from the file's own node
 * transforms, kept the first time a clip is posed, so a joint one clip leaves alone is never left where another put it.
 */
export const stagePosesProbe = (o) => {
  const s = window.__pixelriverStage;
  const T = s.T;
  const rest = s.rest || [];
  if (!s.rest) {
    s.root.traverse((n) => rest.push({ n, p: n.position.clone(), q: n.quaternion.clone(), s: n.scale.clone() }));
    s.rest = rest;
  }
  for (const r of rest) {
    r.n.position.copy(r.p);
    r.n.quaternion.copy(r.q);
    r.n.scale.copy(r.s);
  }
  if (s.mixer) s.mixer.stopAllAction();
  const clip = s.gltf.animations.find((c) => c.name === o.clip);
  s.mixer = new T.AnimationMixer(s.root);
  s.mixer.clipAction(clip).play();
  s.turn.rotation.y = (o.turn * Math.PI) / 180;
  const all = new T.Box3();
  for (const t of o.times) {
    s.mixer.setTime(t);
    s.scene.updateMatrixWorld(true);
    all.union(new T.Box3().setFromObject(s.root, true));
  }
  s.turn.rotation.y = 0;
  s.scene.updateMatrixWorld(true);
  if (all.isEmpty()) return { empty: true };
  const box = { min: all.min.toArray(), max: all.max.toArray() };
  return { empty: false, own: box, box };
};

/**
 * In the page: pose the model (its rest pose, the file's own node transforms, or `clip` at `at` seconds), centre it on
 * the turntable's axis in x and z (its height stays as the file has it), and measure its bounds at each of `turns`
 * (degrees). Gives the bounds at rest on the axis and the union over the turns, or { empty } for a model with nothing to
 * measure.
 */
export const stageFrameProbe = (o) => {
  const s = window.__pixelriverStage;
  const T = s.T;
  if (o.clip !== null) {
    const clip = s.gltf.animations.find((c) => c.name === o.clip);
    s.mixer = new T.AnimationMixer(s.root);
    s.mixer.clipAction(clip).play();
    s.mixer.setTime(o.at);
  }
  s.turn.rotation.y = 0;
  s.offset.position.set(0, 0, 0);
  s.scene.updateMatrixWorld(true);
  const own = new T.Box3().setFromObject(s.root, true);
  if (own.isEmpty()) return { empty: true };
  s.offset.position.set(-(own.min.x + own.max.x) / 2, 0, -(own.min.z + own.max.z) / 2);
  const all = new T.Box3();
  for (const deg of o.turns) {
    s.turn.rotation.y = (deg * Math.PI) / 180;
    s.scene.updateMatrixWorld(true);
    all.union(new T.Box3().setFromObject(s.root, true));
  }
  s.turn.rotation.y = 0;
  s.scene.updateMatrixWorld(true);
  return { empty: false, own: { min: own.min.toArray(), max: own.max.toArray() }, box: { min: all.min.toArray(), max: all.max.toArray() } };
};

/**
 * In the page: draw the stage plan `o` (model-stage.mts stagePlan): the ground with its grid, the height bar, and one
 * view per cell, the model turned to the cell's angle under one fixed camera (in a strip, posed on the plan's clip at the
 * cell's time, by the mixer stagePosesProbe set up); then the labels on a 2D copy (each view's name, the bar's heights,
 * the metre numbers, each marker node at its place with its name when the plan asks, the caption along the foot). The ground and the bar are made again for each plan (each picture has
 * its own). Gives the picture as a PNG data URL.
 */
export const stageDrawProbe = (o) => {
  const s = window.__pixelriverStage;
  const T = s.T;
  if (s.props) {
    s.scene.remove(s.props);
    s.props = null;
  }
  {
    const props = new T.Group();
    const ground = new T.Mesh(
      new T.PlaneGeometry(o.ground.floor * 2, o.ground.floor * 2),
      new T.MeshStandardMaterial({ color: o.colours.ground, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
    );
    ground.rotation.x = -Math.PI / 2;
    props.add(ground);
    props.add(new T.GridHelper(o.ground.half * 2, Math.round((o.ground.half * 2) / o.ground.step), o.colours.axis, o.colours.grid));
    let y = 0;
    for (const part of o.bar.parts) {
      const box = new T.Mesh(new T.BoxGeometry(o.bar.width, part.to - y, o.bar.width), new T.MeshBasicMaterial({ color: part.colour, toneMapped: false }));
      box.position.set(o.bar.x, (y + part.to) / 2, o.bar.z);
      props.add(box);
      y = part.to;
    }
    s.scene.add(props);
    s.props = props;
  }
  const c = o.camera;
  const camera = new T.PerspectiveCamera(c.fov, c.aspect, c.near, c.far);
  camera.position.set(c.position[0], c.position[1], c.position[2]);
  camera.lookAt(c.target[0], c.target[1], c.target[2]);
  camera.updateMatrixWorld(true);
  const r = s.renderer;
  r.setSize(o.width, o.height, false);
  r.setScissorTest(true);
  // each marker's place in each cell, in the world as that cell turned and posed the model
  const pins = [];
  for (const cell of o.cells) {
    const y = o.height - cell.y - cell.h;
    r.setViewport(cell.x, y, cell.w, cell.h);
    r.setScissor(cell.x, y, cell.w, cell.h);
    s.turn.rotation.y = (cell.turn * Math.PI) / 180;
    if (o.clip !== null && s.mixer && cell.at !== undefined) s.mixer.setTime(cell.at);
    s.scene.updateMatrixWorld(true);
    r.render(s.scene, camera);
    pins.push(o.markers ? s.markers.map((m) => ({ name: m.name, p: m.n.getWorldPosition(new T.Vector3()).toArray() })) : []);
  }
  r.setScissorTest(false);
  s.turn.rotation.y = 0;
  const out = document.createElement('canvas');
  out.width = o.width;
  out.height = o.height;
  const g = out.getContext('2d');
  g.drawImage(r.domElement, 0, 0);
  const at = (cell, p) => {
    const v = new T.Vector3(p[0], p[1], p[2]).project(camera);
    return [cell.x + ((v.x + 1) / 2) * cell.w, cell.y + ((1 - v.y) / 2) * cell.h, v.z];
  };
  const text = (t, x, y, align, colour = o.colours.text) => {
    g.textAlign = align;
    g.lineWidth = 3;
    g.strokeStyle = o.colours.halo;
    g.strokeText(t, x, y);
    g.fillStyle = colour;
    g.fillText(t, x, y);
  };
  o.cells.forEach((cell, i) => {
    g.save();
    g.beginPath();
    g.rect(cell.x, cell.y, cell.w, cell.h);
    g.clip();
    g.font = `${o.font.small}px sans-serif`;
    for (const m of o.marks) {
      const p = at(cell, [m.x, 0, m.z]);
      // beside its grid line, not across it
      if (p[2] < 1) text(m.text, p[0] + 4, p[1] + o.font.small + 2, 'left');
    }
    g.font = `bold ${o.font.small}px sans-serif`;
    for (const part of o.bar.parts) {
      const p = at(cell, [o.bar.x + o.bar.width / 2, part.to, o.bar.z]);
      if (p[2] < 1) text(part.label, p[0] + 4, p[1] + o.font.small / 2 - 1, 'left');
    }
    // each marker: a ring with a cross at its place, its name beside it (drawn over the model: a marker is often inside it)
    for (const pin of pins[i]) {
      const p = at(cell, pin.p);
      if (p[2] >= 1) continue;
      const rad = Math.max(4, o.font.small * 0.4);
      g.lineWidth = 4;
      g.strokeStyle = o.colours.halo;
      g.beginPath();
      g.arc(p[0], p[1], rad, 0, Math.PI * 2);
      g.stroke();
      g.lineWidth = 2;
      g.strokeStyle = o.colours.marker;
      g.beginPath();
      g.arc(p[0], p[1], rad, 0, Math.PI * 2);
      g.moveTo(p[0] - rad * 1.6, p[1]);
      g.lineTo(p[0] + rad * 1.6, p[1]);
      g.moveTo(p[0], p[1] - rad * 1.6);
      g.lineTo(p[0], p[1] + rad * 1.6);
      g.stroke();
      text(pin.name, p[0] + rad * 1.6 + 3, p[1] - rad, 'left', o.colours.marker);
    }
    g.font = `bold ${o.font.big}px sans-serif`;
    text(cell.name, cell.x + 10, cell.y + o.font.big + 6, 'left');
    g.restore();
    g.strokeStyle = o.colours.border;
    g.lineWidth = 1;
    g.strokeRect(cell.x + 0.5, cell.y + 0.5, cell.w - 1, cell.h - 1);
  });
  if (o.caption) {
    g.font = `bold ${o.font.big}px sans-serif`;
    // on a band of its own, so the grid's lines and numbers under it never cross the words
    const band = o.font.big + 12;
    g.fillStyle = o.colours.halo;
    g.fillRect(1, o.height - band - 1, Math.min(o.width - 2, g.measureText(o.caption.text).width + 20), band);
    text(o.caption.text, 10, o.height - 10, 'left', o.caption.warn ? o.colours.warn : o.colours.text);
  }
  return { png: out.toDataURL('image/png') };
};

/**
 * In the page, with the three probe installed: play the model's clips on the stage and read the probe's rig measures
 * after each. With `states` (the states file as parsed) the kit's animation runtime (`runtime`) drives one animator:
 * each plan reaches its state by its chain (fire a trigger once the clip is in full play; wait for a one-shot's return)
 * from the default state, then plays it (each band at its speed) for its clip's length at a fixed step of `dt` seconds.
 * The runtime's own counts say which states were entered. Without `states` each clip plays on its own once.
 */
export const stageClipProbe = async (o) => {
  const s = window.__pixelriverStage;
  const T = s.T;
  const P = window.__pixelriverThree;
  if (!P || !P.rig) return { error: 'the three probe is not on the stage page' };
  // one render: the probe finds the skinned meshes and starts sampling them before each mixer update
  const camera = new T.PerspectiveCamera(30, 1, 0.01, 10000);
  camera.position.set(0, 1, 10);
  camera.lookAt(0, 1, 0);
  s.renderer.setSize(64, 64, false);
  s.renderer.render(s.scene, camera);
  const mixer = new T.AnimationMixer(s.root);
  const clips = s.gltf.animations || [];
  const frames = (seconds) => Math.max(1, Math.min(o.maxFrames, Math.ceil(seconds / o.dt)));
  const results = [];
  const total = {};
  if (!o.states) {
    for (const clip of clips) {
      mixer.stopAllAction();
      P.rig.reset();
      const a = mixer.clipAction(clip);
      a.reset();
      a.play();
      const n = frames(clip.duration);
      for (let i = 0; i < n; i++) mixer.update(o.dt);
      total[clip.name] = 1;
      results.push({ state: clip.name, clip: clip.name, refused: null, frames: n, summary: P.rig.summary() });
    }
    return { entered: total, results };
  }
  let mod;
  try {
    mod = await import(o.runtime);
  } catch (e) {
    return { error: `the animation runtime did not load: ${String((e && e.message) || e).split('\n')[0]}` };
  }
  let anim;
  try {
    anim = mod.createAnimator({ mixer, clips, states: o.states });
  } catch (e) {
    return { error: String((e && e.message) || e), code: (e && e.code) || null };
  }
  const add = () => {
    const e = anim.state().entered;
    for (const k of Object.keys(e)) total[k] = (total[k] || 0) + e[k];
  };
  const step = (speed) => anim.update(o.dt, { speed });
  try {
    for (const plan of o.plans) {
      add();
      anim.reset();
      let refused = null;
      for (const c of plan.chain) {
        for (let i = 0; i < o.maxFrames && anim.state().fading; i++) step(c.speed);
        if (c.fire !== undefined) {
          if (!anim.fire(c.fire)) {
            refused = `the trigger "${c.fire}" was not taken in "${anim.state().state}"`;
            break;
          }
        } else {
          for (let i = 0; i < o.maxFrames && anim.state().state !== c.until; i++) step(c.speed);
          if (anim.state().state !== c.until) {
            refused = `"${anim.state().state}" did not return to "${c.until}"`;
            break;
          }
        }
      }
      P.rig.reset();
      const clip = anim.state().clip;
      let n = 0;
      if (refused === null && anim.state().state === plan.state) {
        for (const part of plan.play) {
          const k = frames(part.seconds);
          for (let i = 0; i < k; i++) step(part.speed);
          n += k;
        }
      }
      results.push({ state: plan.state, clip, refused, frames: n, summary: n ? P.rig.summary() : null });
    }
    add();
  } catch (e) {
    return { error: String((e && e.message) || e), code: (e && e.code) || null };
  }
  return { entered: total, results };
};
