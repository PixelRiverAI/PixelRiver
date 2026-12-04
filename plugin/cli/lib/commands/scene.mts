// `pixelriver scene <set|regions|record|gaps|status|packet|page|variants|open|scope|note|show|assets|close>` (not `pixelriver
// scenario`): scene reviews as records. A scene is
// reviewed against its locked lead image; its named regions are measured against the lead at a matched scale (luma, hue,
// chroma, detail and a 0-100 closeness, with crop pairs), and each lens review round is recorded in
// pixelriver/targets/scenes.json with its wiki page, log line and stop rule (../scene-store.mts, ../scene-record.mts).
// `packet` builds a round's review packet and its workflow (../scene-packet.mts), `record <scene> <packet>`
// merges the reviewers' lens files and records a Game Targets pass, hero regions cap their scores (../hero-rules.mts),
// and `page` is the owner's look-progress page (../scene-page.mts).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { collectRepeated } from '../args.mts';
import { ASPECT_TOLERANCE } from '../compare.mts';
import { CliError, count, usage } from '../output.mts';
import { field } from '../guards.mts';
import { toPosix } from '../paths.mts';
import { decodePng } from '../png.mts';
import { findProjectRoot, readProject } from '../project.mts';
import { wikiRootFor } from '../wiki.mts';
import { pixelriverHome } from '../services/home.mts';
import { ensureScratch } from '../services/ledger.mts';
import { openBrowser, startDetachedPage, visibleText } from '../services/pages.mts';
import { PLAYWRIGHT_INSTALL_STEPS, resolvePlaywright } from '../resolve-playwright.mts';
import { checkReviewHeroes } from '../scene-hero.mts';
import { heroCrop, sceneFramingStates } from '../closeups.mts';
import { PAGE_KIND, PNG_WIDTH, refreshPageFiles, screenshotPage, sectionId, writePageFiles } from '../scene-page.mts';
import {
  SCENE_DIR, ageOf, editRegions, ensureScene, latestCapture, loadScenes, measureScene, parseGameRect, relockWarning, rendererOfCapture, requireScene, sceneTarget, setHero, setScene, staleRegions, stopRuleOf, updateScenes,
} from '../scene-store.mts';
import { haloOf, haloText, parseAccepts, parseGrid, parseRadii, profileOf, profileText, regressScene, regressText } from '../scene-regress.mts';
import { cmdVariants, VARIANTS_BOOLEANS } from './scene-variants.mts';
import { cmdFit, FIT_BOOLEANS } from './scene-fit.mts';
import {
  HIGH_PRIORITY, LENSES, LENS_GROUPS, aimLine, changeText, checkTargetScores, gapsMarkdown, importRounds, lensId, lookSummary, lookText, publishScene, recordPacket, recordRound, recordTargetPass, rendererStep,
  recordedFrom, requireReadableTargets, reviewParts, roundLines, sceneGaps, scenePage, stopVerdict, unrecordedText,
} from '../scene-record.mts';
import { redact, regionTargetLines } from '../scene-pass.mts';
import { roundLogHead, stopLineOf } from '../scene-stopped.mts';
import { plateauLines, recordPlateauLearning } from '../scene-plateau.mts';
import { SCENE_PASS_SUBCOMMANDS } from './scene-pass.mts';
import type { CommandContext } from './index.mts';
import type { Scene, SceneRound } from '../scene-store.mts';

/**
 * The command's context: `env` and `deps` are test seams (the environment the commands read; the packet's options, and
 * the page's Playwright, page server and browser).
 */
type SceneContext = CommandContext & {
  env?: Record<string, string | undefined>;
  deps?: { packet?: Partial<Parameters<typeof import('../scene-packet.mts').scenePacket>[0]>; resolvePlaywright?: typeof resolvePlaywright; startPage?: typeof startDetachedPage; openBrowser?: typeof openBrowser };
};
/** A region's (or the whole frame's) measured numbers, as measureScene gives them. */
type RegionStats = NonNullable<ReturnType<typeof measureScene>['frame']>['target'];

/** Flags that never take a value (registered in commands/index.mts). */
// gpu, preview and reuse-build are also scene variants' (./scene-variants.mts VARIANTS_BOOLEANS)
export const SCENE_BOOLEANS = Object.freeze([...new Set(['px', 'replace', 'gpu', 'png', 'all', ...VARIANTS_BOOLEANS, ...FIT_BOOLEANS])]);
const GLOBAL_FLAGS = Object.freeze(['json', 'cwd', 'help']);
const plain = (s: unknown, max = 200) => visibleText(String(s ?? '').replace(/\s+/g, ' ')).slice(0, max);
const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });
const shown = (root: string, abs: string) => toPosix(path.relative(root, abs)) || toPosix(abs);

// past checkFlags, each flag of `values` it was given is a string and each of `booleans` a boolean (or absent)
function checkFlags<V extends string = never, B extends string = never>(flags: CommandContext['flags'], { values = [], booleans = [] }: { values?: readonly V[] & readonly string[]; booleans?: readonly B[] & readonly string[] }, sub: string): asserts flags is CommandContext['flags'] & (string extends V | B ? unknown : { [K in V]?: string } & { [K in B]?: boolean }) {
  for (const [name, value] of Object.entries(flags)) {
    if (GLOBAL_FLAGS.includes(name)) continue;
    if (booleans.includes(name)) {
      if (typeof value !== 'boolean') usage(`--${name} takes no value`);
      continue;
    }
    if (values.includes(name)) {
      if (typeof value !== 'string' || value === '') usage(`--${name} needs a value`);
      continue;
    }
    const allowed = [...values, ...booleans].map((f) => `--${f}`);
    usage(`pixelriver scene ${sub} does not take --${plain(name, 40)}${allowed.length ? ` (it takes ${allowed.join(', ')} and --json)` : ' (only --json)'}`);
  }
}

function projectRoot(ctx: CommandContext) {
  const root = findProjectRoot(ctx.cwd);
  try {
    ensureScratch(root);
  } catch {
    // a read-only folder: the commands that write say so themselves
  }
  return root;
}

const repeated = (ctx: CommandContext, flag: string) => {
  const raw = collectRepeated(Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [], flag);
  if (raw.length) return raw;
  return typeof ctx.flags[flag] === 'string' ? [ctx.flags[flag]] : [];
};

const oneScene = (ctx: CommandContext, sub: string, more = '') => {
  const [id, ...extra] = ctx.argv;
  if (!id || extra.length) usage(`usage: pixelriver scene ${sub} <scene>${more}`);
  return id;
};

function safeWords(ctx: SceneContext, root: string, flag: string, value: string, lines: string[]): string;
function safeWords(ctx: SceneContext, root: string, flag: string, value: unknown, lines: string[]): string | null;
/**
 * A flag's free text as it may be stored: scenes.json, the scene's page and log.md are committed, so key-shaped text is
 * replaced first (../scene-pass.mts redact) and a line in `lines` says how many values were. Null when the flag is not text.
 */
function safeWords(ctx: SceneContext, root: string, flag: string, value: unknown, lines: string[]): string | null {
  if (typeof value !== 'string') return null;
  const r = redact(root, value, ctx.env ?? process.env);
  if (r.count) lines.push(`${count(r.count, 'value')} in --${flag} that looked like a key replaced with [redacted…]`);
  return r.text;
}

// ------------------------------------------------------------------------------------------------------- set

function cmdSet(ctx: SceneContext) {
  checkFlags(ctx.flags, { values: ['from-state', 'kind', 'milestone', 'script', 'shot', 'stop-gain', 'why', 'captures'] }, 'set');
  const id = oneScene(ctx, 'set', ' [--from-state <state>] [--kind <kind>] [--milestone M<n>] [--script <file.json>] [--shot <name>] [--stop-gain <n>|default --why "<words>"] [--captures <a.json,b.json>|none]');
  const root = projectRoot(ctx);
  const f = ctx.flags;
  // scenes.json is committed: key-shaped text in the stop rule's words is replaced first
  const why = typeof f.why === 'string' ? redact(root, f.why, ctx.env ?? process.env) : null;
  const r = setScene(root, id, {
    fromState: f['from-state'] ?? null,
    kind: f.kind ?? null,
    milestone: f.milestone ?? null,
    script: typeof f.script === 'string' ? toPosix(path.relative(root, path.resolve(ctx.cwd, f.script))) : null,
    shot: f.shot ?? null,
    stopGain: f['stop-gain'] ?? null,
    why: why ? why.text : f.why ?? null,
    captures: typeof f.captures === 'string' ? (f.captures === 'none' ? 'none' : f.captures.split(',').map((x) => x.trim()).filter(Boolean).map((x) => toPosix(path.relative(root, path.resolve(ctx.cwd, x))))) : null,
  });
  const s = r.scene;
  const target = sceneTarget(root, s);
  const stop = stopRuleOf(s);
  const lines = [
    `${id}: ${r.created ? 'new scene' : 'updated'}; lead ${target?.rel ?? s.fromState} (${s.kind}${s.milestone ? `, ${s.milestone}` : ''})`,
    `capture: ${s.capture?.script ? `${s.capture.script}, shot ${s.capture.shot ?? '(not set: --shot <name>)'}` : 'not set (--script <file.json> --shot <name>: the playtest script that frames the lead)'}${s.captureSet?.length ? `; the packet also runs ${s.captureSet.join(', ')}` : ''}`,
    ...r.notes,
    ...(why?.count ? [`${count(why.count, 'value')} in --why that looked like a key replaced with [redacted…]`] : []),
    stop.override
      ? `stop rule: two rounds in a row each gaining under +${stop.gain} on the same renderer (set for ${id}: "${plain(stop.why, 160)}")`
      : `no stop rule set for ${id}: once two full rounds in a row each gain under the default +${stop.gain} on one renderer, scene record says so and asks you to record the user's rule or ask them whether to move on (--stop-gain <n> --why "<their words>" sets one now)`,
    s.regions.length ? `regions: ${s.regions.map((x) => x.name).join(', ')}` : `next: name the parts that matter, pixelriver scene regions ${id} --add <name>=x,y,w,h --px (pixels of the lead)`,
  ];
  const warn = relockWarning(root, id, s);
  if (warn) lines.push(`warning: ${warn}`);
  // rounds recorded before the shot was known: an import again attaches their captures and renderers
  const folders = [...new Set(s.rounds.filter((x) => !x.capture).map((x) => importFolder(x)).filter(Boolean))];
  if ((f.script !== undefined || f.shot !== undefined) && s.capture?.shot && folders.length) {
    lines.push(`rounds without a capture: pixelriver scene record ${id} --import ${folders[0]} attaches their captures, regions and renderers${folders.length > 1 ? ` (also ${folders.slice(1).join(', ')})` : ''}`);
  } else lines.push(nextRoundLine(id, s));
  const pub = publishScene(root, id, { ifPublished: true });
  if (pub) lines.push(`page: ${pub.page} (re-rendered)`);
  return { data: { scene: id, created: r.created, ...s }, text: lines.join('\n') };
}

/**
 * How the next review round runs, for the next-step lines: the packet (captures, crops, close-ups, one brief per
 * reviewer, a workflow), once the scene's framing script and shot are set.
 */
export function nextRoundLine(id: string, scene: Scene, { lead = 'next round', capture = null }: { lead?: string; capture?: string | null } = {}) {
  const hand = `a hand review${capture ? ' of this capture' : ''}: pixelriver scene record ${id} <review.json>${capture ? ` --capture ${capture}` : ''}`;
  if (!scene?.capture?.script || !scene?.capture?.shot) return `${lead}: set the capture first (pixelriver scene set ${id} --script <file.json> --shot <name>), then pixelriver scene packet ${id} makes the round's packet (${hand})`;
  return `${lead}: pixelriver scene packet ${id} (captures, crop pairs, close-ups and one brief per reviewer), run its workflow.js, then pixelriver scene record ${id} <packet folder> (${hand})`;
}

/** Is a capture one a scene packet made (.pixelriver/scene/<scene>/r<n>/...): its round records it, never a hand review. */
const inPacket = (root: string, id: string, file: string) => {
  const rel = toPosix(path.relative(path.join(root, SCENE_DIR, id), file));
  return /^r\d{1,3}\//.test(rel);
};

/** The hero edit of a regions call: `--hero <name>` (or the one region --add names) with --techniques/--closeup/--crop. */
function heroFlags(ctx: CommandContext, add: string[]) {
  const f = ctx.flags;
  const any = ['techniques', 'closeup', 'crop'].some((k) => f[k] !== undefined);
  if (f.hero === undefined && !any) return null;
  let name = typeof f.hero === 'string' ? f.hero : null;
  if (!name) {
    if (add.length !== 1) usage('--techniques, --closeup and --crop make a region a hero element: name it with --hero <name> (or --add exactly one region)');
    name = /^([^=]+)=/.exec(add[0])?.[1] ?? null;
  }
  if (!name) usage('--hero <name> names the region to make a hero element');
  if (f.crop !== undefined && !(['region', 'frame'] as readonly unknown[]).includes(f.crop)) usage("--crop is region (the region's rect of each close-up frame) or frame (the whole frame: a close-up state of its own)");
  if (f.hero !== undefined && !any) usage(`--hero ${plain(name, 30)} needs --techniques "<technique>, <technique>, …" (or none), --closeup <setup scenario> or --crop`);
  return { name, opts: { techniques: typeof f.techniques === 'string' ? f.techniques : null, closeup: typeof f.closeup === 'string' ? f.closeup : null, crop: typeof f.crop === 'string' ? f.crop : null } };
}

/** The folder a round was imported from (".pixelriver/review-old" from its r<n>/review.json), or null. */
function importFolder(r: SceneRound) {
  const from = recordedFrom(r);
  return from && /\/r\d+\/review\.json$/.test(from) ? path.posix.dirname(path.posix.dirname(from)) : null;
}

// --------------------------------------------------------------------------------------------------- regions

const f1 = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const lumaText = (s: RegionStats) => `${s.mean.toFixed(1)} ${s.p10}/${s.p50}/${s.p90}/${s.p99}`;
const colourText = (s: RegionStats) => `${s.hex} C*${f1(s.chroma)} ${s.chroma < 1 ? 'neutral' : `h${s.hue}`}`;

/** One table row: luma mean p10/p50/p90/p99, colour, detail and closeness, target | capture. */
function regionRow(name: string, t: RegionStats, c: RegionStats, closeness: number, width: number) {
  const d = c.p50 - t.p50;
  const ratio = t.detail > 0 ? ` x${(c.detail / t.detail).toFixed(2)}` : '';
  return `${name.padEnd(width)}  luma ${lumaText(t)} | ${lumaText(c)} (p50 ${d >= 0 ? '+' : ''}${d})   colour ${colourText(t)} | ${colourText(c)}   detail ${t.detail.toFixed(2)} | ${c.detail.toFixed(2)}${ratio}   closeness ${closeness}`;
}

const REGIONS_FORM = ' [--add <name>=x,y,w,h [--px] [--game-rect x,y,w,h] [--note "<text>"]] [--remove <name>] [--hero <name> --techniques "<a>, <b>"|none [--closeup <setup scenario>] [--crop region|frame]] [--capture <png>] [--only a,b] [--out <dir>] [--profile rows|cols <region> [--bins <n>]] [--halo <region|x,y> [--radii 0,4,8,…]] [--shot <name>], or the regression check: --since <prev png|run folder|r<n>> [--capture <new>] [--shot <name>] [--grid 6x4] [--noise <png|folder>] [--accept <cell>="<why>"] [--all]';

/** `--profile rows|cols <region>` (also rows:<region>): the axis and the region, the region possibly the second positional. */
function profileSpec(ctx: CommandContext) {
  const raw = ctx.flags.profile;
  if (raw === undefined) return { profile: null, argv: ctx.argv };
  if (typeof raw !== 'string') usage('--profile takes rows or cols and a region: --profile cols falls');
  const m = /^(rows|cols)(?:[:=]([a-z0-9-]+))?$/.exec(raw);
  if (!m) usage(`--profile takes rows or cols and a region (got "${plain(raw, 30)}"): --profile cols falls`);
  if (m[2]) return { profile: { axis: m[1], region: m[2] }, argv: ctx.argv };
  if (ctx.argv.length !== 2) usage('--profile rows|cols <region>: name the region after the axis (--profile cols falls)');
  return { profile: { axis: m[1], region: ctx.argv[1] }, argv: [ctx.argv[0]] };
}

function cmdRegions(ctx: CommandContext) {
  checkFlags(ctx.flags, { values: ['add', 'remove', 'note', 'capture', 'only', 'out', 'game-rect', 'since', 'noise', 'grid', 'accept', 'shot', 'profile', 'bins', 'halo', 'radii', 'hero', 'techniques', 'closeup', 'crop'], booleans: ['px', 'all'] }, 'regions');
  const { profile, argv } = profileSpec(ctx);
  const id = oneScene({ ...ctx, argv }, 'regions', REGIONS_FORM);
  const root = projectRoot(ctx);
  const add = repeated(ctx, 'add');
  const remove = repeated(ctx, 'remove');
  const accept = repeated(ctx, 'accept');
  const f = ctx.flags;
  if (f.px && !add.length) usage('--px goes with --add (the rect in pixels of the lead; with --game-rect, that one in pixels of the capture)');
  if (f.note !== undefined && !add.length) usage('--note goes with --add');
  if (f['game-rect'] !== undefined && add.length !== 1) usage('--game-rect goes with one --add: the region\'s rect in the game\'s frame where its layout differs from the lead\'s');
  const halo = typeof f.halo === 'string' ? f.halo : null;
  if (f.halo !== undefined && !halo) usage('--halo takes a region or x,y in pixels of the capture: --halo lamp, or --halo 640,360');
  if (f.radii !== undefined && !halo) usage('--radii goes with --halo');
  if (f.since === undefined) {
    for (const k of ['noise', 'grid', 'all']) if (f[k] !== undefined) usage(`--${k} goes with --since (the regression check)`);
    if (f.shot !== undefined && !profile && !halo) usage('--shot goes with --since (the regression check), --profile or --halo: the screenshot framed like the lead');
    if (accept.length) usage('--accept goes with --since (the regression check)');
  }
  const bins = f.bins === undefined ? null : Number(f.bins);
  if (bins !== null && (!Number.isInteger(bins) || bins < 2 || bins > 200)) usage('--bins takes a whole number from 2 to 200');
  if (bins !== null && !profile) usage('--bins goes with --profile');
  const radii = halo ? parseRadii(f.radii) : null;
  const lines: string[] = [];
  const data = loadScenes(root);
  // a scene not started yet: measured on its locked lead without being saved (an --add saves it)
  let scene = data.scenes[id] ?? ensureScene(root, data, id).scene;
  if (add.length || remove.length) {
    let gameRect = null;
    if (typeof f['game-rect'] === 'string') {
      const sized = f.px ? (typeof f.capture === 'string' ? path.resolve(ctx.cwd, f.capture) : latestCapture(root, id, scene)?.file ?? null) : null;
      let size = null;
      if (sized) {
        try {
          size = decodePng(readFileSync(sized));
        } catch {
          size = null;
        }
      }
      gameRect = parseGameRect(f['game-rect'], size, Boolean(f.px));
    }
    const r = editRegions(root, id, { add, remove, px: Boolean(f.px), note: safeWords(ctx, root, 'note', f.note as string | undefined, lines), gameRect }); // checkFlags above: a string or absent
    scene = r.scene;
    const said = [r.added.length ? `added ${r.added.join(', ')}` : '', r.replaced.length ? `replaced ${r.replaced.join(', ')}` : '', r.removed.length ? `removed ${r.removed.join(', ')}` : ''].filter(Boolean);
    lines.push(`${id} regions: ${said.join('; ')}; now ${scene.regions.length ? scene.regions.map((x) => `${x.name} [${x.rect.join(', ')}]${x.gameRect ? ` (game [${x.gameRect.join(', ')}])` : ''}`).join(', ') : 'none'}`);
  }
  const heroEdit = heroFlags(ctx, add);
  if (heroEdit) {
    const h = setHero(root, id, heroEdit.name, heroEdit.opts);
    scene = h.scene;
    // the crop its close-ups keep, and why (closeups.mts heroCrop), so a whole-frame crop of a shared state is seen now
    const crop = heroEdit.opts.techniques === 'none' ? null : heroCrop(scene, heroEdit.name, { framingStates: sceneFramingStates(root, scene) });
    // techniques other than 'none': setHero leaves the region its hero or throws (scene-store.mts:566, applyHero)
    lines.push(heroEdit.opts.techniques === 'none' || !crop
      ? `${heroEdit.name}: ${h.cleared ? 'no longer a hero element' : 'was not a hero element'}`
      : `${heroEdit.name}: a hero element: techniques ${h.region.hero!.techniques.join(', ')}; close-up ${h.region.hero!.closeup ? `state ${h.region.hero!.closeup}` : 'state not set (--closeup <setup scenario>: until then the packet lists it as missing)'}, crop ${crop.crop === 'region' ? `region (only its rect: ${crop.why})` : `frame (the whole frame: ${crop.why})`}. Its Game Target scores are capped once its techniques are judged (a scene round, or the statuses a target check gives): 4 while a technique is absent, 7 while one is partial; link its Game Targets: pixelriver targets set <GT-id> --region ${heroEdit.name} --subject ${id}`);
  }
  const warn = relockWarning(root, id, scene);
  if (warn) lines.push(`warning: ${warn}`);
  if (f.since !== undefined) return cmdRegress(ctx, root, id, { lines, accept, profile, bins, halo, radii });
  if (profile || halo) {
    const cap = typeof f.capture === 'string' ? path.resolve(ctx.cwd, f.capture) : latestCapture(root, id, scene)?.file;
    if (!cap) throw fail(`no capture to ${profile ? 'profile' : 'measure the halo of'} ${id} on`, 'scene-capture', 'pass --capture <png or run folder>');
    const shot = typeof f.shot === 'string' ? f.shot : null;
    const prof = profile ? profileOf(root, id, { cwd: ctx.cwd, capture: cap, shot, region: profile.region, axis: profile.axis, bins }) : null;
    // radii is parseRadii's whenever halo is set (scene.mts:246)
    const hal = halo ? haloOf(root, id, { cwd: ctx.cwd, capture: cap, shot, at: halo, radii: radii! }) : null;
    lines.push(...([prof ? profileText(prof) : null, hal ? haloText(hal) : null].filter(Boolean) as string[])); // the filter on this line drops the nulls
    return { data: { scene: id, ...(prof ? { profile: prof } : {}), ...(hal ? { halo: hal } : {}) }, text: lines.join('\n') };
  }
  let captureFile;
  let source;
  let roundN = null;
  let renderer = null;
  if (typeof ctx.flags.capture === 'string') {
    captureFile = path.resolve(ctx.cwd, ctx.flags.capture);
    source = 'given';
    renderer = rendererOfCapture(root, captureFile)?.renderer.label ?? null;
  } else {
    const found = latestCapture(root, id, scene);
    if (!found) {
      if (add.length || remove.length || heroEdit) return { data: { scene: id, regions: scene.regions }, text: [...lines, `measure them on a capture: pixelriver scene regions ${id} --capture <png> (or record a round, whose capture is the default)`].join('\n') };
      throw fail(`no capture to measure ${id} on`, 'scene-capture', `pass --capture <png> (the game at the lead's framing), or set its recipe (pixelriver scene set ${id} --script <file.json> --shot <name>) and run it with pixelriver playtest script`);
    }
    captureFile = found.file;
    source = found.source;
    roundN = found.round ?? null;
    renderer = found.renderer;
  }
  const only = typeof ctx.flags.only === 'string' ? ctx.flags.only.split(',').map((x) => x.trim()).filter(Boolean) : null;
  const stem = roundN !== null ? `r${roundN}` : path.basename(captureFile, path.extname(captureFile)).replace(/[^\w.-]+/g, '-');
  const out = typeof ctx.flags.out === 'string' ? path.resolve(ctx.cwd, ctx.flags.out) : path.join(root, SCENE_DIR, id, 'regions', stem);
  const m = measureScene(root, id, scene, captureFile, { only, out });
  const target = sceneTarget(root, scene);
  const stale = new Set(target ? staleRegions(scene, target.sha).map((r) => r.name) : []);
  let roundUpdated = false;
  if (roundN !== null && scene.regions.length && !only) {
    // the latest round's capture: keep its closeness on the round (regions named after it was recorded), current regions only
    const fresh = Object.fromEntries(m.regions.filter((x) => !x.empty && !stale.has(x.name)).map((x) => [x.name, x.closeness]));
    roundUpdated = updateScenes(root, (d) => {
      const r = d.scenes[id]?.rounds.find((x) => x.n === roundN);
      if (r) r.regions = Object.keys(fresh).length ? fresh : null;
      return Boolean(r);
    });
  }
  if (add.length || remove.length || roundUpdated || heroEdit) publishScene(root, id, { ifPublished: true });
  const width = Math.max(11, ...m.regions.map((r) => r.name.length));
  lines.push(
    `${id}: regions of ${m.capture} (${source}${renderer ? `, ${renderer}` : ''}, ${ageOf(captureFile)}) against ${m.target}; the lead ${m.sizes.target.join('x')} fit to ${m.sizes.capture.join('x')} by the short side (scale ${m.fit.scale}${m.fit.dx || m.fit.dy ? `, offset ${m.fit.dx},${m.fit.dy}` : ''})`,
  );
  if (m.fit.aspectDiff > ASPECT_TOLERANCE) lines.push(`warning: the aspects differ by ${Math.round(m.fit.aspectDiff * 100)}%: the long side is centred${m.fit.clipped ? ' and part of the lead falls outside the capture' : ''}; capture at the lead's aspect for a fair crop`);
  lines.push(`${''.padEnd(width)}  luma mean p10/p50/p90/p99 lead | game; mean colour (C* chroma, h hue); detail (mean luma step); closeness 0-100 (higher is closer)`);
  for (const r of m.regions) {
    if (r.empty) lines.push(`${r.name.padEnd(width)}  outside the capture`);
    else lines.push(regionRow(r.name, r.target, r.capture, r.closeness, width) + (r.clipped ? ' (clipped)' : '') + (stale.has(r.name) ? ' (stale: drawn on another lead)' : ''));
  }
  if (m.frame) lines.push(regionRow('whole frame', m.frame.target, m.frame.capture, m.frame.closeness, width));
  // scoped Game Targets (targets add --scene): the targets each region carries, so a round's numbers point at them
  lines.push(...regionTargetLines(root, id, m));
  const live = m.regions.filter((r) => !r.empty).sort((a, b) => a.closeness - b.closeness);
  if (live.length) {
    const w = live[0];
    lines.push(`worst: ${w.name} ${w.closeness} (tone ${w.terms.tone}, colour ${w.terms.colour}, detail ${w.terms.detail}; closeness = 100 - 3 x (tone + colour + detail))`);
  }
  if (!m.named) lines.push(`no named regions: the 3x3 thirds instead. Name the parts that matter: pixelriver scene regions ${id} --add <name>=x,y,w,h --px (pixels of the lead)`);
  if (m.sheet) lines.push(`crop pairs: ${toPosix(path.relative(root, out))}/ (t-<region>.png lead, c-<region>.png game, the same size) and the sheet ${m.sheet} (lead | game per region)`);
  lines.push('The numbers are cues, the crops decide: open the sheet and judge each pair (scene-review.md).');
  // a packet's own capture (a reviewer measuring it) is recorded with its packet: no hint there
  if (roundN === null && !inPacket(root, id, captureFile)) lines.push(nextRoundLine(id, scene, { capture: /\s/.test(m.capture) ? `"${m.capture}"` : m.capture }));
  return { data: m, text: lines.join('\n') };
}

/** The regression check (`--since`): ../scene-regress.mts. Exit 1 while a flag is neither noise nor accepted. */
function cmdRegress(ctx: CommandContext, root: string, id: string, { lines, accept, profile, bins, halo, radii }: { lines: string[]; accept: string[]; profile: ReturnType<typeof profileSpec>['profile']; bins: number | null; halo: string | null; radii: ReturnType<typeof parseRadii> | null }) {
  const f = ctx.flags;
  if (f.only !== undefined) usage('--only goes with a measure on one capture, not with --since (every cell is checked)');
  if (typeof f.since !== 'string') usage('--since needs the previous capture: a PNG, a playtest run folder or r<n> (a recorded round)');
  const result = regressScene(root, id, {
    cwd: ctx.cwd,
    since: f.since,
    capture: typeof f.capture === 'string' ? f.capture : null,
    noise: typeof f.noise === 'string' ? f.noise : null,
    shot: typeof f.shot === 'string' ? f.shot : null,
    grid: parseGrid(f.grid),
    accept: parseAccepts(accept).map((a) => ({ ...a, why: safeWords(ctx, root, 'accept', a.why, lines) })),
    // default: .pixelriver/scene/<scene>/regress/<prev>--<new>/
    out: typeof f.out === 'string' ? path.resolve(ctx.cwd, f.out) : 'default',
  });
  const text = [...lines, regressText(result, { all: f.all === true })];
  let prof = null;
  let hal = null;
  const sides = { cwd: ctx.cwd, since: result.files.since, capture: result.files.capture, shot: typeof f.shot === 'string' ? f.shot : null };
  if (profile) {
    prof = profileOf(root, id, { ...sides, region: profile.region, axis: profile.axis, bins });
    text.push('', profileText(prof));
  }
  if (halo) {
    // the only caller (cmdRegions, scene.mts:283) passes radii parsed whenever halo is set (scene.mts:246)
    hal = haloOf(root, id, { ...sides, at: halo, radii: radii! });
    text.push('', haloText(hal));
  }
  const { files, ...data } = result;
  return { data: { ...data, ...(prof ? { profile: prof } : {}), ...(hal ? { halo: hal } : {}) }, text: text.join('\n'), exitCode: result.exitCode };
}

// ---------------------------------------------------------------------------------------------------- record

function cmdRecord(ctx: CommandContext) {
  checkFlags(ctx.flags, { values: ['import', 'round', 'capture', 'shot', 'by', 'commit', 'renderer'], booleans: ['replace'] }, 'record');
  const [id, review, ...extra] = ctx.argv;
  const imp = ctx.flags.import;
  if (!id || extra.length || (imp && review) || (!imp && !review)) usage('usage: pixelriver scene record <scene> <packet folder> [--by "<who>"] [--replace] (a round of pixelriver scene packet), or pixelriver scene record <scene> <review.json> [--round <n>] [--capture <png>] [--by "<who>"] [--commit <sha>] [--renderer gpu|swiftshader] [--replace], or pixelriver scene record <scene> --import <folder of r<n>/review.json> [--shot <name>]');
  const root = projectRoot(ctx);
  const f = ctx.flags;
  if (imp && (f.round || f.capture || f.commit || f.replace || f.by !== undefined)) usage('--import records every r<n>/ folder by its own number and capture, each by "imported from <its review.json>": --round, --capture, --commit, --replace and --by go with one review file');
  const round = f.round === undefined ? null : Number(f.round);
  if (round !== null && (!Number.isInteger(round) || round < 1)) usage('--round must be a whole number of 1 or more');
  if (f.commit !== undefined && !/^[0-9a-f]{7,40}$/i.test(f.commit)) usage('--commit must be a git commit sha');
  const now = new Date();
  const lines: string[] = [];
  // checkFlags above: each a string or absent, so safeWords gives null for an absent one
  const by = safeWords(ctx, root, 'by', f.by as string | undefined, lines);
  const renderer = safeWords(ctx, root, 'renderer', f.renderer as string | undefined, lines);
  let last;
  let records;
  if (imp) {
    const r = importRounds(root, id, path.resolve(ctx.cwd, imp), { shot: f.shot ?? null, renderer, now });
    records = r.rounds;
    // importRounds records a round per r<n>/ folder and refuses a folder with none (scene-record.mts:401)
    lines.push(`${id}: ${count(records.length, 'round')} imported from ${r.folder} (r${records[0].round.n}-r${records.at(-1)!.round.n})`);
    for (const x of records) lines.push(...roundLines(x.round, x.previous, { notes: x.notes }));
    last = records.at(-1)!;
  } else if (isPacketDir(path.resolve(ctx.cwd, review))) {
    // a scene packet: its reviewers' lens files merged into review.json, the round and its Game Targets pass
    if (round !== null || f.capture || f.commit || f.shot || f.renderer) usage('a packet records its own round, capture, commit and renderer: --round, --capture, --commit, --shot and --renderer go with a review file');
    const rp = recordPacket(root, id, path.resolve(ctx.cwd, review), { by, replace: Boolean(f.replace), now });
    last = rp.record;
    records = [last];
    lines.push(`${id} r${last.round.n} ${last.replaced ? 're-recorded' : 'recorded'} from its packet${last.round.commit ? ` at ${last.round.commit.slice(0, 7)}` : ''}:`);
    lines.push(...roundLines(last.round, last.previous, { notes: [...rp.merge, ...last.notes] }));
    lines.push(...passLines(rp.pass, rp.scored, rp.skipped, { packet: true, unjudged: rp.unjudged }));
  } else {
    const file = path.resolve(ctx.cwd, review);
    // the review's Game Target scores: checked, hero caps first, before the round is written
    let parts: ReturnType<typeof reviewParts> = { heroes: [], targets: [] };
    try {
      parts = reviewParts(JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
    } catch {
      // recordRound says what is wrong with the file
    }
    // a review that scores targets, or a re-record (its earlier pass is replaced), records a Game Targets pass after the round
    if (parts.targets.length || f.replace) requireReadableTargets(root);
    const pre = parts.targets.length ? checkTargetScores(root, id, parts.targets, checkReviewHeroes(loadScenes(root).scenes[id] ?? { regions: [] }, parts.heroes).heroes) : null;
    if (pre?.capProblems.length) throw fail(`a hero target is scored above its cap: ${pre.capProblems.slice(0, 3).join('; ')}`, 'targets-hero-cap', 'lower it in the review (targets), then record again');
    last = recordRound(root, id, { review: file, round, capture: typeof f.capture === 'string' ? path.resolve(ctx.cwd, f.capture) : null, shot: f.shot ?? null, by, ...(f.commit ? { commit: f.commit.toLowerCase() } : {}), renderer, replace: Boolean(f.replace), now });
    records = [last];
    lines.push(`${id} r${last.round.n} ${last.replaced ? 're-recorded' : 'recorded'}${last.round.commit ? ` at ${last.round.commit.slice(0, 7)}` : ''}:`);
    lines.push(...roundLines(last.round, last.previous, { notes: last.notes }));
    // the round's scene pass (a re-record replaces it, also when the review now scores no target)
    if (pre || last.replaced) {
      const tp = recordTargetPass(root, id, last.round.n, pre?.valid ?? [], { commit: last.round.commit ?? null, now });
      if (tp || pre) lines.push(...passLines(tp, pre?.valid.length ?? 0, pre?.skipped ?? [], { unjudged: pre?.unjudged ?? [] }));
    }
  }
  const scene = requireScene(loadScenes(root), id);
  const stop = stopVerdict(scene, id);
  lines.push(aimLine(root, last.round), stopLineOf(root, id, scene, stop));
  // a plateau says why it plateaued, once a learning line for the next scene's open
  const plateau = plateauLines(root, id, scene);
  if (plateau.length) {
    lines.push(...plateau);
    const learned = recordPlateauLearning(root, id, scene, { now });
    if (learned) lines.push(`  learning recorded: learnings.md "${learned}" (pixelriver scene open prints it for the next scene)`);
  }
  const r = last.round;
  const gain = last.previous && typeof r.mean === 'number' ? ` (${changeText(last.previous, r, { from: true })})` : '';
  const stopLog = stop.met ? 'stop rule met' : stop.wouldMeet ? `no stop rule set (the default +${stop.rule.gain} would be met)` : 'stop rule not met';
  const log = imp
    ? `${roundLogHead(id, r.n, records[0].round.n)} from ${toPosix(path.relative(root, path.resolve(ctx.cwd, imp)))}; r${r.n} mean ${r.mean?.toFixed(2)}${gain}, ${r.high} gaps at priority ${HIGH_PRIORITY}+; ${stopLog}`
    : `${roundLogHead(id, r.n)} mean ${r.mean?.toFixed(2)}${gain}, ${r.gaps} gaps (${r.high} at priority ${HIGH_PRIORITY}+); ${stopLog}`;
  const pub = publishScene(root, id, { log, now });
  if (field(r.top, 'length')) lines.push(`next wave: the priority ${HIGH_PRIORITY}+ gaps as a helper brief: pixelriver scene gaps ${id} --min ${HIGH_PRIORITY} --out .pixelriver/briefs/${id}-r${r.n}.md`, `a short look wave of 2-4 of them: pixelriver wave start "<item>; <item>" --scene ${id} (then wave check, keep or revert); values tried side by side in one page load: pixelriver scene variants ${id} --knob <set.path>=<a>,<b>`);
  if (pub) lines.push(`page: ${pub.page} (and a log line)`);
  const owner = refreshPageFiles(root);
  if (owner) lines.push(`look-progress page refreshed: ${toPosix(path.relative(root, owner.index))} (pixelriver scene page --png makes its image)`);
  return { data: { scene: id, rounds: records.map((x) => x.round), stop: { met: stop.met, wouldMeet: stop.wouldMeet, gain: stop.rule.gain, override: stop.rule.override, line: stop.line }, page: pub?.page ?? null }, text: lines.join('\n') };
}

/** Is this a scene packet's folder (packet.json in it)? */
function isPacketDir(p: string) {
  try {
    return statSync(p).isDirectory() && existsSync(path.join(p, 'packet.json'));
  } catch {
    return false;
  }
}

/**
 * The scene pass a recorded round wrote (scored targets' own mean, the scene's weighted score: never the whole game's,
 * where every target this scene does not show counts 0), and the target scores it skipped.
 */
function passLines(res: ReturnType<typeof recordTargetPass>, scored: number, skipped: string[], { packet = false, unjudged = [] }: { packet?: boolean; unjudged?: string[] } = {}) {
  const out = [];
  const p = res?.pass ?? null;
  if (p && p.targets) out.push(`Game Targets: scene pass ${p.n} (${p.by})${res!.replaced ? ', re-scored' : ''}: ${count(p.targets, 'target')} scored, their mean ${typeof p.mean === 'number' ? p.mean.toFixed(1) : '-'} of 10 (importance-weighted)${p.scene ? `; the scene's ${count(p.scene.targets, 'target')}${p.scene.own > 0 && p.scene.own !== p.scene.targets ? ` (${p.scene.own} of its own, as pixelriver scene show counts them, and ${p.scene.targets - p.scene.own} game-wide that cite its lead)` : ''} weighted ${p.scene.weighted.toFixed(1)} of 10 (an unscored one counts 0)` : ''}. A scene pass is no point of the Game Targets trend (pixelriver targets check)`);
  else if (p) out.push(`Game Targets: scene pass ${p.n} (${p.by}) now scores no target: its earlier scores are removed`);
  else out.push(`Game Targets: no target scored this round${packet ? " (the packet's targets.json lists the ones this scene should score)" : ''}`);
  if (skipped.length) out.push(`  skipped ${count(skipped.length, 'target score')}: ${skipped.slice(0, 4).join('; ')}`);
  // a hero target whose techniques nobody judged: recorded as scored, and it stays open until they are (scene-hero.mts)
  if (unjudged.length) out.push(`  techniques unjudged: ${unjudged.slice(0, 4).join(', ')}${unjudged.length > 4 ? ', …' : ''}: recorded as scored but open (no hero cap could apply) until a scene round's reviewer gives each technique's status under heroes, or a target check judges them`);
  return out;
}

// ---------------------------------------------------------------------------------------------------- packet

async function cmdPacket(ctx: SceneContext) {
  checkFlags(ctx.flags, { values: ['round', 'lenses', 'since', 'url', 'minutes'], booleans: ['gpu', 'replace'] }, 'packet');
  const id = oneScene(ctx, 'packet', ' [--round <n>] [--lenses 01-04,09] [--since "<what changed>"] [--gpu] [--url <a served frozen build>] [--minutes <n>] [--replace]');
  const root = projectRoot(ctx);
  const f = ctx.flags;
  const round = f.round === undefined ? null : Number(f.round);
  if (round !== null && (!Number.isInteger(round) || round < 1)) usage('--round must be a whole number of 1 or more');
  const minutes = f.minutes === undefined ? null : Number(f.minutes);
  if (minutes !== null && (!Number.isInteger(minutes) || minutes < 1 || minutes > 240)) usage('--minutes must be a whole number from 1 to 240');
  if (f.url !== undefined && !/^https?:\/\//i.test(String(f.url))) usage('--url takes the http(s) address of a frozen build you serve (a playtest-mode build with the kit)');
  const { scenePacket, packetText } = await import('../scene-packet.mts');
  // its wait for the game's browser says so on stderr
  const p = await scenePacket({ cwd: root, scene: id, round, lenses: f.lenses ?? null, since: f.since ?? null, gpu: f.gpu === true ? true : undefined, url: f.url ?? null, replace: Boolean(f.replace), minutes, env: ctx.env ?? process.env, say: (line) => ctx.stderr?.write(`${line}\n`), ...(ctx.deps?.packet ?? {}) });
  // a packet without its framing capture is still written (its other captures can be reviewed), and the command exits 1
  return { data: p, text: packetText(p), ...(p.capture.file ? {} : { exitCode: 1 }) };
}

// ------------------------------------------------------------------------------------------------------ page

/** The page's name: one per game folder, so its port and address stay the same round after round. */
const pageNameOf = (root: string) => `scenes-${createHash('sha256').update(process.platform === 'win32' ? path.resolve(root).toLowerCase() : path.resolve(root)).digest('hex').slice(0, 8)}`;
const PAGE_TIMEOUT_MS = 12 * 3600 * 1000;

async function cmdPage(ctx: SceneContext) {
  checkFlags(ctx.flags, { values: ['out'], booleans: ['png', 'browser'] }, 'page');
  const [id, ...extra] = ctx.argv;
  if (extra.length) usage('usage: pixelriver scene page [<scene>] [--png] [--out <dir>] [--no-browser]');
  const root = projectRoot(ctx);
  if (id) requireScene(loadScenes(root), id);
  const env = ctx.env ?? process.env;
  const deps = ctx.deps ?? {};
  const out = typeof ctx.flags.out === 'string' ? path.resolve(ctx.cwd, ctx.flags.out) : null;
  // every scene's files (the served page shows every scene); <scene> picks the section the link opens at
  const w = writePageFiles(root, { out });
  const anchor = id ? `#${sectionId(id)}` : '';
  const shown = (abs: string) => toPosix(path.relative(root, abs)) || toPosix(abs);
  const lines = [`look-progress page: ${count(w.data.scenes.length, 'scene')}${w.data.scenes.length ? ` (${w.data.scenes.map((s) => `${s.id} ${count(s.rounds.length, 'round')}`).join(', ')})` : ''}, ${count(w.images, 'image')}; files: ${shown(w.index)}${anchor} (opens from disk)`];
  let png = null;
  if (ctx.flags.png === true) {
    const pw = (deps.resolvePlaywright ?? resolvePlaywright)(root, { game: true });
    if (!pw) lines.push(`--png needs the game's Playwright (${PLAYWRIGHT_INSTALL_STEPS}): not written`);
    else {
      png = await screenshotPage(w.index, { pw, out: path.join(w.dir, 'progress.png'), dir: root });
      lines.push(`image: ${shown(png)} (${PNG_WIDTH} px wide, the whole page: send it to the user)`);
    }
  }
  let url = null;
  // --png --no-browser: the image is what is wanted (an agent's own check, a run with no one to open a page), so no
  // page server is left running for 12 h
  const imageOnly = ctx.flags.png === true && ctx.flags.browser === false;
  if (imageOnly && !out) lines.push('no page server started (--png --no-browser); pixelriver scene page without them serves the page and gives its address');
  if (!out && !imageOnly) {
    const started = await (deps.startPage ?? startDetachedPage)({ home: pixelriverHome(env), kind: PAGE_KIND, name: pageNameOf(root), cwd: root, env, timeoutMs: PAGE_TIMEOUT_MS });
    url = `${started.url}${anchor}`;
    const opened = ctx.flags.browser === false ? { ok: false, skipped: true } : await (deps.openBrowser ?? openBrowser)(url, { env, cwd: root });
    lines.push(opened.ok ? 'opened in your browser; it reloads itself when a round is recorded' : 'open it in a browser; it reloads itself when a round is recorded');
    lines.push(`**${url}**`);
  }
  return { data: { scenes: w.data.scenes.map((s) => s.id), index: shown(w.index), png: png ? shown(png) : null, url }, text: lines.join('\n') };
}

// ------------------------------------------------------------------------------------------------------ gaps

function cmdGaps(ctx: CommandContext) {
  checkFlags(ctx.flags, { values: ['round', 'lens', 'group', 'min', 'out'] }, 'gaps');
  const id = oneScene(ctx, 'gaps', ' [--round <n>] [--lens 03,04 | --group frame|world|moves|play] [--min <priority>] [--out <file.md>]');
  const root = projectRoot(ctx);
  const f = ctx.flags;
  if (f.lens && f.group) usage('--lens and --group pick lenses two ways: pass one');
  const round = f.round === undefined || f.round === 'latest' ? null : Number(f.round);
  if (round !== null && (!Number.isInteger(round) || round < 1)) usage('--round must be a round number or latest');
  let lenses = null;
  if (typeof f.lens === 'string') {
    lenses = f.lens.split(',').map((x) => x.trim()).filter(Boolean).map((x) => {
      const lid = lensId(x);
      if (!lid) usage(`--lens takes lens numbers 01-15 (got ${plain(x, 30)})`);
      return lid;
    });
  }
  if (f.group !== undefined && !(LENS_GROUPS as readonly unknown[]).includes(f.group)) usage(`--group must be one of ${LENS_GROUPS.join(', ')}`);
  const min = f.min === undefined ? 0 : Number(f.min);
  if (!Number.isFinite(min) || min < 0 || min > 10) usage('--min must be a priority from 0 to 10');
  const r = sceneGaps(root, id, { round, lenses, group: f.group ?? null, min });
  const filter = [lenses ? `lenses ${lenses.join(', ')}` : f.group ? `the ${f.group} lenses` : '', min ? `priority ${min}+` : ''].filter(Boolean).join(', ');
  const md = gapsMarkdown(root, id, r, { filter });
  if (typeof f.out === 'string') {
    const out = path.resolve(ctx.cwd, f.out);
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, md);
    return { data: { scene: id, round: r.round.n, gaps: r.gaps.length, out: shown(root, out) }, text: `wrote ${shown(root, out)}: ${count(r.gaps.length, 'gap')} of ${id} r${r.round.n}${filter ? ` (${filter})` : ''}, highest priority first: hand it to a helper as its brief` };
  }
  return { data: { scene: id, round: r.round.n, gaps: r.gaps, source: r.source }, text: md.trimEnd() };
}

// ---------------------------------------------------------------------------------------------------- status

function cmdStatus(ctx: CommandContext) {
  checkFlags(ctx.flags, {}, 'status');
  const [id, ...extra] = ctx.argv;
  if (extra.length) usage('usage: pixelriver scene status [<scene>]');
  const root = projectRoot(ctx);
  const data = loadScenes(root);
  if (!id) {
    const ids = Object.keys(data.scenes);
    const look = lookSummary(root);
    const hand = (look?.unrecorded ?? []).map(unrecordedText);
    if (!ids.length) return { data: { scenes: [], unrecorded: look?.unrecorded ?? [] }, text: ['No scenes yet: pixelriver scene open <scene> --kind <kind> --milestone M<n> starts a scoped pass (its interview, targets and rounds; a level or area on a locked lead, pixelriver/wiki/art/targets/<state>.png); pixelriver scene set <scene> records rounds on a lead alone.', ...hand].join('\n') };
    const lines = ids.map((sid) => {
      const s = data.scenes[sid];
      const x = look?.scenes?.find((y) => y.id === sid);
      return x ? lookText({ scenes: [x], aim: null }).replace(/^Look: /, '').replace(/ \(pixelriver scene status\)$/, '') : `${sid}: no round recorded (${count(s.regions.length, 'region')})`;
    });
    return { data: { scenes: ids.map((sid) => ({ id: sid, ...data.scenes[sid] })), unrecorded: look?.unrecorded ?? [] }, text: [...lines, ...hand, 'one scene in full: pixelriver scene status <scene>'].join('\n') };
  }
  const s = requireScene(data, id);
  const rounds = [...s.rounds].sort((a, b) => a.n - b.n);
  const target = sceneTarget(root, s);
  // a pass opened before its lead (pixelriver scene open: a feature, or an area whose lead comes later) lost nothing
  const never = !target && !s.targetSha && !s.regions.length;
  const lines = [`${id} (${s.kind}${s.milestone ? `, ${s.milestone}` : ''}): lead ${target?.rel ?? (never ? `none locked yet (pixelriver targets lock ${s.fromState}=<image>, or none for a pass that needs none)` : `${s.fromState} (missing)`)}; capture ${s.capture?.script ? `${s.capture.script} shot ${s.capture.shot ?? '?'}` : 'not set'}`];
  const warn = relockWarning(root, id, s);
  if (warn) lines.push(`warning: ${warn}`);
  if (!rounds.length) lines.push(nextRoundLine(id, s, { lead: 'no round recorded yet; the first' }));
  else {
    // a 'changed' step has both renderers known (rendererStep, scene-record.mts:161)
    lines.push(`rounds: ${rounds.map((r, i) => `r${r.n} ${typeof r.mean === 'number' ? r.mean.toFixed(2) : '-'}${i && rendererStep(rounds[i - 1], r) === 'changed' ? ` (${r.renderer!.label})` : ''}${r.renderer ? '' : ' (renderer unknown)'}${Object.keys(r.lenses ?? {}).length < LENSES.length ? ` (${Object.keys(r.lenses ?? {}).length} lenses)` : ''}`).join(', ')}`);
    const cols = rounds.slice(-8);
    const tw = Math.max(...LENSES.map((l) => l.title.length)) + 4;
    lines.push(`${'lens'.padEnd(tw)}${cols.map((r) => `r${r.n}`.padStart(6)).join('')}`);
    for (const l of LENSES) lines.push(`${`${l.id} ${l.title}`.padEnd(tw)}${cols.map((r) => (typeof r.lenses?.[l.id] === 'number' ? r.lenses[l.id].toFixed(1) : '-').padStart(6)).join('')}`);
    const last = rounds.at(-1)!;
    if (last.regions) lines.push(`regions (r${last.n} closeness): ${Object.entries(last.regions).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    lines.push(`gaps (r${last.n}): ${last.gaps}, ${last.high} at priority ${HIGH_PRIORITY}+ (pixelriver scene gaps ${id} --min ${HIGH_PRIORITY})`);
    lines.push(aimLine(root, last), stopLineOf(root, id, s, stopVerdict(s, id)), ...plateauLines(root, id, s));
  }
  if (s.regions.length) lines.push(`named regions: ${s.regions.map((r) => r.name).join(', ')}`);
  let project = null;
  try {
    project = readProject(root);
  } catch {
    project = null;
  }
  lines.push(`page: ${toPosix(path.relative(root, path.join(wikiRootFor(root, project), scenePage(id))))}`);
  return { data: { scene: id, ...s, stopVerdict: stopVerdict(s, id) }, text: lines.join('\n') };
}

// variants (./scene-variants.mts), fit (./scene-fit.mts) and the scoped expert passes: open, scope, note, show, assets,
// close (./scene-pass.mts)
const SUBCOMMANDS = Object.freeze({ set: cmdSet, regions: cmdRegions, record: cmdRecord, gaps: cmdGaps, status: cmdStatus, packet: cmdPacket, page: cmdPage, variants: cmdVariants, fit: cmdFit, ...SCENE_PASS_SUBCOMMANDS });
/** What run gives for `pixelriver scene <name>`: that subcommand's result. */
export type SceneResult<K extends keyof typeof SUBCOMMANDS> = Awaited<ReturnType<(typeof SUBCOMMANDS)[K]>>;

/** @param ctx */
export async function run(ctx: SceneContext) {
  const [sub, ...rest] = ctx.argv;
  const fn = Object.hasOwn(SUBCOMMANDS, sub ?? '') ? SUBCOMMANDS[sub as keyof typeof SUBCOMMANDS] : null;
  if (!fn) usage(`Unknown or missing scene subcommand "${plain(sub ?? '', 40)}" (expected: ${Object.keys(SUBCOMMANDS).join(', ')}; scenario runs are pixelriver scenario)`);
  return fn({ ...ctx, argv: rest });
}
