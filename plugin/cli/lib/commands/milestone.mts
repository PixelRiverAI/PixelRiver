// `pixelriver milestone close M<n> --playable "<what the player can do now>" [--skip-playtest "<why>"] [--skip-target-check "<why>"] [--skip-hitch "<why>"]`
// A milestone close is a command, not prose: it refuses while M<n> has open tasks, Game Targets are owed (target images
// with no list; outside a budget, M<n>'s targets unscored: milestoneTargetsOwed) or no production playtest is newer
// than the last game change, or (a WebGL game) no green `pixelriver perf hitch` report is; then it rewrites plan.md's Current milestone, game.md's Current status, logs "M<n> done",
// rebuilds the indexes, lints (with the rule modules, as pixelriver wiki lint), and prints the gate-commit command and the
// one line for the owner: the progress line, the wiki health line and, where readings exist, the Claude usage.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { normalizeText } from '../frontmatter.mts';
import { styled, textStyle } from '../eol.mts';
import { count, fail, usage } from '../output.mts';
import { toPosix } from '../paths.mts';
import { findProjectRoot, readProject } from '../project.mts';
import { SCENARIOS_DIR } from '../kit.mts';
import { HEADING_RE, appendLog, buildIndexes, fenceBlanked, lintWiki, readWikiPage, wikiRootFor } from '../wiki.mts';
import { FINISHING_ID, clip, computeProgress, loggedClosed, planOutline } from '../progress.mts';
import { requestStamp } from '../wiki-request.mts';
import { usageText } from '../wiki-records.mts';
import { budgetOf } from '../budget.mts';
import { milestoneTargetsOwed } from '../targets-packet.mts';
import { assetPipeline, pipelineText } from '../asset-pipeline.mts';
import { milestoneSceneWarnings } from '../scene-pass.mts';
import { OUTPUT_DIRS } from '../playtest.mts';
import { hitchName, latestHitch, MAX_GAME_ENTRIES, newestGameChange, scenarioList } from '../hitch.mts';
import type { CommandContext } from './index.mts';
import type { Issue } from '../wiki.mts';

/** Engines and stacks that draw with WebGL shaders (a hitch report is owed at each close), and the 3D traits. */
const WEBGL_STACK = /\b(?:three|babylon|playcanvas|webgl|r3f|aframe)\b/i;

/** Is this a WebGL game, whose milestone close needs a green hitch report (its engine, stack or a 3D trait)? */
export function isWebglGame(project: ReturnType<typeof readProject> | null | undefined) {
  const stack = typeof project?.stack === 'string' ? project.stack : project?.stack?.engine ?? '';
  return WEBGL_STACK.test(`${project?.engine ?? ''} ${stack}`) || (Array.isArray(project?.traits) && project.traits.some((t) => /^3d\b/i.test(String(t))));
}

/**
 * Why a WebGL game's close is refused for hitches: no hitch report, the newest is not green (not measured: it ran on a
 * software renderer, or its renderer could not be read; or over a budget), only --prod runs that left the game's hitch
 * scenarios out, or it is older than the last game change; null when it is fresh and green. A newer --prod run never
 * stands for the hitch scenarios: the newest report that played them is the one read (hitch-report.mts latestHitch).
 */
export function hitchRefusal(root: string, change: ReturnType<typeof newestGameChange>) {
  const h = latestHitch(root);
  if (!h) return { code: 'hitch-missing', why: 'no pixelriver perf hitch report has run here' };
  const r = h.report;
  const name = hitchName(h);
  if (r.verdict === 'not-measured') {
    // analyzeHitch (hitch.mts) measures nothing unless the renderer was read and is not software
    const reason = r.renderer?.software === true ? 'it ran on a software renderer' : 'its WebGL renderer could not be read, so it may have been a software one';
    return { code: 'hitch-not-measured', why: `${name} is not measured: ${reason}`, file: h.file };
  }
  if (r.verdict !== 'green') return { code: 'hitch-red', why: `${name} is NOT green${r.failures?.length ? ` (${r.failures.slice(0, 2).join('; ')})` : ''}`, file: h.file };
  // only --prod runs, which left the hitch scenarios out (latestHitch reads the newest report that played them)
  if (h.unplayed) return { code: 'hitch-unplayed', why: `no hitch report played the hitch scenarios ${scenarioList(h.unplayed)}: the newest (${h.file}) is a --prod run (boot, the title and Play only), so it never stands for them`, file: h.file };
  if (change && h.at < change.at) return { code: 'hitch-stale', why: `${name} is older than the last game change (${change.file})`, file: h.file };
  return null;
}

/**
 * What a close says when the walk for the last game change stopped early (newestGameChange's `partial`): a newer file
 * may sit among those it did not reach, so "newer than the last game change" is not proven. Null for a whole walk.
 */
export function partialChangeNote(change: ReturnType<typeof newestGameChange>) {
  if (!change?.partial) return null;
  return `partial: the last game change (${change.file}) was read from the first ${MAX_GAME_ENTRIES} files and folders of index.html, src/ and public/ only, so a newer change may exist that the playtest and hitch checks did not see`;
}

const capitalize = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** "M3", "m3" or "3" as 3; a usage error otherwise. */
export function milestoneNumber(raw: unknown) {
  const m = /^m?(\d{1,2})$/i.exec(String(raw ?? '').trim());
  if (!m) usage('Usage: pixelriver milestone close M<n> --playable "<what the player can do now>" [--skip-playtest "<why>"] [--skip-target-check "<why>"] [--skip-hitch "<why>"]');
  return Number(m[1]);
}

function readJson(file: string) {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

/**
 * Did this run report play a production build that loaded (pixelriver playtest on the game folder, playtest script
 * --prod)? A page that loaded but whose capture stalled (captureStalled: no frame from it) does not count.
 */
export function productionRun(report: unknown) {
  if (!report || typeof report !== 'object') return false;
  // the check proves only an object: the fields below are read as the unknowns they may be
  const r = report as { build?: unknown; target?: { kind?: unknown }; buildRecipe?: unknown; servedDir?: unknown; captureStalled?: unknown; loadOk?: unknown; ok?: unknown; degradedBuild?: unknown };
  const prod = Boolean(r.build) || r.target?.kind === 'production-build' || (r.buildRecipe === 'static' && typeof r.servedDir === 'string' && OUTPUT_DIRS.includes(path.basename(r.servedDir)));
  const stalled = Array.isArray(r.captureStalled) && r.captureStalled.length > 0;
  return prod && (r.loadOk === true || r.ok === true) && !r.degradedBuild && !stalled;
}

/**
 * The newest production playtest that loaded: pixelriver playtest runs (.pixelriver/playtest/<stamp>/report.json) and critic
 * packets (.pixelriver/critic/r<n>/packet.json, a production-path build). `{ file, at, shot }` or null.
 */
export function newestProductionPlaytest(root: string) {
  const found: { file: string; at: number; shot: string | null }[] = [];
  const scan = (dir: string, name: string, ok: (r: ReturnType<typeof readJson>) => boolean) => {
    let names: string[] = [];
    try {
      names = readdirSync(path.join(root, dir));
    } catch {
      return;
    }
    for (const n of names) {
      const file = path.join(root, dir, n, name);
      let st;
      try {
        st = statSync(file);
      } catch {
        continue;
      }
      const r = readJson(file);
      if (!ok(r)) continue;
      const shot = r.sheet ?? r.contactSheet ?? r.screenshots?.[0] ?? null;
      found.push({ file: toPosix(path.relative(root, file)), at: st.mtimeMs, shot: typeof shot === 'string' ? toPosix(path.isAbsolute(shot) ? path.relative(root, shot) : shot) : null });
    }
  };
  scan(path.join('.pixelriver', 'playtest'), 'report.json', productionRun);
  // packet.json is critic packet's own file: Array.isArray proves the list, not its items
  scan(path.join('.pixelriver', 'critic'), 'packet.json', (r) => Array.isArray(r?.openings) && r.openings.length > 0 && (r.openings as Array<{ loadOk?: unknown }>).every((o) => o.loadOk));
  return found.sort((a, b) => b.at - a.at)[0] ?? null;
}

/** Replace the body of the first section whose heading matches `re` (up to the next heading of its level or higher). */
export function replaceSection(text: string, re: RegExp, body: string[]) {
  const lines = text.split('\n');
  const blanked = fenceBlanked(text);
  let start = -1;
  let level = 0;
  let end = lines.length;
  for (let i = 0; i < blanked.length; i++) {
    const h = HEADING_RE.exec(blanked[i]);
    if (!h) continue;
    if (start >= 0 && h[1].length <= level) {
      end = i;
      break;
    }
    if (start < 0 && re.test(h[2].replace(/[*_`]/g, '').trim())) [start, level] = [i, h[1].length];
  }
  if (start < 0) return null;
  lines.splice(start + 1, end - start - 1, '', ...body, ...(end < lines.length ? [''] : []));
  return lines.join('\n');
}

/** Rewrite one wiki page in place, its line endings kept; false when the page or section is missing. */
function rewritePage(wikiRoot: string, rel: string, re: RegExp, body: string[]) {
  const file = path.join(wikiRoot, ...rel.split('/'));
  if (!existsSync(file)) return false;
  const raw = readFileSync(file, 'utf8');
  const next = replaceSection(normalizeText(raw), re, body);
  if (next === null) return false;
  writeFileSync(file, styled(next, textStyle(raw)));
  return true;
}

/** plan.md's new Current milestone after M<n> closes. */
export function currentAfterClose(outline: ReturnType<typeof planOutline>, n: number, stamp: string) {
  const c = outline.current;
  if (!c) return `Every milestone and Finishing task is closed (M${n} closed ${stamp}): the done audit, stage=done and the final note remain.`;
  const name = c.id === FINISHING_ID ? 'Finishing' : `${c.id}: ${c.title}`;
  return `${name}: ${c.done} of ${c.total} tasks done; next: ${clip(outline.next ?? '', 160)}. (M${n} closed ${stamp}.)`;
}

/** game.md Current status lines kept through a rewrite: how to start or play the game. */
const KEEP_STATUS_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:how to (?:play|run|start)|play it|run it|start it|url|controls)\b/i;
const STAGE_RE = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:current\s+)?stage\b/i;

/** game.md's new Current status: its Stage line, what the player can do now, what is next, and any how-to-play lines. */
function statusAfterClose(game: ReturnType<typeof readWikiPage>, { n, playable, outline, stage }: { n: number; playable: string; outline: ReturnType<typeof planOutline>; stage: unknown }) {
  const lines = (game?.body ?? '').split('\n');
  // headings as replaceSection reads them: a "# line" inside a code fence is none
  const blanked = fenceBlanked(game?.body ?? '');
  const sec = [];
  let inSec = false;
  let level = 0;
  for (const [i, l] of lines.entries()) {
    const h = HEADING_RE.exec(blanked[i] ?? '');
    if (h) {
      if (inSec && h[1].length <= level) break;
      if (!inSec && /^current status\b/i.test(h[2])) [inSec, level] = [true, h[1].length];
      continue;
    }
    if (inSec && l.trim() && !/TODO\(pixelriver\)/.test(l)) sec.push(l);
  }
  const stageLine = sec.find((l) => STAGE_RE.test(l)) ?? `Stage: ${stage === 'finishing' || stage === 'done' ? stage : 'building'}`;
  const c = outline.current;
  const next = c ? ` Next: ${c.id === FINISHING_ID ? 'Finishing' : `${c.id} ${c.title}`}.` : '';
  return [stageLine, '', `M${n} done: ${playable.replace(/[.\s]+$/, '')}.${next}`, ...sec.filter((l) => KEEP_STATUS_RE.test(l) && !STAGE_RE.test(l))];
}

const str = (flags: Record<string, unknown>, k: string) => (flags[k] === undefined || flags[k] === false ? undefined : flags[k] === true ? usage(`--${k} needs a value`) : String(flags[k]).trim());

/**
 *   `deps.newestGameChange`: a test's walk (a real one is cut short only past MAX_GAME_ENTRIES entries)
 */
export async function run({ argv, flags, cwd, deps }: CommandContext & { deps?: { newestGameChange?: typeof newestGameChange } }) {
  const [sub, id, ...extra] = argv;
  if (sub !== 'close') usage(`pixelriver milestone needs a subcommand: close${sub ? ` (got "${sub}")` : ''}`);
  if (extra.length) usage(`Unexpected argument${extra.length === 1 ? '' : 's'}: ${extra.join(' ')}`);
  const n = milestoneNumber(id);
  const playable = str(flags, 'playable');
  if (!playable) usage(`pixelriver milestone close M${n} needs --playable "<what the player can do now>" (it goes into game.md's Current status and the line for the owner)`);
  const skip = str(flags, 'skip-playtest');
  if (skip !== undefined && skip.length < 3) usage('--skip-playtest needs the reason in words (a game pixelriver playtest cannot run)');
  const skipTargets = str(flags, 'skip-target-check');
  if (skipTargets !== undefined && skipTargets.length < 3) usage('--skip-target-check needs the reason in words');
  const skipHitch = str(flags, 'skip-hitch');
  if (skipHitch !== undefined && skipHitch.length < 3) usage('--skip-hitch needs the reason in words (a machine with no GPU, a game that draws no WebGL)');
  const root = findProjectRoot(cwd);
  let project;
  try {
    project = readProject(root);
  } catch (err) {
    fail((err as Error).message, 1); // as Error: not checked; readProject throws only Error
  }
  const wikiRoot = wikiRootFor(root, project);
  const plan = readWikiPage(wikiRoot, 'plan.md');
  if (!plan || plan.error) fail(`${toPosix(path.relative(root, path.join(wikiRoot, 'plan.md')))} ${plan ? 'has a frontmatter error' : 'does not exist'}: fix it, then close again`, 1);
  const outline = planOutline(plan);
  const m = outline.milestones.find((x) => x.n === n);
  if (!m) fail(`plan.md has no milestone M${n} with tasks (it has: ${outline.milestones.map((x) => x.id).join(', ') || 'none'})`, 1);
  const open = m.items.filter((x) => !x.closed);
  if (open.length) {
    const list = open.slice(0, 3).map((x) => `"${clip(x.claim, 70)}" (plan.md:${x.line})`).join(', ');
    fail(`M${n} has ${count(open.length, 'open task')}: ${list}${open.length > 3 ? ', …' : ''}: tick each with its evidence (pixelriver wiki tick plan.md "<task>" --evidence <ref…>) or record it as left open (--gap "<reason>"), then close again`, 1);
  }
  const owed = milestoneTargetsOwed(root, n, { budget: Boolean(budgetOf(project)) });
  if (owed && skipTargets === undefined) fail(`M${n} not closed: ${owed.message}; to close it anyway: --skip-target-check "<why>" (logged)`, 1);
  // the asset pipeline starts before content is built on stand-ins (asset-pipeline.mts)
  const pipeline = assetPipeline(root, project, { wikiRoot });
  if (pipeline.missing.length && !pipeline.later) fail(pipelineText(pipeline, `M${n} not closed`), 1);
  const change = (deps?.newestGameChange ?? newestGameChange)(root);
  const partialChange = partialChangeNote(change);
  const played = newestProductionPlaytest(root);
  const playWhy = !played ? 'no production playtest has run here' : change && played.at < change.at ? `the newest production playtest (${played.file}) is older than the last game change (${change.file})` : null;
  if (skip === undefined && playWhy) {
    fail(`M${n} not closed: ${playWhy}: run pixelriver playtest . (it builds and plays the production build), then close again; for a game pixelriver playtest cannot run: --skip-playtest "<why>"`, 1);
  }
  // a WebGL game's loading and hitches are measured, never read from code (a 3D game: Play froze 7.4-12 s on a GPU while
  // every gate was green): a fresh green pixelriver perf hitch report
  const hitch = isWebglGame(project) ? hitchRefusal(root, change) : null;
  if (hitch && skipHitch === undefined) {
    fail(`M${n} not closed: ${hitch.why}: run pixelriver perf hitch (a cold GPU run: boot to title, the start input to playable, each scenario with a "hitch" field first use and repeat), fix what it names, then close again; on a machine with no GPU, or for another reason in words: --skip-hitch "<why>" (logged)`, 1);
  }
  const now = new Date();
  const stamp = requestStamp(now);
  const wasLogged = loggedClosed(readText(path.join(wikiRoot, 'log.md'))).has(n);
  const planWritten = rewritePage(wikiRoot, 'plan.md', /^current milestone\b/i, [currentAfterClose(outline, n, stamp)]);
  const game = readWikiPage(wikiRoot, 'game.md');
  const gameWritten = rewritePage(wikiRoot, 'game.md', /^current status\b/i, statusAfterClose(game, { n, playable, outline, stage: project.stage }));
  const skipped = [skip !== undefined ? `closed without a production playtest: ${skip}` : '', owed ? `closed without its Game Targets (${owed.code}): ${skipTargets}` : '', hitch ? `closed without a green hitch report (${hitch.code}): ${skipHitch}` : ''].filter(Boolean).join('; ');
  const logged = wasLogged ? null : appendLog(wikiRoot, `M${n} done: ${playable.replace(/[.\s]+$/, '')}${skipped ? ` (${skipped})` : ''}`, { kind: 'Update' });
  buildIndexes(wikiRoot);
  let lintSummary = null;
  try {
    // lintWiki, as pixelriver wiki lint runs it: with the rule modules (plan, drift, budget, inputs, assets)
    const r = await lintWiki(wikiRoot);
    // milestone-uncommitted for M<n> is the commit this close prints next, not a warning to count
    const owedNow = (f: Issue) => f.rule === 'milestone-uncommitted' && f.message.startsWith(`M${n} `);
    lintSummary = { errors: r.errors.length, warnings: r.warnings.filter((f: Issue) => !owedNow(f)).length };
  } catch {
    lintSummary = null;
  }
  const scenarios = existsSync(path.join(root, SCENARIOS_DIR)) && readdirSync(path.join(root, SCENARIOS_DIR)).some((f) => f.endsWith('.json'));
  // the subject goes inside double quotes of a command the agent pastes into bash or PowerShell: no ", $, \ or `
  const message = `M${n}: ${clip(m.title || 'milestone done', 60)}`.replace(/"/g, "'").replace(/[$\\`]/g, '').replace(/\s+/g, ' ').trim();
  const gate = scenarios ? `pixelriver scenario run --all --commit -m "${message}"` : `git add <the game's files> && git commit -m "${message}"`;
  let p = null;
  try {
    p = computeProgress(root, { now, wiki: true });
  } catch {
    p = null;
  }
  let usageNow = null;
  try {
    usageNow = usageText(root);
  } catch {
    usageNow = null;
  }
  // the owner hears the wiki's health at each close and, where the status line recorded readings, the Claude
  // usage so far; a forced stage's text in p.line ends with "say keep going to use the time"
  const owner = `M${n}${m.title ? ` ${m.title}` : ''} is done: ${playable.replace(/[.\s]+$/, '')}.${p ? ` Now: ${p.line}.` : ''}${p?.wiki?.line ? ` ${capitalize(p.wiki.line)}.` : ''}${usageNow ? ` Claude usage: ${usageNow}.` : ''}${played?.shot ? ` Screenshot: ${played.shot}` : ''}`;
  const rel = toPosix(path.relative(root, wikiRoot)) || '.';
  // a scoped expert pass linked to M<n> that is still open: a warning, never a refusal
  let sceneWarnings: string[] = [];
  try {
    sceneWarnings = milestoneSceneWarnings(root, n);
  } catch {
    sceneWarnings = [];
  }
  const lines = [
    `M${n} closed: every task is closed${skip !== undefined ? ` (no production playtest: ${skip})` : `; production playtest ${played.file}`}`,
    planWritten ? `${rel}/plan.md: Current milestone rewritten: ${currentAfterClose(outline, n, stamp)}` : `${rel}/plan.md has no ## Current milestone section: add one`,
    gameWritten ? `${rel}/game.md: Current status rewritten from --playable` : `${rel}/game.md has no ## Current status section: add one`,
    logged ? `${rel}/log.md: ${logged.entry}` : `${rel}/log.md already says M${n} done: nothing logged again`,
    lintSummary ? `lint: ${count(lintSummary.errors, 'error')}, ${count(lintSummary.warnings, 'warning')} (pixelriver wiki lint lists them)` : 'lint: could not run (pixelriver wiki lint)',
    ...sceneWarnings.map((w) => `warning: ${w}`),
    ...(partialChange ? [`warning: ${partialChange}`] : []),
    `commit it: ${gate}`,
    `tell the owner: ${owner}`,
  ];
  return {
    data: { milestone: `M${n}`, title: m.title, closed: true, playtest: played, skipPlaytest: skip ?? null, targetsOwed: owed ?? null, skipTargetCheck: owed ? skipTargets : null, hitch: hitch ? { owed: hitch.code, skipped: skipHitch } : isWebglGame(project) ? { green: latestHitch(root)?.file ?? null } : null, planWritten, gameWritten, logged: logged?.entry ?? null, lint: lintSummary, gate, owner, progress: p, wiki: p?.wiki?.line ?? null, usage: usageNow, sceneWarnings, gameChange: change ? { file: change.file, partial: change.partial === true } : null },
    text: lines.join('\n'),
  };
}

function readText(file: string) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}
