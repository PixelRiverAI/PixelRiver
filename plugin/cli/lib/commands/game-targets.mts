// `pixelriver targets lock|add|set|link|list|score|aim|decide|check|summary|packet`: Game Targets (../game-targets.mts), the list
// of what the locked target images mean for the game. The agent locks the chosen images, writes the targets as a JSON
// file and adds them, links them to plan tasks (one by one with `set`, many at once with `link`), makes a target check's
// packet for fresh scorers (`packet`), records their scores (with evidence) and the user's aim, and `check` says where it
// stands: the weighted score, the aim, what is open, and diminishing returns.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { collectRepeated } from '../args.mts';
import {
  AIM_FLOOR, addTargets, aimText, appendRound, belowText, checkTargets, linkTargets, lockTargets, MAX_GAP, readTargets, recordDecision, recordScores, setAim, setTarget, shortenGaps, STATES, TARGETS_FILE, targetArtDir,
} from '../game-targets.mts';
import type { Target } from '../game-targets.mts';
import { errorMessage, isRecord } from '../guards.mts';
import { CliError, count, usage } from '../output.mts';
import { isInsideRel, toPosix } from '../paths.mts';
import { heldChromium, openChromium, tooLarge } from '../picture.mts';
import type { DecodePage, OpenChromium } from '../picture.mts';
import { encodePng } from '../png.mts';
import { newestReview, readSummaries, summaryCommit, withReviewWriter } from '../play-review.mts';
import { isGameFolder, PLAYWRIGHT_INSTALL_STEPS } from '../resolve-playwright.mts';
import { capHeroScores, heroOfTarget } from '../scene-hero.mts';
import { readScenes } from '../scene-store.mts';
import { pngSize } from '../style-guess.mts';
import { stripBom } from '../services/ledger.mts';
import { visibleText } from '../services/pages.mts';
import type { CommandContext, CommandResult } from './index.mts';

/** Text for one line of output: control characters out, runs of space as one, at most `max` characters. */
export const plain = (s: unknown, max = 200) => visibleText(String(s ?? '').replace(/\s+/g, ' ')).slice(0, max);
const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });
/** A repeatable value flag's values (`--task a --task b`), from the raw argv when there is one. */
export const repeated = (ctx: CommandContext, flag: string) => {
  const raw = collectRepeated(Array.isArray(ctx.rawArgv) ? ctx.rawArgv : [], flag);
  if (raw.length) return raw;
  return typeof ctx.flags[flag] === 'string' ? [ctx.flags[flag]] : [];
};

/** A JSON file the agent wrote (targets or scores, or a target check's output), parsed: its name as given and its value. */
function jsonFile(ctx: CommandContext, what: string): { file: string; value: unknown } {
  const [file, ...extra] = ctx.argv;
  if (!file || extra.length) usage(`pixelriver targets ${what} takes one JSON file`);
  const full = path.resolve(ctx.cwd, file);
  if (!existsSync(full)) throw fail(`${file} does not exist`, 'targets-file', what === 'add' ? 'write the targets as a JSON list to a file first' : 'pass the target-check workflow\'s output file, or write the scores as a JSON list to a file first');
  try {
    return { file, value: JSON.parse(readFileSync(full, 'utf8').replace(/^\uFEFF/, '')) };
  } catch (err) {
    throw fail(`${file} is not valid JSON (${plain(errorMessage(err), 120)})`, 'targets-file');
  }
}

/** A JSON file the agent wrote (targets or scores), as a list. */
function jsonList(root: string, ctx: CommandContext, what: string) {
  const { file, value } = jsonFile(ctx, what);
  if (!Array.isArray(value)) throw fail(`${file} must hold a JSON list`, 'targets-file');
  return value;
}

/**
 * The scores in a `pixelriver targets score` file: a JSON list, or a target-check workflow's output
 * (plugin/workflows/target-check.js), which holds the merged list as `scores` in what the workflow returned: that object
 * itself, or a host's record of the run with it under `result` (on Claude Code the background task's output file and
 * `<transcript>/workflows/<runId>.json`). A check that returned no scores is refused with its own error. Every score is
 * checked when it is recorded (game-targets.mts checkScores).
 */
function scoresIn(file: string, value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const ran = isRecord(value) && isRecord(value.result) ? value.result : value;
  const error = isRecord(ran) && typeof ran.error === 'string' && ran.error.trim() ? plain(ran.error, 300) : null;
  if (isRecord(ran) && Array.isArray(ran.scores) && (ran.scores.length || !error)) return ran.scores;
  if (error) throw fail(`${file}: the target check returned no scores: ${error}`, 'targets-score');
  throw fail(`${file} holds neither a JSON list of scores nor a target check's output (an object with "scores")`, 'targets-file', 'pass the target-check workflow\'s output file, or write the scores as a JSON list');
}

const number = (v: unknown, flag: string, code: string) => {
  const n = Number(v);
  if (typeof v !== 'string' || v.trim() === '' || !Number.isFinite(n)) throw fail(`--${flag} needs a number (got ${plain(v, 30)})`, code);
  return n;
};

/** --round: a whole round number from 1, or null when not given. */
function roundFlag(ctx: CommandContext) {
  if (ctx.flags.round === undefined) return null;
  const n = number(ctx.flags.round, 'round', 'targets-round');
  if (!Number.isSafeInteger(n) || n < 1) throw fail(`--round needs a whole round number from 1 (got ${plain(ctx.flags.round, 30)})`, 'targets-round');
  return n;
}

/** The Game Targets data, or the targets-invalid refusal. */
function readValid(root: string) {
  const r = readTargets(root);
  if (!r.ok) throw fail(`${TARGETS_FILE} is invalid: ${r.problems.slice(0, 3).join('; ')}`, 'targets-invalid', 'fix the file by hand (or restore it from git)');
  return r.data;
}

/** The check's answer, first on its first line: complete, ended by the decision to stop, or what keeps it open. */
function checkStanding(check: ReturnType<typeof checkTargets>) {
  if (check.complete) return check.aim.met ? 'complete, every accepted target is scored and the aim is met' : 'ended by the decision to stop, with the aim not met: what is below ships as known gaps';
  const open = [
    !check.accepted ? 'no accepted target' : '',
    check.unscored.length ? `${check.unscored.length} unscored` : '',
    check.unjudged.length ? `hero techniques unjudged on ${check.unjudged.length}` : '',
    check.openFindings.length ? count(check.openFindings.length, 'open finding') : '',
    check.accepted && !check.aim.met && check.decided?.choice !== 'stop' ? 'the aim not met' : '',
  ].filter(Boolean);
  return `not complete yet (${open.join(', ')})`;
}

/** What `pixelriver targets check` prints: its answer and the score on the first line (a reader may see no more), then the rest. */
function checkText(check: ReturnType<typeof checkTargets>, data: Pick<NonNullable<Parameters<typeof checkTargets>[0]>, 'aim'>) {
  const lines = [`Game Targets: ${checkStanding(check)}. ${check.accepted} accepted of ${check.targets}; weighted score ${check.weighted.toFixed(1)} of 10${check.counted !== check.accepted ? ` over the ${check.counted} from the picture and spec` : check.ownOnly ? " over the builder's own choices (no target is from the picture or spec)" : ''}${check.trend.length > 1 ? ` (passes: ${check.trend.map((w) => w.toFixed(1)).join(' → ')})` : ''}.`];
  if (check.agentChoices?.length) lines.push(`Left out of the weighted score and the aim: ${check.agentChoices.length} restating the builder's own choices (source kind decision: ${check.agentChoices.slice(0, 8).join(', ')}${check.agentChoices.length > 8 ? ', …' : ''}); the score is against the creator's picture and spec.`);
  const a = check.aim;
  const why = data?.aim ? ` ("${plain(data.aim.why, 120)}")` : ' (the default; the user\'s own words set another: pixelriver targets aim --min <n> --why "<their words>")';
  lines.push(`Aim: ${aimText(a)}${why}: ${a.met ? 'met' : [check.weighted < a.min ? `weighted ${check.weighted.toFixed(1)}` : '', a.failing.length ? `${a.failing.length} too low: ${a.failing.slice(0, 8).join(', ')}${a.failing.length > 8 ? ', …' : ''}` : ''].filter(Boolean).join('; ')}.`);
  if (check.unscored.length) lines.push(`Unscored: ${check.unscored.length} (${check.unscored.slice(0, 8).join(', ')}${check.unscored.length > 8 ? ', …' : ''}).`);
  if (check.unjudged?.length) lines.push(`Hero techniques unjudged: ${check.unjudged.length} (${check.unjudged.slice(0, 8).join(', ')}${check.unjudged.length > 8 ? ', …' : ''}): scored without a judgement of their techniques, so open until the next target check or a scene round judges them.`);
  if (check.openFindings.length) lines.push(`Open findings: ${check.openFindings.join(', ')}: show them to the user by control level (hands-off: accept them).`);
  if (check.untasked.length) lines.push(`Without a plan task: ${check.untasked.length} (pixelriver targets set <id> --task "<plan task>", many at once: pixelriver targets link; or --state deferred --reason …).`);
  if (check.diminishing && !check.decided) lines.push('Diminishing returns: the last two passes each gained less than 0.5, which can be the scorers and not the game. Let a fresh judge pick blind between the last kept build and this one (pixelriver critic pick --old check-<n> --new check-<m>): while the new build wins, go on. When it does not, tell the user and ask (hands-off: decide), and record it with pixelriver targets decide.');
  if (check.decided) lines.push(`Decision: ${check.decided.choice} (${check.decided.by}: "${plain(check.decided.why, 120)}").`);
  if (check.next.length && !check.complete) lines.push(`Next: ${check.next.join(', ')}.`);
  if (check.complete && check.below.length) lines.push(`Still below ${a.floor.toFixed(1)}, to name to the owner: ${belowText(check.below)}.`);
  return lines.join('\n');
}

const rows = (targets: Target[]) => targets.map((t) => {
  const s = t.scores.length ? t.scores[t.scores.length - 1].score : null;
  return { id: t.id, category: t.category, importance: t.importance, state: t.state, score: s, statement: t.statement };
});

/** An SVG's root <svg ...> tag: the first one outside comments, the XML declaration and the doctype, a quoted '>' kept inside it. */
function svgRoot(text: string): string | null {
  const bare = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<!DOCTYPE(?:[^>[]|\[[\s\S]*?\])*>/gi, '');
  return /<svg\b(?:[^>"']|"[^"]*"|'[^']*')*>/i.exec(bare)?.[0] ?? null;
}

/**
 * The size an SVG draws at: its root <svg>'s width and height in px (or bare numbers), else its viewBox's width and
 * height, rounded to whole pixels; null when it gives neither (a size in %, em or another unit included).
 */
export function svgSize(text: string): { width: number; height: number } | null {
  const tag = svgRoot(text);
  if (!tag) return null;
  const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']\\s*([0-9]*\\.?[0-9]+)\\s*(?:px)?\\s*["']`).exec(tag);
  const w = attr('width'), h = attr('height');
  const box = /\sviewBox\s*=\s*["']\s*-?[0-9.]+[\s,]+-?[0-9.]+[\s,]+([0-9]*\.?[0-9]+)[\s,]+([0-9]*\.?[0-9]+)\s*["']/.exec(tag);
  const [width, height] = w && h ? [Number(w[1]), Number(h[1])] : box ? [Number(box[1]), Number(box[2])] : [NaN, NaN];
  const size = { width: Math.round(width), height: Math.round(height) };
  return size.width >= 1 && size.height >= 1 ? size : null;
}

/** In the page: an SVG data URI drawn through an <img> onto a canvas of its size, its RGBA as base64. Its text is shipped: its types stay outside it. */
type RasterProbe = (arg: { src: string; width: number; height: number }) => Promise<{ b64: string } | { error: string }>;
const rasterInPage: RasterProbe = async ({ src, width, height }) => {
  const img = new Image(width, height);
  img.src = src;
  try {
    await img.decode();
  } catch (e) {
    return { error: String(e) };
  }
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = c.getContext('2d');
  if (!g) return { error: 'the page has no 2D canvas' };
  try {
    g.drawImage(img, 0, 0, width, height);
    const d = g.getImageData(0, 0, width, height).data;
    let s = '';
    for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode(...d.subarray(i, i + 0x8000));
    return { b64: btoa(s) };
  } catch (e) {
    return { error: String(e) };
  }
};

/** An SVG drawn as an image loads nothing it links to: an href or url() that is not a data: URI or a #fragment. */
const OUTSIDE_LINK = /(?:\bhref\s*=\s*["']|\burl\(\s*["']?)\s*(?!data:|#)[^"')\s]/i;

/** Why an SVG cannot be drawn as a lead (its place, its xmlns, its links; its size is svgSize's), and its fix, checked before Chromium starts; null when it can. */
function svgRefusal(root: string, rel: string, text: string): { why: string; fix: string } | null {
  const art = targetArtDir(root);
  if (rel === art || rel.startsWith(`${art}/`)) return { why: `an SVG lead is kept outside ${art}/ (the lock copies the PNG it draws there, onto the state's lead)`, fix: 'keep the SVG elsewhere in the game (e.g. .pixelriver/drafts/images/) and lock it from there' };
  const tag = svgRoot(text);
  if (tag && !/\sxmlns\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/.test(tag)) return { why: 'its root <svg> has no xmlns: an SVG drawn as an image does not draw without it', fix: 'add xmlns="http://www.w3.org/2000/svg" to the root <svg>' };
  if (OUTSIDE_LINK.test(text)) return { why: 'it links to a file or address (an href or url() that is not a data: URI or a #fragment): an SVG drawn as an image loads nothing it links to', fix: 'keep it self-contained: inline each picture as a data: URI, draw text as shapes or use a font every system has' };
  return null;
}

/**
 * An SVG lead (a target frame drawn in code) locked as the PNG Chromium draws of it: <file>.svg.png beside the SVG
 * (a name only this lock writes, so no other picture is written over) at the SVG's own size (svgSize), the PNG then
 * locked as the lead. No Chromium at hand is refused with how to get it: before the game is scaffolded, after it.
 */
async function svgLead(root: string, rel: string, open: OpenChromium<DecodePage>): Promise<{ png: string; width: number; height: number }> {
  const bytes = readFileSync(path.join(root, rel));
  const text = bytes.toString('utf8');
  const no = svgRefusal(root, rel, text);
  if (no) throw fail(`${rel}: ${no.why}`, 'targets-image', no.fix);
  const size = svgSize(text);
  if (!size) throw fail(`${rel}: an SVG lead needs its size: width and height in px on its root <svg>, or a viewBox`, 'targets-image', 'give the root <svg> width="<w>" height="<h>": the frame it draws, e.g. the game\'s view');
  const big = tooLarge(size);
  if (big !== null) throw fail(`${rel}: ${big}`, 'targets-image');
  const b = await open();
  if ('why' in b) {
    const fix = isGameFolder(root)
      ? `in the game folder: ${PLAYWRIGHT_INSTALL_STEPS}, then lock it again`
      : 'lock it after the scaffold (pixelriver scaffold <engine>, npm install, then pixelriver playtest install-browser); install nothing before it';
    throw fail(`${rel}: an SVG lead is locked as the PNG Chromium draws of it, and Chromium is not at hand: ${b.why}`, 'targets-image', fix);
  }
  const got = await b.page.evaluate(rasterInPage, { src: `data:image/svg+xml;base64,${bytes.toString('base64')}`, ...size });
  if ('error' in got) throw fail(`${rel} does not draw in Chromium: ${got.error}`, 'targets-image', 'open it in a browser on its own to see why; it must be well-formed XML');
  const png = `${rel}.png`;
  writeFileSync(path.join(root, png), encodePng({ ...size, data: new Uint8Array(Buffer.from(got.b64, 'base64')) }));
  return { png, ...size };
}

async function lock(ctx: CommandContext & { env?: Record<string, string | undefined>; deps?: { browser?: OpenChromium<DecodePage> } }, root: string) {
  const subject = typeof ctx.flags.subject === 'string' ? ctx.flags.subject : null;
  const alternates = repeated(ctx, 'alternate');
  if (subject && alternates.length) usage('--alternate is for a game lock: a subject lock keeps every file it names (pixelriver targets lock --subject <slug> <file>…)');
  if (!ctx.argv.length && !alternates.length) usage('pixelriver targets lock <state>=<file>… [--alternate <state>=<file>]… (or --subject <slug> <file>…)');
  const pair = (arg: string) => {
    const m = /^([a-z0-9][a-z0-9-]{0,40})=(.+)$/.exec(arg);
    if (subject) return { state: null, source: path.relative(root, path.resolve(ctx.cwd, m && !existsSync(path.resolve(ctx.cwd, arg)) ? m[2] : arg)) };
    if (!m) usage(`${plain(arg, 60)}: name the state each image shows (<state>=<file>, e.g. play=${plain(arg, 40)})`);
    return { state: m[1], source: path.relative(root, path.resolve(ctx.cwd, m[2])) };
  };
  const images = [...ctx.argv.map(pair), ...alternates.map((a) => ({ ...pair(a), alternate: true }))];
  const round = roundFlag(ctx);
  // an SVG lead inside the project: Chromium draws it into a PNG beside it, and the PNG is the lead every check reads;
  // a refused lock leaves none of the PNGs it drew
  const drawn: Array<{ svg: string; png: string; width: number; height: number }> = [];
  const held = heldChromium<DecodePage>(ctx.deps?.browser ?? (() => openChromium(root, { env: ctx.env ?? process.env, game: true })));
  let l;
  try {
    try {
      for (const img of images) {
        const rel = toPosix(img.source);
        if (subject || ('alternate' in img && img.alternate) || !/\.svg$/i.test(rel) || !isInsideRel(rel, path.posix) || !existsSync(path.join(root, rel))) continue;
        const d = await svgLead(root, rel, held.open);
        img.source = d.png;
        drawn.push({ svg: rel, ...d });
      }
    } finally {
      await held.close();
    }
    l = withReviewWriter(root, () => lockTargets(root, { subject, round, images }));
  } catch (err) {
    for (const d of drawn) rmSync(path.join(root, d.png), { force: true });
    throw err;
  }
  const shapes = subject ? [] : l.images.filter((i) => i.state && !i.file.includes('/alternates/')).map((i) => leadShape(root, i.file)).filter((s): s is string => s !== null);
  const text = [...drawn.map((d) => `drew ${d.svg} into ${d.png} (${d.width}x${d.height}, by Chromium): the lead; redraw the SVG and lock it again to change it`), `Lock ${l.n} (${l.scope}${l.round ? `, round ${l.round}` : ''}): ${l.images.map((i) => i.file).join(', ')}.`, ...shapes.map((s) => `note: ${s}`), 'Next: write Game Targets from the locked images and every mark and note (pixelriver-target-art references/game-targets.md), then pixelriver targets add <targets.json>.'].join('\n');
  return { data: { ...l, ...(shapes.length ? { notes: shapes } : {}), ...(drawn.length ? { drawn } : {}) }, text };
}

/** The game's view as WxH: the first size under art/direction.md "## Resolution and on-screen sizes", else null. */
export function gameView(root: string): { width: number; height: number } | null {
  const file = path.join(root, path.dirname(targetArtDir(root, null)), 'direction.md');
  if (!existsSync(file)) return null;
  const section = (readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').split(/^## Resolution and on-screen sizes[ \t]*$/m)[1]?.split(/^## /m)[0] ?? '').replace(/TODO\(pixelriver\)[^\n]*/g, '');
  const m = /\b(\d{2,5})\s*[x×]\s*(\d{2,5})\b/.exec(section);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

const ratioText = (w: number, h: number) => {
  const known: Array<[number, string]> = [[16 / 9, '16:9'], [16 / 10, '16:10'], [3 / 2, '3:2'], [4 / 3, '4:3'], [1, '1:1'], [21 / 9, '21:9'], [9 / 16, '9:16']];
  const hit = known.find(([r]) => Math.abs(w / h / r - 1) < 0.02);
  return hit ? hit[1] : `${(w / h).toFixed(2)}:1`;
};

/**
 * What a locked lead's shape asks of the build, or null: against the game's view (art/direction.md Resolution), a
 * shape that differs by more than 3% (the frame shows more or less than the picture: say what fills it); with no view
 * written yet, the lead's own shape to check once it is. Either way, whether the picture shows the HUD is the agent's
 * to record (a picture without one leaves the HUD's place and look to the design).
 */
export function leadShape(root: string, file: string): string | null {
  let size: { width: number; height: number } | null = null;
  try {
    size = pngSize(readFileSync(path.join(root, file)));
  } catch {
    return null;
  }
  if (!size || !size.width || !size.height) return null;
  const own = `${file} is ${size.width}x${size.height} (${ratioText(size.width, size.height)})`;
  const hud = 'and whether it shows the HUD (without one, the HUD\'s place and look come from the design, not the picture)';
  const view = gameView(root);
  if (!view) return `${own}: when the game's view (art/direction.md Resolution and on-screen sizes) has another shape, record what the frame shows beyond or short of the picture, ${hud}, in the visual-target decision and the Target frames caption`;
  const a = size.width / size.height, b = view.width / view.height;
  if (Math.abs(a / b - 1) <= 0.03) return null;
  const wider = b > a;
  return `${own} and the game's view ${view.width}x${view.height} (${ratioText(view.width, view.height)}): the frame shows ${wider ? 'more width' : 'more height'} than the picture (about ${Math.round(Math.abs((wider ? view.width - view.height * a : view.height - view.width / a)))} px of the view's ${wider ? 'columns' : 'rows'}). Record what fills it, ${hud}, in the visual-target decision and the Target frames caption, so every brief and review reads the picture the same way`;
}

async function add(ctx: CommandContext, root: string) {
  const scene = typeof ctx.flags.scene === 'string' ? ctx.flags.scene : null;
  const task = typeof ctx.flags.task === 'string' ? ctx.flags.task : null;
  let list = jsonList(root, ctx, 'add');
  let scoped = null;
  if (scene) {
    // scoped targets (scene-pass.mts): ids GT-<scene>-NN, the scene stamped, regions checked, the plan task linked
    scoped = (await import('../scene-pass.mts')).scopeTargetList(root, scene, list, { task });
    list = scoped.list;
  } else if (task) list = list.map((t) => (t && typeof t === 'object' && !Array.isArray(t) ? { ...t, tasks: [...new Set([...(Array.isArray(t.tasks) ? t.tasks : []), task])] } : t));
  const r = scoped?.problems.length ? { added: [], problems: scoped.problems } : addTargets(root, list);
  if (r.problems.length) return { data: r, text: `Nothing added (all or none):\n${r.problems.map((p) => `  ${p}`).join('\n')}`, exitCode: 1 };
  // valid: addTargets loaded the file through load, which refuses an invalid one (game-targets.mts:223), and wrote it
  const check = checkTargets((readTargets(root) as Extract<ReturnType<typeof readTargets>, { ok: true }>).data);
  const lines = [...(r.warnings ?? []).map((w) => `warning: ${plain(w, 500)}`), `Added ${count(r.added.length, 'target')}${scene ? ` to scene ${scene} (${r.added[0]}${r.added.length > 1 ? `..${r.added.at(-1)!.replace(/^.*-/, '')}` : ''})` : ''}; ${check.accepted} accepted of ${check.targets}.${check.openFindings.length ? ` Findings to show the user: ${check.openFindings.join(', ')}.` : ''}${check.untasked.length ? ` Link each accepted target to plan tasks (cite its id in the plan task's line, then pixelriver targets link links them all; or targets set <id> --task "<plan task>", or --task on the add): ${check.untasked.length} without one.` : ''}`];
  if (scoped) {
    const added = list.filter((t) => r.added.includes(t.id));
    const without = added.filter((t) => typeof t.region !== 'string');
    lines.push(`regions: ${added.length - without.length} of ${added.length} name one${without.length ? ` (none: ${without.map((t) => t.id).join(', ')})` : ''}; linked to ${scoped.task ? `"${plain(scoped.task, 100)}"` : 'no plan task (--task "<plan task>")'}`);
    for (const h of scoped.hints) lines.push(`hint: ${h}`);
    lines.push(`next: pixelriver scene show ${scene}`);
  }
  return { data: { ...r, ...(scoped ? { scene, hints: scoped.hints, task: scoped.task } : {}) }, text: lines.join('\n') };
}

const SET_USAGE = 'pixelriver targets set <id> [--state <state>] [--reason "<why>"|none] [--task "<plan task>"]… [--region <scene region>|frame|none] [--subject <scene>|none]';

/**
 * Why `targets set` refused its positionals, naming the argument: a word left over after a flag's value is almost
 * always unquoted text a shell split (`--task Draw the map` reads as --task "Draw" and two stray words).
 */
export function setArgumentError(id: string | undefined, extra: string[], rawArgv: unknown): CliError {
  const usageFix = `the form is ${SET_USAGE}`;
  if (!id) return new CliError('pixelriver targets set needs the target\'s id first (GT-<category>-<nn>, as targets list prints it)', 2, { error: { code: 'usage', fix: usageFix } });
  const stray = extra[0];
  const raw = Array.isArray(rawArgv) ? rawArgv.filter((t): t is string => typeof t === 'string') : [];
  // the stray word's place in the raw argv (after the id), and the flag whose value comes right before it
  const idAt = raw.indexOf(id);
  const at = raw.indexOf(stray, idAt + 1);
  let flag = -1;
  for (let i = at - 1; i > idAt && i >= 0; i--) if (raw[i].startsWith('--')) { flag = i; break; }
  const more = extra.length > 1 ? ` (and ${extra.length - 1} more: ${extra.slice(1, 4).map((s) => `"${plain(s, 30)}"`).join(', ')}${extra.length > 4 ? ', …' : ''})` : '';
  if (at >= 0 && flag >= 0 && flag + 1 < at && !raw[flag].includes('=')) {
    const name = raw[flag];
    const words = raw.slice(flag + 1, at + extra.length).join(' ');
    return new CliError(`unexpected argument "${plain(stray, 60)}" after ${plain(name, 30)} "${plain(raw[flag + 1], 60)}"${more}: a value with spaces must be quoted as one argument`, 2, {
      error: { code: 'usage', argument: stray, fix: `quote the whole value: ${plain(name, 30)} "${plain(words, 120)}" (from a script, pass it as one argument, not through a shell string); ${usageFix}` },
    });
  }
  return new CliError(`unexpected argument "${plain(stray, 60)}"${more}: pixelriver targets set takes one target id (${plain(id, 40)}); every other value goes after its flag`, 2, { error: { code: 'usage', argument: stray, fix: usageFix } });
}

async function set(ctx: CommandContext, root: string) {
  const [id, ...extra] = ctx.argv;
  if (!id || extra.length) throw setArgumentError(id, extra, ctx.rawArgv);
  if (ctx.flags.state !== undefined && !STATES.includes(ctx.flags.state)) usage(`--state must be one of ${STATES.join(', ')}`);
  const tasks = repeated(ctx, 'task');
  const linking = typeof ctx.flags.region === 'string' || typeof ctx.flags.subject === 'string';
  // a --region or --subject that names nothing in scenes.json is refused (scene-pass.mts checkLink: a typo links
  // nothing, and no hero cap would ever apply); frame is the whole frame of the target's scene
  if (linking) (await import('../scene-pass.mts')).checkLink(root, id, { region: ctx.flags.region, subject: ctx.flags.subject });
  const t = setTarget(root, id, {
    // a --state not in STATES (all strings) was refused above
    ...(ctx.flags.state !== undefined ? { state: ctx.flags.state as string } : {}),
    ...(ctx.flags.reason !== undefined ? { reason: String(ctx.flags.reason) } : {}),
    ...(tasks.length ? { addTasks: tasks } : {}),
    ...(typeof ctx.flags.region === 'string' ? { region: ctx.flags.region } : {}),
    ...(typeof ctx.flags.subject === 'string' ? { subject: ctx.flags.subject } : {}),
  });
  let link = t.subject || t.region ? `; scene ${t.subject ?? 'none'}, region ${t.region ?? 'none'}` : '';
  if (t.region) {
    const read = readScenes(root);
    const hero = read.ok && read.data ? heroOfTarget(read.data, t) : null;
    link += ` (${hero ? `the hero element ${hero.scene}/${hero.region.name}: its score is capped by its techniques` : 'not a hero element: no cap'})`;
  }
  return { data: t, text: `${t.id}: ${t.state}${t.reason ? ` (${t.reason})` : ''}; tasks: ${t.tasks.join('; ') || 'none'}${link}.` };
}

/** A target id a plan line cites, in any case (ids are written GT-<lowercase>-<nn>). */
const CITED_ID_RE = /\bGT-[a-z0-9]+(?:-[a-z0-9]+)*-\d{2,3}\b/gi;
const citedId = (s: string) => `GT-${s.slice(3).toLowerCase()}`;

/**
 * The links a map file asks for: `{ "GT-ui-01": "<plan task>" | ["<task>", …] }`, or a list of
 * `{ "id": "GT-ui-01", "task": "<plan task>" }` (or `"tasks": [ … ]`). A shape it cannot read is refused (targets-file), named.
 */
export function readLinkMap(value: unknown, file: string): Array<{ id: string; tasks: string[] }> {
  const shape = `${file} must map target ids to plan task texts: { "GT-ui-01": "<plan task>", "GT-chars-02": ["<task>", "<task>"] }`;
  const taskList = (v: unknown, id: string): string[] => {
    const list = typeof v === 'string' ? [v] : Array.isArray(v) ? v : null;
    if (!list || !list.length || !list.every((x): x is string => typeof x === 'string')) throw fail(`${file}: ${plain(id, 40)} needs a plan task text or a list of them`, 'targets-file', shape);
    return list;
  };
  if (Array.isArray(value)) {
    return value.map((e, i) => {
      if (typeof e !== 'object' || e === null || Array.isArray(e)) throw fail(`${file}: entry ${i + 1} is not an object`, 'targets-file', shape);
      const r = e as Record<string, unknown>;
      if (typeof r.id !== 'string') throw fail(`${file}: entry ${i + 1} has no "id"`, 'targets-file', shape);
      return { id: r.id, tasks: taskList(r.tasks ?? r.task, r.id) };
    });
  }
  if (typeof value !== 'object' || value === null) throw fail(`${file} is not a map of target ids`, 'targets-file', shape);
  const entries = Object.entries(value);
  if (!entries.length) throw fail(`${file} names no target`, 'targets-file', shape);
  return entries.map(([id, v]) => ({ id, tasks: taskList(v, id) }));
}

/**
 * The links plan.md's task lines already write: every task line that cites target ids (`- [ ] Frog sprite (GT-chars-01,
 * GT-anim-02) — accept: …`) links each cited id to that task's text before its accept or evidence tail, a trailing
 * list of the cited ids left off. Each link keeps its plan.md `line`, so a refusal can name where an unknown id came from.
 */
export function planLinks(items: Array<{ line: number; claim: string; text: string }>): Array<{ id: string; tasks: string[]; line: number }> {
  const out: Array<{ id: string; tasks: string[]; line: number }> = [];
  for (const it of items) {
    const ids = [...new Set((it.text.match(CITED_ID_RE) ?? []).map(citedId))];
    if (!ids.length) continue;
    // "Frog sprite: idle, hop (GT-chars-01, GT-anim-02)" is linked as "Frog sprite: idle, hop": still the task's opening words
    const bare = it.claim.replace(/\s*\((?:\s*,?\s*GT-[a-z0-9]+(?:-[a-z0-9]+)*-\d{2,3}\b)+\s*\)\s*$/i, '').trim();
    const task = (bare || it.claim).slice(0, 600);
    for (const id of ids) out.push({ id, tasks: [task], line: it.line });
  }
  return out;
}

/**
 * `pixelriver targets link [<map.json>]`: many targets linked to plan tasks in one call, with the checks of targets
 * set, all or none. With no file it reads the target ids plan.md's task lines already cite.
 */
async function link(ctx: { argv: string[]; cwd: string }, root: string) {
  const [file, ...extra] = ctx.argv;
  if (extra.length) usage(`pixelriver targets link takes at most one map file (got ${ctx.argv.length} arguments: quote a path with spaces)`);
  let links: Array<{ id: string; tasks: string[]; line?: number }>;
  let from: string;
  if (file) {
    const full = path.resolve(ctx.cwd, file);
    if (!existsSync(full)) throw fail(`${file} does not exist`, 'targets-file', 'write the links as JSON first: { "GT-ui-01": "<plan task>" }, or run pixelriver targets link with no file to link the ids plan.md\'s tasks cite');
    let value: unknown;
    try {
      value = JSON.parse(stripBom(readFileSync(full, 'utf8')));
    } catch (err) {
      throw fail(`${file} is not valid JSON (${plain(err instanceof Error ? err.message : err, 120)})`, 'targets-file', 'write it as JSON: { "GT-ui-01": "<plan task>" }');
    }
    links = readLinkMap(value, file);
    from = file;
  } else {
    const [{ readProject }, { readWikiPage, wikiRootFor }, { planOutline }] = await Promise.all([import('../project.mts'), import('../wiki.mts'), import('../progress.mts')]);
    let project = null;
    try {
      project = readProject(root);
    } catch {
      project = null;
    }
    const page = readWikiPage(wikiRootFor(root, project), 'plan.md');
    if (!page || page.error) throw fail(`plan.md ${page ? 'has a frontmatter error' : 'does not exist'}: pixelriver targets link with no file reads the target ids its task lines cite`, 'targets-file', 'fix plan.md, or name the links in a map file: pixelriver targets link <map.json>');
    links = planLinks(planOutline(page).items);
    from = 'plan.md';
    if (!links.length) throw fail('no task line of plan.md cites a target id', 'targets-file', 'cite the ids a task builds in its line ("- [ ] Frog sprite (GT-chars-01) — accept: …"), or name the links in a map file: pixelriver targets link <map.json>');
  }
  const r = linkTargets(root, links);
  if (r.problems.length) {
    // an unknown id from the plan: say which line cites it
    const where = (p: string) => {
      const id = /^(GT-\S+?):/.exec(p)?.[1];
      const at = id ? links.find((l) => l.id === id && l.line !== undefined) : undefined;
      return at ? `${p} (plan.md line ${at.line})` : p;
    };
    return { data: { from, ...r }, text: `Nothing linked (all or none):\n${r.problems.map((p) => `  ${where(p)}`).join('\n')}`, exitCode: 1 };
  }
  const after = readTargets(root);
  const check = checkTargets(after.ok ? after.data : null);
  const links_ = r.linked.reduce((n, l) => n + l.added.length, 0);
  const text = `Linked ${count(r.linked.length, 'target')} to plan tasks from ${plain(from, 80)} (${count(links_, 'new link')})${r.already.length ? `; ${r.already.length} already linked` : ''}. Without a plan task: ${check.untasked.length ? `${check.untasked.length} (${check.untasked.slice(0, 8).join(', ')}${check.untasked.length > 8 ? ', …' : ''})` : 'none'}.`;
  return { data: { from, ...r, untasked: check.untasked }, text };
}

function list(ctx: CommandContext, root: string) {
  if (ctx.flags.state !== undefined && !STATES.includes(ctx.flags.state)) usage(`--state must be one of ${STATES.join(', ')}`);
  const data = readValid(root);
  let targets = data?.targets ?? [];
  if (ctx.flags.state !== undefined) targets = targets.filter((t) => t.state === ctx.flags.state);
  if (ctx.flags.category !== undefined) targets = targets.filter((t) => t.category === ctx.flags.category);
  // --scene: the scene's own targets (subject, scene-pass.mts passTargets)
  if (ctx.flags.scene !== undefined) targets = targets.filter((t) => t.subject === ctx.flags.scene);
  const out = targets.map((t) => ({ ...rows([t])[0], ...(t.subject || t.region ? { subject: t.subject ?? null, region: t.region ?? null } : {}) }));
  const text = out.length ? out.map((t) => `${t.id}  [${t.category}, ${t.importance}, ${t.state}${t.subject || t.region ? `, ${t.region ?? 'no region'}` : ''}]  ${t.score === null ? '—' : t.score.toFixed(1)}  ${plain(t.statement, 140)}`).join('\n') : data ? 'No targets match.' : 'No Game Targets yet: lock the chosen images (pixelriver targets lock), then add the list.';
  return { data: { targets: out }, text };
}

async function score(ctx: CommandContext, root: string) {
  // a gap over MAX_GAP is shortened at a word end and said: one long line never throws away the other scores
  const { file, value } = jsonFile(ctx, 'score');
  const fitted = shortenGaps(scoresIn(file, value));
  // a hero element's target (its region has a technique list) is capped by its judged techniques: 4 while one is
  // absent, 7 while one is partial. A score over its cap is recorded at the cap, said; the rest of the pass stands. One
  // whose techniques nobody judged keeps its score, marked unjudged, and stays open for the next check
  const { scores, capped, unjudged } = capHeroScores(root, fitted.scores);
  let commit = null;
  try {
    commit = (await import('../wiki.mts')).headCommit(root) ?? null;
  } catch {
    commit = null;
  }
  const into = ctx.flags.pass === undefined ? null : number(ctx.flags.pass, 'pass', 'targets-score');
  const pass = recordScores(root, scores, { by: typeof ctx.flags.by === 'string' ? ctx.flags.by : 'agent', scope: typeof ctx.flags.scope === 'string' ? ctx.flags.scope : 'other', commit, pass: into });
  // valid and there: recordScores loaded the file through load, which refuses an invalid one (game-targets.mts:223),
  // and wrote it (save)
  const data = (readTargets(root) as Extract<ReturnType<typeof readTargets>, { ok: true }>).data!;
  const check = checkTargets(data);
  const cappedLines = capped.map((c) => `capped: ${c.id} recorded at ${c.cap}, not ${c.score} (hero ${c.hero}: ${c.techniques.slice(0, 4).join(', ')} ${c.by === 'absent' ? 'absent' : 'partial'}, from ${c.from}). Judge its techniques in a scene round (pixelriver scene packet ${c.hero.split('/')[0]}), or give their statuses in the score ("techniques": { "${c.techniques[0]}": "present|partial|absent" }) and score it again`);
  const unjudgedLines = unjudged.map((u) => `techniques unjudged: ${u.id} recorded at ${u.score} as scored (hero ${u.hero}: ${u.techniques.slice(0, 4).join(', ')}${u.techniques.length > 4 ? ', …' : ''} judged by nobody, so no cap): it stays open; the next target check judges them (its packet lists each hero's techniques) or a scene round does (pixelriver scene packet ${u.hero.split('/')[0]}), and the cap applies from then on`);
  const gapLines = fitted.shortened.map((g) => `warning: ${g.id}: the gap was ${g.from} characters, at most ${MAX_GAP}: recorded shortened at a word end (${g.to} characters)`);
  return { data: { pass, check, capped: capped.map(({ text, ...c }) => c), unjudged, shortened: fitted.shortened }, text: [...gapLines, `Pass ${pass.n} (${pass.scope}, by ${pass.by}): ${count(scores.length, 'score')}; weighted ${pass.weighted.toFixed(1)}.`, ...cappedLines, ...unjudgedLines, checkText(check, data)].join('\n') };
}

function aim(ctx: CommandContext, root: string) {
  if (ctx.argv.length) usage('pixelriver targets aim --min <0-10> [--importance <1-3>] --why "<the user\'s words>"');
  const a = setAim(root, { min: number(ctx.flags.min, 'min', 'targets-aim'), ...(ctx.flags.importance === undefined ? {} : { importance: number(ctx.flags.importance, 'importance', 'targets-aim') }), why: typeof ctx.flags.why === 'string' ? ctx.flags.why : '' });
  return { data: a, text: `Aim: ${aimText({ ...a, floor: Math.min(AIM_FLOOR, a.min) })} ("${a.why}").` };
}

function decide(ctx: CommandContext, root: string) {
  const [choice, ...extra] = ctx.argv;
  if (!choice || extra.length) usage('pixelriver targets decide <continue|stop|change> --by user|agent --why "<words>"');
  const d = recordDecision(root, { by: ctx.flags.by, choice, why: typeof ctx.flags.why === 'string' ? ctx.flags.why : '' });
  return { data: d, text: `Decision ${d.n}: ${d.choice} (${d.by}).` };
}

async function check(ctx: CommandContext, root: string) {
  if (ctx.argv.length) usage('pixelriver targets check takes no arguments (--scene <scene> checks one scene\'s targets)');
  const data = readValid(root);
  if (typeof ctx.flags.scene === 'string') {
    // one scene's targets: its own weighted score and trend over the passes that scored them (scene-pass.mts)
    const { sceneCheck } = await import('../scene-pass.mts');
    const s = sceneCheck(data, ctx.flags.scene);
    if (!s.check.targets) return { data: s.check, text: `No Game Targets of scene ${plain(ctx.flags.scene, 40)} yet: pixelriver targets add --scene ${plain(ctx.flags.scene, 40)} <targets.json>`, exitCode: 1 };
    return { data: { scene: ctx.flags.scene, ...s.check }, text: checkText(s.check, s.data).replace(/^Game Targets:/, `Game Targets (scene ${ctx.flags.scene}):`), ...(s.check.complete ? {} : { exitCode: 1 }) };
  }
  const c = checkTargets(data);
  const text = data ? checkText(c, data) : 'No Game Targets yet: lock the chosen images (pixelriver targets lock), then add the list.';
  return { data: c, text, ...(c.complete ? {} : { exitCode: 1 }) };
}

/**
 * `pixelriver targets summary <file.md> [--round <n>] [--reply-to <receipt>]`: the round summary goes to rounds.md, and to the open look review's
 * window when there is one (`post`, from the review commands).
 */
function summary(ctx: CommandContext, root: string, { post = null }: { post?: ((root: string, page: { r: number; text: string; replyTo?: string }) => unknown) | null } = {}) {
  const [file, ...extra] = ctx.argv;
  if (!file || extra.length) usage('pixelriver targets summary <file.md> [--round <n>] [--reply-to <receipt>]');
  const full = path.resolve(ctx.cwd, file);
  if (!existsSync(full)) throw fail(`${file} does not exist`, 'targets-file', 'write the round summary to a markdown file first');
  const text = readFileSync(full, 'utf8');
  const round = roundFlag(ctx);
  const replyTo = ctx.flags['reply-to'];
  let commit: ReturnType<typeof summaryCommit> | undefined;
  if (replyTo !== undefined) {
    const s = newestReview(root, { open: true });
    if (!s || typeof replyTo !== 'string' || !round) throw fail('This review is no longer open.', 'targets-summary-stale');
    const pages = readSummaries(root, s.id);
    const prior = pages.find(row => row.r === round && row.replyTo === replyTo);
    if (prior) {
      if (prior.textHash !== createHash('sha256').update(text).digest('hex')) {
        throw fail('That feedback already has a different summary.', 'targets-summary-conflict', 'Check the existing summary in Studio before changing it.');
      }
      return { data: { round, posted: pages.at(-1)?.r === round }, text: `Round ${round} already has this summary.` };
    }
    commit = summaryCommit(root, s.id, replyTo, text);
  }
  const r = appendRound(root, { round, text, commit });
  const posted = post ? Boolean(post(root, { r: r.round, text, ...(typeof replyTo === 'string' ? { replyTo } : {}) })) : false;
  return { data: { round: r.round, posted }, text: `Round ${r.round} summary added to ${r.file}${posted ? ' and shown as the first card of the review in Home' : ''}.` };
}

/**
 * `pixelriver targets packet [--scope …] [--milestone M<n> | --ids GT-a-01,…] [--rescore latest]`: the folder a fresh scorer
 * reads for a target check (../targets-packet.mts), loaded only here (it pulls in the capture code). --rescore: the
 * packet scores targets the latest pass missed, so the score command joins that pass (--pass <n>).
 */
async function packet(ctx: CommandContext & { env?: Record<string, string | undefined>; deps?: { targetsPacket?: Parameters<typeof import('../targets-packet.mts').targetsPacket>[2] } }, root: string) {
  if (ctx.argv.length) usage('pixelriver targets packet [--scope milestone|finishing|other] [--milestone M<n>] [--ids GT-a-01,GT-b-02 | --scene <scene>] [--rescore latest]');
  const { formatTargetsPacket, parseIds, targetsPacket } = await import('../targets-packet.mts');
  let ids = parseIds(repeated(ctx, 'ids'));
  if (typeof ctx.flags.scene === 'string') {
    if (ids.length) usage('--scene and --ids both name the targets: pass one');
    if (typeof ctx.flags.milestone === 'string') usage('--scene and --milestone both name the targets: pass one');
    // a scene's accepted targets (scene-pass.mts), as --ids
    const { passTargets } = await import('../scene-pass.mts');
    ids = passTargets(readValid(root), ctx.flags.scene).map((t) => t.id);
    if (!ids.length) throw fail(`scene ${plain(ctx.flags.scene, 40)} has no accepted Game Targets`, 'targets-packet', `pixelriver targets add --scene ${plain(ctx.flags.scene, 40)} <targets.json>`);
  }
  const p = await targetsPacket(root, {
    scope: typeof ctx.flags.scope === 'string' ? ctx.flags.scope : undefined,
    milestone: typeof ctx.flags.milestone === 'string' ? ctx.flags.milestone : null,
    ids,
    rescore: typeof ctx.flags.rescore === 'string' ? ctx.flags.rescore : null,
    env: ctx.env ?? process.env,
    // the game run's wait for the browser, on stderr
    say: (line) => ctx.stderr.write(`${line}\n`),
  }, ctx.deps?.targetsPacket ?? {});
  return { data: p, text: formatTargetsPacket(p, ctx.cwd) };
}

/** Value flags of each Game Targets subcommand. */
export const GAME_TARGET_FLAGS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  lock: ['alternate', 'subject', 'round'],
  add: ['scene', 'task'],
  set: ['state', 'reason', 'task', 'region', 'subject'],
  link: [],
  list: ['state', 'category', 'scene'],
  score: ['by', 'scope', 'pass'],
  aim: ['min', 'importance', 'why'],
  decide: ['by', 'why'],
  check: ['scene'],
  summary: ['round', 'reply-to'],
  packet: ['scope', 'milestone', 'ids', 'rescore', 'scene'],
});

/** A Game Targets subcommand: `opts` is what summary takes (the open review's window to post to). */
type TargetOutput = CommandResult & { text: string };
type GameTargetCommand = (ctx: CommandContext, root: string, opts?: Parameters<typeof summary>[2]) => TargetOutput | Promise<TargetOutput>;
export const GAME_TARGET_COMMANDS: Readonly<Record<string, GameTargetCommand>> = Object.freeze({ lock, add, set, link, list, score, aim, decide, check, summary, packet });
