// 4x4 matrix helpers for the .glb readers (glb.mts, glb-clips.mts, glb-held.mts, glb-mark.mts). Matrices are glTF's:
// column-major arrays of 16 numbers.
import { field } from './guards.mts';

/** The identity. */
export const I4 = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** a * b (4x4, column-major). */
export function mul(a: readonly number[], b: readonly number[]): number[] {
  const out: number[] = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
}

/** The inverse of a 4x4 (column-major), or null when it is singular. */
export function mInv(m: readonly number[]): number[] | null {
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m;
  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-20) return null;
  const d = 1 / det;
  return [
    (a11 * b11 - a12 * b10 + a13 * b09) * d,
    (a02 * b10 - a01 * b11 - a03 * b09) * d,
    (a31 * b05 - a32 * b04 + a33 * b03) * d,
    (a22 * b04 - a21 * b05 - a23 * b03) * d,
    (a12 * b08 - a10 * b11 - a13 * b07) * d,
    (a00 * b11 - a02 * b08 + a03 * b07) * d,
    (a32 * b02 - a30 * b05 - a33 * b01) * d,
    (a20 * b05 - a22 * b02 + a23 * b01) * d,
    (a10 * b10 - a11 * b08 + a13 * b06) * d,
    (a01 * b08 - a00 * b10 - a03 * b06) * d,
    (a30 * b04 - a31 * b02 + a33 * b00) * d,
    (a21 * b02 - a20 * b04 - a23 * b00) * d,
    (a11 * b07 - a10 * b09 - a12 * b06) * d,
    (a00 * b09 - a01 * b07 + a02 * b06) * d,
    (a31 * b01 - a30 * b03 - a32 * b00) * d,
    (a20 * b03 - a21 * b01 + a22 * b00) * d,
  ];
}

/** A node's local matrix: its `matrix` (16 finite numbers), else translation x rotation (quaternion) x scale (the glTF rule). */
export function localMatrix(node: unknown): number[] {
  const matrix = field(node, 'matrix');
  if (Array.isArray(matrix) && matrix.length === 16 && matrix.every(Number.isFinite)) return [...matrix];
  const translation = field(node, 'translation');
  const rotation = field(node, 'rotation');
  const scale = field(node, 'scale');
  const [tx, ty, tz] = Array.isArray(translation) ? translation : [0, 0, 0];
  const [x, y, z, w] = Array.isArray(rotation) ? rotation : [0, 0, 0, 1];
  const [sx, sy, sz] = Array.isArray(scale) ? scale : [1, 1, 1];
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

/** A point through a matrix. */
export const apply = (m: readonly number[], p: readonly number[]): number[] => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
/** A direction through a matrix (no translation). */
export const applyDir = (m: readonly number[], d: readonly number[]): number[] => [m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]];

/** Parent of each node index (the first parent listing it). */
export function parentsOf(nodes: readonly unknown[]): Map<number, number> {
  const parent = new Map<number, number>();
  nodes.forEach((nd, i) => {
    const children = field(nd, 'children');
    (Array.isArray(children) ? children : []).forEach((c) => Number.isInteger(c) && !parent.has(c) && parent.set(c, i));
  });
  return parent;
}

/** Node `i` and its ancestors, root first (at most 256 deep; a loop in the tree ends the chain). */
export function chainOf(parent: ReadonlyMap<number, number>, i: number): number[] {
  const chain: number[] = [];
  for (let k: number | undefined = i; k !== undefined && chain.length < 256 && !chain.includes(k); k = parent.get(k)) chain.unshift(k);
  return chain;
}

/** World matrix of node `i` (its parents' chain composed), or the identity for null. */
export function worldOf(nodes: readonly unknown[], parent: ReadonlyMap<number, number>, i: number | null | undefined): number[] {
  if (i === null || i === undefined) return [...I4];
  return chainOf(parent, i).reduce((acc, k) => mul(acc, localMatrix(nodes[k])), [...I4]);
}
