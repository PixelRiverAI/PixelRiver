// The three probe's page code, functions whose text ships into the page: three-probe.mts sends installThreeProbe and
// probeMath as THREE_PROBE_SCRIPT, an init script made from their toString(), and the tests call them directly in Node
// on duck-typed objects shaped like three's. Node strips a .mts file's types by blanking them with spaces, so a typed
// function would ship the gaps: these stay JavaScript, typed by three-probe.page.d.mts beside them and checked by
// tsconfig.page.json as page code. Each is the text that shipped from three-probe.mts, byte for byte (the blank run
// in plantedSpeeds' line is where its return type was).

/**
 * Pure vector, quaternion and matrix math for the probe (quaternions [x, y, z, w]; 4x4 matrices column-major, as
 * three's Matrix4.elements). Self-contained: stringified into the page and called directly by the tests.
 */
export function probeMath() {
  const DEG = 180 / Math.PI;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const norm = (a) => {
    const l = len(a);
    return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
  };
  const dist = (a, b) => len(sub(a, b));
  /** The angle between two vectors in degrees (null when one is zero). */
  const angle = (a, b) => {
    const la = len(a);
    const lb = len(b);
    return la < 1e-12 || lb < 1e-12 ? null : Math.acos(clamp(dot(a, b) / (la * lb), -1, 1)) * DEG;
  };
  /** The angle between two undirected axes, 0-90 degrees. */
  const axisAngle = (a, b) => {
    const x = angle(a, b);
    return x === null ? null : Math.min(x, 180 - x);
  };
  const centroid = (pts) => {
    if (!pts.length) return null;
    const c = [0, 0, 0];
    for (const p of pts) {
      c[0] += p[0];
      c[1] += p[1];
      c[2] += p[2];
    }
    return [c[0] / pts.length, c[1] / pts.length, c[2] / pts.length];
  };
  const qMul = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
  const qConj = (q) => [-q[0], -q[1], -q[2], q[3]];
  const qNorm = (q) => {
    const n = Math.hypot(q[0], q[1], q[2], q[3]);
    return n > 1e-12 ? [q[0] / n, q[1] / n, q[2] / n, q[3] / n] : [0, 0, 0, 1];
  };
  /** A unit quaternion from an axis and an angle in degrees. */
  const qAxis = (axis, deg) => {
    const a = norm(axis);
    const h = (deg / DEG) / 2;
    const s = Math.sin(h);
    return [a[0] * s, a[1] * s, a[2] * s, Math.cos(h)];
  };
  /** v rotated by the unit quaternion q. */
  const qRotate = (q, v) => {
    const [x, y, z, w] = q;
    const tx = 2 * (y * v[2] - z * v[1]);
    const ty = 2 * (z * v[0] - x * v[2]);
    const tz = 2 * (x * v[1] - y * v[0]);
    return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
  };
  /** The rotation between two orientations in degrees, 0-180. */
  const qAngle = (a, b) => 2 * Math.acos(clamp(Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]), 0, 1)) * DEG;
  /** The twist of the rotation d about a unit axis (swing-twist decomposition), 0-180 degrees. */
  const twistAbout = (d, axis) => {
    const p = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2];
    const n = Math.hypot(d[3], p);
    return n < 1e-9 ? 180 : 2 * Math.acos(clamp(Math.abs(d[3]) / n, 0, 1)) * DEG;
  };
  /** The swing of the rotation d: how far it tilts the axis, in degrees. */
  const swingOf = (d, axis) => angle(axis, qRotate(d, axis)) ?? 0;
  const qSlerp = (a, b, t) => {
    let [bx, by, bz, bw] = b;
    let c = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
    if (c < 0) {
      [bx, by, bz, bw] = [-bx, -by, -bz, -bw];
      c = -c;
    }
    if (c > 0.9995) return qNorm([a[0] + (bx - a[0]) * t, a[1] + (by - a[1]) * t, a[2] + (bz - a[2]) * t, a[3] + (bw - a[3]) * t]);
    const th = Math.acos(c);
    const s = Math.sin(th);
    const wa = Math.sin((1 - t) * th) / s;
    const wb = Math.sin(t * th) / s;
    return [a[0] * wa + bx * wb, a[1] * wa + by * wb, a[2] * wa + bz * wb, a[3] * wa + bw * wb];
  };
  /** A quaternion track's value at time t: slerp between keys, held at the ends. */
  const trackQuat = (times, values, t) => {
    const n = times ? times.length : 0;
    if (!n || !values || values.length < n * 4) return null;
    const at = (i) => [values[i * 4], values[i * 4 + 1], values[i * 4 + 2], values[i * 4 + 3]];
    if (t <= times[0]) return at(0);
    if (t >= times[n - 1]) return at(n - 1);
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= t) lo = mid;
      else hi = mid;
    }
    const span = times[hi] - times[lo];
    return qSlerp(at(lo), at(hi), span > 0 ? (t - times[lo]) / span : 0);
  };
  const mIdentity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const mMul = (a, b) => {
    const o = new Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
    return o;
  };
  /** Translation × rotation × scale. */
  const mCompose = (p, q, s) => {
    const [x, y, z, w] = q;
    const [sx, sy, sz] = s;
    return [
      (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
      2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
      2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
      p[0], p[1], p[2], 1,
    ];
  };
  const mApply = (m, v) => [m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12], m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13], m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14]];
  const mDir = (m, v) => [m[0] * v[0] + m[4] * v[1] + m[8] * v[2], m[1] * v[0] + m[5] * v[1] + m[9] * v[2], m[2] * v[0] + m[6] * v[1] + m[10] * v[2]];
  const mPos = (m) => [m[12], m[13], m[14]];
  /** The rotation part of a matrix as unit column axes (scale removed). */
  const mAxes = (m) => [norm([m[0], m[1], m[2]]), norm([m[4], m[5], m[6]]), norm([m[8], m[9], m[10]])];
  /** R^T v for the rotation part of m: a world direction in the matrix's own frame. */
  const mToLocalDir = (m, v) => {
    const [a, b, c] = mAxes(m);
    return [dot(a, v), dot(b, v), dot(c, v)];
  };
  /** The general 4x4 inverse (three's Matrix4.invert); a singular matrix gives the identity. */
  const mInv = (te) => {
    const [n11, n21, n31, n41, n12, n22, n32, n42, n13, n23, n33, n43, n14, n24, n34, n44] = te;
    const t11 = n23 * n34 * n42 - n24 * n33 * n42 + n24 * n32 * n43 - n22 * n34 * n43 - n23 * n32 * n44 + n22 * n33 * n44;
    const t12 = n14 * n33 * n42 - n13 * n34 * n42 - n14 * n32 * n43 + n12 * n34 * n43 + n13 * n32 * n44 - n12 * n33 * n44;
    const t13 = n13 * n24 * n42 - n14 * n23 * n42 + n14 * n22 * n43 - n12 * n24 * n43 - n13 * n22 * n44 + n12 * n23 * n44;
    const t14 = n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33 + n12 * n24 * n33 + n13 * n22 * n34 - n12 * n23 * n34;
    const det = n11 * t11 + n21 * t12 + n31 * t13 + n41 * t14;
    if (det === 0) return mIdentity();
    const d = 1 / det;
    return [
      t11 * d,
      (n24 * n33 * n41 - n23 * n34 * n41 - n24 * n31 * n43 + n21 * n34 * n43 + n23 * n31 * n44 - n21 * n33 * n44) * d,
      (n22 * n34 * n41 - n24 * n32 * n41 + n24 * n31 * n42 - n21 * n34 * n42 - n22 * n31 * n44 + n21 * n32 * n44) * d,
      (n23 * n32 * n41 - n22 * n33 * n41 - n23 * n31 * n42 + n21 * n33 * n42 + n22 * n31 * n43 - n21 * n32 * n43) * d,
      t12 * d,
      (n13 * n34 * n41 - n14 * n33 * n41 + n14 * n31 * n43 - n11 * n34 * n43 - n13 * n31 * n44 + n11 * n33 * n44) * d,
      (n14 * n32 * n41 - n12 * n34 * n41 - n14 * n31 * n42 + n11 * n34 * n42 + n12 * n31 * n44 - n11 * n32 * n44) * d,
      (n12 * n33 * n41 - n13 * n32 * n41 + n13 * n31 * n42 - n11 * n33 * n42 - n12 * n31 * n43 + n11 * n32 * n43) * d,
      t13 * d,
      (n14 * n23 * n41 - n13 * n24 * n41 - n14 * n21 * n43 + n11 * n24 * n43 + n13 * n21 * n44 - n11 * n23 * n44) * d,
      (n12 * n24 * n41 - n14 * n22 * n41 + n14 * n21 * n42 - n11 * n24 * n42 - n12 * n21 * n44 + n11 * n22 * n44) * d,
      (n13 * n22 * n41 - n12 * n23 * n41 - n13 * n21 * n42 + n11 * n23 * n42 + n12 * n21 * n43 - n11 * n22 * n43) * d,
      t14 * d,
      (n13 * n24 * n31 - n14 * n23 * n31 + n14 * n21 * n33 - n11 * n24 * n33 - n13 * n21 * n34 + n11 * n23 * n34) * d,
      (n14 * n22 * n31 - n12 * n24 * n31 - n14 * n21 * n32 + n11 * n24 * n32 + n12 * n21 * n34 - n11 * n22 * n34) * d,
      (n12 * n23 * n31 - n13 * n22 * n31 + n13 * n21 * n32 - n11 * n23 * n32 - n12 * n21 * n33 + n11 * n22 * n33) * d,
    ];
  };
  /** The rotation of a matrix (its upper 3x3 with the scale removed) as a quaternion (three's setFromRotationMatrix). */
  const quatFromMat = (m) => {
    const [c0, c1, c2] = mAxes(m);
    const [r00, r10, r20] = c0;
    const [r01, r11, r21] = c1;
    const [r02, r12, r22] = c2;
    const tr = r00 + r11 + r22;
    let q;
    if (tr > 0) {
      const s = 0.5 / Math.sqrt(tr + 1);
      q = [(r21 - r12) * s, (r02 - r20) * s, (r10 - r01) * s, 0.25 / s];
    } else if (r00 > r11 && r00 > r22) {
      const s = 2 * Math.sqrt(1 + r00 - r11 - r22);
      q = [0.25 * s, (r01 + r10) / s, (r02 + r20) / s, (r21 - r12) / s];
    } else if (r11 > r22) {
      const s = 2 * Math.sqrt(1 + r11 - r00 - r22);
      q = [(r01 + r10) / s, 0.25 * s, (r12 + r21) / s, (r02 - r20) / s];
    } else {
      const s = 2 * Math.sqrt(1 + r22 - r00 - r11);
      q = [(r02 + r20) / s, (r12 + r21) / s, 0.25 * s, (r10 - r01) / s];
    }
    return qNorm(q);
  };
  const sorted = (xs) => Float64Array.from(xs).sort();
  const quantile = (s, p) => (s.length ? s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))] : null);
  const median = (xs) => quantile(sorted(xs), 0.5);
  /** Principal axes of a point set (covariance, Jacobi rotations), largest variance first: { axes, values, mean }. */
  const pca = (pts) => {
    const c = centroid(pts);
    if (!c) return null;
    const a = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    for (const p of pts) {
      const d = sub(p, c);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) a[i][j] += d[i] * d[j];
    }
    const v = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
    for (let sweep = 0; sweep < 32; sweep++) {
      let off = 0;
      for (let p = 0; p < 2; p++) {
        for (let q = p + 1; q < 3; q++) {
          off += Math.abs(a[p][q]);
          if (Math.abs(a[p][q]) < 1e-15) continue;
          const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
          const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
          const cs = 1 / Math.sqrt(t * t + 1);
          const sn = t * cs;
          for (let k = 0; k < 3; k++) {
            const akp = a[k][p];
            const akq = a[k][q];
            a[k][p] = cs * akp - sn * akq;
            a[k][q] = sn * akp + cs * akq;
          }
          for (let k = 0; k < 3; k++) {
            const apk = a[p][k];
            const aqk = a[q][k];
            a[p][k] = cs * apk - sn * aqk;
            a[q][k] = sn * apk + cs * aqk;
          }
          for (let k = 0; k < 3; k++) {
            const vkp = v[k][p];
            const vkq = v[k][q];
            v[k][p] = cs * vkp - sn * vkq;
            v[k][q] = sn * vkp + cs * vkq;
          }
        }
      }
      if (off < 1e-14) break;
    }
    const order = [0, 1, 2].sort((i, j) => a[j][j] - a[i][i]);
    return { mean: c, values: order.map((i) => a[i][i] / pts.length), axes: order.map((i) => norm([v[0][i], v[1][i], v[2][i]])) };
  };
  /**
   * How fast planted feet slide. `hist` is a flat [t, x, y, z, ...] list of one foot's world positions (y up). Samples
   * i-1 and i are linked when 0 < dt <= maxDt and they share a segment (`seg(i)`: the clip playing steadily; null for
   * a cross-fade, never planted). A sample is planted when its height sits within `lift` of the lowest height within
   * `window` seconds of linked samples (the window stops at a clip change: an idle pose's lower ankle does not set a
   * walk's floor); a stance is a run of at least `minRun` linked planted samples (a swing passing low is shorter).
   * Each stance pair's speed is the horizontal distance over dt, its first and last pair (touch-down, lift-off) left
   * out; `keep(i, speed)` filters pairs.
   * @returns the planted speeds (m/s); `stances`: the runs that gave a kept pair
   */
  const plantedSpeeds = (hist, { lift = 0.03, maxDt = 0.1, window = 0.5, minRun = 4, keep = null, seg = null } = {})                                 => {
    const n = Math.floor(hist.length / 4);
    /** @type {number[] & { stances?: number }} */
    const out = [];
    out.stances = 0;
    const t = (i) => hist[i * 4];
    const y = (i) => hist[i * 4 + 2];
    const sg = (i) => (seg ? seg(i) : 0);
    const inSeg = (i) => sg(i) !== null && sg(i) !== undefined;
    const linked = (i) => {
      const dt = t(i) - t(i - 1);
      return dt > 0 && dt <= maxDt && inSeg(i) && sg(i) === sg(i - 1);
    };
    const low = (i) => {
      let lo = y(i);
      for (let j = i; j > 0 && linked(j) && t(i) - t(j - 1) <= window; j--) lo = Math.min(lo, y(j - 1));
      for (let j = i + 1; j < n && linked(j) && t(j) - t(i) <= window; j++) lo = Math.min(lo, y(j));
      return lo;
    };
    const planted = [];
    for (let i = 0; i < n; i++) planted.push(inSeg(i) && y(i) <= low(i) + lift);
    for (let i = 0; i < n; ) {
      if (!planted[i]) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < n && planted[j + 1] && linked(j + 1)) j++;
      if (j - i + 1 >= minRun) {
        let kept = 0;
        // the first and last pair of a stance are its touch-down and lift-off (a swing frame still within the lift)
        for (let k = i + 2; k <= j - 1; k++) {
          const sp = Math.hypot(hist[k * 4 + 1] - hist[(k - 1) * 4 + 1], hist[k * 4 + 3] - hist[(k - 1) * 4 + 3]) / (t(k) - t(k - 1));
          if (keep && !keep(k, sp)) continue;
          out.push(sp);
          kept++;
        }
        if (kept) out.stances++;
      }
      i = j + 1;
    }
    return out;
  };
  /** Horizontal speeds of consecutive samples (0 < dt <= maxDt) of a flat [t, x, y, z, ...] list. */
  const groundSpeeds = (hist, { maxDt = 0.1 } = {}) => {
    const out = [];
    for (let i = 4; i + 3 < hist.length; i += 4) {
      const dt = hist[i] - hist[i - 4];
      if (dt > 0 && dt <= maxDt) out.push(Math.hypot(hist[i + 1] - hist[i - 3], hist[i + 3] - hist[i - 1]) / dt);
    }
    return out;
  };
  return {
    DEG, clamp, sub, add, scale, dot, cross, len, norm, dist, angle, axisAngle, centroid,
    qMul, qConj, qNorm, qAxis, qRotate, qAngle, twistAbout, swingOf, qSlerp, trackQuat,
    mIdentity, mMul, mCompose, mApply, mDir, mPos, mAxes, mToLocalDir, mInv, quatFromMat,
    sorted, quantile, median, pca, plantedSpeeds, groundSpeeds,
  };
}

/**
 * Install the probe on a window (the page's, or a stand-in in tests) with the math of probeMath(). Idempotent: a second
 * install (the kit driver's and a command's own) returns the first. Never throws into the game: every hook catches and
 * records the error in `__pixelriverThree.errors`.
 */
export const installThreeProbe = function installThreeProbe(win, M) {
  if (!win) return null;
  if (win.__pixelriverThree) return win.__pixelriverThree;
  const P = { version: 1, M, revision: null, scenes: [], renderers: [], mixers: [], mixerCount: 0, rendered: new Set(), last: null, busy: false, errors: [], burst: 0 };
  win.__pixelriverThree = P;
  const note = (e) => {
    if (P.errors.length < 20) P.errors.push(String((e && e.message) || e).slice(0, 200));
  };
  const now = () => Date.now();
  const r1 = (v) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);
  const r2 = (v) => (v === null || v === undefined ? null : Math.round(v * 100) / 100);
  const r3 = (v) => (v === null || v === undefined ? null : Math.round(v * 1000) / 1000);
  let pendingBurst = false;
  const nextBurst = () => {
    if (pendingBurst) return;
    pendingBurst = true;
    P.burst++;
    Promise.resolve().then(() => {
      pendingBurst = false;
    });
  };

  // ---------------------------------------------------------------- scene graph helpers (duck-typed three objects)
  const GET = ['getX', 'getY', 'getZ', 'getW'];
  /** Component k of item i of a buffer attribute (getX..getW, else the raw array). */
  const comp = (a, i, k) => (typeof a[GET[k]] === 'function' ? a[GET[k]](i) : a.array[i * (a.itemSize || 3) + k]);
  const vec = (v) => [v.x, v.y, v.z];
  const quat = (q) => [q.x, q.y, q.z, q.w];
  /** World matrix composed from the local transforms up the parent chain (three's own may be a frame old). */
  const worldOf = (o, cache) => {
    if (cache && cache.has(o)) return cache.get(o);
    let local;
    if (o.matrixAutoUpdate === false && o.matrix && o.matrix.elements) local = Array.from(o.matrix.elements);
    else if (o.position && o.quaternion && o.scale) local = M.mCompose(vec(o.position), quat(o.quaternion), vec(o.scale));
    else local = o.matrixWorld && o.matrixWorld.elements ? Array.from(o.matrixWorld.elements) : M.mIdentity();
    const w = o.parent ? M.mMul(worldOf(o.parent, cache), local) : local;
    if (cache) cache.set(o, w);
    return w;
  };
  const traverse = (root, fn) => {
    const stack = [root];
    let guard = 0;
    while (stack.length && guard++ < 200000) {
      const o = stack.pop();
      if (!o) continue;
      if (fn(o) === false) continue;
      const kids = o.children;
      if (kids && kids.length) for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
    }
  };
  const topOf = (o) => {
    let t = o;
    for (let i = 0; t.parent && i < 256; i++) t = t.parent;
    return t;
  };
  const visibleChain = (o) => {
    for (let t = o, i = 0; t && i < 256; t = t.parent, i++) if (t.visible === false) return false;
    return true;
  };
  const GENERIC = /^(scene|group|object3d|root|armature|auxscene|gltf_?scene|mesh|node)?$/i;
  /** A short name for an object: its own, else the nearest named ancestor's. */
  const labelOf = (o) => {
    for (let t = o, i = 0; t && i < 6; t = t.parent, i++) if (t.name && !GENERIC.test(String(t.name))) return String(t.name).slice(0, 40);
    return o.type || 'object';
  };
  /** Vertex positions of a skinned mesh in world space as the GPU skins them (morph targets aside). */
  const skinnedPoints = (mesh, { max = 0, indices = null, cache = new Map() } = {}) => {
    const g = mesh.geometry;
    const pos = g && g.attributes && g.attributes.position;
    const si = g && g.attributes && g.attributes.skinIndex;
    const sw = g && g.attributes && g.attributes.skinWeight;
    if (!pos || !si || !sw || !mesh.skeleton) return [];
    const sk = mesh.skeleton;
    const S = sk.bones.map((b, j) => (sk.boneInverses && sk.boneInverses[j] ? M.mMul(worldOf(b, cache), Array.from(sk.boneInverses[j].elements)) : null));
    const BM = mesh.bindMatrix && mesh.bindMatrix.elements ? Array.from(mesh.bindMatrix.elements) : M.mIdentity();
    const post = mesh.bindMode === 'detached' && mesh.bindMatrixInverse ? M.mMul(worldOf(mesh, cache), Array.from(mesh.bindMatrixInverse.elements)) : null;
    const out = [];
    const one = (i) => {
      const v = M.mApply(BM, [comp(pos, i, 0), comp(pos, i, 1), comp(pos, i, 2)]);
      let x = 0;
      let y = 0;
      let z = 0;
      let ws = 0;
      for (let k = 0; k < 4; k++) {
        const w = comp(sw, i, k);
        if (!(w > 0)) continue;
        const m = S[comp(si, i, k)];
        if (!m) continue;
        const p = M.mApply(m, v);
        x += w * p[0];
        y += w * p[1];
        z += w * p[2];
        ws += w;
      }
      const p = ws > 0 ? [x, y, z] : v;
      out.push(post ? M.mApply(post, p) : p);
    };
    if (indices) for (const i of indices) one(i);
    else {
      const step = max > 0 ? Math.max(1, Math.floor(pos.count / max)) : 1;
      for (let i = 0; i < pos.count; i += step) one(i);
    }
    return out;
  };
  /** The vertices a set of bones dominates (largest weight above `min`), by vertex index. */
  const dominatedBy = (mesh, boneSet, min = 0.5) => {
    const g = mesh.geometry;
    const si = g.attributes.skinIndex;
    const sw = g.attributes.skinWeight;
    const out = [];
    for (let i = 0; i < g.attributes.position.count; i++) {
      let best = -1;
      let bw = 0;
      for (let k = 0; k < 4; k++) {
        const w = comp(sw, i, k);
        if (w > bw) {
          bw = w;
          best = comp(si, i, k);
        }
      }
      if (bw > min && boneSet.has(best)) out.push(i);
    }
    return out;
  };

  // ---------------------------------------------------------------- the rig sampler
  const RX = {
    fore: /fore.?arm|lower.?arm|elbow/i,
    shin: /calf|shin|lower.?leg|knee/i,
    leg: /leg/i,
    thigh: /up|upper|thigh/i,
    spine: /spine|chest|torso/i,
    neck: /neck/i,
    head: /head/i,
    shoulder: /shoulder|clavicle/i,
    marker: /end|nub|tip|top|site|front/i,
    hips: /hips|pelvis/i,
  };
  const R = {
    enabled: true,
    samples: 0,
    limits: { twist: 90, spine: 35, neck: 60, head: 60, hinge: 15, override: 90, lean: 15, crank: 10 },
    recs: new Map(),
    byMixer: new Map(),
    sceneLists: new Map(),
    labels: new Map(),
  };
  P.rig = R;

  /** The per-skeleton record: bind locals from the inverse bind matrices, the limb chains, the running maxima. */
  const buildRec = (mesh, scene) => {
    const sk = mesh.skeleton;
    const bones = sk.bones;
    const n = bones.length;
    const idx = new Map();
    bones.forEach((b, i) => idx.set(b, i));
    const names = bones.map((b, i) => String(b.name || `bone${i}`));
    const parent = bones.map((b) => (b.parent && idx.has(b.parent) ? idx.get(b.parent) : -1));
    const inv = bones.map((_, i) => (sk.boneInverses && sk.boneInverses[i] && sk.boneInverses[i].elements ? Array.from(sk.boneInverses[i].elements) : null));
    const bindW = inv.map((m) => (m ? M.mInv(m) : null));
    // bind local of bone i = inverse(bind world of parent) x bind world of i = boneInverses[parent] x inverse(boneInverses[i])
    const local = bones.map((_, i) => (parent[i] >= 0 && inv[parent[i]] && bindW[i] ? M.mMul(inv[parent[i]], bindW[i]) : null));
    const bindQ = local.map((m) => (m ? M.quatFromMat(m) : null));
    const tOf = (i) => (local[i] ? [local[i][12], local[i][13], local[i][14]] : bones[i].position ? vec(bones[i].position) : [0, 0, 0]);
    const kids = bones.map(() => []);
    parent.forEach((p, i) => p >= 0 && kids[p].push(i));
    const chainy = (i) => RX.spine.test(names[i]) || RX.neck.test(names[i]) || RX.head.test(names[i]);
    const childFor = (i) => {
      const ks = kids[i];
      if (!ks.length) return -1;
      if (ks.length === 1) return ks[0];
      const real = ks.filter((k) => !RX.marker.test(names[k]));
      if ((chainy(i) || RX.hips.test(names[i])) && real.some(chainy)) return real.find(chainy);
      const pool = real.length ? real : ks;
      return pool.reduce((best, k) => (M.len(tOf(k)) > M.len(tOf(best)) ? k : best), pool[0]);
    };
    const hinges = [];
    for (let i = 0; i < n; i++) {
      const p = parent[i];
      const c = childFor(i);
      if (p < 0 || c < 0 || RX.marker.test(names[i])) continue;
      const kind = RX.fore.test(names[i]) ? 'elbow' : RX.shin.test(names[i]) || (RX.leg.test(names[i]) && !RX.thigh.test(names[i])) ? 'knee' : null;
      if (!kind) continue;
      const axis = M.norm(tOf(i));
      const endT = tOf(c);
      if (!M.len(axis) || !M.len(endT)) continue;
      hinges.push({ kind, upper: p, lower: i, end: c, axis, endT, front: null });
    }
    const limbAxis = new Map();
    for (const h of hinges) {
      limbAxis.set(h.upper, h.axis);
      limbAxis.set(h.lower, M.norm(h.endT));
    }
    const joints = [];
    for (let i = 0; i < n; i++) {
      if (RX.marker.test(names[i]) || RX.shoulder.test(names[i])) continue;
      const kind = RX.head.test(names[i]) ? 'head' : RX.neck.test(names[i]) ? 'neck' : RX.spine.test(names[i]) ? 'spine' : null;
      const c = childFor(i);
      if (!kind || c < 0 || !bindQ[i]) continue;
      const axis = M.norm(tOf(c));
      if (M.len(axis)) joints.push({ i, kind, axis });
    }
    const feet = hinges.filter((h) => h.kind === 'knee').map((h) => h.end);
    let hips = names.findIndex((nm) => RX.hips.test(nm));
    if (hips < 0) hips = parent.findIndex((p) => p < 0);
    // the torso chain for the lean and head-crank measures: hips up to the lowest neck joint (else the head), then on
    // to the head
    let chain = null;
    const pathTo = (from, to) => {
      const p = [];
      for (let k = to, g = 0; k >= 0 && g < 64; k = parent[k], g++) {
        p.unshift(k);
        if (k === from) return p;
      }
      return null;
    };
    const neckJ = joints.find((j) => j.kind === 'neck');
    const headJ = joints.find((j) => j.kind === 'head');
    const topJ = neckJ || headJ;
    const torsoPath = hips >= 0 && topJ ? pathTo(hips, topJ.i) : null;
    if (torsoPath && torsoPath.length >= 2) {
      const headPath = headJ && headJ !== topJ ? pathTo(topJ.i, headJ.i) : null;
      chain = { path: headPath ? [...torsoPath, ...headPath.slice(1)] : torsoPath, top: topJ.i, head: headPath || headJ === topJ ? headJ.i : -1, headAxis: headJ ? headJ.axis : null };
    }
    // the body's forward in bind space: foot -> toe, flattened; else +Z (glTF's facing)
    let fwd = [0, 0, 0];
    for (const f of feet) {
      const t = childFor(f);
      if (t < 0 || !bindW[t] || !bindW[f]) continue;
      const d = M.sub(M.mPos(bindW[t]), M.mPos(bindW[f]));
      d[1] = 0;
      fwd = M.add(fwd, M.norm(d));
    }
    fwd = M.len(fwd) > 0.5 ? M.norm(fwd) : [0, 0, 1];
    for (const h of hinges) if (bindW[h.upper]) h.front = M.norm(M.mToLocalDir(bindW[h.upper], fwd));
    const base = labelOf(mesh);
    const k = (R.labels.get(base) || 0) + 1;
    R.labels.set(base, k);
    return {
      id: k === 1 ? base : `${base}#${k}`, label: base, mesh, scene, skeleton: sk, bones, names, parent, bindQ, limbAxis, hinges, joints, feet, hips, chain,
      byName: new Map(names.map((nm, i) => [nm, i])), mixer: null, clip: null, steady: false, samples: 0, lastKey: null, linkTries: 0, mixersSeen: -1,
      twist: new Map(), bend: new Map(), backwards: new Map(), override: new Map(), rates: new Map(), clipTracks: new Map(), lean: new Map(), crank: new Map(),
      footHist: feet.map(() => []), hipsHist: [], histSeg: [], histLast: null, jumps: 0, lastPos: null, worst: { score: 0, at: null, pose: null },
    };
  };
  const depthTo = (a, o) => {
    for (let t = o, i = 0; t && i < 256; t = t.parent, i++) if (t === a) return i;
    return -1;
  };
  /** The mixer whose root is the nearest ancestor of the rig's mesh (a mixer on a shared parent group comes last). */
  const linkMixer = (rec) => {
    let pick = null;
    let pd = Infinity;
    for (const mx of P.mixers) {
      const root = typeof mx.getRoot === 'function' ? mx.getRoot() : mx._root;
      const d = root ? depthTo(root, rec.mesh) : -1;
      if (d >= 0 && d < pd) {
        pick = mx;
        pd = d;
      }
    }
    if (!pick) return false;
    rec.mixer = pick;
    const list = R.byMixer.get(pick) || [];
    if (!list.includes(rec)) list.push(rec);
    R.byMixer.set(pick, list);
    return true;
  };
  const recFor = (mesh, scene) => {
    let rec = R.recs.get(mesh.skeleton);
    if (!rec) {
      if (!mesh.skeleton.bones || !mesh.skeleton.bones.length) return null;
      rec = buildRec(mesh, scene);
      R.recs.set(mesh.skeleton, rec);
    } else if (rec.mesh !== mesh && mesh.geometry && rec.mesh.geometry && mesh.geometry.attributes.position.count > rec.mesh.geometry.attributes.position.count) {
      rec.mesh = mesh; // the body, not a hat sharing its skeleton
    }
    // a mixer made after the model was first drawn (clips from a separate GLB) links on the next draw; a mesh moved
    // under a mixer's root later is caught by the slow retry
    if (!rec.mixer && (rec.mixersSeen !== P.mixerCount || rec.linkTries++ % 60 === 59)) {
      rec.mixersSeen = P.mixerCount;
      linkMixer(rec);
    }
    return rec;
  };
  const skinnedIn = (scene) => {
    const c = R.sceneLists.get(scene);
    if (c && now() - c.at < 500) return c.list;
    const list = [];
    traverse(scene, (o) => {
      if (o.isSkinnedMesh && o.skeleton) list.push(o);
    });
    R.sceneLists.set(scene, { at: now(), list });
    return list;
  };
  const kitFrame = () => {
    try {
      const k = win.__playtest;
      const s = k && typeof k.state === 'function' ? k.state() : null;
      return s && s.clock && Number.isFinite(s.clock.frame) ? s.clock.frame : null;
    } catch {
      return null;
    }
  };
  /** A running maximum per key; `extra` describes the sample that set the maximum. */
  const bump = (map, i, value, limit, at, kind, extra) => {
    const e = map.get(i);
    if (!e) map.set(i, { max: value, at, kind, n: 1, over: value > limit ? 1 : 0, x: extra || null });
    else {
      e.n++;
      if (value > limit) e.over++;
      if (value > e.max) Object.assign(e, { max: value, at, kind: kind ?? e.kind, x: extra || null });
    }
  };
  const snapshotPose = (bones) => {
    const out = new Float64Array(bones.length * 10);
    bones.forEach((b, i) => {
      out.set([b.position.x, b.position.y, b.position.z, b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w, b.scale.x, b.scale.y, b.scale.z], i * 10);
    });
    return out;
  };
  const setXYZ = (v, x, y, z) => {
    if (typeof v.set === 'function') v.set(x, y, z);
    else Object.assign(v, { x, y, z });
  };
  const applyPose = (bones, pose) => {
    bones.forEach((b, i) => {
      const o = i * 10;
      setXYZ(b.position, pose[o], pose[o + 1], pose[o + 2]);
      if (typeof b.quaternion.set === 'function') b.quaternion.set(pose[o + 3], pose[o + 4], pose[o + 5], pose[o + 6]);
      else Object.assign(b.quaternion, { x: pose[o + 3], y: pose[o + 4], z: pose[o + 5], w: pose[o + 6] });
      setXYZ(b.scale, pose[o + 7], pose[o + 8], pose[o + 9]);
    });
  };
  const actionsOf = (mx) => {
    const all = Array.isArray(mx._actions) ? mx._actions : [];
    return Number.isInteger(mx._nActiveActions) ? all.slice(0, mx._nActiveActions) : all;
  };
  /**
   * The actions as the mixer's last update left them (time, weight, rate, pass), taken right after mixer.update: the
   * pose on the bones was written from these. A game that plays, resets or fades an action after the update (a
   * knock-out starting) changes the live actions before the frame is drawn, not the pose.
   */
  const stateOf = (a) => ({
    a,
    clip: typeof a.getClip === 'function' ? a.getClip() : a._clip,
    enabled: a.enabled !== false,
    w: typeof a.getEffectiveWeight === 'function' ? a.getEffectiveWeight() : a.weight ?? 1,
    ts: Math.abs(typeof a.getEffectiveTimeScale === 'function' ? a.getEffectiveTimeScale() : a.timeScale ?? 1),
    time: Number(a.time) || 0,
    loop: a.loop,
    loopCount: a._loopCount,
    blendMode: a.blendMode,
  });
  const snapActions = (mx) => {
    mx.__pixelriverActions = actionsOf(mx).map(stateOf);
  };
  const tracksFor = (rec, clip) => {
    let list = rec.clipTracks.get(clip);
    if (list) return list;
    list = [];
    for (const track of clip.tracks || []) {
      const m = /^(?:.*\/)?([^/]+)\.quaternion$/.exec(String(track.name || ''));
      if (!m) continue;
      let i = rec.byName.get(m[1]);
      if (i === undefined) i = rec.names.findIndex((nm) => nm.replace(/\s/g, '_').replace(/[[\]:./]/g, '') === m[1]);
      if (i >= 0) list.push({ i, track, interp: null });
    }
    rec.clipTracks.set(clip, list);
    return list;
  };
  const evalQuat = (tr, t) => {
    if (typeof tr.track.createInterpolant === 'function') {
      try {
        if (!tr.interp) tr.interp = tr.track.createInterpolant();
        const v = tr.interp.evaluate(t);
        return [v[0], v[1], v[2], v[3]];
      } catch {
        tr.interp = null;
      }
    }
    return M.trackQuat(tr.track.times, tr.track.values, t);
  };
  /**
   * An action's clip time as three samples it (AnimationAction._updateTime): a ping-pong loop on an odd pass plays
   * backwards, duration - time, while action.time keeps counting up. null when that pass cannot be known.
   */
  const sampleTime = (s) => {
    const t = s.time;
    if (s.loop !== 2202) return t;
    const d = Number(s.clip.duration);
    if (!Number.isInteger(s.loopCount) || !(d > 0)) return null;
    // -1: not started yet (three returns the time as it is); odd passes play back
    return s.loopCount > 0 && (s.loopCount & 1) === 1 ? d - t : t;
  };
  /**
   * The loop rates; the mixer's own pose (three's PropertyMixer: weighted slerps in action order, then the rest pose for
   * the weight left), returned as a Map bone -> quaternion (null with an additive action or an unknown ping-pong pass);
   * and, while one clip plays alone, the final pose against it (a procedural layer overriding the clip).
   */
  const clipChecks = (rec, at, raise) => {
    const L = R.limits;
    let best = null;
    let bestW = 0;
    let total = 0;
    let additive = false;
    let timed = true;
    const active = [];
    // the actions as the last update left them; a mixer not updated since the probe saw it has written no pose yet
    const states = rec.mixer.__pixelriverActions;
    if (!states) return null;
    for (const s of states) {
      // an active action poses the rig even when held (timeScale 0 or paused: isRunning() is false then)
      if (!s.enabled) continue;
      const w = s.w;
      if (!(w > 0.001)) continue;
      const clip = s.clip;
      if (!clip) continue;
      if (s.loop !== 2200 && w >= 0.5) {
        const ts = s.ts;
        if (ts > 0) {
          const name = String(clip.name || 'clip');
          const r = rec.rates.get(name) || { n: 0, out: 0, min: Infinity, max: 0, list: [] };
          r.n++;
          if (ts < 0.6 || ts > 1.6) r.out++;
          r.min = Math.min(r.min, ts);
          r.max = Math.max(r.max, ts);
          if (r.list.length < 4000) r.list.push(ts);
          rec.rates.set(name, r);
        }
      }
      if (s.blendMode === 2501) {
        additive = true;
        continue;
      }
      const t = sampleTime(s);
      if (t === null) timed = false;
      active.push({ clip, w, t });
      total += w;
      if (w > bestW) {
        best = { clip };
        bestW = w;
      }
    }
    rec.clip = best ? String(best.clip.name || 'clip') : null;
    rec.steady = Boolean(best && !additive && bestW >= 0.95 && total <= 1.05);
    if (!active.length || additive || !timed) return null;
    const mix = new Map();
    const accW = new Map();
    for (const e of active) {
      for (const tr of tracksFor(rec, e.clip)) {
        const v = evalQuat(tr, e.t);
        if (!v) continue;
        const q = M.qNorm(v);
        const w0 = accW.get(tr.i) || 0;
        mix.set(tr.i, w0 === 0 ? q : M.qSlerp(mix.get(tr.i), q, e.w / (w0 + e.w)));
        accW.set(tr.i, w0 + e.w);
      }
    }
    for (const [i, w] of accW) if (w < 1 && rec.bindQ[i]) mix.set(i, M.qNorm(M.qSlerp(mix.get(i), rec.bindQ[i], 1 - w)));
    if (rec.steady) {
      for (const [i, q] of mix) {
        const deg = M.qAngle(q, M.qNorm(quat(rec.bones[i].quaternion)));
        bump(rec.override, i, deg, L.override, at, rec.clip);
        raise((deg / L.override) * 0.9);
      }
    }
    return mix;
  };
  const pushHist = (h, t, p) => {
    if (h.length >= 4 * 3600) h.splice(0, 4);
    h.push(t, p[0], p[1], p[2]);
  };
  const clearHist = (rec) => {
    rec.footHist = rec.feet.map(() => []);
    rec.hipsHist = [];
    rec.histSeg = [];
  };
  const UP = [0, 1, 0];
  /**
   * The chain posed with quatOf(bone), in the world: the torso line (hips to the chain's top), the chest line (the last
   * segment into the top: where layers on the upper spine show) and the head's axis.
   */
  const chainPose = (rec, quatOf, cache) => {
    const c = rec.chain;
    const first = rec.bones[c.path[0]];
    let W = first.parent ? worldOf(first.parent, cache) : M.mIdentity();
    const at = new Map();
    for (const i of c.path) {
      const b = rec.bones[i];
      W = M.mMul(W, M.mCompose(vec(b.position), quatOf(i), vec(b.scale)));
      at.set(i, W);
    }
    const k = c.path.indexOf(c.top);
    const pos = (i) => M.mPos(at.get(i));
    return {
      torso: M.sub(pos(c.top), pos(c.path[0])),
      chest: M.sub(pos(c.top), pos(c.path[Math.max(0, k - 1)])),
      head: c.head >= 0 && c.headAxis ? M.norm(M.mDir(at.get(c.head), c.headAxis)) : null,
    };
  };
  /** The signed angle from a to b about the unit axis n (both flattened onto the plane across n), degrees. */
  const signedAbout = (a, b, n) => {
    const flat = (v) => M.sub(v, M.scale(n, M.dot(v, n)));
    const x = flat(a);
    const y = flat(b);
    if (M.len(x) < 1e-9 || M.len(y) < 1e-9) return null;
    return Math.atan2(M.dot(M.cross(x, y), n), M.dot(x, y)) * M.DEG;
  };
  /**
   * The lean the layers add (the chest line's tilt from vertical, final pose minus the mixer's own pose at the same
   * clip time: layers on the upper spine curl the chest while the hips-to-neck line barely moves) and the head's crank:
   * how far the head turns back against the chest, relative to it, beyond the chest's own pitch (a look layer that turns
   * the head back as far as the chest pitched keeps the gaze level: crank 0). Calibrated on a 3D game: a hunched build
   * (a reported bug) chest +22, head back 40; the fixed build chest within 2, head within 1.
   */
  const chainChecks = (rec, mix, at, raise, cache) => {
    const L = R.limits;
    const live = (i) => M.qNorm(quat(rec.bones[i].quaternion));
    const fin = chainPose(rec, live, cache);
    const clip = chainPose(rec, (i) => mix.get(i) || live(i), cache);
    const chestF = M.angle(fin.chest, UP);
    const chestC = M.angle(clip.chest, UP);
    if (chestF === null || chestC === null) return;
    const lean = chestF - chestC;
    bump(rec.lean, 0, lean, L.lean, at, null, { chest: r1(chestF), clipChest: r1(chestC), torso: r1(M.angle(fin.torso, UP)), clipTorso: r1(M.angle(clip.torso, UP)), clip: rec.clip });
    raise((lean / L.lean) * 0.9);
    // the crank is read against a pitch the layers really add to the chest, 10 deg or more (a look layer alone may turn
    // the head: a look can turn it 22 deg back over a 5 deg pitch; a hunched pose pitches the chest 22-23 deg)
    const swing = M.angle(clip.chest, fin.chest) || 0;
    if (!fin.head || !clip.head || swing < 10) return;
    const n = M.norm(M.cross(clip.chest, fin.chest));
    const relF = signedAbout(fin.chest, fin.head, n);
    const relC = signedAbout(clip.chest, clip.head, n);
    if (relF === null || relC === null) return;
    const back = relC - relF; // + the head turned back against the chest's pitch
    const crank = back - swing;
    bump(rec.crank, 0, crank, L.crank, at, null, { lean: r1(swing), back: r1(back), clip: rec.clip });
    raise((crank / L.crank) * 0.9);
  };
  const sampleRec = (rec, key) => {
    if (rec.lastKey === key) return;
    rec.lastKey = key;
    if (!visibleChain(rec.mesh)) return;
    const L = R.limits;
    rec.samples++;
    R.samples++;
    const at = { sample: R.samples, t: rec.mixer ? r3(rec.mixer.time) : null };
    let score = 0;
    const raise = (s) => {
      if (s > score) score = s;
    };
    const bones = rec.bones;
    const cache = new Map();
    const mix = rec.mixer ? clipChecks(rec, at, raise) : null;
    for (const [i, axis] of rec.limbAxis) {
      if (!rec.bindQ[i]) continue;
      const d = M.qMul(M.qConj(rec.bindQ[i]), M.qNorm(quat(bones[i].quaternion)));
      const tw = M.twistAbout(d, axis);
      // the twist the mixer's own pose carries at this moment: the clip's fault, not a layer's, when it is most of it
      const mq = mix && mix.get(i);
      const clipTw = mq ? M.twistAbout(M.qMul(M.qConj(rec.bindQ[i]), mq), axis) : null;
      bump(rec.twist, i, tw, L.twist, at, null, { clipDeg: clipTw === null ? null : r1(clipTw), clip: mq ? rec.clip : null });
      raise(tw / L.twist);
    }
    for (const j of rec.joints) {
      const d = M.qMul(M.qConj(rec.bindQ[j.i]), M.qNorm(quat(bones[j.i].quaternion)));
      const sw = M.swingOf(d, j.axis);
      bump(rec.bend, j.i, sw, L[j.kind], at, j.kind);
      raise(sw / L[j.kind]);
    }
    for (const h of rec.hinges) {
      if (!h.front) continue;
      const dir = M.qRotate(M.qNorm(quat(bones[h.lower].quaternion)), h.endT);
      const bend = M.angle(h.axis, dir) ?? 0;
      const perp = M.sub(dir, M.scale(h.axis, M.dot(dir, h.axis)));
      const s = M.len(perp) > 1e-9 ? M.dot(M.norm(perp), h.front) : 0;
      if (bend > L.hinge && (h.kind === 'knee' ? s > 0.5 : s < -0.5)) {
        bump(rec.backwards, h.lower, bend, L.hinge, at, h.kind);
        raise(1 + bend / 180);
      }
    }
    if (mix && rec.chain) chainChecks(rec, mix, at, raise, cache);
    if (rec.mixer && (rec.feet.length || rec.hips >= 0)) {
      const t = Number(rec.mixer.time) || 0;
      const hp = rec.hips >= 0 ? M.mPos(worldOf(bones[rec.hips], cache)) : null;
      const prev = rec.histLast;
      // a jump (an inject, a respawn, a teleport) or a clock going back starts a new history: no pair spans it
      if (prev && (t < prev.t || (hp && prev.hp && (M.dist(hp, prev.hp) > 1 || (t > prev.t && M.dist(hp, prev.hp) / (t - prev.t) > 15))))) {
        clearHist(rec);
        rec.jumps++;
      }
      rec.histLast = { t, hp };
      rec.feet.forEach((f, k) => pushHist(rec.footHist[k], t, M.mPos(worldOf(bones[f], cache))));
      if (hp) {
        pushHist(rec.hipsHist, t, hp);
        rec.lastPos = hp.map(r2);
      }
      // the segment: the clip playing steadily (a cross-fade is never a stance; the floor is found per clip)
      if (rec.histSeg.length >= 3600) rec.histSeg.shift();
      rec.histSeg.push(rec.steady ? rec.clip : null);
    }
    if (score > rec.worst.score + 1e-6) rec.worst = { score, at: { ...at, frame: kitFrame() }, pose: snapshotPose(bones) };
  };
  const onRender = (r, scene, camera) => {
    if (!scene || !scene.isScene) return;
    P.rendered.add(scene);
    if (camera && camera.isPerspectiveCamera) P.last = { renderer: r, scene, camera };
    nextBurst();
    if (!R.enabled || (R.sampledBurst === P.burst && R.sampledScene === scene)) return;
    R.sampledBurst = P.burst;
    R.sampledScene = scene;
    for (const mesh of skinnedIn(scene)) {
      const rec = recFor(mesh, scene);
      if (rec) sampleRec(rec, rec.mixer ? `m${rec.mixer.time}` : `b${P.burst}`);
    }
  };
  const beforeMixer = (mx) => {
    const recs = R.byMixer.get(mx);
    if (!recs) return;
    for (const rec of recs) if (P.rendered.has(topOf(rec.mesh))) sampleRec(rec, `m${mx.time}`);
  };

  const hookRenderer = (r) => {
    if (P.renderers.includes(r)) return;
    P.renderers.push(r);
    // capped like scenes and mixers: a game that makes renderers on the fly must not keep every one alive
    if (P.renderers.length > 16) P.renderers.shift();
    const wrap = () => {
      const orig = r.render;
      if (typeof orig !== 'function' || orig.__pixelriver) return;
      const wrapped = function (scene, camera) {
        if (!P.busy) {
          try {
            onRender(this, scene, camera);
          } catch (e) {
            note(e);
          }
        }
        return orig.apply(this, arguments);
      };
      wrapped.__pixelriver = true;
      r.render = wrapped;
    };
    if (typeof r.render === 'function') wrap();
    else Promise.resolve().then(wrap);
  };
  const hookMixer = (mx) => {
    if (P.mixers.includes(mx)) return;
    P.mixers.push(mx);
    if (P.mixers.length > 512) P.mixers.shift();
    P.mixerCount++;
    // rigs drawn before their mixer was made (clips loaded from a separate GLB) link now
    for (const rec of R.recs.values()) if (!rec.mixer) linkMixer(rec);
    const orig = mx.update;
    if (typeof orig !== 'function' || orig.__pixelriver) return;
    const wrapped = function () {
      if (!P.busy && R.enabled) {
        try {
          beforeMixer(this);
        } catch (e) {
          note(e);
        }
      }
      const out = orig.apply(this, arguments);
      try {
        snapActions(this);
      } catch (e) {
        note(e);
      }
      return out;
    };
    wrapped.__pixelriver = true;
    mx.update = wrapped;
  };
  const observe = (o) => {
    if (!o || typeof o !== 'object') return;
    if (o.isScene) {
      if (!P.scenes.includes(o)) P.scenes.push(o);
      if (P.scenes.length > 64) P.scenes.shift();
    } else if (o.isWebGLRenderer || o.isWebGPURenderer || (o.domElement && 'render' in o)) hookRenderer(o);
    else if (typeof o.clipAction === 'function' && typeof o.update === 'function') hookMixer(o);
  };
  P.observe = observe;

  // ---------------------------------------------------------------- reading it back
  /**
   * Planted-foot slide while the body moves (over 0.3 m/s; standing frames would bury a walk's slide under zeros), else
   * while it stands (under 0.05 m/s). The hips history is sampled with the feet, so pair i is the same frame pair. A
   * stance pair whose foot outruns the body by far (over 3x its speed and 2 m/s more) is a swing frame, not a slide.
   */
  const footSummary = (rec) => {
    const h = rec.hipsHist;
    const bodyAt = (i) => {
      if (i < 1 || i * 4 + 3 >= h.length) return null;
      const dt = h[i * 4] - h[(i - 1) * 4];
      return dt > 0 ? Math.hypot(h[i * 4 + 1] - h[(i - 1) * 4 + 1], h[i * 4 + 3] - h[(i - 1) * 4 + 3]) / dt : null;
    };
    const seg = (i) => rec.histSeg[i];
    const pick = (keep) => {
      const speeds = [];
      const body = [];
      let stances = 0;
      for (const fh of rec.footHist) {
        const s = M.plantedSpeeds(fh, {
          seg,
          keep: (i, sp) => {
            const b = bodyAt(i);
            return keep(b) && sp <= Math.max(3 * b, b + 2);
          },
        });
        speeds.push(...s);
        stances += s.stances;
      }
      for (let i = 1; i * 4 + 3 < h.length; i++) {
        const b = bodyAt(i);
        if (b !== null && keep(b) && rec.histSeg[i] !== null && rec.histSeg[i] !== undefined) body.push(b);
      }
      return { speeds, body, stances };
    };
    let mode = 'moving';
    let got = pick((b) => b !== null && b >= 0.3);
    if (got.speeds.length < 6) {
      mode = 'standing';
      got = pick((b) => b !== null && b < 0.05);
    }
    if (got.speeds.length < 6) return null;
    const s = M.sorted(got.speeds);
    return { mode, pairs: s.length, stances: got.stances, slide: r2(M.quantile(s, 0.5)), p90: r2(M.quantile(s, 0.9)), body: got.body.length ? r2(M.median(got.body)) : null, ...(rec.jumps ? { jumps: rec.jumps } : {}) };
  };
  /** Where a rig stands for the camera: off (0 at the screen centre, 1 at the frame's top or bottom edge) and depth. */
  const viewOf = (p, cache) => {
    if (!P.last || !p) return null;
    const CW = worldOf(P.last.camera, cache);
    const fwd = M.scale(M.norm([CW[8], CW[9], CW[10]]), -1);
    const v = M.sub(p, M.mPos(CW));
    const z = M.dot(v, fwd);
    if (!(z > 1e-6)) return null;
    const tanV = Math.tan(((Number(P.last.camera.fov) || 50) * Math.PI) / 360);
    return { off: M.len(M.cross(v, fwd)) / (z * tanV), z };
  };
  /** A clip that puts a body down (knocked out, dying, dead): such a rig is neither the player nor walking. */
  const RX_DOWN = /^ko|[_.\s-]ko(?![a-z])|death|dead|dying|collapse|ragdoll|knock.?out|fallen|lying|^die(?![a-z])/i;
  /**
   * A rig's body now: its hips in the world, the torso's tilt from vertical, where it stands for the camera, and whether
   * it is down (tilted over 60 deg: lying; or playing a knocked-out or death clip).
   */
  const bodyOf = (rec, cache = new Map()) => {
    const pos = M.mPos(worldOf(rec.hips >= 0 ? rec.bones[rec.hips] : rec.mesh, cache));
    let tilt = null;
    if (rec.chain) tilt = M.angle(M.sub(M.mPos(worldOf(rec.bones[rec.chain.top], cache)), pos), UP);
    const down = tilt !== null && tilt > 60 ? 'lying down' : rec.clip && RX_DOWN.test(rec.clip) ? `playing ${rec.clip}` : null;
    return { pos, tilt, view: viewOf(pos, cache), down };
  };
  R.summary = () => {
    const out = { revision: P.revision, observed: { scenes: P.scenes.length, renderers: P.renderers.length, mixers: P.mixers.length, drawn: P.rendered.size }, samples: R.samples, limits: { ...R.limits }, rigs: [], errors: P.errors.slice() };
    const cache = new Map();
    for (const rec of R.recs.values()) {
      if (!rec.samples) continue;
      const top = (map, k = 6) =>
        [...map.entries()]
          .map(([i, e]) => ({ bone: rec.names[i], deg: r1(e.max), over: e.over, n: e.n, at: e.at, ...(e.kind ? { kind: e.kind } : {}), ...(e.x || {}) }))
          .sort((a, b) => b.deg - a.deg)
          .slice(0, k);
      const one = (map) => {
        const e = map.get(0);
        return e ? { deg: r1(e.max), over: e.over, n: e.n, at: e.at, ...(e.x || {}) } : null;
      };
      const body = bodyOf(rec, cache);
      out.rigs.push({
        id: rec.id,
        label: rec.label,
        bones: rec.bones.length,
        samples: rec.samples,
        mixer: Boolean(rec.mixer),
        clip: rec.clip,
        pos: rec.lastPos || body.pos.map(r2),
        tilt: r1(body.tilt),
        ...(body.down ? { down: body.down } : {}),
        view: body.view ? { off: r2(body.view.off), z: r2(body.view.z) } : null,
        structure: { hinges: rec.hinges.map((h) => `${rec.names[h.upper]}>${rec.names[h.lower]}>${rec.names[h.end]}`), joints: rec.joints.length, feet: rec.feet.map((f) => rec.names[f]), chain: rec.chain ? rec.chain.path.map((i) => rec.names[i]).join('>') : null },
        twist: top(rec.twist),
        bend: top(rec.bend),
        backwards: top(rec.backwards),
        override: top(rec.override),
        lean: one(rec.lean),
        crank: one(rec.crank),
        rates: [...rec.rates.entries()].map(([clip, r]) => ({ clip, samples: r.n, outside: r.out, min: r2(r.min), max: r2(r.max), median: r2(M.median(r.list)) })),
        feet: footSummary(rec),
        worst: rec.worst.at ? { score: r2(rec.worst.score), at: rec.worst.at } : null,
      });
    }
    // the rig the camera follows: the one standing nearest the middle of the frame (a body down is not the player
    // while any rig stands)
    const up = out.rigs.filter((r) => r.view && !r.down);
    let followed = null;
    for (const r of up.length ? up : out.rigs) if (r.view && (!followed || r.view.off < followed.view.off)) followed = r;
    if (followed) followed.followed = true;
    return out;
  };
  R.reset = () => {
    R.samples = 0;
    for (const rec of R.recs.values()) {
      Object.assign(rec, { samples: 0, lastKey: null, clip: null, steady: false, lastPos: null, histLast: null, jumps: 0, worst: { score: 0, at: null, pose: null } });
      for (const k of ['twist', 'bend', 'backwards', 'override', 'rates', 'lean', 'crank']) rec[k].clear();
      clearHist(rec);
    }
    return true;
  };

  // ---------------------------------------------------------------- close-ups with the game's renderer
  const greyFor = (scene, mesh) => {
    if (P.grey) return P.grey;
    let Ctor = null;
    traverse(scene, (o) => {
      if (Ctor) return false;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (m && m.isMeshStandardMaterial && m.type === 'MeshStandardMaterial') Ctor = m.constructor;
    });
    if (!Ctor && mesh) {
      const m = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      Ctor = m && m.constructor;
    }
    if (typeof Ctor !== 'function') return null;
    try {
      const g = new Ctor();
      if (g.color && typeof g.color.setRGB === 'function') g.color.setRGB(0.62, 0.62, 0.62);
      if ('roughness' in g) g.roughness = 0.85;
      if ('metalness' in g) g.metalness = 0;
      if ('map' in g) g.map = null;
      P.grey = g;
      return g;
    } catch {
      return null;
    }
  };
  /** The scene's material class drawing nothing at all: a mesh that wears it is gone from the picture, its shadow is not. */
  const unseenFor = (scene, mesh) => {
    const g = greyFor(scene, mesh);
    return g && Object.assign(new g.constructor(), { colorWrite: false, depthWrite: false });
  };
  /** A canvas as 320 samples across, taken as they are, or null where the page cannot read one. */
  const samplesOf = (canvas) => {
    try {
      const c = canvas.ownerDocument.createElement('canvas');
      c.width = 320;
      c.height = Math.max(1, Math.round((320 * canvas.height) / canvas.width));
      const g = c.getContext('2d', { willReadFrequently: true });
      g.imageSmoothingEnabled = false;
      g.drawImage(canvas, 0, 0, c.width, c.height);
      return g.getImageData(0, 0, c.width, c.height).data;
    } catch {
      return null;
    }
  };
  /** The share (0-1) of the samples that differ between two pictures of one canvas; null when either was not read. */
  const differing = (a, b) => {
    if (!a || !b || a.length !== b.length) return null;
    let n = 0;
    for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 12) n++;
    return n / (a.length / 4);
  };
  /**
   * One frame, read from the canvas by `read` (default: a PNG data URL). `grey` with `meshes`: only those meshes wear the
   * grey material (a scene-wide override turns depth-only occluders, rain and fog cards into opaque slabs in front of
   * the camera).
   */
  const draw = (r, scene, cam, grey, meshes, read = (canvas) => canvas.toDataURL('image/png')) => {
    const prevTarget = typeof r.getRenderTarget === 'function' ? r.getRenderTarget() : null;
    const prevClear = r.autoClear;
    const prevOverride = scene.overrideMaterial;
    const swapped = [];
    P.busy = true;
    try {
      if (typeof r.setRenderTarget === 'function') r.setRenderTarget(null);
      r.autoClear = true;
      if (grey && meshes && meshes.length) {
        for (const m of meshes) {
          swapped.push([m, m.material]);
          m.material = Array.isArray(m.material) ? m.material.map(() => grey) : grey;
        }
      } else if (grey) scene.overrideMaterial = grey;
      r.render(scene, cam);
      return read(r.domElement);
    } finally {
      for (const [m, mat] of swapped) m.material = mat;
      scene.overrideMaterial = prevOverride === undefined ? null : prevOverride;
      r.autoClear = prevClear;
      if (typeof r.setRenderTarget === 'function') r.setRenderTarget(prevTarget);
      P.busy = false;
    }
  };
  /**
   * Render the scene with a clone of the game's last perspective camera, looking the same way, moved so `points`
   * (world positions) fill `fill` of the frame height (or width, when wider). Lit, and grey with `grey: true` (an
   * override material of the scene's own standard-material class). `body`: the meshes the picture is of; `drawn` then
   * says whether they are in it, by a second frame without them: this render is the scene by itself, and a game that
   * draws in passes of its own (depth first, a layer at a time) may show none of them in it, as may a wall in front. The
   * canvas repaints on the game's next frame.
   * @returns {{ lit?: string, grey?: string, drawn?: boolean, share?: number, width?: number, height?: number, error?: string }}
   */
  P.renderFramed = (points, opts = {}) => {
    const L = P.last;
    if (!L) return { error: 'no perspective camera seen: the game has not drawn a scene with a PerspectiveCamera yet' };
    if (!points || !points.length) return { error: 'nothing to frame' };
    const r = L.renderer;
    const cam0 = L.camera;
    const W = worldOf(cam0, new Map());
    const right = M.norm([W[0], W[1], W[2]]);
    const up = M.norm([W[4], W[5], W[6]]);
    const fwd = M.scale(M.norm([W[8], W[9], W[10]]), -1);
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const p of points) {
      const c = [M.dot(p, right), M.dot(p, up), M.dot(p, fwd)];
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], c[k]);
        hi[k] = Math.max(hi[k], c[k]);
      }
    }
    const mid = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
    const center = M.add(M.add(M.scale(right, mid[0]), M.scale(up, mid[1])), M.scale(fwd, mid[2]));
    const canvas = r.domElement;
    const aspect = canvas.width / Math.max(1, canvas.height);
    const tanV = Math.tan(((Number(cam0.fov) || 50) * Math.PI) / 360);
    const fill = M.clamp(Number(opts.fill) || 0.75, 0.2, 0.95);
    const hx = Math.max(1e-3, (hi[0] - lo[0]) / 2);
    const hy = Math.max(1e-3, (hi[1] - lo[1]) / 2);
    const dz = (hi[2] - lo[2]) / 2;
    const d = Math.max(hy / (fill * tanV), hx / (fill * tanV * aspect)) + dz;
    const camPos = M.sub(center, M.scale(fwd, d));
    const cam = typeof cam0.clone === 'function' ? cam0.clone() : null;
    if (!cam) return { error: 'the camera cannot be cloned' };
    const q = M.quatFromMat(W);
    setXYZ(cam.position, camPos[0], camPos[1], camPos[2]);
    if (typeof cam.quaternion.set === 'function') cam.quaternion.set(q[0], q[1], q[2], q[3]);
    else Object.assign(cam.quaternion, { x: q[0], y: q[1], z: q[2], w: q[3] });
    if ('zoom' in cam) cam.zoom = 1;
    if (typeof cam.clearViewOffset === 'function') cam.clearViewOffset();
    cam.aspect = aspect;
    cam.near = Math.max(0.005, (d - dz) * 0.2);
    cam.far = Math.max(Number(cam0.far) || 1000, d + dz + 1);
    if (typeof cam.updateProjectionMatrix === 'function') cam.updateProjectionMatrix();
    if (typeof cam.updateMatrixWorld === 'function') cam.updateMatrixWorld(true);
    let ymin = Infinity;
    let ymax = -Infinity;
    let xmin = Infinity;
    let xmax = -Infinity;
    for (const p of points) {
      const v = M.sub(p, camPos);
      const z = M.dot(v, fwd);
      if (z <= 1e-6) continue;
      const y = M.dot(v, up) / (z * tanV);
      ymin = Math.min(ymin, y);
      ymax = Math.max(ymax, y);
      const x = M.dot(v, right) / (z * tanV * aspect);
      xmin = Math.min(xmin, x);
      xmax = Math.max(xmax, x);
    }
    const scene = L.scene;
    const out = { share: r2((ymax - ymin) / 2), width: canvas.width, height: canvas.height };
    try {
      const body = opts.body && opts.body.length ? opts.body : null;
      let withBody = null;
      out.lit = draw(r, scene, cam, null, null, (canvas) => {
        if (body) withBody = samplesOf(canvas);
        return canvas.toDataURL('image/png');
      });
      const unseen = withBody && unseenFor(scene, body[0]);
      const part = unseen ? differing(withBody, draw(r, scene, cam, unseen, body, samplesOf)) : null;
      // a body fills at least a tenth of its own box in the frame, whatever its pose: under a fiftieth it is not there
      if (part !== null) out.drawn = part >= 0.02 * ((xmax - xmin) / 2) * ((ymax - ymin) / 2);
      if (opts.grey) {
        const g = greyFor(scene, opts.mesh);
        if (g) out.grey = draw(r, scene, cam, g, opts.greyMeshes);
        else out.greyError = 'no material class to make a grey override from';
      }
    } catch (e) {
      out.error = `the close-up render failed: ${String((e && e.message) || e).slice(0, 160)}`;
    }
    try {
      if (win.__playtest && typeof win.__playtest.invalidate === 'function') win.__playtest.invalidate();
    } catch {
      // the next paint comes anyway
    }
    return out;
  };
  /** Lit and grey close-ups of one rig at its worst sampled pose (`current: true`: as it is now). */
  R.closeup = (id, opts = {}) => {
    const rec = [...R.recs.values()].find((r) => r.id === id);
    if (!rec) return { error: `no rig "${id}"` };
    const pose = opts.current ? null : rec.worst.pose;
    const saved = pose ? snapshotPose(rec.bones) : null;
    try {
      if (pose) applyPose(rec.bones, pose);
      const own = skinnedIn(rec.scene).filter((m) => m.skeleton === rec.skeleton);
      return { id, at: opts.current ? null : rec.worst.at, ...P.renderFramed(skinnedPoints(rec.mesh, { max: 4000 }), { fill: opts.fill ?? 0.75, grey: true, mesh: rec.mesh, greyMeshes: own.length ? own : [rec.mesh], body: own.length ? own : [rec.mesh] }) };
    } finally {
      if (saved) applyPose(rec.bones, saved);
    }
  };

  P.util = { comp, worldOf, traverse, topOf, visibleChain, labelOf, skinnedPoints, dominatedBy, snapshotPose, applyPose, recFor, skinnedIn, viewOf, bodyOf };

  // ---------------------------------------------------------------- the devtools hook
  try {
    let target = win.__THREE_DEVTOOLS__;
    if (!target || typeof target.addEventListener !== 'function') {
      target = new win.EventTarget();
      win.__THREE_DEVTOOLS__ = target;
    }
    target.addEventListener('register', (e) => {
      P.revision = (e && e.detail && e.detail.revision) || P.revision;
    });
    target.addEventListener('observe', (e) => {
      try {
        observe(e && e.detail);
      } catch (err) {
        note(err);
      }
    });
  } catch (e) {
    note(e);
  }
  return P;
};
