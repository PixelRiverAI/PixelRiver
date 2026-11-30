// Held objects in pixelriver model check (a hold bug caught at the asset: a sidearm with no grip, no
// muzzle and a length of 1 m has to be posed by hand beside an open palm). From the .glb alone: its marker nodes
// (empties named grip, muzzle, support or fore: the names the hold check and the kit's hold helper read), the grip and
// muzzle estimated from its shape when it has none (the hold probe's estimate: the longest axis is the bore, the
// narrower third along the next axis is the grip, in the rear 45%), and its size against the hand that holds it.
import type { Gltf } from './glb.mts';
import { readAccessor } from './glb.mts';
import { field, isInt } from './guards.mts';
import { apply, parentsOf, worldOf as worldAt } from './glb-math.mts';

/** The marker a node's name makes (the hold probe's names, hold-probe.mts): grip, muzzle, support, or null. */
export function markerKind(name: unknown): 'grip' | 'muzzle' | 'support' | null {
  const nm = String(name ?? '');
  if (/grip/i.test(nm) && !/fore.?grip/i.test(nm)) return 'grip';
  if (/muzzle|bore|barrel.?end/i.test(nm)) return 'muzzle';
  if (/support|fore.?grip|handguard|^fore$|fore[_.\s-]?end|forehand|off.?hand/i.test(nm)) return 'support';
  return null;
}

/**
 * What a held thing is from its name or the Holds line, and how long it is (m, for a 1.75 m holder; scaled by the
 * holder's height). `muzzle`: it fires, so it needs a muzzle marker too. Checked in order.
 */
export const HELD_KINDS = Object.freeze([
  { kind: 'pistol', rx: /pistol|sidearm|hand.?gun|revolver|blaster|taser|flare.?gun/i, length: [0.15, 0.36], muzzle: true },
  { kind: 'long gun', rx: /rifle|carbine|shotgun|smg|sub.?machine|sniper|musket|launcher|minigun|machine.?gun|assault/i, length: [0.6, 1.4], muzzle: true },
  { kind: 'torch', rx: /torch|flash.?light|lantern|lamp/i, length: [0.12, 0.5], muzzle: false },
  { kind: 'blade', rx: /knife|dagger|machete|cleaver/i, length: [0.15, 0.55], muzzle: false },
  { kind: 'sword', rx: /sword|katana|sabre|saber|blade/i, length: [0.55, 1.5], muzzle: false },
  { kind: 'hafted', rx: /axe|hammer|mace|club|bat|crowbar|wrench|pickaxe/i, length: [0.3, 1.1], muzzle: false },
  { kind: 'pole', rx: /staff|spear|pike|halberd|polearm|broom/i, length: [1.1, 2.6], muzzle: false },
  { kind: 'gun', rx: /gun|weapon/i, length: [0.15, 1.4], muzzle: true },
]);

/** The kind of held thing a name (file stem, or the Holds line's words for it) says, or null. */
export const heldKind = (text: unknown) => HELD_KINDS.find((k) => k.rx.test(String(text ?? ''))) ?? null;

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const centroid = (ps: readonly number[][]): number[] | null => (ps.length ? [0, 1, 2].map((k) => ps.reduce((s, p) => s + p[k], 0) / ps.length) : null);
const AXES = ['x', 'y', 'z'];
/** Points sampled from all of a held model's primitives together: the estimate needs the shape, not every vertex. */
export const HELD_SAMPLE_POINTS = 60000;
/** [min, max] of one coordinate over many points (plain loops: spreading 100k+ values into Math.min overflows the stack). */
function rangeOf(ps: readonly number[][], k: number): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of ps) {
    if (p[k] < lo) lo = p[k];
    if (p[k] > hi) hi = p[k];
  }
  return [lo, hi];
}

/**
 * The held-object facts of a parsed .glb: its marker nodes (world positions), the size of what it draws (world, in the
 * file's units), and, from the vertices, the bore axis, the muzzle end and the grip (the estimate the hold check uses
 * when markers are missing). null when it draws nothing.
 *   `gripUp`: the unit direction up the handle (a grip marker's +Y), from the grip's bottom to its top
 */
export function heldInfo(gltf: Gltf, bin: Buffer): {
  markers: Record<string, { node: string; at: number[] }>; size: number[]; length: number;
  estimate: { bore: string; grip: number[] | null; muzzle: number[]; gripHeight: number | null; gripUp: number[] };
} | null {
  const nodes: unknown[] = Array.isArray(gltf.nodes) ? gltf.nodes : [];
  const parent = parentsOf(nodes);
  const W = new Map<number, number[]>();
  const worldOf = (i: number): number[] => {
    if (!W.has(i)) W.set(i, worldAt(nodes, parent, i));
    return W.get(i)!;
  };
  const joints = new Set((gltf.skins ?? []).flatMap((s: unknown) => field(s, 'joints') ?? []));
  const markers: Record<string, { node: string; at: number[] }> = {};
  nodes.forEach((n, i) => {
    if (Number.isInteger(field(n, 'mesh')) || joints.has(i) || Number.isInteger(field(n, 'camera'))) return;
    const kind = markerKind(field(n, 'name'));
    if (kind && !markers[kind]) {
      const m = worldOf(i);
      markers[kind] = { node: String(field(n, 'name')), at: [r3(m[12]), r3(m[13]), r3(m[14])] };
    }
  });
  // every primitive's positions, then one stride over the total: at most about HELD_SAMPLE_POINTS points, however many
  // primitives a multi-material model has
  const prims: Array<{ m: number[]; acc: NonNullable<ReturnType<typeof readAccessor>> }> = [];
  nodes.forEach((n, i) => {
    const meshIndex = field(n, 'mesh');
    const mesh = isInt(meshIndex) ? field(gltf.meshes, meshIndex) : null;
    if (!mesh || Number.isInteger(field(n, 'skin'))) return;
    const m = worldOf(i);
    for (const prim of mesh.primitives ?? []) {
      const acc = readAccessor(gltf, bin, prim.attributes?.POSITION);
      if (acc && acc.size === 3) prims.push({ m, acc });
    }
  });
  const total = prims.reduce((s, p) => s + p.acc.count, 0);
  const step = Math.max(1, Math.ceil(total / HELD_SAMPLE_POINTS));
  const pts: number[][] = [];
  for (const { m, acc } of prims) for (let k = 0; k < acc.count; k += step) pts.push(apply(m, acc.rows[k]));
  if (pts.length < 8) return null;
  const ranges = [0, 1, 2].map((k) => rangeOf(pts, k));
  const lo = ranges.map((r) => r[0]);
  const hi = ranges.map((r) => r[1]);
  const ext = hi.map((h, k) => h - lo[k]);
  const [L, H] = [0, 1, 2].sort((a, b) => ext[b] - ext[a]);
  const span = (pred: (p: number[]) => boolean) => {
    let a = Infinity;
    let b = -Infinity;
    for (const p of pts) {
      if (!pred(p)) continue;
      a = Math.min(a, p[L]);
      b = Math.max(b, p[L]);
    }
    return b > a ? b - a : 0;
  };
  // the grip end along H: the third whose span along the bore is shorter (a grip is narrow; the slide or barrel runs long)
  const sH = span((p) => p[H] < lo[H] + ext[H] / 3) <= span((p) => p[H] > hi[H] - ext[H] / 3) ? -1 : 1;
  const hgt = (p: number[]) => (sH < 0 ? (p[H] - lo[H]) / ext[H] : (hi[H] - p[H]) / ext[H]); // 0 grip end, 1 top
  const gripBand = pts.filter((p) => hgt(p) < 0.4);
  const gc = centroid(gripBand);
  // the muzzle is the bore's end away from the grip (a marker, when there is one, decides)
  const mid = (lo[L] + hi[L]) / 2;
  let sL = gc && gc[L] < mid ? 1 : -1;
  if (markers.muzzle) sL = markers.muzzle.at[L] >= mid ? 1 : -1;
  const u = (p: number[]) => (sL > 0 ? (p[L] - lo[L]) / ext[L] : (hi[L] - p[L]) / ext[L]); // 0 rear, 1 muzzle
  const grip = centroid(pts.filter((p) => hgt(p) < 0.4 && u(p) < 0.45));
  const front = centroid(pts.filter((p) => u(p) > 0.96)) ?? (() => {
    const p = lo.map((v, k) => (v + hi[k]) / 2);
    p[L] = sL > 0 ? hi[L] : lo[L];
    return p;
  })();
  const gripPts = pts.filter((p) => hgt(p) < 0.4 && u(p) < 0.45);
  const gripRange = gripPts.length ? rangeOf(gripPts, H) : null;
  const gripHeight = gripRange ? gripRange[1] - gripRange[0] : null;
  // up the handle (a grip marker's +Y): from the grip's bottom band to its top band, as the hold probe estimates it (a
  // raked grip leans), else the axis across the bore toward the top
  const bot = centroid(pts.filter((p) => hgt(p) < 0.12 && u(p) < 0.45));
  const top = centroid(pts.filter((p) => hgt(p) > 0.3 && hgt(p) < 0.45 && u(p) < 0.45));
  const rise = bot && top ? [0, 1, 2].map((k) => top[k] - bot[k]) : null;
  const riseLen = rise ? Math.hypot(...rise) : 0;
  const gripUp = riseLen > ext[H] * 0.05 ? rise.map((v) => v / riseLen) : [0, 1, 2].map((k) => (k === H ? (sH < 0 ? 1 : -1) : 0));
  return {
    markers,
    size: ext.map(r3),
    length: r3(ext[L]),
    estimate: {
      bore: `${sL > 0 ? '+' : '-'}${AXES[L].toUpperCase()}`,
      grip: grip ? grip.map(r3) : null,
      muzzle: front.map(r3),
      gripHeight: gripHeight === null ? null : r3(gripHeight),
      gripUp: gripUp.map(r3),
    },
  };
}

const pt = (a: readonly number[]) => `(${a.map((n) => Math.round(n * 1000) / 1000).join(', ')})`;

/**
 * Findings for a held model: held-markers-missing (no grip marker, or a firing weapon with no muzzle marker: with
 * the estimated points to put them at) and held-scale-off (its length against what its kind measures in the hand of a
 * holder that tall).
 *   `name`: the file's name; `file`: its project-relative path (the fix lines' pixelriver model mark commands name it);
 *   `holds`: the Holds line naming it; `holder`: the holding models' files ("a and b"), `plural` when several
 */
export function heldFindings(info: ReturnType<typeof heldInfo>, ctx: { name: string; file?: string; holds: string | null; holder?: string | null; holderHeight?: number | null; plural?: boolean; from?: string | null }): Array<{ level: 'warning' | 'note'; code: string; message: string }> {
  const out: Array<{ level: 'warning' | 'note'; code: string; message: string }> = [];
  if (!info) return out;
  const kind = heldKind(ctx.name) ?? heldKind(ctx.holds);
  const who = ctx.holder ? `${ctx.holder}${ctx.holderHeight ? ` (${ctx.holderHeight} m)` : ''}` : 'its holder';
  const from = ctx.from ? ` (${ctx.from})` : '';
  const file = String(ctx.file ?? ctx.name ?? '<file.glb>');
  const arg = /[\s"]/.test(file) ? `"${file.replace(/"/g, '')}"` : file;
  const need = ['grip', ...(kind?.muzzle ? ['muzzle'] : [])].filter((k) => !info.markers[k]);
  if (need.length) {
    const est = [
      ...(need.includes('grip') && info.estimate.grip ? [`grip about ${pt(info.estimate.grip)}`] : []),
      ...(need.includes('muzzle') ? [`muzzle about ${pt(info.estimate.muzzle)}`] : []),
    ];
    out.push({
      level: 'warning',
      code: 'held-markers-missing',
      message: `${who} ${ctx.plural ? 'hold' : 'holds'} it${from}, but it has no ${need.join(' or ')} marker (an empty node named ${need.join(' / ')}${kind?.muzzle ? '; "fore" for the support hand of a two-handed hold' : ''}): the game can only pose it by guesswork beside the hand. Estimated from its shape, in the file's units: ${est.join(', ')}, bore along ${info.estimate.bore}. Write them into the file with pixelriver model mark ${arg} --from-estimate (or ${need.map((k) => `--${k} x,y,z`).join(' ')} where the estimate is off: the grip at the centre of the handle, the muzzle at the bore's end; only the file's JSON changes, and its provenance records the step), else add the empties in Blender (grip with +Y running up the handle) or at load with the kit's three-hold addMarkers(); then hang it from the hand with three-hold attachHeld() and measure it with pixelriver hold check`,
    });
  }
  if (kind) {
    const scale = (ctx.holderHeight && ctx.holderHeight > 0 ? ctx.holderHeight : 1.75) / 1.75;
    const band = kind.length.map((v) => Math.round(v * scale * 100) / 100);
    if (info.length < band[0] * 0.8 || info.length > band[1] * 1.25) {
      const factor = Math.round((((band[0] + band[1]) / 2) / info.length) * 100) / 100;
      out.push({
        level: 'warning',
        code: 'held-scale-off',
        message: `it is ${info.length} m long (bounds ${info.size.join(' x ')}) as a ${kind.kind} held by ${who}, which wants about ${band[0]}-${band[1]} m in that hand: at this size the grip cannot fit the palm, so a game scales it at load (about ${factor}x) and every marker and offset with it. Make it real size in the file with pixelriver model mark ${arg} --scale ${factor} (a scale node above the model: its vertex data is untouched; then drop the game's own load-time scale of it), or re-export it at real size (Blender: scale, then apply the scale): the kit's three-hold attachHeld() cancels the hand bone's own scale (0.01 on a Meshy or Mixamo armature, bones in cm) and keeps the size a model is drawn at, so a real-size model hangs from the hand at 1:1 on any rig; game.holds reports its drawn length (lengthM)`,
      });
    }
  }
  return out;
}
