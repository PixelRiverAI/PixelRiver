// The pose a picture's one subject stands in, read from its silhouette alone (no model, no service): are its arms held
// away from the body (an A-pose or a T-pose, which an auto-rig needs to tell the arms from the torso), against the body or
// across it, or can it not tell. `pixel subject` prints it with the subject, and the image.subject step fails on it
// when its `pose` option asks (the 3D character recipe).
//
// What it measures, row by row across the subject's box (the opaque pixels; gaps of a pixel or two closed):
// - the axis: the mean column of the opaque pixels;
// - a neck: the narrowest row between 6% and 45% of the height, with a head above it at least NECK_HEAD times as wide
//   and shoulders below it (within a quarter of the height) at least NECK_SHOULDERS times as wide; never the window's
//   last row, where the figure is still narrowing (the head of a figure two or three heads tall reaches below 45%);
// - legs apart: in the lowest fifth, rows whose axis column is empty with the figure on both sides; the crotch is the
//   top of that stretch of rows;
// - the arm band: the rows from the shoulders (the first row below the neck that wide) down to the crotch (with no legs
//   apart, down 45% of what is left of the height). In each, the run of pixels on the axis is the torso (with any arm
//   that touches it); a run beside it, with empty pixels between, is an arm held away from the body;
// - `apart`: the share of the band's rows with such a run on both sides (an A-pose: most of them);
// - `reach`: the widest row from the neck down to the band's end against the torso's median width there (a T-pose's
//   arm line is three or more times the torso; arms at the sides make the band about as wide as the shoulders);
// - `flare`: the band's widest row against its narrowest below its top quarter (the shoulders' slope left out). Arms
//   against the sides keep the outline as wide all the way down; arms held out widen it somewhere, even where they
//   touch the body all along (short or thick arms, a cape behind them), which the runs alone cannot see.
//
// Spread: a figure (a neck, or legs apart) with reach of at least SPREAD_REACH, or apart of at least SPREAD_APART with
// the band's widest row SPREAD_OUT times its top quarter (hands farther out than the shoulders: arms hanging straight
// down beside a narrow waist are apart, not held out). Closed only when it is sure: a neck and legs apart, a figure at
// least CLOSED_TALL times as tall as wide, no row above the neck wider than the band's widest (arms held level or raised
// over a neck that hair or a scarf covers make the waist the narrowest row, and the band then lies below them), under
// CLOSED_APART of the band's rows with any arm apart, reach under CLOSED_REACH and flare under CLOSED_FLARE. Everything
// else cannot tell, and a check passes on it: a wrong refusal
// blocks a good picture, a wrong pass costs one model the rig check then fails.
//
// What it cannot see: a three-quarter or side view (one arm hides behind the body; a side view reads as closed only
// when its legs are apart), a cloak, cape or long coat that hides the arms or the legs, a figure under MIN_HEIGHT px
// tall, a figure two or three heads tall (its neck lies below the window: it cannot tell), a non-humanoid (four legs,
// a blob, a vehicle: no neck or no legs, so it cannot tell), arms folded in front of the body (the same silhouette as
// a short, thick T-pose, so it cannot tell), and arms held out but hidden from the shoulders to the hips by something
// exactly as wide (a pack, folded wings, sleeves or a cape cut square), whose outline is the one arms at the sides make.
import { ALPHA_THRESHOLD } from './sprite.mts';
import type { Box, Rgba } from './sprite-frames.mts';

/** The arms: held away from the body, against it or across it, or cannot tell. */
export type ArmsPose = 'spread' | 'closed' | 'unclear';
/**
 * What the pose measure read: the arms, the sentence that says why (no "; " in it when closed: a refusal quotes it), and
 * the measures behind it (null where not reached).
 */
export type PoseRead = { arms: ArmsPose; why: string; rows: number | null; apart: number | null; reach: number | null; flare: number | null };

/** The fewest rows a figure is read on: under this, a few pixels decide everything. */
export const MIN_HEIGHT = 40;
const NECK_HEAD = 1.15;
const NECK_SHOULDERS = 1.4;
/** The share of the lowest rows read for legs apart, and the share of them that must show the gap. */
const LEGS_ROWS = 0.2;
const LEGS_SHARE = 0.5;
export const SPREAD_REACH = 1.8;
export const SPREAD_APART = 0.3;
const SPREAD_OUT = 1.3;
export const CLOSED_REACH = 1.5;
export const CLOSED_APART = 0.1;
export const CLOSED_FLARE = 1.08;
const CLOSED_TALL = 1.5;
/** The fewest rows the arm band may have for a verdict. */
const MIN_BAND = 6;

type Run = { a: number; b: number };

const round2 = (n: number) => Math.round(n * 100) / 100;
const median = (xs: readonly number[]) => {
  const s = [...xs].sort((p, q) => p - q);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

/** The arms of the one subject in `box` of `frame` (its ground cleared), read from its silhouette. */
export function armsPose(frame: Rgba, box: Box): PoseRead {
  const H = box.height;
  const unclear = (why: string, rest: Partial<PoseRead> = {}): PoseRead => ({ arms: 'unclear', why, rows: null, apart: null, reach: null, flare: null, ...rest });
  if (H < MIN_HEIGHT) return unclear(`the subject is ${H} px tall, under the ${MIN_HEIGHT} its arms can be told from its body in`);
  const join = Math.max(1, Math.round(H / 150));
  // each row's runs of opaque pixels, box-relative, gaps of up to `join` px closed
  const rows: Run[][] = [];
  let sumX = 0;
  let count = 0;
  for (let y = 0; y < H; y++) {
    const runs: Run[] = [];
    for (let x = 0; x < box.width; x++) {
      if (frame.data[((box.y + y) * frame.width + box.x + x) * 4 + 3] < ALPHA_THRESHOLD) continue;
      sumX += x;
      count += 1;
      const last = runs.at(-1);
      if (last && x - last.b - 1 <= join) last.b = x;
      else runs.push({ a: x, b: x });
    }
    rows.push(runs);
  }
  if (!count) return unclear('the subject has no opaque pixels to read');
  const axis = Math.round(sumX / count);
  const width = rows.map((r) => (r.length ? r[r.length - 1].b - r[0].a + 1 : 0));
  // the neck: the narrowest row between 6% and 45% of the height, a head above it and shoulders below it
  let neck: number | null = null;
  {
    const lo = Math.round(0.06 * H);
    const hi = Math.round(0.45 * H);
    let n = -1;
    for (let y = lo; y <= hi; y++) if (width[y] > 0 && (n < 0 || width[y] < width[n])) n = y;
    // the window's last row is no neck: the figure still narrows there, its neck lower down (a figure two or three heads
    // tall), and what lies below that row is the head, not the shoulders
    if (n > 0 && n < hi) {
      const head = Math.max(...width.slice(0, n));
      const shoulders = Math.max(0, ...width.slice(n + 1, Math.min(H, n + 1 + Math.round(0.25 * H))));
      if (head >= NECK_HEAD * width[n] && shoulders >= NECK_SHOULDERS * width[n]) neck = n;
    }
  }
  // legs apart: rows whose axis column is empty with the figure on both sides
  const gapRow = (y: number) => rows[y].length > 1 && !rows[y].some((r) => r.a <= axis && r.b >= axis) && rows[y][0].b < axis && rows[y][rows[y].length - 1].a > axis;
  const lowest = Math.max(1, Math.round(LEGS_ROWS * H));
  let gaps = 0;
  for (let y = H - lowest; y < H; y++) if (gapRow(y)) gaps += 1;
  const legs = gaps >= LEGS_SHARE * lowest;
  let crotch: number | null = null;
  if (legs) {
    // up from the lowest gap row while the rows keep the gap
    let y = H - 1;
    while (y > 0 && !gapRow(y)) y -= 1;
    while (y > 0 && gapRow(y - 1)) y -= 1;
    crotch = y;
  }
  if (neck === null && !legs) return unclear('no head above a narrower neck and no legs apart: it may be no standing figure, or one in a cloak');
  const start = neck !== null ? (() => {
    let s = neck + 1;
    while (s < H - 1 && width[s] < NECK_SHOULDERS * width[neck]) s += 1;
    return s;
  })() : Math.round(0.2 * H);
  const end = crotch !== null ? crotch - 1 : start + Math.round(0.45 * (H - start));
  const band = end - start + 1;
  if (band < MIN_BAND) return unclear(`only ${Math.max(0, band)} rows lie between its shoulders and its hips`);
  let both = 0;
  let any = 0;
  const torso: number[] = [];
  for (let y = start; y <= end; y++) {
    const runs = rows[y];
    if (!runs.length) continue;
    // the torso: the run on the axis, else the one nearest it
    const dist = (r: Run) => (axis < r.a ? r.a - axis : axis > r.b ? axis - r.b : 0);
    const mid = runs.reduce((p, q) => (dist(q) < dist(p) ? q : p));
    torso.push(mid.b - mid.a + 1);
    const left = runs.some((r) => r.b < mid.a);
    const right = runs.some((r) => r.a > mid.b);
    if (left && right) both += 1;
    if (left || right) any += 1;
  }
  const t = median(torso);
  const widest = Math.max(...width.slice(neck !== null ? neck + 1 : start, end + 1));
  const reach = t ? round2(widest / t) : null;
  const apart = round2(both / band);
  // the band's outline: its widest row against its narrowest below its top quarter (where the shoulders slope in)
  const outline = width.slice(start, end + 1);
  const quarter = Math.max(1, Math.round(band / 4));
  const lower = outline.slice(quarter).filter((w) => w > 0);
  const flare = lower.length ? round2(Math.max(...outline) / Math.min(...lower)) : null;
  // hands held out lie farther out than the shoulders: the band's widest row against its top quarter's median width
  const shoulders = median(outline.slice(0, quarter));
  const outward = shoulders > 0 && Math.max(...outline) >= SPREAD_OUT * shoulders;
  const measured = { rows: band, apart, reach, flare };
  const said = `${both} of ${band} rows between the shoulders and the hips show both arms apart from the body (${any} one or both), the widest row there is ${reach ?? '?'} times the torso and ${flare ?? '?'} times the outline's narrowest`;
  if ((reach !== null && reach >= SPREAD_REACH) || (apart >= SPREAD_APART && outward)) return { arms: 'spread', why: said, ...measured };
  const tall = H >= CLOSED_TALL * box.width;
  const even = flare !== null && flare < CLOSED_FLARE;
  // nothing above the neck wider than the band: arms held level or raised there, over a neck hair or a scarf hides, make
  // the waist read as the neck and leave the band nothing of them (a big hat or hair is lost with them: it cannot tell)
  const above = neck !== null && Math.max(...width.slice(0, neck)) > Math.max(...outline);
  if (neck !== null && legs && tall && even && !above && any / band < CLOSED_APART && reach !== null && reach < CLOSED_REACH) return { arms: 'closed', why: said, ...measured };
  const missing = [
    neck === null ? 'no neck was found' : null,
    legs ? null : 'no legs apart were found',
    tall ? null : 'it is not tall enough for a figure with its arms down',
    even ? null : 'its outline widens or narrows down the band, as arms held out, a cape or a skirt make it',
    above ? 'a row above the neck is wider than the band, as arms held level or raised, a big hat or hair make it' : null,
    apart >= SPREAD_APART && !outward ? 'the arms apart hang straight down, the hands no farther out than the shoulders' : null,
  ].filter((m): m is string => m !== null);
  return { arms: 'unclear', why: `${said}${missing.length ? `: ${missing.join(', ')}` : ''}`, ...measured };
}
