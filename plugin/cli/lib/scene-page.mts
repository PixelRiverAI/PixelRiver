// `pixelriver scene page [<scene>] [--png]`: the owner's look-progress page, from the committed scenes store. For each
// scene: the target beside the latest capture with a strip of every round's capture, the scores per lens over the
// rounds, the region closeness trend (0-100, higher is closer), the hero elements, the open gaps of the latest round
// and the Game Targets line. Plain words, no tool branding, no remote URL, every review text escaped. Its look is the
// UI kit's (ui-kit.mts: tokens and the document layer) with no header and no mark, plus the page's own rules.
// It is written twice from one renderer: as files (.pixelriver/scene/page/index.html with img/ beside it, so it opens from
// disk and `--png` screenshots it for the owner's phone), and as the read-only page kind `scene` on the local page
// server (reopenable, on a port of its own so the address stays the same round after round; its `api/data` answers
// the latest round, and an open tab reloads itself when a new round is recorded). `pixelriver scene record` rewrites the
// files when they exist.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { resizeToHeight } from './compare.mts';
import { isRecord } from './guards.mts';
import { aimText, checkTargets, readTargets, trendPasses } from './game-targets.mts';
import { CliError } from './output.mts';
import { isInsideRel, toPosix } from './paths.mts';
import { decodePng, encodePng } from './png.mts';
import { readProject } from './project.mts';
import { gainOf, isFull, LENSES, rendererStep, stopVerdict } from './scene-record.mts';
import { readScenes, SCENE_DIR, heroRegions, sceneTarget } from './scene-store.mts';
import { jsonForScript } from './review-kit.mts';
import { escapeHtml, registerPageKind, visibleHtml } from './services/pages.mts';
import { UI_CSS } from './ui-kit.mts';
import type { ResolvedPlaywright } from './resolve-playwright.mts';
import type { PageKindSpec } from './services/pages.mts';

export const PAGE_KIND = 'scene';
export const PAGE_DIR = path.join(SCENE_DIR, 'page');
/** Thumbnail heights: the lead and the latest capture, and each round in the strip. */
const BIG_H = 360;
const THUMB_H = 180;
export const PNG_WIDTH = 900;
const MAX_GAPS = 12;
/** Columns in the score tables: the newest rounds. The strip holds the ones among them that have a capture. */
const STRIP_ROUNDS = 12;
/** A finite number from the store, else null (a hand-edited field never reaches the page as markup). */
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const clip = (s: unknown, n: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const t = visibleHtml;
const a = escapeHtml;

/** A hero element's judged score and cap in one round, and the techniques the review found. */
type PageHero = { score: number | null; cap: number | null; techniques: Record<string, unknown> };

/** One round of a scene as the page reads it: the store's fields, each checked or defaulted. */
type PageRound = {
  n: number;
  at: unknown;
  commit: unknown;
  renderer: string | null;
  rendererKey: string | null;
  mean: number | null;
  lenses: Record<string, unknown>;
  regions: Record<string, unknown> | null;
  gaps: number;
  high: number;
  top: Array<Record<string, unknown>>;
  heroes: Record<string, PageHero> | null;
  capture: boolean;
};

/** One scene of the page: its rounds, regions, heroes and the stop rule in the owner's words. */
type PageScene = {
  id: string;
  lead: string | null;
  rounds: PageRound[];
  captured: number;
  regions: string[];
  heroes: Array<{ name: string; techniques: string[] }>;
  stop: string | null;
  stopRule: { gain: unknown; why: string | null; reached: boolean } | null;
};

/**
 * Everything the page shows, from the stores: each scene with its rounds, regions, heroes and stop line, the Game Targets
 * line, and the image files the page needs (absolute sources, keyed). A round's capture outside the project is not read.
 */
export function pageData(root: string): { title: string; scenes: PageScene[]; targets: string | null; images: Array<{ key: string; src: string; height: number }>; latest: string } {
  let title = path.basename(root);
  try {
    title = readProject(root)?.title || title;
  } catch {
    // no project file: the folder's name
  }
  const read = readScenes(root);
  const all = read.ok && read.data ? read.data.scenes : {};
  const images = [];
  const scenes = [];
  const captureOf = (r: Record<string, unknown>) => {
    if (typeof r.capture !== 'string' || !r.capture) return null;
    const abs = path.resolve(root, r.capture);
    return isInsideRel(path.relative(root, abs)) && existsSync(abs) ? abs : null;
  };
  for (const id of Object.keys(all)) {
    const s = all[id];
    const lead = sceneTarget(root, s);
    const rounds = [...(s.rounds ?? [])].sort((x, y) => x.n - y.n);
    if (lead) images.push({ key: `${id}-lead`, src: lead.abs, height: BIG_H });
    // the strip's rounds: the ones with a capture among the newest STRIP_ROUNDS rounds (the tables' columns), each with
    // a thumbnail and a big image; when none of those has a capture, the newest captured round alone, for the picture
    // beside the target
    // the filter keeps the rounds captureOf gave a path (a non-empty string, else null)
    const captured = rounds.map((r) => ({ r, cap: captureOf(r) })).filter((x) => x.cap) as Array<{ r: (typeof rounds)[number]; cap: string }>;
    const recent = new Set(rounds.slice(-STRIP_ROUNDS));
    const among = captured.filter((x) => recent.has(x.r));
    const strip = among.length ? among : captured.slice(-1);
    for (const { r, cap } of strip) images.push({ key: `${id}-r${r.n}`, src: cap, height: THUMB_H }, { key: `${id}-r${r.n}-big`, src: cap, height: BIG_H });
    const inStrip = new Set(strip.map((x) => x.r));
    // the stop rule in the owner's words (the verdict's line is for the agent: it names commands): `stop` is the rule
    // as one sentence, `stopRule` its parts, which the page writes its line from
    let stop = null;
    let stopRule = null;
    try {
      const v = stopVerdict(s, id);
      const reached = Boolean(v.met || v.wouldMeet);
      stop = `When to move on: after two full rounds in a row each gain less than +${v.rule.gain}${v.rule.override && v.rule.why ? ` (set from "${clip(v.rule.why, 160)}")` : ' (the default)'}. ${reached ? 'Reached: time to decide whether to move on to the next scene.' : 'Not reached yet.'}`;
      stopRule = { gain: v.rule.gain, why: v.rule.override && v.rule.why ? clip(v.rule.why, 160) : null, reached };
    } catch {
      stop = null;
    }
    scenes.push({
      id,
      lead: lead?.rel ?? null,
      rounds: rounds.map((r) => ({
        n: r.n,
        at: r.at ?? null,
        commit: r.commit ?? null,
        renderer: r.renderer?.label ?? null,
        rendererKey: r.renderer?.key ?? null,
        mean: typeof r.mean === 'number' ? r.mean : null,
        lenses: isRecord(r.lenses) ? r.lenses : {},
        regions: isRecord(r.regions) ? r.regions : null,
        gaps: num(r.gaps) ?? 0,
        high: num(r.high) ?? 0,
        top: Array.isArray(r.top) ? r.top.slice(0, MAX_GAPS) : [],
        // the filter's isRecord(h) keeps the heroes whose value is a record
        heroes: isRecord(r.heroes) ? Object.fromEntries((Object.entries(r.heroes).filter(([, h]) => isRecord(h)) as Array<[string, Record<string, unknown>]>).map(([name, h]) => [name, { score: num(h.score), cap: num(h.cap), techniques: isRecord(h.techniques) ? h.techniques : {} }])) : null,
        capture: inStrip.has(r),
      })),
      captured: captured.length,
      regions: (s.regions ?? []).map((r) => r.name),
      // heroRegions keeps only the regions whose hero is a record with techniques (scene-store.mts:571)
      heroes: heroRegions(s).map((r) => ({ name: r.name, techniques: r.hero!.techniques })),
      stop,
      stopRule,
    });
  }
  let targets = null;
  const tr = readTargets(root);
  if (tr.ok && tr.data) {
    const c = checkTargets(tr.data);
    const checks = trendPasses(tr.data).length;
    const scored = tr.data.targets.filter((t) => t.state === 'accepted' && t.scores?.length).length;
    targets = c.accepted ? `${c.accepted} accepted targets${c.agentChoices.length ? ` (${c.agentChoices.length} builder's choices, not in the weighted score)` : ''}; ${checks ? `${checks} target check${checks === 1 ? '' : 's'}, weighted ${c.weighted.toFixed(1)} of 10` : scored ? `${scored} scored in scene reviews, no full target check yet` : 'never scored'}; aim ${aimText(c.aim)}${tr.data.aim ? '' : ' (the default)'}${!scored ? '' : c.aim.met ? ': met' : `: not met${c.aim.failing.length ? ` (${c.aim.failing.length} too low)` : ''}`}` : null;
  }
  const latest = scenes.map((s) => `${s.id}:${s.rounds.at(-1)?.n ?? 0}`).join(',');
  return { title, scenes, targets, images, latest };
}

/** A page round as scene-record's comparisons read it (its lens scores and renderer key). */
const asRound = (r: PageRound) => ({ n: r.n, lenses: r.lenses, renderer: r.rendererKey ? { key: r.rendererKey } : null });
const scoredCount = (r: PageRound) => Object.values(r.lenses ?? {}).filter((v) => typeof v === 'number').length;

/**
 * The change from the round before, as the CLI counts it (scene-record gainOf): over the disciplines both rounds
 * scored, never the raw means of rounds that scored different ones; and why it is not like for like.
 */
function changeText(prev: PageRound | null, last: PageRound | null) {
  if (!prev || typeof last?.mean !== 'number' || typeof prev.mean !== 'number') return '';
  const a = asRound(prev);
  const b = asRound(last);
  const g = gainOf(a, b);
  if (g.gain === null) return ` (no discipline in common with round ${prev.n})`;
  const why = [rendererStep(a, b) === 'changed' ? 'on another renderer' : '', !isFull(a) || !isFull(b) ? 'not like for like: not every discipline was scored in both' : ''].filter(Boolean);
  return ` (${g.gain >= 0 ? '+' : ''}${g.gain.toFixed(2)} from round ${prev.n}${g.same ? '' : ` over the ${g.common} disciplines both scored`}${why.length ? `; ${why.join('; ')}` : ''})`;
}

/**
 * The classes of a round's column, `back` rounds before the newest: `old` (all but the newest three) is left out on a
 * narrow screen, `mid` (all but the newest six) already on a medium one.
 */
const ageClass = (back: number) => `n${back >= 3 ? ' old' : ''}${back >= 6 ? ' mid' : ''}`;

/**
 * A score cell's classes from its value on the 0 to 10 scale: one hue that grows stronger towards 10 (`h1` from 5 to `h5` at 9
 * and over), `low` (an edge, no fill) under 5, none for a cell with no number; then its column's (`ageClass`).
 */
function heatClass(v: unknown, back = 0) {
  const step = typeof v !== 'number' || !Number.isFinite(v) ? '' : v < 5 ? ' low' : ` h${Math.min(5, Math.floor(v) - 4)}`;
  return `${ageClass(back)}${step}`;
}

/**
 * An inline SVG sparkline of numbers (nulls skipped), scaled to the values' own range so a plateau of small steps
 * shows: the range is at least `span` (a flat row draws a centred line), and the last point is marked.
 */
function sparkline(values: unknown[], { span = 0.5, w = 64, h = 20 } = {}) {
  // the filter drops the nulls: every point left is an index and a number
  const pts = values.map((v, i) => (num(v) !== null ? [i, v as number] : null)).filter(Boolean) as Array<[number, number]>;
  if (pts.length < 2) return '';
  const top = Math.max(...pts.map(([, v]) => v));
  const bottom = Math.min(...pts.map(([, v]) => v));
  const range = Math.max(span, top - bottom);
  const lo = (top + bottom) / 2 - range / 2;
  const n = Math.max(1, values.length - 1);
  const xy = pts.map(([i, v]) => [((i / n) * (w - 6) + 3).toFixed(1), (h - 3 - ((v - lo) / range) * (h - 6)).toFixed(1)]);
  // two points or more: the return above
  const [lx, ly] = xy.at(-1)!;
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><polyline fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" points="${xy.map((p) => p.join(',')).join(' ')}"/><circle cx="${lx}" cy="${ly}" r="2"/></svg>`;
}

const fmt = (v: unknown, d = 1) => (typeof v === 'number' ? v.toFixed(d) : '–');

/**
 * The last cell of a table row: the change from the row's first number to its last, signed and with `d` decimals
 * (`+3.0`, `-0.5`, `0.0`), then the row's sparkline. A row with fewer than two numbers shows a dash. `gain(first,
 * last)` gives the change between those two rounds when it is not the plain difference (null: a dash). A row whose
 * numbers do not start at the table's first round and end at its last says which rounds its change spans (a tooltip;
 * the legend names the table's).
 */
function changeCell(rounds: PageRound[], values: unknown[], d: number, span: number, gain: ((from: PageRound, to: PageRound) => number | null) | null = null) {
  const at = values.map((v, i) => (num(v) !== null ? i : -1)).filter((i) => i >= 0);
  if (at.length < 2) return '<td class="chg"><span class="d">–</span></td>';
  const i = at[0];
  const j = at.at(-1)!;
  // at holds the indexes of the values that are finite numbers
  const raw = gain ? gain(rounds[i], rounds[j]) : (values[j] as number) - (values[i] as number);
  const diff = raw === null ? null : Number(raw.toFixed(d));
  const own = i > 0 || j < rounds.length - 1 ? ` title="From round ${rounds[i].n} to round ${rounds[j].n}"` : '';
  return `<td class="chg"><span class="d"${own}>${diff === null ? '–' : `${diff > 0 ? '+' : ''}${(diff === 0 ? 0 : diff).toFixed(d)}`}</span>${sparkline(values, { span })}</td>`;
}

/**
 * The line under a score table: how to read the cells (true in the light and the dark theme), and the rounds the
 * Change column spans.
 */
const legend = (rounds: PageRound[], top: number, low: number) => `<p class="footnote">Stronger colour is closer to ${top}. A red edge marks a score under ${low}.${rounds.length > 1 ? ` Change is from round ${rounds[0].n} to round ${rounds.at(-1)!.n}.` : ''}</p>`;

// rounds is never empty: its only caller, cutNotes (scene-page.mts:253), passes the rounds before the newest keep of
// a list longer than keep
/** `round 1`, or `rounds 1 to 6`: the rounds of a list, by its first and last. */
const roundSpan = (rounds: PageRound[]) => (rounds.length === 1 ? `round ${rounds[0].n}` : `rounds ${rounds[0].n} to ${rounds.at(-1)!.n}`);

/**
 * The lines after a legend that only a narrow page shows (a window, or the 900 px picture): which of the table's rounds
 * it leaves out (`old` at 640 px and narrower, `mid` from there to 900 px). Nothing for a table every width shows whole.
 */
const cutNotes = (rounds: PageRound[]) => ([[3, 'old'], [6, 'mid']] as const).filter(([keep]) => rounds.length > keep).map(([keep, cls]) => `<p class="footnote cut cut-${cls}">Only the newest ${keep} rounds fit at this width: ${roundSpan(rounds.slice(0, -keep))} ${rounds.length - keep === 1 ? 'is' : 'are'} left out here.</p>`).join('');

/**
 * The colour key beside a score table's heading: one swatch per step, each with the score it starts at (`scale` 1
 * for 0 to 10, 10 for 0 to 100). The legend under the table says the same in words, so readers skip the key.
 */
const heatKey = (scale: number) => `<div class="key" aria-hidden="true"><span class="low">under ${5 * scale}</span>${[5, 6, 7, 8, 9].map((v, i) => `<span class="h${i + 1}">${v * scale}${i === 4 ? '+' : ''}</span>`).join('')}</div>`;

/** A score table's heading with its colour key at the other end of the line. */
const tableHead = (title: string, scale: number) => `<div class="hd"><h3>${title}</h3>${heatKey(scale)}</div>`;

/**
 * The stop rule as the page says it, from a scene's `stopRule` (HTML): what the owner does now, then the rule. A
 * scene with only the one-sentence `stop` shows that.
 */
function ruleLine(s: PageScene) {
  const r = s.stopRule;
  if (!isRecord(r) || num(r.gain) === null) return s.stop ? t(clip(s.stop, 400)) : '';
  const rule = `less than ${t(String(r.gain))} (${typeof r.why === 'string' && r.why ? `the rule set for this scene: "${t(clip(r.why, 160))}"` : 'the default rule'})`;
  return r.reached
    ? `<b>Time to decide:</b> two full rounds in a row each added ${rule}. Move on to the next scene, or keep going.`
    : `<b>Keep going:</b> move on once two full rounds in a row each add ${rule}.`;
}

/** What a round's renderer means for the owner, by its key (`software` or `gpu`); nothing for an unknown one. */
const RENDERER_WHY: Readonly<Record<string, string>> = Object.freeze({
  software: 'It draws without the graphics card, the same on every computer, so rounds compare like for like.',
  gpu: 'It draws on this computer\'s graphics card, so a capture can differ a little on another machine.',
});

/**
 * The page's own rules, after the kit's: the strip at the top (the page has no header), the title, a scene's summary
 * lines, the target beside the capture, the rounds to pick from (`.strip`: six to a row, and three to five rounds fill
 * the row; the picked one is tinted on the card's ground) and the note for an earlier one, the score
 * tables (`.heat`) with their colour key, the change column, the gaps, the card of a page with no scene, and the
 * line that ends a served page. A score step is one or two layers of the kit's heat tints, so neighbouring steps
 * differ at a glance in both themes and the number on the strongest still reads. A picked round's column (`.sel`) is
 * framed, and only its head is tinted, so its cells keep the colours of the key.
 */
const SCENE_CSS = `
body.doc::before{content:"";display:block;height:2px;background:var(--strip)}
.doc main{max-width:1040px}
.doc h1{margin-bottom:var(--sp-3);font-size:var(--fs-display);line-height:1.1;overflow-wrap:anywhere}
.doc h1+.card{margin-top:var(--sp-5)}
.card h2{overflow-wrap:anywhere}
.card>h2+p b{font-size:var(--fs-head);font-weight:600;line-height:1;font-variant-numeric:tabular-nums}
.card[data-scene]>h2+p+p.mute,.why,.meta{font-size:var(--fs-ui)}
.card p:has(+.why),.why{display:inline}
.card summary{color:var(--muted);font-size:var(--fs-ui);cursor:pointer;padding-block:5px}
.card details{font-size:var(--fs-ui)}
.doc .fresh{position:sticky;top:8px;z-index:1;padding:10px 14px;border:1px solid var(--accent-line);border-radius:var(--r-md);background:var(--surface-1);box-shadow:var(--shadow-md)}
.doc .fresh button{margin-left:8px}
.snapshot .strip::before{content:"Round history · static image";grid-column:1/-1;color:var(--muted);font-weight:600}
.snapshot .strip>button,.snapshot .strip>button[aria-pressed]{padding:0;border:none;border-radius:0;background:none;box-shadow:none}
.snapshot .strip .cap b,.snapshot .strip .cap>:first-child{font-size:var(--fs-read)}
.snapshot .strip [aria-pressed=true] .cap{border-bottom:3px solid currentColor}
.snapshot details{display:none}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:var(--sp-3);margin-top:var(--sp-4)}
.pair figure{margin:0;min-width:0}
.pair a{display:block;border-radius:var(--r-md);cursor:zoom-in}
.pair img{display:block;width:100%;height:auto;border-radius:var(--r-md);background:var(--surface-3)}
figcaption{margin-top:var(--sp-2);color:var(--text);font-size:var(--fs-small);font-weight:600}
.strip{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:var(--sp-2);margin-top:var(--sp-4)}
.strip button{display:flex;flex-direction:column;min-width:0;margin:0;padding:var(--sp-1);border:1px solid var(--line-strong);border-radius:var(--r-md);background:var(--surface-1);color:var(--muted);font:600 var(--fs-small)/1.35 var(--font-ui);font-variant-numeric:tabular-nums;text-align:left;cursor:pointer;transition:background var(--t-fast) var(--ease),border-color var(--t-fast) var(--ease),color var(--t-fast) var(--ease)}
.strip button:hover{border-color:var(--line-field);color:var(--text)}
.strip button[aria-pressed="true"]{border-color:var(--accent-line);background:linear-gradient(var(--accent-soft),var(--accent-soft)),var(--surface-1);box-shadow:0 0 0 1px var(--accent-line);color:var(--accent-text)}
.strip button:focus-visible{border-radius:var(--r-md)}
.strip img{display:block;width:100%;height:auto;border-radius:var(--r-sm)}
.strip .cap{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:0 var(--sp-2);padding:var(--sp-1) 2px 0}
.strip .cap>:first-child{font-size:var(--fs-micro);letter-spacing:.08em;text-transform:uppercase}
.strip .cap b{color:var(--text);font-size:var(--fs-ui);font-weight:600}
.strip .cap i{flex:1 0 100%;font-size:var(--fs-micro);font-style:normal;font-weight:400}
.ph{display:flex;align-items:center;justify-content:center;aspect-ratio:16/9;padding:var(--sp-2);border:1px dashed var(--line-strong);border-radius:var(--r-md);color:var(--muted);font-size:var(--fs-ui);text-align:center}
.strip .ph{padding:var(--sp-1);font-size:var(--fs-micro)}
.card [data-sel],.card [data-back]{margin:0;padding-left:var(--sp-3);border-left:2px solid var(--accent-line)}
.card [data-sel]{margin-top:var(--sp-3);color:var(--text);font-weight:600}
.card [data-back]{font-size:var(--fs-ui)}
.pair+.mute{margin:var(--sp-4) 0 0;font-size:var(--fs-ui)}
.mute+.strip{margin-top:var(--sp-2)}
.hd{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:var(--sp-2) var(--sp-4);margin:var(--sp-5) 0 var(--sp-2)}
.hd h3{margin:0}
.key{display:flex;color:var(--text);font:600 var(--fs-micro)/1 var(--font-ui);font-variant-numeric:tabular-nums}
.key span{min-width:var(--h-sm);padding:var(--sp-1) 6px;text-align:center}
.key .low{margin-right:var(--sp-1);color:var(--muted)}
.heat{table-layout:fixed;margin-top:var(--sp-2);font-size:var(--fs-read)}
.heat th:first-child{width:30%}
.heat.wide th:first-child{width:24%}
.heat td{vertical-align:middle}
.heat td:first-child{hyphens:auto}
.heat td.n,.heat th.n{padding-left:var(--sp-1);padding-right:var(--sp-1);text-align:center}
.heat td.h1,.key .h1{background-color:var(--heat-1)}
.heat td.h2,.key .h2{background-color:var(--heat-2);background-image:linear-gradient(var(--heat-1),var(--heat-1))}
.heat td.h3,.key .h3{background-color:var(--heat-4)}
.heat td.h4,.key .h4{background-color:var(--heat-4);background-image:linear-gradient(var(--heat-2),var(--heat-2))}
.heat td.h5,.key .h5{background-color:var(--heat-5);background-image:linear-gradient(var(--heat-2),var(--heat-2));font-weight:700}
.heat td.low,.key .low{box-shadow:inset 2px 0 0 var(--rej-edge)}
.heat .sel{box-shadow:inset 2px 0 0 var(--accent-line),inset -2px 0 0 var(--accent-line)}
.heat td.low.sel{box-shadow:inset 2px 0 0 var(--accent-line),inset 4px 0 0 var(--rej-edge),inset -2px 0 0 var(--accent-line)}
.heat th.sel{background-image:linear-gradient(var(--accent-soft),var(--accent-soft));color:var(--accent-text);box-shadow:inset 2px 0 0 var(--accent-line),inset -2px 0 0 var(--accent-line),inset 0 2px 0 var(--accent-line)}
.heat tr:last-child td.sel{box-shadow:inset 2px 0 0 var(--accent-line),inset -2px 0 0 var(--accent-line),inset 0 -2px 0 var(--accent-line)}
.heat tr:last-child td.low.sel{box-shadow:inset 2px 0 0 var(--accent-line),inset 4px 0 0 var(--rej-edge),inset -2px 0 0 var(--accent-line),inset 0 -2px 0 var(--accent-line)}
.heat tr.mean td{border-bottom:2px solid var(--line-strong)}
.heat tbody tr:hover>td:first-child,.heat tbody tr:hover>.chg{background-color:var(--hover)}
.heat .chg{width:136px;padding-left:var(--sp-3);white-space:nowrap;font-variant-numeric:tabular-nums}
.heat .d{display:inline-block;min-width:44px;text-align:right}
.spark{vertical-align:middle;margin-left:var(--sp-2);color:var(--muted)}
.spark circle{fill:var(--accent-text)}
.heat+.footnote{margin-top:var(--sp-2)}
.cut{display:none;margin-top:var(--sp-1)}
.gap{position:relative;min-height:22px;margin:var(--sp-3) 0;padding-left:92px}
.gap .pill{position:absolute;left:0;top:0}
.card:not([data-scene]){display:grid;grid-template-columns:1fr 1fr;gap:0 var(--sp-3);max-width:640px}
.card:not([data-scene])>*{grid-column:1/-1}
.card:not([data-scene])>p{margin:0 0 var(--sp-1)}
.card:not([data-scene])::before,.card:not([data-scene])::after{order:1;display:flex;align-items:center;justify-content:center;aspect-ratio:16/9;margin-top:var(--sp-4);padding:var(--sp-2);border:1px dashed var(--line-strong);border-radius:var(--r-md);color:var(--muted);font-size:var(--fs-small);text-align:center}
.card:not([data-scene])::before{content:"Target"}
.card:not([data-scene])::after{content:"Your game, round 1"}
.end{display:flex;align-items:flex-start;gap:var(--sp-2);margin:var(--sp-4) 0 0;color:var(--muted);font-size:var(--fs-ui)}
@media (min-width:641px){.few{max-width:640px}.few .heat th:first-child{width:auto}.few .heat th.n{width:120px}}
@media (max-width:900px){.heat .mid{display:none}.heat .mid.sel{display:table-cell}.cut-mid{display:block}}
@media (min-width:761px){.strip:has(>:nth-child(3):last-child){grid-template-columns:repeat(3,minmax(0,1fr))}.strip:has(>:nth-child(4):last-child){grid-template-columns:repeat(4,minmax(0,1fr))}.strip:has(>:nth-child(5):last-child){grid-template-columns:repeat(5,minmax(0,1fr))}}
@media (max-width:760px){.strip{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media (max-width:640px){.pair{grid-template-columns:1fr}.heat .old,.spark{display:none}.heat .old.sel{display:table-cell}.cut-mid{display:none}.cut-old{display:block}.heat{font-size:var(--fs-ui)}.heat th:first-child,.heat.wide th:first-child{width:auto}.heat td.n,.heat th.n{width:48px}.heat .chg{width:56px;padding-left:var(--sp-1);text-align:right}.heat .d{min-width:0}}
@media (max-width:400px){.heat td.n,.heat th.n{width:44px}}
`;

/**
 * The page HTML. `src(key)` gives an image's address (img/<key>.png from disk, f/<n> on the page server, null when
 * missing); `nonce` lets the page's one script run on the server.
 */
export function renderPage(data: ReturnType<typeof pageData>, { src, nonce = null, live = false }: { src: (key: string) => string | null; nonce?: string | null | false; live?: boolean }) {
  const img = (key: string, alt: string) => {
    const s = src(key);
    return s ? `<img src="${a(s)}" alt="${a(alt)}">` : `<div class="ph">${t(alt)}: image missing or unreadable</div>`;
  };
  // a large image is a link that opens it at its full size in a new tab
  const closer = (key: string, alt: string) => {
    const s = src(key);
    return s ? `<a href="${a(s)}" target="_blank" rel="noopener">${img(key, alt)}</a>` : img(key, alt);
  };
  const lead = [data.scenes.length ? `${data.scenes.length === 1 ? '1 scene reviewed against its target image' : `${data.scenes.length} scenes reviewed against their target images`}.` : '', data.targets ? `Game Targets: ${t(data.targets)}.` : ''].filter(Boolean);
  const parts = [`<h1>${t(data.title)}: look progress</h1>`];
  if (lead.length) parts.push(`<p class="lead">${lead.join(' ')}</p>`);
  if (!data.scenes.length) parts.push(`<section class="card"><h2>No scene reviewed yet</h2><p>Use Agent Chat to review a scene against its target image. The first round shows up here.</p>${live ? '<p class="mute">This page refreshes by itself.</p>' : ''}</section>`);
  for (const s of data.scenes) {
    const last = s.rounds.at(-1) ?? null;
    const prev = s.rounds.at(-2) ?? null;
    const scoped = last && !isFull(asRound(last)) ? ` <span class="mute">· ${scoredCount(last)} of ${LENSES.length} disciplines scored</span>` : '';
    parts.push(`<section class="card" id="${a(sectionId(s.id))}" data-scene="${a(s.id)}"><h2>${t(s.id)}</h2>`);
    parts.push(`<p>${last ? `<span class="mute">Latest · </span>Round ${last.n}: <b>${fmt(last.mean, 2)}</b> of 10${t(changeText(prev, last))}${scoped}${last.commit ? ` <span class="mute">· ${t(String(last.commit).slice(0, 7))}</span>` : ''}` : 'No round recorded yet.'}</p>`);
    // Keep the renderer available without pushing the comparison below the fold.
    if (last?.renderer) parts.push(`<details><summary>Renderer</summary><p class="mute">Rendered with ${t(last.renderer)}.</p>${Object.hasOwn(RENDERER_WHY, last.rendererKey ?? '') ? `\n<p class="mute why">${RENDERER_WHY[last.rendererKey!]}</p>` : ''}</details>`);
    const rule = ruleLine(s);
    if (rule) parts.push(`<p class="mute meta">${rule}</p>`);
    // the target beside the newest capture (the latest round's, else the newest round that has one), and a strip of the
    // captures of the rounds the tables show, so a round picked in the strip always has a column
    const cols = s.rounds.slice(-STRIP_ROUNDS);
    const readable = (r: PageRound) => r.capture && src(`${s.id}-r${r.n}-big`);
    const shown = s.rounds.filter(readable).at(-1) ?? null;
    const withCap = cols.filter(readable);
    // a shown round means the scene has rounds, so last is its newest
    const shownLabel = shown ? `Game, round ${shown.n}${shown === last ? '' : ` (round ${last!.n} has no capture)`}` : '';
    const earlier = shown && shown !== last;
    const selected = earlier ? `Round ${shown.n}${typeof shown.mean === 'number' ? ': ' + fmt(shown.mean, 2) + ' of 10' : ''}` : '';
    const selection = withCap.length ? `<p class="mute"${earlier ? '' : ' hidden'}>Selected · <span data-sel aria-live="polite"${earlier ? '' : ' hidden'}>${selected}</span></p>` : '';
    parts.push(`<div class="pair"><figure>${closer(`${s.id}-lead`, 'Target')}<figcaption>Target</figcaption></figure><figure>${shown ? closer(`${s.id}-r${shown.n}-big`, shownLabel) : '<div class="ph">No capture yet</div>'}<figcaption data-cap>${t(shownLabel)}</figcaption>${selection}</figure></div>`);
    if (withCap.length) {
      // the scene has rounds, so last is its newest
      // a round picked here shows its capture, its line under the strip and its column in the tables; each button is
      // the round's capture over its name (as the tables' heads write it) and its mean
      // above the strip, how many of the captured rounds it holds, when not all; a strip of three to five rounds fills
      // the row (the page's rules count its buttons)
      if (s.captured > withCap.length) parts.push(`<p class="mute">The newest ${withCap.length} of the ${s.captured} rounds with a capture.</p>`);
      parts.push(`<div class="strip" role="group" aria-label="Rounds" data-last="${last!.n}">`);
      for (const r of withCap) {
        const big = src(`${s.id}-r${r.n}-big`);
        parts.push(`<button type="button" data-big="${a(big ?? src(`${s.id}-r${r.n}`) ?? '')}" data-label="Game, round ${r.n}" aria-pressed="${r === shown ? 'true' : 'false'}" data-n="${r.n}" data-line="Round ${r.n}${typeof r.mean === 'number' ? `: ${fmt(r.mean, 2)} of 10` : ''}">${img(`${s.id}-r${r.n}`, `Round ${r.n}`)}<span class="cap"><span aria-hidden="true">r${r.n}</span><b>${fmt(r.mean, 2)}</b>${isFull(asRound(r)) ? '' : `<i>${scoredCount(r)} of ${LENSES.length} scored</i>`}</span></button>`);
      }
      // the line of an earlier round, and under it what on the page still describes the latest one
      parts.push('</div>', `<p class="mute" data-back${earlier ? '' : ' hidden'}>Open gaps refer to the latest round, ${last!.n}.</p>`);
    }
    if (s.rounds.length) {
      // scores per lens over rounds; a medium screen keeps the newest six rounds, a narrow one the newest three, and
      // both the change
      const head = (rounds: PageRound[]) => rounds.map((r, i) => `<th class="${ageClass(rounds.length - 1 - i)}" data-r="${r.n}" scope="col" aria-label="Round ${r.n}">r${r.n}</th>`).join('');
      const cells = (rounds: PageRound[], vals: unknown[], scale: number, text: (v: unknown) => string | number) => vals.map((v, i) => `<td class="${heatClass(typeof v === 'number' ? v / scale : null, rounds.length - 1 - i)}" data-r="${rounds[i].n}">${text(v)}</td>`).join('');
      const table = (rounds: PageRound[]) => `<table class="table heat${rounds.length > 8 ? ' wide' : ''}">`;
      // a table of one or two rounds is kept narrow (`few`), with its heading and legend, so its numbers stay by their names
      const block = (rounds: PageRound[]) => `<div class="tb${rounds.length < 3 ? ' few' : ''}">`;
      parts.push(`${block(cols)}${tableHead('Scores per discipline', 1)}${table(cols)}<thead><tr><th scope="col">Discipline</th>${head(cols)}<th class="chg" scope="col">Change</th></tr></thead><tbody>`);
      // the Mean row's change is counted like the headline's: over the disciplines both of its end rounds scored
      const means = cols.map((r) => r.mean);
      parts.push(`<tr class="mean"><td><b>Mean</b></td>${cells(cols, means, 1, (v) => `<b>${fmt(v, 2)}</b>`)}${changeCell(cols, means, 2, 0.5, (x, y) => gainOf(asRound(x), asRound(y)).gain)}</tr>`);
      for (const l of LENSES) {
        const vals = cols.map((r) => r.lenses[l.id]);
        parts.push(`<tr><td>${t(l.title)}</td>${cells(cols, vals, 1, (v) => fmt(v))}${changeCell(cols, vals, 1, 0.5)}</tr>`);
      }
      parts.push(`</tbody></table>${legend(cols, 10, 5)}${cutNotes(cols)}</div>`);
      // region closeness over rounds; a part marked as a hero says here what the mark means
      const withRegions = cols.filter((r) => r.regions);
      if (withRegions.length && s.regions.length) {
        const heroNote = s.regions.some((name) => s.heroes.some((h) => h.name === name)) ? ' A part marked <span class="pill">hero</span> is also judged on its techniques, under Hero elements.' : '';
        parts.push(`${block(withRegions)}${tableHead('How close each part is to the target', 10)}<p class="mute">0-100, higher is closer: a cue for the crops, not a score.${heroNote}</p>${table(withRegions)}<thead><tr><th scope="col">Part</th>${head(withRegions)}<th class="chg" scope="col">Change</th></tr></thead><tbody>`);
        for (const name of s.regions) {
          // withRegions kept the rounds with regions
          const vals = withRegions.map((r) => r.regions![name]);
          parts.push(`<tr><td>${t(name)}${s.heroes.some((h) => h.name === name) ? ' <span class="pill">hero</span>' : ''}</td>${cells(withRegions, vals, 10, (v) => (typeof v === 'number' ? v : '–'))}${changeCell(withRegions, vals, 0, 5)}</tr>`);
        }
        parts.push(`</tbody></table>${legend(withRegions, 100, 50)}${cutNotes(withRegions)}</div>`);
      }
    }
    if (s.heroes.length) {
      parts.push('<h3>Hero elements</h3><p class="mute">A hero element is judged on its techniques, apart from how close its crop is to the target.</p>');
      for (const h of s.heroes) {
        const judged = [...s.rounds].reverse().find((r) => r.heroes?.[h.name]);
        const j = judged?.heroes?.[h.name];
        parts.push(`<p><b>${t(h.name)}</b>${j ? `: ${fmt(j.score)} in round ${judged.n} (at most ${fmt(j.cap, 0)} until every technique shows)` : ': not judged yet'}<br><span class="mute">${h.techniques.map((x) => `${t(x)}${j?.techniques?.[x] ? ` (${t(j.techniques[x])})` : ''}`).join(' · ')}</span></p>`);
      }
    }
    if (last) {
      parts.push(`<h3>Open gaps, round ${last.n}</h3>`);
      if (!last.top.length) parts.push(`<p class="mute">${last.gaps} gap${last.gaps === 1 ? '' : 's'}, none at the highest priorities.</p>`);
      else {
        parts.push(`<p class="mute">${last.gaps} open gap${last.gaps === 1 ? '' : 's'}. The ${last.top.length} with the highest priority:</p>`);
        for (const g of last.top) parts.push(`<div class="gap"><span class="pill">${t(`priority ${g.priority ?? '?'}`)}</span> <b>${t(LENSES.find((l) => l.id === g.lens)?.title ?? g.lens)}</b>: ${t(clip(g.part, 200))}<br><span class="mute">${t(clip(g.game, 280))}</span></div>`);
        // the gaps the page does not list: where they are
        const rest = last.gaps - last.top.length;
        if (rest > 0) parts.push(`<p class="mute meta">The other ${rest} ${rest === 1 ? 'is' : 'are'} in round ${last.n}'s review. Request the full list in Agent Chat.</p>`);
      }
    }
    parts.push('</section>');
  }
  // Leave a selected capture and keyboard focus alone while new results arrive.
  if (live && data.scenes.length) {
    parts.unshift('<div class="fresh" role="status" hidden>New results available <button type="button" class="btn">Refresh</button></div>');
    parts.push('<p class="end"><span class="pill k-live">Live</span> Checking for new rounds.</p>');
  }
  // a round picked in the strip: its capture (and the link to it), the caption, its line when it is not the latest
  // round, and its column in the tables
  const script = `(()=>{for(const sec of document.querySelectorAll('[data-scene]')){const big=sec.querySelector('.pair figure:last-child img');const cap=sec.querySelector('[data-cap]');const line=sec.querySelector('[data-sel]');const back=sec.querySelector('[data-back]');const strip=sec.querySelector('.strip');for(const b of sec.querySelectorAll('.strip button')){b.addEventListener('click',()=>{if(!big||!b.dataset.big)return;big.src=b.dataset.big;big.alt=b.dataset.label;if(big.parentElement.tagName==='A')big.parentElement.href=b.dataset.big;if(cap)cap.textContent=b.dataset.label;for(const o of sec.querySelectorAll('.strip button'))o.setAttribute('aria-pressed',o===b?'true':'false');const earlier=b.dataset.n!==strip.dataset.last;if(line){line.textContent=b.dataset.line;line.hidden=line.parentElement.hidden=!earlier;}if(back)back.hidden=!earlier;for(const c of sec.querySelectorAll('[data-r]'))c.classList.toggle('sel',earlier&&c.dataset.r===b.dataset.n);});}}${live ? `const seen=${jsonForScript(data.latest)};const fresh=document.querySelector('.fresh');fresh?.querySelector('button').addEventListener('click',()=>location.reload());setInterval(()=>{if(document.hidden||fresh&&!fresh.hidden)return;fetch('api/data',{cache:'no-store'}).then((r)=>r.json()).then((d)=>{if(d&&typeof d.latest==='string'&&d.latest!==seen){if(fresh)fresh.hidden=false;else location.reload();}}).catch(()=>{});},15000);` : ''}})();`;
  const scriptTag = nonce === false ? '' : `<script${nonce ? ` nonce="${a(nonce)}"` : ''}>${script}</script>`;
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><title>${a(`${data.title}: look progress`)}</title><style>${UI_CSS}${SCENE_CSS}</style></head>\n<body class="doc"><main>${parts.join('\n')}</main>${scriptTag}</body></html>\n`;
}

/** The page's own files in its folder: data.json marks a folder as one this page wrote. */
export const PAGE_MARKER = 'look-progress';
const OWN_FILES = new Set(['index.html', 'data.json', 'img', 'progress.png']);

/** What an earlier page left in `dir` (its data.json), or null when the folder is not a page folder. */
function pageFolder(dir: string) {
  try {
    const d: unknown = JSON.parse(readFileSync(path.join(dir, 'data.json'), 'utf8'));
    return isRecord(d) && d.page === PAGE_MARKER ? d : null;
  } catch {
    return null;
  }
}

/**
 * Refuse an --out folder that holds other files (a game's public/ or its root: index.html replaced, img/ emptied),
 * unless an earlier page wrote it.
 */
function checkOut(dir: string) {
  if (existsSync(dir) && !statSync(dir).isDirectory()) throw new CliError(`refused: ${toPosix(dir)} is a file, and --out names the folder the page is written to`, 1, { error: { code: 'scene-page-out', fix: 'name an empty or new folder for --out, or leave --out out: .pixelriver/scene/page/' } });
  let names;
  try {
    names = readdirSync(dir);
  } catch {
    return null;
  }
  if (!names.length || pageFolder(dir)) return pageFolder(dir);
  const other = names.filter((n) => !OWN_FILES.has(n));
  throw new CliError(`refused: ${toPosix(dir)} already holds other files (${(other.length ? other : names).slice(0, 5).join(', ')}${names.length > 5 ? ', …' : ''}), and the page would write index.html, data.json and img/ there`, 1, { error: { code: 'scene-page-out', fix: 'name an empty or new folder for --out (or one an earlier pixelriver scene page wrote), or leave --out out: .pixelriver/scene/page/' } });
}

/** The section id of a scene on the page (`#scene-<id>` opens the page at it). */
export const sectionId = (id: unknown) => `scene-${String(id).replace(/[^a-z0-9-]/gi, '')}`;

/**
 * Write the page as files: <out>/index.html and <out>/img/<key>.png (resized), default .pixelriver/scene/page/, always for
 * every scene (the served page shows every scene from these files). An --out folder that holds anything else is
 * refused; only the images an earlier page listed in its data.json are ever removed, never a whole folder.
 */
export function writePageFiles(root: string, { out = null }: { out?: string | null } = {}): { dir: string; index: string; images: number; data: ReturnType<typeof pageData> } {
  const dir = out ?? path.join(root, PAGE_DIR);
  const before = out ? checkOut(dir) : pageFolder(dir);
  const imgDir = path.join(dir, 'img');
  mkdirSync(imgDir, { recursive: true });
  const data = pageData(root);
  const have = new Set<string>();
  const cache = new Map<string, ReturnType<typeof decodePng>>();
  for (const im of data.images) {
    try {
      let frame = cache.get(im.src);
      if (!frame) {
        frame = decodePng(readFileSync(im.src));
        cache.set(im.src, frame);
      }
      const small = frame.height > im.height ? resizeToHeight(frame, im.height) : frame;
      writeFileSync(path.join(imgDir, `${im.key}.png`), encodePng(small));
      have.add(im.key);
    } catch {
      // unreadable: a placeholder on the page
    }
  }
  // the images an earlier page wrote and this one does not: removed one by one, by the names it listed
  const listed = Array.isArray(before?.images) ? before.images.filter((k) => typeof k === 'string' && /^[\w.-]+$/.test(k)) : [];
  for (const k of listed) if (!have.has(k)) rmSync(path.join(imgDir, `${k}.png`), { force: true });
  const index = path.join(dir, 'index.html');
  writeFileSync(index, renderPage(data, { src: (k) => (have.has(k) ? `img/${k}.png` : null) }));
  writeFileSync(path.join(dir, 'data.json'), `${JSON.stringify({ page: PAGE_MARKER, latest: data.latest, scenes: data.scenes.map((s) => ({ id: s.id, rounds: s.rounds.length })), images: [...have] })}\n`);
  return { dir, index, images: have.size, data };
}

/** Rewrite the page's files when they exist (after a record), never failing the caller. */
export function refreshPageFiles(root: string) {
  try {
    if (existsSync(path.join(root, PAGE_DIR, 'index.html'))) return writePageFiles(root);
  } catch {
    // the page is a convenience: a failed refresh never fails a record
  }
  return null;
}

/**
 * A full-page PNG of the written page at `width` CSS px, through the game's Playwright (file://). A missing or broken
 * Chromium is a CliError that says how to install it, or why the build is not usable (launchWebgl, told the game
 * folder `dir` that `pw` was resolved for).
 * @returns the PNG's path
 */
export async function screenshotPage(index: string, { pw, out, width = PNG_WIDTH, dir = null }: { pw: ResolvedPlaywright; out: string; width?: number; dir?: string | null }): Promise<string> {
  // loaded here: the page server that serves this page kind never launches a browser
  const { launchWebgl } = await import('./playtest.mts');
  const browser = await launchWebgl(pw.chromium, {}, { pw, dir });
  try {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, colorScheme: 'light' });
    const page = await ctx.newPage();
    await page.goto(pathToFileURL(index).href, { waitUntil: 'load', timeout: 60_000 });
    // every image decoded and the title face loaded before the shot (a full-page shot of a half-loaded page shows grey
    // boxes and the fallback face)
    await page.waitForFunction(() => [...document.images].every((i) => i.complete), null, { timeout: 30_000 }).catch(() => {});
    await page.evaluate(() => document.fonts.ready.then(() => true)).catch(() => {});
    await page.evaluate(() => document.documentElement.classList.add('snapshot'));
    await page.screenshot({ path: out, fullPage: true });
    return out;
  } finally {
    await browser.close().catch(() => {});
  }
}

// ------------------------------------------------------------------------------------------------- the page kind

/** The page's served images, in a fixed order: the written img/ files of the data's keys. */
function servedImages(root: string, data: ReturnType<typeof pageData>) {
  const dir = path.join(root, PAGE_DIR, 'img');
  return data.images.map((im) => im.key).filter((k, i, all) => all.indexOf(k) === i && existsSync(path.join(dir, `${k}.png`)));
}

export const scenePageKind = Object.freeze({
  scripts: true,
  reopenable: true,
  stablePort: true,
  prepare(ctx) {
    ctx.state.root = ctx.cwd;
  },
  render(ctx) {
    const root = ctx.state.root ?? ctx.cwd;
    const data = pageData(root);
    const keys = servedImages(root, data);
    return renderPage(data, { src: (k) => (keys.includes(k) ? `f/${keys.indexOf(k)}` : null), nonce: ctx.nonce ?? null, live: true });
  },
  onSubmit() {
    return { html: '<!doctype html><title>Read-only</title><p>This page only shows progress.</p>', done: false };
  },
  files(ctx) {
    const root = ctx.state.root ?? ctx.cwd;
    return servedImages(root, pageData(root)).map((k) => path.join(root, PAGE_DIR, 'img', `${k}.png`));
  },
  api(name, _query, ctx) {
    if (name !== 'data') return undefined;
    const data = pageData(ctx.state.root ?? ctx.cwd);
    return { latest: data.latest, scenes: data.scenes.map((s) => ({ id: s.id, round: s.rounds.at(-1)?.n ?? null, mean: s.rounds.at(-1)?.mean ?? null })) };
  },
} satisfies PageKindSpec<{ root?: string }>);

registerPageKind(PAGE_KIND, scenePageKind);
