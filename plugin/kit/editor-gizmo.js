// Move, rotate and scale gizmos, shared by the playtest window's Edit mode and the game's own (editor-ui.js).
// Pure: no imports and no DOM beyond the 2D context it is handed, so the window can inline this file's text.
//
// Coordinates: "game px" are the game page's CSS pixels (what EditorCore.toScreen returns); "overlay px" are the
// pixels of the canvas the gizmo is drawn on. A view adapter converts between them and the gameplay plane:
//   view = { toScreen(world) -> game px | null, toWorld(game px) -> world | null, toOv(game px) -> overlay px,
//            scale() -> overlay px per game px, lastWpp?: number }
// An outline is what EditorCore.outlines() returns: { center, corners, world: { x, y, w, h, rotation } }.

/** Sizes in overlay px: arrow length and head, the plane square, the ring radius, the centre handle. */
export const G = { len: 76, head: 11, plane0: 16, plane1: 32, ring: 62, box: 9 };
export const AXIS = { x: '#e5484d', y: '#30a46c', z: '#3e63dd', ring: '#4c8dff', hover: '#ffd60a', center: '#ffffff' };

/** The second gameplay coordinate is stored as y even when it represents world Z. */
export const secondAxis = (plane) => plane === 'xz' ? 'Z' : 'Y';

const deg = (r) => (r * 180) / Math.PI;
const rad = (d) => (d * Math.PI) / 180;
export const fmtN = (v) => String(Math.round(v * 100) / 100);
const add2 = (a, d, k) => ({ x: a.x + d.x * k, y: a.y + d.y * k });

function segDist(p, a, b) {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
  return Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t));
}

/**
 * The parts a thing allows with a tool ('move', 'rotate', 'scale'): x, y, xy (the plane square), ring, sx, sy, s.
 * @param {string} tool
 * @param {{ move?: boolean | 'x' | 'y', rotate?: boolean, resize?: boolean | 'x' | 'y' | 'uniform' }} tf the type's transform
 * @param {boolean} [locked]
 */
export function gizmoParts(tool, tf, locked = false) {
  if (!tf || locked) return [];
  if (tool === 'move') return tf.move === true ? ['x', 'y', 'xy'] : tf.move === 'x' ? ['x'] : tf.move === 'y' ? ['y'] : [];
  if (tool === 'rotate') return tf.rotate ? ['ring'] : [];
  if (tool === 'scale') return tf.resize === true ? ['sx', 'sy', 's'] : tf.resize === 'x' ? ['sx'] : tf.resize === 'y' ? ['sy'] : tf.resize === 'uniform' ? ['s'] : [];
  return [];
}

/** World or local axes: scaling is always in the thing's own axes; a move limited to x or y keeps world axes. */
export function useLocal(tool, space, tf) {
  if (tool === 'scale') return true;
  const mv = tf ? tf.move : true;
  return space === 'local' && mv === true;
}

/**
 * The gizmo's frame on the overlay: its centre, the world (or local) axes and their directions on screen, and world
 * units per overlay pixel at the centre (the gizmo keeps one size on screen, as in Unreal).
 */
export function gizmoBasis(o, local, view) {
  const c = view.toOv(o.center);
  const rot = local ? o.world.rotation : 0;
  const ax = { x: Math.cos(rot), y: Math.sin(rot) };
  const ay = { x: -Math.sin(rot), y: Math.cos(rot) };
  const g = o.center;
  const side = view.toWorld({ x: g.x + 10, y: g.y });
  const here = view.toWorld(g);
  const wpp0 = side && here ? Math.hypot(side.x - here.x, side.y - here.y) / 10 / view.scale() : 0;
  // a custom view that cannot map a point back (near its edge): keep the last good size
  const wpp = wpp0 > 0 ? (view.lastWpp = wpp0) : view.lastWpp || 0.05;
  const dir = (a, fallback) => {
    const p = view.toScreen({ x: o.world.x + a.x * wpp * 40, y: o.world.y + a.y * wpp * 40 });
    if (!p) return fallback;
    const q = view.toOv(p);
    const len = Math.hypot(q.x - c.x, q.y - c.y) || 1;
    return { x: (q.x - c.x) / len, y: (q.y - c.y) / len };
  };
  return { c, ax, ay, dx: dir(ax, { x: 1, y: 0 }), dy: dir(ay, { x: 0, y: 1 }), wpp, local: Boolean(local) };
}

/** The rotation ring: a circle in the gameplay plane around the centre (an ellipse through a 3D camera). */
export function ringPoints(o, b, view, n = 64) {
  const r = G.ring * b.wpp;
  const out = [];
  for (let i = 0; i <= n; i += 1) {
    const a = (i / n) * Math.PI * 2;
    const p = view.toScreen({ x: o.world.x + Math.cos(a) * r, y: o.world.y + Math.sin(a) * r });
    if (!p) return [];
    out.push(view.toOv(p));
  }
  return out;
}

/** Which gizmo part is under an overlay point, or null. */
export function gizmoHit(parts, o, b, p, view) {
  if (!parts.length) return null;
  const { c, dx, dy } = b;
  if (parts.includes('xy') || parts.includes('s')) {
    if (Math.hypot(p.x - c.x, p.y - c.y) <= G.box) return parts.includes('s') ? 's' : 'xy';
  }
  if (parts.includes('xy')) {
    // the plane square between the arrows: solve p - c = u*dx + v*dy
    const det = dx.x * dy.y - dx.y * dy.x;
    if (Math.abs(det) > 1e-6) {
      const rx = p.x - c.x;
      const ry = p.y - c.y;
      const u = (rx * dy.y - ry * dy.x) / det;
      const v = (dx.x * ry - dx.y * rx) / det;
      if (u >= G.plane0 && u <= G.plane1 && v >= G.plane0 && v <= G.plane1) return 'xy';
    }
  }
  for (const [part, d] of [['x', dx], ['y', dy], ['sx', dx], ['sy', dy]]) {
    if (!parts.includes(part)) continue;
    const end = add2(c, d, G.len);
    if (Math.hypot(p.x - end.x, p.y - end.y) <= G.box + 2 || segDist(p, add2(c, d, 10), end) <= 7) return part;
  }
  if (parts.includes('ring')) {
    const pts = ringPoints(o, b, view);
    for (let i = 1; i < pts.length; i += 1) if (segDist(p, pts[i - 1], pts[i]) <= 8) return 'ring';
  }
  return null;
}

/**
 * Draw a gizmo. `live` is the part under the pointer or being dragged (drawn in the hover colour); `drag` the drag
 * record while the ring turns (its a0 / a1 draw the turn so far as a wedge).
 * @param {CanvasRenderingContext2D} g
 * @param {{ parts: string[], o: any, b: any, tool: string, live?: string | null, drag?: any }} args
 */
export function drawGizmo(g, { parts, o, b, tool, live = null, drag = null }, view) {
  if (!parts.length) return;
  const { c, dx, dy } = b;
  const col = (part, base) => (live === part ? AXIS.hover : base);
  const second = secondAxis(view.plane);
  const secondColor = second === 'Z' ? AXIS.z : AXIS.y;
  // Put the letter on the grab area. On the game's shortest handles show it only while pointing.
  const letter = (part, d, base) => {
    if (G.len < 44 && live !== part) return;
    const at = add2(c, d, G.len < 44 ? G.len : G.len - 22);
    g.save();
    g.beginPath();
    g.arc(at.x, at.y, 8, 0, 2 * Math.PI);
    g.fillStyle = '#10121e';
    g.fill();
    g.strokeStyle = base;
    g.lineWidth = 2;
    g.stroke();
    g.fillStyle = AXIS.center;
    g.font = 'bold 11px system-ui';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(part.endsWith('x') ? 'X' : second, at.x, at.y);
    g.restore();
  };
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const shadow = (fn) => {
    g.save();
    g.shadowColor = 'rgba(0,0,0,.45)';
    g.shadowBlur = 3;
    fn();
    g.restore();
  };
  if (tool === 'move') {
    if (parts.includes('xy')) {
      const q = [add2(add2(c, dx, G.plane0), dy, G.plane0), add2(add2(c, dx, G.plane1), dy, G.plane0), add2(add2(c, dx, G.plane1), dy, G.plane1), add2(add2(c, dx, G.plane0), dy, G.plane1)];
      g.beginPath();
      q.forEach((pt, i) => (i ? g.lineTo(pt.x, pt.y) : g.moveTo(pt.x, pt.y)));
      g.closePath();
      g.fillStyle = live === 'xy' ? 'rgba(255,214,10,.45)' : 'rgba(255,255,255,.18)';
      g.fill();
      g.strokeStyle = live === 'xy' ? AXIS.hover : 'rgba(255,255,255,.75)';
      g.lineWidth = 1.5;
      g.stroke();
    }
    for (const [part, d, base] of [['x', dx, AXIS.x], ['y', dy, secondColor]]) {
      if (!parts.includes(part)) continue;
      const end = add2(c, d, G.len);
      const color = col(part, base);
      shadow(() => {
        g.beginPath();
        g.moveTo(c.x + d.x * 10, c.y + d.y * 10);
        g.lineTo(end.x - d.x * G.head * 0.6, end.y - d.y * G.head * 0.6);
        g.strokeStyle = color;
        g.lineWidth = 3;
        g.stroke();
        // the arrowhead
        const nx = -d.y;
        const ny = d.x;
        g.beginPath();
        g.moveTo(end.x + d.x * 4, end.y + d.y * 4);
        g.lineTo(end.x - d.x * G.head + nx * 6, end.y - d.y * G.head + ny * 6);
        g.lineTo(end.x - d.x * G.head - nx * 6, end.y - d.y * G.head - ny * 6);
        g.closePath();
        g.fillStyle = color;
        g.fill();
      });
      letter(part, d, base);
    }
    if (parts.includes('xy')) {
      g.beginPath();
      g.arc(c.x, c.y, 4.5, 0, Math.PI * 2);
      g.fillStyle = live === 'xy' ? AXIS.hover : AXIS.center;
      g.fill();
    }
  } else if (tool === 'rotate') {
    const pts = ringPoints(o, b, view);
    const color = col('ring', AXIS.ring);
    if (drag && drag.part === 'ring' && drag.a0 !== undefined && pts.length) {
      // the turn so far, as a wedge
      const r = G.ring * b.wpp;
      const steps = 32;
      g.beginPath();
      g.moveTo(c.x, c.y);
      for (let i = 0; i <= steps; i += 1) {
        const a = drag.a0 + ((drag.a1 - drag.a0) * i) / steps;
        const p = view.toScreen({ x: o.world.x + Math.cos(a) * r, y: o.world.y + Math.sin(a) * r });
        if (p) {
          const q = view.toOv(p);
          g.lineTo(q.x, q.y);
        }
      }
      g.closePath();
      g.fillStyle = 'rgba(255,214,10,.22)';
      g.fill();
    }
    shadow(() => {
      g.beginPath();
      pts.forEach((pt, i) => (i ? g.lineTo(pt.x, pt.y) : g.moveTo(pt.x, pt.y)));
      g.strokeStyle = color;
      g.lineWidth = live === 'ring' ? 4 : 3;
      g.stroke();
    });
    g.beginPath();
    g.arc(c.x, c.y, 3, 0, Math.PI * 2);
    g.fillStyle = AXIS.center;
    g.fill();
  } else if (tool === 'scale') {
    for (const [part, d, base] of [['sx', dx, AXIS.x], ['sy', dy, secondColor]]) {
      if (!parts.includes(part)) continue;
      const end = add2(c, d, G.len);
      const color = col(part, base);
      shadow(() => {
        g.beginPath();
        g.moveTo(c.x + d.x * 10, c.y + d.y * 10);
        g.lineTo(end.x, end.y);
        g.strokeStyle = color;
        g.lineWidth = 3;
        g.stroke();
        g.fillStyle = color;
        g.fillRect(end.x - 6, end.y - 6, 12, 12);
      });
      letter(part, d, base);
    }
    if (parts.includes('s')) {
      shadow(() => {
        g.fillStyle = live === 's' ? AXIS.hover : AXIS.center;
        g.fillRect(c.x - 6.5, c.y - 6.5, 13, 13);
      });
    }
  }
}

/**
 * The box tool's handles in game px: resize corners and edges, and the rotate knob (26 overlay px past the top edge).
 * @param {number} scalePx overlay px per game px
 */
export function boxHandles(o, tf, scalePx = 1) {
  if (!tf) return [];
  const out = [];
  const [c0, c1, c2, c3] = o.corners;
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  if (tf.resize === true || tf.resize === 'uniform') out.push({ kind: 'resize', sx: -1, sy: -1, at: c0 }, { kind: 'resize', sx: 1, sy: -1, at: c1 }, { kind: 'resize', sx: 1, sy: 1, at: c2 }, { kind: 'resize', sx: -1, sy: 1, at: c3 });
  if (tf.resize === true || tf.resize === 'x') out.push({ kind: 'resize', sx: 1, sy: 0, at: mid(c1, c2) }, { kind: 'resize', sx: -1, sy: 0, at: mid(c3, c0) });
  if (tf.resize === true || tf.resize === 'y') out.push({ kind: 'resize', sx: 0, sy: -1, at: mid(c0, c1) }, { kind: 'resize', sx: 0, sy: 1, at: mid(c2, c3) });
  if (tf.rotate) {
    const m = mid(c0, c1);
    const dx = m.x - o.center.x;
    const dy = m.y - o.center.y;
    const len = Math.hypot(dx, dy) || 1;
    out.push({ kind: 'rotate', from: m, at: { x: m.x + (dx / len) * (26 / scalePx), y: m.y + (dy / len) * (26 / scalePx) } });
  }
  return out;
}

/** The CSS cursor for a box handle. */
export function handleCursor(hd, o) {
  if (!hd) return 'default';
  if (hd.kind === 'rotate') return 'grab';
  const dx = hd.at.x - o.center.x;
  const dy = hd.at.y - o.center.y;
  const a = ((deg(Math.atan2(dy, dx)) % 180) + 180) % 180;
  return a < 22.5 || a >= 157.5 ? 'ew-resize' : a < 67.5 ? 'nwse-resize' : a < 112.5 ? 'ns-resize' : 'nesw-resize';
}

/**
 * What a drag does to the thing: the patch for setEntity. Also sets d.measure (the text by the pointer), d.snapGrid
 * (the grid to draw around it) and, while turning, d.a0 / d.a1 (the wedge).
 * `d`: { kind: 'move' | 'gizmo' | 'rotate' | 'resize', part?, hd?, rec, w0, tf, basis?, p0 } (it keeps d.acc and d.prevA
 * between calls). `opts`: { snapMove, snapRot, snapScale, moveStep, rotStepDeg, scaleStep, pointer, alt, ctrl }.
 */
export function dragPatch(d, w, opts) {
  const { rec, w0, tf } = d;
  const dw = { x: w.x - w0.x, y: w.y - w0.y };
  const ms = opts.moveStep || 1;
  const snapMove = Boolean(opts.snapMove);
  const min = tf.minSize || 0;
  const max = tf.maxSize || Infinity;
  const clampSize = (v) => Math.min(max, Math.max(min, v));
  /** A factor for both sides that keeps each within minSize and maxSize (so proportions hold at the limits). */
  const clampBoth = (k) => {
    const big = Math.max(rec.w, rec.h);
    const small = Math.min(rec.w, rec.h);
    const hi = big > 0 ? max / big : Infinity;
    const lo = small > 0 ? min / small : 0;
    return Math.min(hi, Math.max(lo, k));
  };
  if (d.kind === 'move' || (d.kind === 'gizmo' && d.part === 'xy')) {
    let dx = dw.x;
    let dy = dw.y;
    if (tf.move === 'x') dy = 0;
    if (tf.move === 'y') dx = 0;
    let x = rec.x + dx;
    let y = rec.y + dy;
    if (snapMove) {
      if (tf.move !== 'y') x = Math.round(x / ms) * ms;
      if (tf.move !== 'x') y = Math.round(y / ms) * ms;
    }
    d.measure = `X ${fmtN(x)}   ${secondAxis(opts.plane)} ${fmtN(y)}${snapMove ? ' · snap' : ''}`;
    d.snapGrid = snapMove ? { x, y, step: ms } : null;
    return { x, y };
  }
  if (d.kind === 'gizmo' && (d.part === 'x' || d.part === 'y')) {
    const a = d.part === 'x' ? d.basis.ax : d.basis.ay;
    let along = dw.x * a.x + dw.y * a.y;
    let x = rec.x + a.x * along;
    let y = rec.y + a.y * along;
    if (snapMove) {
      if (!d.basis.local) {
        // a world move lands on the grid
        if (d.part === 'x') x = Math.round(x / ms) * ms;
        else y = Math.round(y / ms) * ms;
      } else {
        // a local move goes whole steps
        along = Math.round(along / ms) * ms;
        x = rec.x + a.x * along;
        y = rec.y + a.y * along;
      }
    }
    const axis = d.part === 'x' ? 'X' : secondAxis(opts.plane);
    d.measure = `${axis} ${fmtN(d.basis.local ? along : d.part === 'x' ? x : y)}${d.basis.local ? ' (local)' : ''}${snapMove ? ' · snap' : ''}`;
    d.snapGrid = snapMove ? { x, y, step: ms } : null;
    return { x, y };
  }
  if ((d.kind === 'gizmo' && d.part === 'ring') || d.kind === 'rotate') {
    const a0 = Math.atan2(w0.y - rec.y, w0.x - rec.x);
    const a1 = Math.atan2(w.y - rec.y, w.x - rec.x);
    // add up wrapped steps: crossing the far side of the ring is a small turn, not a jump of 360°
    if (d.prevA === undefined) {
      d.prevA = a0;
      d.acc = 0;
    }
    d.acc += Math.atan2(Math.sin(a1 - d.prevA), Math.cos(a1 - d.prevA));
    d.prevA = a1;
    let r = rec.rotation + d.acc;
    const snapRot = Boolean(opts.snapRot);
    if (snapRot) {
      // the angle itself lands on a step (0°, 15°, 30°...), whatever it started at
      const step = rad(opts.rotStepDeg || 15);
      r = Math.round(r / step) * step;
    }
    if (Array.isArray(tf.rotateRange)) r = Math.min(rad(tf.rotateRange[1]), Math.max(rad(tf.rotateRange[0]), r));
    const delta = r - rec.rotation;
    d.a0 = a0;
    d.a1 = a0 + delta;
    const show = Math.round(((deg(r) % 360) + 540) % 360 - 180);
    d.measure = `${show}°  (${delta >= 0 ? '+' : ''}${Math.round(deg(delta))}°)${snapRot ? ' · snap' : ''}`;
    d.snapGrid = null;
    return { rotation: r };
  }
  if (d.kind === 'gizmo' && (d.part === 'sx' || d.part === 'sy' || d.part === 's')) {
    const c = Math.cos(-rec.rotation);
    const s = Math.sin(-rec.rotation);
    const loc = (p) => ({ x: (p.x - rec.x) * c - (p.y - rec.y) * s, y: (p.x - rec.x) * s + (p.y - rec.y) * c });
    const l0 = loc(w0);
    const l = loc(w);
    const snapScale = Boolean(opts.snapScale);
    const step = opts.scaleStep || 0.25;
    const q = (f) => {
      let v = Math.max(0.01, f);
      if (snapScale) v = Math.max(step, Math.round(v / step) * step);
      return v;
    };
    // measured against the handle's length, not the grab point: pulling a handle one handle-length further doubles
    // the size wherever it was grabbed (a ratio to the grab point blows up for a grab near the centre)
    const span = G.len * (d.basis ? d.basis.wpp : 1);
    let fx = 1;
    let fy = 1;
    if (d.part === 'sx') fx = q(1 + (l.x - l0.x) / span);
    else if (d.part === 'sy') fy = q(1 + (l.y - l0.y) / span);
    else {
      // the centre square: right or up grows, left or down shrinks, as in Unreal
      const p = opts.pointer || d.p0;
      fx = clampBoth(q(1 + ((p.x - d.p0.x) - (p.y - d.p0.y)) / G.len));
      fy = fx;
    }
    const patch = {};
    if (d.part !== 'sy') patch.w = d.part === 's' ? rec.w * fx : clampSize(rec.w * fx);
    if (d.part !== 'sx') patch.h = d.part === 's' ? rec.h * fy : clampSize(rec.h * fy);
    d.measure = `×${fmtN(d.part === 'sy' ? fy : fx)}   ${fmtN(patch.w ?? rec.w)} × ${fmtN(patch.h ?? rec.h)}${snapScale ? ' · snap' : ''}`;
    d.snapGrid = null;
    return patch;
  }
  // the box tool's corner and edge handles
  const { sx, sy } = d.hd;
  const c = Math.cos(-rec.rotation);
  const s = Math.sin(-rec.rotation);
  const dx = w.x - rec.x;
  const dy = w.y - rec.y;
  const lx = dx * c - dy * s;
  const ly = dx * s + dy * c;
  const sym = Boolean(opts.alt);
  let nw = rec.w;
  let nh = rec.h;
  let cx = 0;
  let cy = 0;
  const gs = snapMove ? ms : 0;
  const q2 = (v) => (gs ? Math.max(gs, Math.round(v / gs) * gs) : v);
  if (sx) {
    const ax = -sx * (rec.w / 2);
    nw = clampSize(q2(sym ? Math.abs(lx) * 2 : Math.abs(lx - ax)));
    cx = sym ? 0 : ax + sx * (nw / 2);
  }
  if (sy) {
    const ay = -sy * (rec.h / 2);
    nh = clampSize(q2(sym ? Math.abs(ly) * 2 : Math.abs(ly - ay)));
    cy = sym ? 0 : ay + sy * (nh / 2);
  }
  if ((opts.ctrl || tf.resize === 'uniform') && sx && sy && rec.w && rec.h) {
    // keep the proportions
    const k = clampBoth(Math.max(nw / rec.w, nh / rec.h));
    nw = rec.w * k;
    nh = rec.h * k;
    cx = sym ? 0 : -sx * (rec.w / 2) + sx * (nw / 2);
    cy = sym ? 0 : -sy * (rec.h / 2) + sy * (nh / 2);
  }
  const cr = Math.cos(rec.rotation);
  const sr = Math.sin(rec.rotation);
  const patch = { x: rec.x + cx * cr - cy * sr, y: rec.y + cx * sr + cy * cr, w: nw, h: nh };
  if (tf.resize === 'x') delete patch.h;
  if (tf.resize === 'y') delete patch.w;
  d.measure = `${fmtN(patch.w ?? rec.w)} × ${fmtN(patch.h ?? rec.h)}${snapMove ? ' · snap' : ''}`;
  d.snapGrid = null;
  return patch;
}

/** The names this module exports (the window inlines the file and picks these up). */
export const GIZMO_EXPORTS = ['G', 'AXIS', 'secondAxis', 'fmtN', 'gizmoParts', 'useLocal', 'gizmoBasis', 'ringPoints', 'gizmoHit', 'drawGizmo', 'boxHandles', 'handleCursor', 'dragPatch'];
