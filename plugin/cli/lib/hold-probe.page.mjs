// The hold probe's page code, functions whose text ships into the page: hold-probe.mts sends measureHold.toString()
// (measureHoldCall) and composeSheet.toString() (composeSheetCall) as page expressions. Node strips a .mts file's types
// by blanking them with spaces, so a typed function would ship the gaps: these stay JavaScript, typed by
// hold-probe.page.d.mts beside them and checked by tsconfig.page.json as page code. The tests run measureHold in Node
// on duck-typed objects.

/**
 * In the page: one hold readout. `P` is window.__pixelriverThree.
 */
export const measureHold = function measureHold(P, opts = {}) {
  const M = P.M;
  const U = P.util;
  const H = P.hold || (P.hold = { geo: new WeakMap(), pca: new WeakMap() });
  if (!(H.pca instanceof WeakMap)) H.pca = new WeakMap();
  const RX_HAND = /hand/i;
  const RX_NOT_HAND = /end|nub|tip|thumb|index|middle|ring|pinky|finger|site|ik|target|pole|handle(?!ft)|hand.?guard/i;
  const RX_DOWN = /^ko|[_.\s-]ko(?![a-z])|death|dead|dying|collapse|ragdoll|knock.?out|fallen|lying|^die(?![a-z])/i;
  const sideOf = (name) => (/left|(^|[_.\s-])l($|[_.\s-])/i.test(name) ? 'left' : /right|(^|[_.\s-])r($|[_.\s-])/i.test(name) ? 'right' : null);
  const nameChain = (o) => {
    const out = [];
    for (let t = o, i = 0; t && i < 8; t = t.parent, i++) if (t.name) out.push(String(t.name));
    return out.join('/');
  };
  const heldRx = opts.held ? new RegExp(opts.held, 'i') : null;
  const cache = new Map();
  const wpos = (o) => M.mPos(U.worldOf(o, cache));
  const r2 = (v) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
  const r4 = (v) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 1e4) / 1e4);
  const r1 = (v) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);

  // holders: one per skeleton, every visible mesh on it (gloves may be their own mesh), named by the rig check's id
  const holders = new Map();
  for (const s of P.rendered) {
    for (const m of U.skinnedIn(s)) {
      if (!U.visibleChain(m)) continue;
      let h = holders.get(m.skeleton);
      if (!h) {
        const hands = {};
        m.skeleton.bones.forEach((b, i) => {
          const nm = String(b.name || '');
          if (!RX_HAND.test(nm) || RX_NOT_HAND.test(nm)) return;
          const side = sideOf(nm) || (hands.right === undefined ? 'right' : 'left');
          if (hands[side] === undefined) hands[side] = i;
        });
        if (!Object.keys(hands).length) continue;
        const rec = typeof U.recFor === 'function' ? U.recFor(m, s) : null;
        h = { meshes: [], hands, skeleton: m.skeleton, label: rec ? rec.id : U.labelOf(m), chain: nameChain(m), rec };
        holders.set(m.skeleton, h);
      }
      h.meshes.push(m);
    }
  }
  if (!holders.size) return { found: false, reason: 'no visible skinned mesh with hand bones', candidates: [] };

  const geoOf = (g) => {
    let e = H.geo.get(g);
    if (e) return e;
    const pos = g.attributes.position;
    const pts = new Array(pos.count);
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.count; i++) {
      const p = [U.comp(pos, i, 0), U.comp(pos, i, 1), U.comp(pos, i, 2)];
      pts[i] = p;
      for (let k = 0; k < 3; k++) {
        if (p[k] < lo[k]) lo[k] = p[k];
        if (p[k] > hi[k]) hi[k] = p[k];
      }
    }
    const idx = g.index;
    const count = idx ? idx.count : pos.count;
    const tri = [];
    for (let t = 0; t + 2 < count; t += 3) {
      const at = (k) => (idx ? (typeof idx.getX === 'function' ? idx.getX(k) : idx.array[k]) : k);
      tri.push(at(t), at(t + 1), at(t + 2));
    }
    e = { pts, lo, hi, tri, grids: [] };
    H.geo.set(g, e);
    return e;
  };

  // which holders are in play: the sweep's lock, an exact id (char1#2), a pattern over the ids and name chains, the rig
  // nearest a point; then each one's hands, body and place on screen
  let pool = [...holders.values()];
  if (opts.holderId) pool = pool.filter((h) => h.label === opts.holderId);
  else if (opts.holder) {
    const exact = pool.filter((h) => h.label === opts.holder);
    const rx = new RegExp(opts.holder, 'i');
    pool = exact.length ? exact : pool.filter((h) => rx.test(h.label) || rx.test(h.chain));
  }
  const locked = opts.useLock && H.locked ? H.locked : null;
  if (locked) {
    pool = pool.filter((h) => h.skeleton === locked.skeleton);
    if (!pool.length) return { found: false, reason: 'the holder of this sweep is no longer drawn', candidates: [] };
  }
  if (!pool.length) return { found: false, reason: `no holder ${opts.holderId || opts.holder} (holders: ${[...holders.values()].map((h) => h.label).slice(0, 12).join(', ')})`, candidates: [] };
  const info = pool.map((h) => {
    const ps = Object.values(h.hands).map((i) => wpos(h.skeleton.bones[i]));
    const hand = M.centroid(ps);
    const body = h.rec && typeof U.bodyOf === 'function' ? U.bodyOf(h.rec, cache) : null;
    const clip = h.rec ? h.rec.clip : null;
    // down: the probe's own reading (lying, or a knocked-out or death clip), else the clip name alone
    const down = body ? body.down || null : clip && RX_DOWN.test(clip) ? `playing ${clip}` : null;
    const view = typeof U.viewOf === 'function' ? U.viewOf(hand, cache) : null;
    return { h, ps, hand, pos: body ? body.pos : hand, down, view, clip, held: null };
  });
  if (Array.isArray(opts.holderAt) && opts.holderAt.length === 3) {
    const d = (x) => M.dist(x.pos, opts.holderAt);
    info.sort((a, b) => d(a) - d(b));
    info.splice(1);
  }
  // held candidates near a hand: each holder's nearest
  for (const s of P.rendered) {
    U.traverse(s, (o) => {
      if (o.visible === false) return false;
      if (!o.isMesh || o.isSkinnedMesh || !o.geometry || !o.geometry.attributes || !o.geometry.attributes.position || o.geometry.attributes.position.count < 8) return;
      if (heldRx && !heldRx.test(nameChain(o))) return;
      const g = geoOf(o.geometry);
      const W = U.worldOf(o, cache);
      const c = M.mApply(W, [(g.lo[0] + g.hi[0]) / 2, (g.lo[1] + g.hi[1]) / 2, (g.lo[2] + g.hi[2]) / 2]);
      const size = M.dist(M.mApply(W, g.lo), M.mApply(W, g.hi));
      if (!(size > 0.02 && size < 1.5)) return;
      for (const x of info) {
        for (const p of x.ps) {
          const d = M.dist(c, p);
          if (d < 0.45 && (!x.held || d < x.held.d)) x.held = { d, mesh: o, W, g, size };
        }
      }
    });
  }
  // the holder: the one named, else the armed rig standing nearest the middle of the frame (the player the camera
  // follows), depth breaking ties relative to the nearest (a guard 0.7 m nearer the camera does not win on that); a
  // rig lying down or playing a knocked-out clip only when no armed rig stands
  const armed = info.filter((x) => x.held);
  const standing = armed.filter((x) => !x.down);
  const inPlay = standing.length && !locked ? standing : armed;
  const zmin = Math.min(...inPlay.map((x) => (x.view ? x.view.z : Infinity)));
  const rank = (x) => (x.view && Number.isFinite(zmin) ? x.view.off + 0.5 * (x.view.z / zmin - 1) : 1e6);
  inPlay.sort((a, b) => rank(a) - rank(b));
  const pick = inPlay[0] || null;
  const candidates = info.slice(0, 12).map((x) => ({
    holder: x.h.label,
    at: x.pos.map(r2),
    held: x.held ? U.labelOf(x.held.mesh) : null,
    ...(x.held ? { heldQ: M.quatFromMat(x.held.W).map(r4), heldAt: x.held.W.slice(12, 15).map(r4) } : {}),
    ...(x.view ? { off: r2(x.view.off), z: r2(x.view.z) } : {}),
    ...(x.down ? { down: x.down } : {}),
    ...(x.clip ? { clip: x.clip } : {}),
    ...(x === pick ? { chosen: true } : {}),
  }));
  if (!pick) return { found: false, reason: `no held object within 0.45 m of a hand${heldRx ? ` matching /${opts.held}/` : ''} (world units read as metres)`, candidates };
  const best = { ...pick.held, holder: pick.h };
  if (opts.lock) H.locked = { skeleton: best.holder.skeleton };
  const { mesh: held, holder, W, g } = best;
  const Winv = M.mInv(W);
  const toW = (p) => M.mApply(W, p);
  const toL = (p) => M.mApply(Winv, p);

  // markers near the held mesh: its own subtree first, then each ancestor's (up to three), each kind from the nearest
  // scope that has it, so a sibling weapon under a shared parent never lends its grip or muzzle; hidden subtrees
  // outside the held mesh (a holstered or stowed weapon) are passed over, but a hidden node that is itself named as a
  // marker is kept (a muzzle-flash group shown only while firing), and bones are never markers. The empty leaf
  // nodes that matched no marker name are kept, so the check can say what it passed over.
  const markers = {};
  const empties = [];
  let scope = held;
  let searched = null;
  for (let i = 0; ; i++) {
    const near = {};
    U.traverse(scope, (o) => {
      if (o === searched) return false;
      const node = !(o === held || o.isMesh || o.isBone || o.isLight || o.isCamera);
      const nm = String(o.name || '');
      const kind = !node ? null : /grip/i.test(nm) && !/fore.?grip/i.test(nm) ? 'grip' : /muzzle|bore|barrel.?end/i.test(nm) ? 'muzzle' : /support|fore.?grip|handguard|^fore$|fore[_.\s-]?end|forehand|off.?hand/i.test(nm) ? 'support' : null;
      if (i > 0 && o.visible === false && !kind) return false;
      if (!node) return;
      if (kind && !near[kind]) near[kind] = o;
      else if (!kind && nm && !(o.children && o.children.length) && empties.length < 8) empties.push(nm.slice(0, 40));
    });
    for (const k of Object.keys(near)) if (!markers[k]) markers[k] = near[k];
    if (i >= 3 || !scope.parent || scope.parent.isScene) break;
    searched = scope;
    scope = scope.parent;
  }


  // the held shape in its local space
  const ext = [0, 1, 2].map((k) => g.hi[k] - g.lo[k]);
  const [L, Hx] = [0, 1, 2].sort((a, b) => ext[b] - ext[a]);
  const bones = holder.skeleton.bones;
  // -1 when the bone (or its parent) is not a joint of the skeleton: a hand at the root of a floating-hands rig
  const parentIdx = (i) => (i >= 0 ? bones.indexOf(bones[i].parent) : -1);
  const shoulders = Object.values(holder.hands).map((i) => parentIdx(parentIdx(i))).filter((i) => i >= 0).map((i) => wpos(bones[i]));
  const chest = M.centroid(shoulders.length ? shoulders : Object.values(holder.hands).map((i) => wpos(bones[i])));
  const endPt = (sgn) => {
    const p = [(g.lo[0] + g.hi[0]) / 2, (g.lo[1] + g.hi[1]) / 2, (g.lo[2] + g.hi[2]) / 2];
    p[L] = sgn > 0 ? g.hi[L] : g.lo[L];
    return p;
  };
  let sL;
  if (markers.muzzle) sL = toL(wpos(markers.muzzle))[L] >= (g.lo[L] + g.hi[L]) / 2 ? 1 : -1;
  else sL = M.dist(toW(endPt(1)), chest) >= M.dist(toW(endPt(-1)), chest) ? 1 : -1;
  const span = (pred) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of g.pts) {
      if (!pred(p)) continue;
      if (p[L] < lo) lo = p[L];
      if (p[L] > hi) hi = p[L];
    }
    return hi > lo ? hi - lo : 0;
  };
  let sH;
  if (markers.grip) sH = toL(wpos(markers.grip))[Hx] <= (g.lo[Hx] + g.hi[Hx]) / 2 ? -1 : 1;
  else sH = span((p) => p[Hx] < g.lo[Hx] + ext[Hx] / 3) <= span((p) => p[Hx] > g.hi[Hx] - ext[Hx] / 3) ? -1 : 1;
  const u = (p) => (sL > 0 ? (p[L] - g.lo[L]) / ext[L] : (g.hi[L] - p[L]) / ext[L]); // 0 rear, 1 muzzle
  const hgt = (p) => (sH < 0 ? (p[Hx] - g.lo[Hx]) / ext[Hx] : (g.hi[Hx] - p[Hx]) / ext[Hx]); // 0 grip end, 1 top
  const region = (pred) => M.centroid(g.pts.filter(pred));
  let grip;
  let gripDown;
  if (markers.grip) {
    const GW = U.worldOf(markers.grip, cache);
    grip = M.mPos(GW);
    gripDown = M.scale(M.norm([GW[4], GW[5], GW[6]]), -1);
  } else {
    const gc = region((p) => hgt(p) < 0.4 && u(p) < 0.45);
    const bot = region((p) => hgt(p) < 0.12 && u(p) < 0.45);
    const top = region((p) => hgt(p) > 0.3 && hgt(p) < 0.45 && u(p) < 0.45);
    grip = gc ? toW(gc) : toW(endPt(-sL));
    gripDown = bot && top ? M.norm(M.sub(toW(bot), toW(top))) : M.norm(M.mDir(W, [0, 0, 0].map((_, k) => (k === Hx ? sH : 0))));
  }
  const front = region((p) => u(p) > 0.96);
  const frontW = front ? toW(front) : toW(endPt(sL));
  const bore = M.norm(M.mDir(W, [0, 0, 0].map((_, k) => (k === L ? sL : 0))));
  const muzzle = markers.muzzle ? wpos(markers.muzzle) : frontW;

  // hands: posed vertices (dominated by the hand bone or its descendants), wrist, forearm, bind-pose principal axes
  const descendants = (i) => {
    const set = new Set([i]);
    let grew = true;
    while (grew) {
      grew = false;
      bones.forEach((b, k) => {
        if (!set.has(k) && set.has(bones.indexOf(b.parent))) {
          set.add(k);
          grew = true;
        }
      });
    }
    return set;
  };
  const sk = holder.skeleton;
  const handOf = (side) => {
    const i = holder.hands[side];
    if (i === undefined) return null;
    const set = descendants(i);
    const pts = [];
    const bindLocal = [];
    const inv = sk.boneInverses && sk.boneInverses[i] ? Array.from(sk.boneInverses[i].elements) : null;
    for (const m of holder.meshes) {
      const idx = U.dominatedBy(m, set, 0.5);
      if (!idx.length) continue;
      pts.push(...U.skinnedPoints(m, { indices: idx, cache }));
      if (inv) {
        const BM = m.bindMatrix && m.bindMatrix.elements ? Array.from(m.bindMatrix.elements) : M.mIdentity();
        const pos = m.geometry.attributes.position;
        for (const v of idx) bindLocal.push(M.mApply(inv, M.mApply(BM, [U.comp(pos, v, 0), U.comp(pos, v, 1), U.comp(pos, v, 2)])));
      }
    }
    if (!pts.length) return null;
    const HW = U.worldOf(bones[i], cache);
    const wrist = M.mPos(HW);
    const fore = parentIdx(i) >= 0 ? wpos(bones[parentIdx(i)]) : null;
    // the bind-pose axes are cached per skeleton (rigs that share a mesh name and a hand index are not the same hand)
    let perSkeleton = H.pca.get(sk);
    if (!perSkeleton) H.pca.set(sk, (perSkeleton = new Map()));
    let axes = perSkeleton.get(i);
    if (!axes && bindLocal.length >= 6) {
      const pc = M.pca(bindLocal);
      // the long axis points away from the wrist (the hand bone's origin)
      if (pc && M.dot(pc.mean, pc.axes[0]) < 0) pc.axes[0] = M.scale(pc.axes[0], -1);
      axes = pc ? pc.axes : null;
      perSkeleton.set(i, axes);
    }
    const world = axes ? axes.map((a) => M.norm(M.mDir(HW, a))) : null;
    // the joints below the hand bone: none means the hand stops at the wrist and can never close on a grip
    return { side, bone: String(bones[i].name), joints: set.size - 1, pts, palm: M.centroid(pts), wrist, fore, long: world && world[0], knuckles: world && world[1] };
  };
  const hands = ['right', 'left'].map(handOf).filter(Boolean);
  if (!hands.length) return { found: false, reason: 'the hand bones dominate no vertex' };
  const main = (opts.hand && hands.find((h) => h.side === opts.hand)) || hands.reduce((a, b) => (M.dist(a.palm, grip) <= M.dist(b.palm, grip) ? a : b));
  const support = hands.find((h) => h !== main) || null;

  // inside the held mesh: parity of ray crossings along each local axis, majority of three
  const gridFor = (a) => {
    if (g.grids[a]) return g.grids[a];
    const ua = (a + 1) % 3;
    const va = (a + 2) % 3;
    const N = 32;
    const cells = Array.from({ length: N * N }, () => []);
    const cu = (x) => Math.min(N - 1, Math.max(0, Math.floor(((x - g.lo[ua]) / (ext[ua] || 1)) * N)));
    const cv = (x) => Math.min(N - 1, Math.max(0, Math.floor(((x - g.lo[va]) / (ext[va] || 1)) * N)));
    for (let t = 0; t < g.tri.length; t += 3) {
      const A = g.pts[g.tri[t]];
      const B = g.pts[g.tri[t + 1]];
      const C = g.pts[g.tri[t + 2]];
      if (!A || !B || !C) continue;
      for (let x = cu(Math.min(A[ua], B[ua], C[ua])); x <= cu(Math.max(A[ua], B[ua], C[ua])); x++) {
        for (let y = cv(Math.min(A[va], B[va], C[va])); y <= cv(Math.max(A[va], B[va], C[va])); y++) cells[x * N + y].push(t);
      }
    }
    g.grids[a] = { ua, va, N, cells, cu, cv };
    return g.grids[a];
  };
  const crossings = (p, a) => {
    const G = gridFor(a);
    const list = G.cells[G.cu(p[G.ua]) * G.N + G.cv(p[G.va])];
    let n = 0;
    for (const t of list) {
      const A = g.pts[g.tri[t]];
      const B = g.pts[g.tri[t + 1]];
      const C = g.pts[g.tri[t + 2]];
      const x = p[G.ua];
      const y = p[G.va];
      const d = (B[G.va] - C[G.va]) * (A[G.ua] - C[G.ua]) + (C[G.ua] - B[G.ua]) * (A[G.va] - C[G.va]);
      if (Math.abs(d) < 1e-14) continue;
      const w1 = ((B[G.va] - C[G.va]) * (x - C[G.ua]) + (C[G.ua] - B[G.ua]) * (y - C[G.va])) / d;
      const w2 = ((C[G.va] - A[G.va]) * (x - C[G.ua]) + (A[G.ua] - C[G.ua]) * (y - C[G.va])) / d;
      const w3 = 1 - w1 - w2;
      if (w1 < 0 || w2 < 0 || w3 <= 0) continue;
      if (w1 * A[a] + w2 * B[a] + w3 * C[a] > p[a]) n++;
    }
    return n;
  };
  const insideOf = (pts) => {
    let box = 0;
    let mesh = 0;
    for (const w of pts) {
      const p = toL(w);
      if (p[0] < g.lo[0] || p[0] > g.hi[0] || p[1] < g.lo[1] || p[1] > g.hi[1] || p[2] < g.lo[2] || p[2] > g.hi[2]) continue;
      box++;
      if (g.tri.length && (crossings(p, 0) % 2) + (crossings(p, 1) % 2) + (crossings(p, 2) % 2) >= 2) mesh++;
    }
    return { n: pts.length, box: r4(box / pts.length), mesh: g.tri.length ? r4(mesh / pts.length) : null };
  };

  // the aim: `deg` in the screen plane of the game's camera (0 right, 90 up, as the camera sees it)
  // or the game's own aim direction (`aimDir`, a world vector) when the caller has it
  let aimDir = null;
  if (Array.isArray(opts.aimDir) && opts.aimDir.length === 3 && M.len(opts.aimDir) > 1e-9) aimDir = M.norm(opts.aimDir);
  else if (typeof opts.deg === 'number' && Number.isFinite(opts.deg) && P.last) {
    const CW = U.worldOf(P.last.camera, cache);
    const right = M.norm([CW[0], CW[1], CW[2]]);
    const up = M.norm([CW[4], CW[5], CW[6]]);
    const a = (opts.deg * Math.PI) / 180;
    aimDir = M.norm(M.add(M.scale(right, Math.cos(a)), M.scale(up, Math.sin(a))));
  }
  // muzzleOff needs the game's own aim origin (where shots start): `aimOrigin` [x, y, z] when the caller knows it; a
  // ray from the shoulder bone would measure the body's build (one rig: 19 cm of shoulder height and depth), not a miss
  let muzzleOff = null;
  if (aimDir && Array.isArray(opts.aimOrigin) && opts.aimOrigin.length === 3) muzzleOff = M.len(M.cross(M.sub(muzzle, opts.aimOrigin), aimDir));
  // the hand axis: wrist to the far 30% of the hand along the forearm
  let handAxisVsGrip = null;
  if (main.fore) {
    const fa = M.norm(M.sub(main.wrist, main.fore));
    const far = main.pts.map((p) => [p, M.dot(M.sub(p, main.wrist), fa)]).sort((x, y) => y[1] - x[1]);
    const tip = M.centroid(far.slice(0, Math.max(1, Math.floor(far.length * 0.3))).map((x) => x[0]));
    handAxisVsGrip = M.angle(M.sub(tip, main.wrist), gripDown);
  }
  const lengthW = ext[L] * M.len(M.mDir(W, [0, 0, 0].map((_, k) => (k === L ? 1 : 0))));
  let supportGap = null;
  let twoHanded = false;
  if (support) {
    const centerW = toW([(g.lo[0] + g.hi[0]) / 2, (g.lo[1] + g.hi[1]) / 2, (g.lo[2] + g.hi[2]) / 2]);
    twoHanded = opts.hands === 2 ? true : opts.hands === 1 ? false : M.dist(support.palm, centerW) < 0.35;
    if (twoHanded) {
      if (markers.support) supportGap = M.dist(support.palm, wpos(markers.support));
      else if (lengthW < 0.35) supportGap = M.dist(support.palm, grip);
      else {
        const step = Math.max(1, Math.floor(g.pts.length / 2000));
        let dmin = Infinity;
        for (let i = 0; i < g.pts.length; i += step) dmin = Math.min(dmin, M.dist(support.palm, toW(g.pts[i])));
        supportGap = dmin;
      }
    }
  }
  const out = {
    found: true,
    id: `${holder.label}:${U.labelOf(held)}`,
    holder: holder.label,
    held: U.labelOf(held),
    hand: main.bone,
    support: support ? support.bone : null,
    deg: typeof opts.deg === 'number' ? opts.deg : null,
    estimated: { grip: !markers.grip, muzzle: !markers.muzzle, support: !markers.support },
    emptyNodes: empties,
    fingerJoints: { main: main.joints, ...(support ? { support: support.joints } : {}) },
    gripToPalm: r4(M.dist(grip, main.palm)),
    palmVsGrip: main.knuckles ? r1(M.axisAngle(main.knuckles, gripDown)) : null,
    handAxisVsGrip: r1(handAxisVsGrip),
    muzzleAngle: aimDir ? r1(M.angle(bore, aimDir)) : null,
    muzzleOff: r4(muzzleOff),
    aimOrigin: Array.isArray(opts.aimOrigin) && opts.aimOrigin.length === 3 ? opts.aimOrigin.map(r4) : null,
    muzzleMarkerToFront: markers.muzzle ? r4(M.dist(wpos(markers.muzzle), frontW)) : null,
    twoHanded,
    supportGap: r4(supportGap),
    palmToPalm: support ? r4(M.dist(main.palm, support.palm)) : null,
    inside: { main: insideOf(main.pts), ...(support ? { support: insideOf(support.pts) } : {}) },
    heldLength: r4(lengthW),
    points: { grip: grip.map(r4), muzzle: muzzle.map(r4), palm: main.palm.map(r4), wrist: main.wrist.map(r4) },
    candidates,
  };
  if (opts.tile) {
    const step = Math.max(1, Math.floor(g.pts.length / 1500));
    const pts = [...main.pts, ...(twoHanded && support ? support.pts : [])];
    for (let i = 0; i < g.pts.length; i += step) pts.push(toW(g.pts[i]));
    const shot = P.renderFramed(pts, { fill: opts.fill || 0.6, body: [...holder.meshes, held] });
    const lit = shot.drawn === false ? null : shot.lit;
    out.tile = lit || null;
    if (lit) out.tileIndex = (H.tiles || (H.tiles = [])).push(lit) - 1;
    if (shot.error || shot.drawn === false) out.tileError = shot.error || 'the close-up shows neither the hand nor the held item (the game draws in passes of its own, or something stands in front)';
  }
  return out;
};

/**
 * In the page: captioned tiles in a grid on a 2D canvas, as a PNG data URL. Each tile is { index (into the probe's
 * kept hold tiles) | url, caption, ok }. Self-contained.
 */
export const composeSheet = async function composeSheet(tiles, { cols = 4, width = 480 } = {}) {
  const kept = (window.__pixelriverThree && window.__pixelriverThree.hold && window.__pixelriverThree.hold.tiles) || [];
  const imgs = await Promise.all(
    tiles.map(
      (t) =>
        new Promise((resolve) => {
          const url = t.url || (Number.isInteger(t.index) ? kept[t.index] : null);
          if (!url) return resolve(null);
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => resolve(null);
          im.src = url;
        }),
    ),
  );
  const first = imgs.find(Boolean);
  const h = first ? Math.round((width * first.height) / first.width) : Math.round((width * 9) / 16);
  const capH = 44;
  const rows = Math.max(1, Math.ceil(tiles.length / cols));
  const c = document.createElement('canvas');
  c.width = cols * width;
  c.height = rows * (h + capH);
  const g = c.getContext('2d');
  g.fillStyle = '#111';
  g.fillRect(0, 0, c.width, c.height);
  tiles.forEach((t, i) => {
    const x = (i % cols) * width;
    const y = Math.floor(i / cols) * (h + capH);
    if (imgs[i]) g.drawImage(imgs[i], x, y, width, h);
    g.fillStyle = t.ok ? '#9be59b' : '#ff8f8f';
    g.font = '13px sans-serif';
    const lines = String(t.caption ?? '').split('\n');
    lines.slice(0, 2).forEach((line, k) => g.fillText(line.slice(0, 80), x + 6, y + h + 17 + k * 18));
  });
  return c.toDataURL('image/png');
};
