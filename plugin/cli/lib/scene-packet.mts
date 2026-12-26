// `pixelriver scene packet <scene> [--round n] [--lenses 01-04,09] [--since "<what changed>"] [--gpu]` (the review
// runs itself): one folder per round, .pixelriver/scene/<scene>/r<n>/, that fresh scene reviewers read and the CLI records,
// in place of hand plumbing (a capture shell script, a cloned workflow, a hand-patched brief, ad-hoc merge scripts):
// - captures/: each script of the scene's capture set (its framing script, then `scene set --captures`) run once on a
//   frozen build (a playtest-mode `vite build`, never the shared dev server), retried up to twice when the page reloads,
//   a step fails, or a script that sets a state up ends on a title or menu it did not name (a reload to the title), every
//   shot copied flat as <script>-<shot>.png;
// - target/ (the lead), pairs/ (target | game crop pairs of each named region at the capture's scale, the wrapped sheet)
//   and numbers.json (each region's numbers and 0-100 closeness, the whole-frame axes);
// - closeups/: the close-up set (closeups.mts: characters lit and grey, holds, hero strips with the motion flag);
// - lenses/: the installed scene-review.md and the lens pages in scope, copied (no repo or plugin path in the packet);
// - since.md (git log and wiki log since the previous round, plus --since), previous.md (the last round's scores,
//   verdicts and open gaps), targets.json (the scene's Game Targets to score, in `pixelriver targets score`'s format);
// - brief.md and one brief-<group>.md per lens group in scope, templated with every path inline;
// - packet.json and workflow.js (scene-workflow.mts): run it with the Workflow tool's scriptPath, then
//   `pixelriver scene record <scene> <packet>`.
import { FRESH_JUDGE } from './generation-core.mts';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ASPECT_TOLERANCE, accentBrief, accentChecks, compareFiles } from './compare.mts';
import { directionAccents } from './pixel-tools.mts';
import { captureCloseups, closeupLines, heroJobs, loadProbe, MAX_ACTORS, scriptSetups } from './closeups.mts';
import { gitRunner, gitState } from './critic-packet.mts';
import { budgetReport } from './budget.mts';
import { HERO_CAPS } from './hero-rules.mts';
import { isViteProject, LOADER_WAIT_MS, runScript, servePreviewBuild, servesFiles, startLimit } from './kit-driver.mts';
import { CliError, count as countOf } from './output.mts';
import { PLUGIN_ROOT, toPosix } from './paths.mts';
import { prepareTarget } from './playtest.mts';
import { judgeKeyPictures, launchForPictures, noGameRefusal, pictureFault, wantsCard } from './picture-browser.mts';
import type { KeyPicture } from './picture-browser.mts';
import { localDate } from './dates.mts';
import { decodePng, encodePng } from './png.mts';
import { withNote } from './sheet.mts';
import { findProjectRoot, readProject } from './project.mts';
import { PLAYWRIGHT_INSTALL_HINT, resolvePlaywright } from './resolve-playwright.mts';
import { parseJsonText, parseScript, SpecError } from './scenario-spec.mts';
import { HIGH_PRIORITY, LENSES, LENS_GROUPS, lensId, normalizeReview } from './scene-record.mts';
import { roundLogRe } from './scene-stopped.mts';
import { targetArtDir } from './game-targets.mts';
import { SCENE_DIR, clip, heroRegions, loadScenes, measureScene, rendererInfo, requireScene, sceneTarget } from './scene-store.mts';
import { assignReviewers, sceneTargets } from './scene-targets.mts';
import { CAPS, FILL_GROUP, perRoundScript } from './scene-workflow.mts';
import type { SceneRound } from './scene-store.mts';
import type { RecordedRound } from './scene-record.mts';
import { field } from './guards.mts';
import { DEFAULT_VIEWPORT } from './viewports.mts';
import { wikiRootFor } from './wiki.mts';
import { stageKitRefusal, stagesCast } from './kit-copy.mts';
import { takeBrowserTurn } from './browser-run.mts';
import type { BrowserWaitSeams } from './browser-run.mts';
import { GATE_RUN_ENV } from './gate-run.mts';

/** One capture script's run: scenePacket builds it and packet.json keeps it. */
export type CaptureRecord = { script: string; stem: string; ok: boolean; attempts: number; retries: string[]; finalScene: string | null; shots: Array<{ shot: string; file: string }>; error: string | null };
type Script = ReturnType<typeof parseScript>;
type RunResult = Awaited<ReturnType<typeof runScript>>;
/** The packet scenePacket makes (and writes to packet.json). */
export type Packet = Awaited<ReturnType<typeof scenePacket>>;

/** Tries of one capture script: the first run and up to two retries when it ends on the wrong scene. */
export const CAPTURE_TRIES = 3;
/** The scenes a framing script never means to end on: a run that ends there was reloaded or never started. */
export const WRONG_SCENES = /^(title|menu|main-?menu|boot|loading|splash|start|intro|attract)$/i;
export const DEFAULT_MINUTES = 25;
/** Key states given character close-ups in a packet (each is one page load and its script's waits). */
export const PACKET_CLOSEUP_STATES = 6;
const MAX_SINCE_COMMITS = 25;
const MAX_LOG_LINES = 25;
const PREV_GAPS = 12;
const GROUP_TITLES: Readonly<Record<string, string>> = Object.freeze({ frame: 'the frame (art direction, camera, lighting, post)', world: 'the world (environment, materials, storytelling, level design)', moves: 'what moves and renders (characters, animation, VFX, technical art)', play: 'play and sound (UI, game feel, audio)' });

const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });
const slashed = (p: string) => toPosix(path.resolve(p));

const sizeOf = (file: string) => {
  try {
    const p = decodePng(readFileSync(file));
    return [p.width, p.height];
  } catch {
    return null;
  }
};

/**
 * `--lenses 01-04,09` (numbers, ranges, titles) to lens ids in order; all 15 when empty.
 */
export function parseLenses(spec: unknown): string[] {
  if (spec === null || spec === undefined || spec === '' || spec === true) return LENSES.map((l) => l.id);
  const out = new Set<string>();
  for (const part of String(spec).split(',').map((x) => x.trim()).filter(Boolean)) {
    const range = /^(\d{1,2})\s*-\s*(\d{1,2})$/.exec(part);
    if (range) {
      const [a, b] = [Number(range[1]), Number(range[2])].sort((x, y) => x - y);
      if (a < 1 || b > 15) throw fail(`--lenses: ${part} is outside 01-15`, 'scene-lenses');
      for (let n = a; n <= b; n++) out.add(String(n).padStart(2, '0'));
      continue;
    }
    const group = LENS_GROUPS.includes(part) ? LENSES.filter((l) => l.group === part).map((l) => l.id) : null;
    if (group) {
      group.forEach((g) => out.add(g));
      continue;
    }
    const id = lensId(part);
    if (!id) throw fail(`--lenses: "${clip(part, 30)}" is not a lens (01-15, a range like 01-04, a group: ${LENS_GROUPS.join(', ')})`, 'scene-lenses');
    out.add(id);
  }
  return LENSES.map((l) => l.id).filter((id) => out.has(id));
}

/** The lens groups in scope, each with its lenses (frame 01-04, world 05-08, moves 09-12, play 13-15). */
export function groupsFor(lenses: string[]) {
  return LENS_GROUPS.map((group) => ({ group, lenses: LENSES.filter((l) => l.group === group && lenses.includes(l.id)).map((l) => l.id) })).filter((g) => g.lenses.length);
}

/** The scene a run ended on (the game's own scene, screen or mode in the kit state), or null. */
export const finalScene = (r: RunResult | null | undefined) => {
  const g = r?.final?.game;
  const v = field(g, 'scene') ?? field(g, 'screen') ?? field(g, 'mode') ?? null;
  return typeof v === 'string' ? v : null;
};

const sceneKey = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Why a capture run must be retried, or null: it failed, a load reloaded the page, or a script that sets a state up
 * (`leaves`: it injects one) ended on a title or menu (a reload to the title)
 * that is not one of the `allowed` ends: the states the script injects, the scene's id and its lead state (a menu
 * scene set up by its inject ends on that menu). A script that never leaves the title (a title look) may end there.
 * @param r a runScript result
 */
export function wrongScene(r: RunResult | null | undefined, { leaves = true, allowed = [] }: { leaves?: boolean; allowed?: string[] } = {}) {
  if (!r) return 'no run';
  if (r.steps?.some((s) => s.reloaded)) return 'the page reloaded during the run';
  if (!r.ok) return clip(r.error ?? r.steps?.find((s) => !s.ok)?.error ?? 'a step failed', 200);
  const end = finalScene(r);
  const named = new Set(allowed.map(sceneKey).filter(Boolean));
  if (end && leaves && WRONG_SCENES.test(end) && !named.has(sceneKey(end))) return `it ended on the ${end} scene (a reload, or the setup never reached play)`;
  return null;
}

/** A playtest script file, parsed (`pixelriver playtest script` grammar). */
function loadScript(root: string, rel: string) {
  const abs = path.join(root, rel);
  try {
    return parseScript(parseJsonText(readFileSync(abs, 'utf8'), rel), rel);
  } catch (err) {
    if (err instanceof SpecError) throw fail(`${rel}: ${err.message}`, 'scene-script');
    // readFileSync throws Node's errors; parseJsonText and parseScript (scenario-spec.mts) throw SpecError, handled above
    throw fail(`${rel} does not read (${clip((err as Error).message, 120)})`, 'scene-script');
  }
}


const injectNames = (script: Script) => script.steps.filter((s) => s.kind === 'inject').map((s) => s.name).filter(Boolean);
const stemOf = (rel: string) => path.posix.basename(rel, path.posix.extname(rel)).replace(/[^\w.-]+/g, '-');

/**
 * The ends a capture script may reach (wrongScene's options): it leaves the title when it injects a state (a screen
 * scene reviews a title or menu, so any screen is its end); it may end on what it injects, the scene's id or its lead.
 */
export function captureEnds(script: Script, scene: { kind?: string; fromState?: string } | null | undefined, id: string) {
  return { leaves: scene?.kind !== 'screen' && script.steps.some((st) => st.kind === 'inject'), allowed: [...injectNames(script), id, scene?.fromState].filter(Boolean) };
}

/** since.md: the commits and wiki log lines since the previous round, and what the builder says changed. */
export function sinceText({ id, n, prev, git, root, since }: { id: string; n: number; prev: SceneRound | null; git: ReturnType<typeof gitRunner>; root: string; since?: string | null }) {
  const out = [`# ${id} r${n}: what changed since ${prev ? `r${prev.n}` : 'the start'}`, ''];
  if (since) out.push('## The builder says', '', clip(since, 2000), '');
  out.push('## Commits', '');
  if (!git) out.push('(no git history here)');
  else {
    // scenes.json is PixelRiver's own file: a round's commit is as recordRound writes it (a sha or null; validateScenes
    // does not check it)
    const args = prev?.commit && /^[0-9a-f]{7,40}$/i.test(prev.commit as string) ? [`${prev.commit}..HEAD`] : prev?.at ? [`--since=${prev.at}`] : ['-n', '10'];
    const r = git(['log', '--oneline', '--no-decorate', '-n', String(MAX_SINCE_COMMITS + 1), ...args]);
    const lines = r.status === 0 ? r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [];
    if (!lines.length) out.push(r.status === 0 ? `(no commit since r${prev?.n ?? '?'})` : '(git log failed)');
    else out.push(...lines.slice(0, MAX_SINCE_COMMITS).map((l) => `- ${l}`), ...(lines.length > MAX_SINCE_COMMITS ? ['- …'] : []));
  }
  const w = logSince(root, id, prev);
  out.push('', w.found || !prev ? '## Wiki log' : `## Wiki log (every line of ${w.day}, the day of r${prev.n}: its record line was not found, so some may be from before it)`, '');
  out.push(...(w.lines.length ? w.lines : ['(no wiki log lines since then)']));
  return `${out.join('\n')}\n`;
}

/**
 * The wiki log lines made after the previous round: the log is newest first, by day, so walk down to the line that
 * recorded r<prev> (`pixelriver scene record`'s "Scene <id> r<n>: ..." or an import's "Scene <id>: rounds r<a>-r<n> imported"),
 * never past the round's day. `found`: that line was seen (else every line of the round's day is kept, and said so).
 */
export function logSince(root: string, id: string, prev: SceneRound | null): { lines: string[]; found: boolean; day: string | null } {
  let project = null;
  try {
    project = readProject(root);
  } catch {
    project = null;
  }
  const log = path.join(wikiRootFor(root, project), 'log.md');
  // log.md's day headings are local dates (wiki.mts appendLog); a round's `at` is UTC (recordRound's ISO time, which
  // validateScenes does not check)
  const at = prev?.at ? new Date(prev.at as string) : null;
  const day = at ? (Number.isNaN(at.getTime()) ? String(prev!.at).slice(0, 10) : localDate(at)) : null;
  const recorded = prev ? roundLogRe(id, prev.n) : null;
  const lines: string[] = [];
  let found = false;
  if (!existsSync(log)) return { lines, found, day };
  let current = null;
  for (const line of readFileSync(log, 'utf8').split(/\r?\n/)) {
    const d = /^##\s+(\d{4}-\d{2}-\d{2})\s*$/.exec(line);
    if (d) {
      current = d[1];
      if (day && current < day) break;
      continue;
    }
    if (!current || !/^\* \*\*/.test(line)) continue;
    if (recorded?.test(line.replace(/^\* \*\*\w+\*\*: /, ''))) {
      found = true;
      break;
    }
    if (lines.length < MAX_LOG_LINES) lines.push(`- ${current}: ${clip(line.replace(/^\* /, ''), 300)}`);
  }
  return { lines, found, day };
}

/** previous.md: the last recorded round's scores, verdicts and open gaps (host only, after independent scoring). */
export function previousText(root: string, id: string, prev: SceneRound | null) {
  if (!prev) return `# ${id}: no earlier round\n\nThis is the first recorded round: score from scratch.\n`;
  const out = [`# ${id} r${prev.n}: the last recorded round (mean ${typeof prev.mean === 'number' ? prev.mean.toFixed(2) : '-'}, ${prev.renderer?.label ?? 'renderer unknown'})`, '', 'Context, not an anchor: score what the captures show now.', '', '| lens | score | verdict |', '|---|---|---|'];
  let lenses: ReturnType<typeof normalizeReview>['lenses'] = [];
  // scenes.json is PixelRiver's own file: a round's review and top are as recordRound writes them (RecordedRound;
  // validateScenes checks neither)
  try {
    lenses = normalizeReview(JSON.parse(readFileSync(path.join(root, prev.review as string), 'utf8'))).lenses;
  } catch {
    lenses = [];
  }
  for (const l of LENSES) {
    const v = lenses.find((x) => x.id === l.id);
    const s = prev.lenses?.[l.id];
    out.push(`| ${l.id} ${l.title} | ${typeof s === 'number' ? s.toFixed(1) : '-'} | ${clip(v?.verdict ?? '', 400).replace(/\|/g, '/')} |`);
  }
  const gaps = lenses.flatMap((l) => l.gaps).filter((g) => (g.priority ?? 0) >= HIGH_PRIORITY).sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0)).slice(0, PREV_GAPS);
  out.push('', `## Its gaps at priority ${HIGH_PRIORITY}+ (check whether each is still open)`, '');
  out.push(...(gaps.length ? gaps.map((g) => `- [p${g.priority} ${g.lens}] ${clip(g.part, 160)}: ${clip(g.game, 240)}`) : (prev.top as RecordedRound['top'] | undefined)?.length ? (prev.top as RecordedRound['top']).map((g) => `- [p${g.priority} ${g.lens}] ${clip(g.part, 160)}: ${clip(g.game, 240)}`) : ['(none recorded)']));
  if (prev.heroes && Object.keys(prev.heroes).length) {
    out.push('', '## Hero elements then', '');
    for (const [name, h] of Object.entries(prev.heroes)) out.push(`- ${name}: ${h.score ?? '-'} (${Object.entries(h.techniques ?? {}).map(([t, s]) => `${t} ${s}`).join(', ')})`);
  }
  return `${out.join('\n')}\n`;
}

/** The lens file a reviewer writes, as the brief shows it. */
const LENS_SHAPE = (group: string, heroes: boolean | number) => [
  '```json',
  `{ "group": "${group}",`,
  '  "lenses": [ { "lens": "<nn> <Lens title>", "score": <0-10, halves allowed>, "verdict": "<2-4 sentences>",',
  '      "gaps": [ { "part": "...", "target": "<measured>", "game": "<measured>", "technique": "...", "method": "<file and function>", "priority": <1-9>, "region": "<region name, when it is one>" } ] } ],',
  '  "targets": [ { "id": "GT-…", "score": <0.0-10.0>, "evidence": ["capture:<project-relative path>"], "gap": "<one line, below 10>" } ]' + (heroes ? ',' : ''),
  ...(heroes ? ['  "heroes": [ { "region": "<hero region>", "score": <0-10>, "motion": "still|moving (the hero itself, as the strip shows it)", "techniques": { "<technique>": "present|partial|absent" } } ]'] : []),
  '}',
  '```',
];

/** The group whose reviewer scores a packet target (assignReviewers; a hand-made packet: its group). */
const reviewerOf = (t: ReturnType<typeof assignReviewers>['targets'][number]) => (t.reviewer !== undefined ? t.reviewer : t.group);

/**
 * One reviewer's brief: every input with its absolute path (forward slashes), the lenses, the scoring rules, the
 * targets its group scores, the heroes (moves group, else the first group), and the output shape. The Fill reviewer's
 * brief lists every reviewed target by its group and the heroes, to score only those its prompt names (a reviewer that
 * stopped early): the other reviewers' scores stand.
 */
export function groupBrief(p: Packet, g: { group: string; lenses: string[] }, { heroesHere }: { heroesHere: boolean }) {
  const P = p.abs;
  const fill = g.group === FILL_GROUP;
  // g.lenses are lens ids: both callers (scenePacket, below) pass groupsFor's or parseLenses' lists, made of LENSES' own
  // ids (parseLenses, scene-packet.mts:82)
  const lensTitles = g.lenses.map((id) => `${id} ${LENSES.find((l) => l.id === id)!.title}`);
  const targets = p.targets.filter((t) => (fill ? reviewerOf(t) : reviewerOf(t) === g.group));
  const out = [
    `# ${p.scene} round ${p.round}: ${g.group === FILL_GROUP ? 'fill' : g.group} reviewer brief${g.group === FILL_GROUP ? '' : ` (${GROUP_TITLES[g.group]})`}`,
    '',
    FRESH_JUDGE.instructions,
    'You are a fresh reviewer: you did not build this scene. Score it the way a lead of each discipline would, beside the locked target.',
    `Read-only: never edit the game, its wiki or its stores; write only ${P}/lens-${g.group}.json, your notes file ${P}/notes-${g.group}.md and your work folder ${P}/work-${g.group}/.`,
    `The game is at ${p.root}: cd there first; never search for another .pixelriver folder.`,
    '',
    '## Your lenses',
    '',
    ...(g.group === FILL_GROUP ? ['The lenses your prompt names (the other reviewers covered the rest). Their pages are in the lenses folder below.'] : lensTitles.map((t) => `- ${t}: ${P}/lenses/${p.lensFiles[t.slice(0, 2)] ?? ''}`)),
    `- How to review: ${P}/lenses/scene-review.md`,
    '',
    '## Inputs',
    '',
    `- The target (a style reference that never ships): ${P}/${p.target.file} (${p.target.size?.join('x') ?? '?'}).`,
    `- The game, ${p.renderer?.label ?? 'renderer unknown'}: the framing capture ${P}/${p.capture.file ?? '(missing)'}${p.capture.size ? ` (${p.capture.size.join('x')})` : ''}, the target's framing. Every capture of this round (one line each: script, shot):`,
    ...p.captures.flatMap((c) => c.shots.map((s) => `  - ${P}/${s.file} (${c.script}, shot ${s.shot})`)),
    ...(p.captures.some((c) => !c.ok) ? p.captures.filter((c) => !c.ok).map((c) => `  - ${c.script}: NOT captured (${c.error}): say so where a lens needs it`) : []),
    `- Crop pairs of the named regions, target | game at the capture's scale (never scale a rect by hand): ${P}/pairs/ (t-<region>.png target, c-<region>.png game) and the sheet ${P}/pairs/sheet.png.`,
    `- Numbers per region (luma p10/p50/p90/p99, colour, detail, closeness 0-100, higher is closer): ${P}/numbers.json. Cues for the crops, never a score:`,
    ...p.regions.map((r) => `  - ${r.name}: closeness ${r.closeness ?? '-'}${r.hero ? ' (hero element)' : ''}${r.note ? ` — ${clip(r.note, 100)}` : ''}`),
    ...(p.accents ? [`- Accents, the capture against the target (numbers.json compare.accents): ${p.accents}. A palette or colour target is scored on them too, not on palette distance alone: a reserved accent gone from the capture is a palette gap however close the rest reads.`] : []),
    `- Close-ups (judge characters, holds and hero elements here, not at play size): ${P}/closeups/`,
    ...closeupLines(p.closeups, { dir: `${P}/closeups` }).map((l) => `  - ${l}`),
    ...(g.group === 'play' || g.group === FILL_GROUP ? ['- Audio (lens 15): read the audio code and files and `pixelriver audio levels <dir>`; say plainly what you judged without hearing.'] : []),
    '',
    '## Tools',
    '',
    `- \`pixelriver zoom <capture.png> --rect x,y,w,h --scale <n> --out <png>\` beside \`pixelriver zoom <target.png> --match <capture.png> --rect x,y,w,h --out <png>\` (one rect, in the capture's pixels).`,
    `- \`pixelriver scene regions ${p.scene} --capture <png> --out ${P}/work-${g.group}/regions\` measures the named regions on any capture; \`pixelriver sheet <out.png> <png…>\`, \`pixelriver compare <capture> <target> --out <png>\`.`,
    '- LOOK at every crop and sheet you cite (read the PNG). Judge crops, never thumbnails. Never run anything that reads stdin.',
    '',
    '## Scoring',
    '',
    '0-10 per lens, halves allowed. 10: a lead of that discipline would sign it off beside the target; 7: right with visible gaps; 4: present but wrong in a deciding way; 0: missing.',
    'For each lens list its gaps, most important first, each with the part (the region name when it is one), what the target does (measured), what the game does (measured), the technique that closes it, the method in this codebase (file and function), and a priority 1-9 (impact on the whole frame x reach). Only gaps still open now.',
  ];
  if (targets.length) {
    out.push('', fill ? '## Game Targets (only the groups your prompt names)' : '## Game Targets to score', '', fill
      ? `Score only the targets of the groups your prompt names (their reviewer stopped early or scored none), each as below; when it names none, score no target and write \`"targets": []\`: the other reviewers' scores stand. From ${P}/targets.json, 0.0-10.0 with one typed evidence entry or more (\`capture:<project-relative path>\`, \`compare:\`, \`image:\`) and, below 10, a gap line:`
      : `Score each of these (from ${P}/targets.json) 0.0-10.0 with one typed evidence entry or more (\`capture:<project-relative path>\`, \`compare:\`, \`image:\`) and, below 10, a gap line:`);
    for (const t of targets) out.push(`- ${t.id} [${fill ? `${reviewerOf(t)}; ` : ''}${t.category}, importance ${t.importance}]: ${clip(t.statement, 300)}${t.hero ? ` HERO (${t.region}): at most ${t.hero.caps.absent} while any of ${t.hero.techniques.join(', ')} is absent, at most ${t.hero.caps.partial} while one is partial` : ''}`);
  }
  if (heroesHere && p.heroes.length) {
    out.push('', fill ? '## Hero elements (only when your prompt names them)' : '## Hero elements', '', `${fill ? 'When your prompt says the hero elements still need a score (else write `"heroes": []`): ' : ''}Judge each technique of each hero in its close-up strip (${P}/closeups/hero-<region>-strip.png, frames ${p.closeups?.heroes?.[0]?.frames?.join(', ') ?? '1, 15, 30'}): present, partial or absent. A technique you cannot see is absent. A hero scores at most ${HERO_CAPS.absent} while a technique is absent and at most ${HERO_CAPS.partial} while one is partial: \`pixelriver scene record\` refuses more. The strip's last tile marks in pink what changes between its frames: rain, particles, ribbons and characters change as much as the hero, so judge whether the hero itself moves (a fog card behind falling rain still changes), never by the share; a strip where nothing changes is a still card.`);
    for (const h of p.heroes) out.push(`- ${h.region}: ${h.techniques.join(', ')}${typeof h.motionShare === 'number' ? ` (strip: ${h.still ? 'nothing in it changes' : `${Math.round(h.motionShare * 1000) / 10}% of it changes`})` : h.missing ? ` (no close-up: ${clip(h.missing, 160)}; judge it in the framing capture and say so)` : ''}`);
  }
  out.push('', '## Output', '', `Write your result with the Write tool to ${P}/lens-${g.group}.json (\`pixelriver scene record\` merges it; the shape it reads):`, '', ...LENS_SHAPE(g.group, heroesHere && p.heroes.length), '');
  out.push(`Notes AS YOU GO in ${P}/notes-${g.group}.md (measurements, crops, first impressions): the lead reads them if you are cut off.`, `Time box: ${p.minutes} minutes. At ${Math.max(1, p.minutes - 5)} minutes stop measuring and write the file with what you have.`);
  return `${out.join('\n')}\n`;
}

/** brief.md: what the round is and how it runs. */
function indexBrief(p: Packet) {
  const P = p.abs;
  return [
    `# ${p.scene} round ${p.round}: scene review packet`,
    '',
    `Commit ${p.commit ? p.commit.slice(0, 10) : 'unknown'}${p.dirty ? ' (with uncommitted changes)' : ''}; ${p.renderer?.label ?? 'renderer unknown'}; lenses ${p.lenses.join(', ')} in ${countOf(p.groups.length, 'group')}.`,
    '',
    '## Run it',
    '',
    FRESH_JUDGE.instructions,
    'Keep since.md and previous.md for host comparison after submission.',
    '',
    `- Claude Code: the Workflow tool with scriptPath ${P}/workflow.js (${countOf(p.groups.length, 'reviewer')}, then a Fill reviewer only for unscored lenses; at most ${CAPS.maxAgents} agents).`,
    `- No workflows (Codex, Copilot): give each brief to one fresh reviewer: ${p.groups.map((g) => `${P}/brief-${g.group}.md`).join(', ')}. Each writes ${P}/lens-<group>.json.`,
    `- Then: ${p.recordCommand}`,
    '',
    '## Briefs',
    '',
    ...p.groups.map((g) => `- ${g.group} (${g.lenses.join(', ')}): ${P}/brief-${g.group}.md`),
    '',
  ].join('\n');
}

/** Copy the installed scene-review.md and the lens pages in scope into the packet; returns lens id -> file name. */
function copyLenses(dir: string, lenses: string[]) {
  const refs = path.join(PLUGIN_ROOT, 'skills', 'pixelriver-target-art', 'references');
  const out = path.join(dir, 'lenses');
  mkdirSync(out, { recursive: true });
  copyFileSync(path.join(refs, 'scene-review.md'), path.join(out, 'scene-review.md'));
  const files: Record<string, string> = {};
  const names = readdirSync(path.join(refs, 'lenses'));
  for (const id of lenses) {
    const f = names.find((n) => n.startsWith(`${id}-`) && n.endsWith('.md'));
    if (!f) continue;
    copyFileSync(path.join(refs, 'lenses', f), path.join(out, f));
    files[id] = f;
  }
  return files;
}

const MANAGED = ['captures', 'target', 'pairs', 'closeups', 'lenses', 'runs'];
/** The MANAGED folders the capture run fills (in a folder beside the round's, moved in once a script captured). */
const CAPTURED = ['captures', 'target', 'closeups'];

/**
 * Whether the game's own code changed since its commit: a tracked file outside pixelriver/ and .pixelriver/ modified, staged or
 * deleted (untracked files and PixelRiver's own state do not count). Two rounds at one commit with this false scored the
 * same build (scene-record.mts sameBuild/stopVerdict leave that step out of the stop rule). null when git cannot say.
 * @param git a gitRunner
 */
export function gameCodeDirty(git: ((args: string[]) => { status: number; stdout: string }) | null): boolean | null {
  if (!git) return null;
  const r = git(['status', '--porcelain', '--untracked-files=no', '--', '.', ':(exclude)pixelriver', ':(exclude).pixelriver']);
  return r.status === 0 ? r.stdout.trim().length > 0 : null;
}

/**
 * Make the packet. Once its scene and options are checked it takes its turn at the game's browser (browser-run.mts
 * takeBrowserTurn: `say` gets the wait's lines, `browserWait` is its test seams): it waits while the scenario gate or
 * another browser run of the game runs (up to 15 min, then refused: browser-busy), then records itself from the build
 * until its browser closes and the build's server stops, on error too.
 */
export async function scenePacket(opts: {
    cwd: string; scene: string; round?: number | null; lenses?: string | null; since?: string | null; gpu?: boolean;
    url?: string | null; replace?: boolean; minutes?: number | null; env?: Record<string, string | undefined>; now?: Date;
    resolvePlaywright?: Function; probe?: any; closeupStates?: number; say?: (line: string) => void; browserWait?: BrowserWaitSeams;
  }) {
  const { cwd, env = process.env, now = new Date() } = opts;
  const root = findProjectRoot(cwd);
  const id = opts.scene;
  const data = loadScenes(root);
  const scene = requireScene(data, id);
  const target = sceneTarget(root, scene);
  if (!target) throw fail(`the ${id} lead (${scene.fromState}) is not in ${targetArtDir(root)}/`, 'scene-lead', 'lock it again (pixelriver targets lock), or point the scene at another lead (pixelriver scene set --from-state)');
  const framing = scene.capture?.script ?? null;
  if (!framing || !scene.capture?.shot) throw fail(`${id} has no framing script and shot: the packet runs it to capture the lead's framing`, 'scene-capture', `pixelriver scene set ${id} --script <file.json> --shot <name> (and --captures a.json,b.json for the rest of the capture set)`);
  const scripts = [...new Set([framing, ...(scene.captureSet ?? [])])];
  // each script's stem names its captures and close-up state: two scripts of one file name in two folders get two
  const stems = new Set();
  const parsed = scripts.map((rel) => {
    if (!existsSync(path.join(root, rel))) throw fail(`${rel} (in ${id}'s capture set) does not exist`, 'scene-script', `pixelriver scene set ${id} --captures <the scripts that exist> (or none)`);
    let stem = stemOf(rel);
    for (let k = 2; stems.has(stem); k++) stem = `${stemOf(rel)}-${k}`;
    stems.add(stem);
    return { rel, stem, script: loadScript(root, rel) };
  });
  // a capture script that stages its cast (a scoped pass's framing) on a kit copy older than stage(): refused up front
  const kitRefusal = stageKitRefusal(root,parsed.filter((s) => stagesCast(s.script)).map((s) => s.rel));
  if (kitRefusal) throw kitRefusal;
  const rounds = [...scene.rounds].sort((a, b) => a.n - b.n);
  const n = opts.round ?? (rounds.length ? rounds.at(-1)!.n + 1 : 1);
  if (!Number.isSafeInteger(n) || n < 1 || n > 999) throw fail('--round must be a whole number from 1 to 999', 'scene-round');
  if (rounds.some((r) => r.n === n)) throw fail(`${id} r${n} is already recorded`, 'scene-round-exists', `make the next round's packet: pixelriver scene packet ${id} (r${rounds.at(-1)!.n + 1})`);
  const prev = rounds.filter((r) => r.n < n).at(-1) ?? null;
  const lenses = parseLenses(opts.lenses);
  const groups = groupsFor(lenses);
  const dir = path.join(root, SCENE_DIR, id, `r${n}`);
  const leftover = existsSync(dir) ? readdirSync(dir).filter((f) => /^lens-.*\.json$/.test(f)) : [];
  if (leftover.length && !opts.replace) throw fail(`${toPosix(path.relative(root, dir))} already holds reviewers' files (${leftover.join(', ')}): record them first (pixelriver scene record ${id} ${toPosix(path.relative(root, dir))}), or --replace discards them`, 'scene-packet-exists');
  const started = Date.now();
  const notes: string[] = [];
  const warnings: string[] = [];
  const git = gitRunner(root, env);
  const state = gitState(git);
  const codeDirty = state ? gameCodeDirty(git) : null;
  const leadFile = `target/${path.posix.basename(target.rel)}`;

  // the browser and the frozen build first, and the captures into a folder beside the round's: a run that cannot
  // capture, or in which no script captures, leaves the round's last packet as it was
  const work = `${dir}.capturing`;
  const gameDir = root;
  const pw = (opts.resolvePlaywright ?? resolvePlaywright)(gameDir, { game: true });
  if (!pw) throw new CliError(PLAYWRIGHT_INSTALL_HINT, 1);
  const releaseRun = await takeBrowserTurn(root, { command: `pixelriver scene packet ${id}` }, { say: opts.say, inside: env[GATE_RUN_ENV] ?? null, ...opts.browserWait });
  let served;
  try {
    if (opts.url) served = { url: opts.url, kind: 'url', stop: async () => {}, notes: [`captured from ${opts.url} as given (a frozen build is yours to serve)`] };
    else if (isViteProject(gameDir) && existsSync(path.join(gameDir, 'node_modules'))) {
      const p = await servePreviewBuild({ root: gameDir, env });
      served = { url: p.url, kind: 'preview-build', stop: p.stop, notes: p.notes.slice(1) };
    } else {
      const t = await prepareTarget({ target: gameDir, cwd, build: true, env });
      served = { url: t.url, kind: t.buildRecipe === 'static' ? 'static' : 'production-build', stop: t.stop, notes: t.notes };
    }
  } catch (err) {
    releaseRun();
    throw err;
  }
  notes.push(...served.notes);
  const gpu = Boolean(opts.gpu ?? wantsCard(env));
  let browser = null;
  let renderer = null;
  const captures: CaptureRecord[] = [];
  const pictures: KeyPicture[] = [];
  let closeups = null;
  try {
    rmSync(work, { recursive: true, force: true });
    for (const m of CAPTURED) mkdirSync(path.join(work, m), { recursive: true });
    copyFileSync(target.abs, path.join(work, leadFile));
    // a missing or half-written build says why and how to fix it (launchWebgl), never Playwright's own install advice
    const drawn = await launchForPictures(pw, { dir: gameDir, env, gpu });
    browser = drawn.browser;
    renderer = rendererInfo(drawn.renderer);
    const readyMs = startLimit(root, drawn.renderer.software === false);
    if (drawn.note) (opts.gpu ? warnings : notes).push(drawn.note);
    for (const s of parsed) {
      const rec: CaptureRecord = { script: s.rel, stem: s.stem, ok: false, attempts: 0, retries: [], finalScene: null, shots: [], error: null };
      const ends = captureEnds(s.script, scene, id);
      for (let k = 0; k < CAPTURE_TRIES; k++) {
        rec.attempts = k + 1;
        const runDir = path.join(work, 'runs', `${s.stem}-${k + 1}`);
        mkdirSync(runDir, { recursive: true });
        const r = await runScript(browser, served.url, s.script, { outDir: runDir, seed: s.script.seed ?? 1, viewport: DEFAULT_VIEWPORT, audio: false, staticBuild: servesFiles({ kind: served.kind }) || served.kind === 'url', loaderWaitMs: LOADER_WAIT_MS, readyMs });
        const why = wrongScene(r, ends);
        rec.finalScene = finalScene(r);
        if (why) {
          rec.retries.push(why);
          rec.error = why;
          continue;
        }
        rec.ok = true;
        rec.error = null;
        for (const shot of r.screenshots) {
          const name = path.basename(shot, '.png');
          const file = `captures/${s.stem}-${name}.png`;
          copyFileSync(shot, path.join(work, file));
          rec.shots.push({ shot: name, file });
          const loader = r.steps.find((st) => st.file === shot)?.loader;
          pictures.push({ name: `${s.stem} ${name}`, size: DEFAULT_VIEWPORT.id, group: s.rel === framing && name === scene.capture?.shot ? 'the framing' : s.rel, fault: pictureFault(shot, typeof loader === 'string' ? loader : null) });
        }
        break;
      }
      if (!rec.ok) warnings.push(`${s.rel}: not captured after ${rec.attempts} tries (${rec.retries.join('; ')})`);
      else if (rec.retries.length) notes.push(`${s.rel}: retried ${rec.retries.length}x (${rec.retries.join('; ')})`);
      captures.push(rec);
    }
    // a script whose pictures all show no game (blank, or its loader still up) gives a reviewer nothing to judge: the
    // round is refused with the reason, its last packet kept, the pictures left beside it to look at
    const key = judgeKeyPictures(pictures);
    if (key.refused.length) {
      const refusedDir = path.join(path.dirname(dir), 'refused');
      rmSync(refusedDir, { recursive: true, force: true });
      cpSync(path.join(work, 'captures'), refusedDir, { recursive: true });
      throw noGameRefusal(`pixelriver scene packet ${id}`, key.refused, { where: toPosix(path.relative(root, refusedDir)), renderer: renderer?.label ?? 'renderer unknown', leaveOut: `a script that is meant to end on an empty screen: leave it out of the capture set (pixelriver scene set ${id} --captures)` });
    }
    warnings.push(...key.warned);
    // the close-up set: characters at each capture script's end state, holds, every hero's strip
    let lead = null;
    try {
      lead = decodePng(readFileSync(target.abs));
    } catch {
      lead = null;
    }
    const framingStates = parsed.flatMap((s) => injectNames(s.script));
    const states = parsed.filter((s) => captures.find((c) => c.script === s.rel)?.ok).slice(0, opts.closeupStates ?? PACKET_CLOSEUP_STATES).map((s) => ({ name: s.stem, steps: s.script.steps }));
    closeups = await captureCloseups({ browser, url: served.url, outDir: path.join(work, 'closeups'), states, heroes: heroJobs(scene, { framingStates, lead: lead ? { width: lead.width, height: lead.height } : null, sceneId: id, setups: scriptSetups(parsed.map((s) => s.script)) }), viewport: DEFAULT_VIEWPORT, probe: opts.probe ?? (await loadProbe()), maxActors: MAX_ACTORS, readyMs });
    const nothing = captureRefusal(id, captures);
    if (nothing) throw nothing;
    // the round's folder, cleared of the last packet's files, takes the lead, the captures and the close-ups
    mkdirSync(dir, { recursive: true });
    for (const m of MANAGED) rmSync(path.join(dir, m), { recursive: true, force: true });
    for (const f of readdirSync(dir)) if (/^(lens-.*\.json|notes-.*\.md|brief.*\.md|review\.json|packet\.json|workflow\.js|numbers\.json|targets\.json|since\.md|previous\.md)$/.test(f)) rmSync(path.join(dir, f), { force: true });
    for (const m of CAPTURED) cpSync(path.join(work, m), path.join(dir, m), { recursive: true });
    for (const m of MANAGED) if (m !== 'runs') mkdirSync(path.join(dir, m), { recursive: true });
  } finally {
    if (browser) await browser.close().catch(() => {});
    await served.stop().catch(() => {});
    releaseRun();
    rmSync(work, { recursive: true, force: true });
  }

  // the framing capture, its region pairs and numbers
  const main = captures.find((c) => c.script === framing);
  const shotWanted = scene.capture.shot;
  const frameShot = main?.shots.find((s) => s.shot === shotWanted) ?? null;
  if (!frameShot) warnings.push(`the framing shot ${shotWanted} of ${framing} was not captured: no crop pairs or numbers; reviewers judge the other captures`);
  let regions = null;
  let compare = null;
  if (frameShot) {
    const cap = path.join(dir, frameShot.file);
    regions = measureScene(root, id, scene, cap, { out: path.join(dir, 'pairs'), drawnOn: renderer?.label ?? 'an unknown renderer' });
    try {
      // art/direction.md's reserved signals: the numbers hold their shares and the strong-colour share
      const c = compareFiles(cap, target.abs, { root, accents: directionAccents(root)?.signals ?? [] });
      mkdirSync(path.join(dir, 'pairs'), { recursive: true });
      writeFileSync(path.join(dir, 'pairs', 'compare.png'), encodePng(withNote(decodePng(c.png), `capture drawn on ${renderer?.label ?? 'an unknown renderer'}`)));
      compare = { axes: c.axes, paletteDistance: c.paletteDistance, regions: c.regions, accents: accentChecks(c), sheet: 'pairs/compare.png' };
    } catch (err) {
      // compareFiles, directionAccents and accentChecks (compare.mts, pixel-tools.mts) throw Errors, the writes Node's
      notes.push(`compare: ${clip((err as Error).message, 160)}`);
    }
  }
  warnings.push(...viewportWarnings(parsed, regions?.fit ?? null));
  const numbers = { scene: id, round: n, capture: frameShot?.file ?? null, target: leadFile, regions: regions?.regions ?? [], frame: regions?.frame ?? null, fit: regions?.fit ?? null, compare };
  writeFileSync(path.join(dir, 'numbers.json'), `${JSON.stringify(numbers, null, 2)}\n`);

  // the lens pages, since.md, previous.md, targets.json
  const lensFiles = copyLenses(dir, lenses);
  writeFileSync(path.join(dir, 'since.md'), sinceText({ id, n, prev, git, root, since: opts.since ?? null }));
  writeFileSync(path.join(dir, 'previous.md'), previousText(root, id, prev));
  // who scores each target: its group's reviewer when in scope (a hero's target: the hero group's); the rest are said
  const heroGroup = groups.some((g) => g.group === 'moves') ? 'moves' : groups[0]?.group;
  const { targets, unreviewed } = assignReviewers(sceneTargets(root, id, scene, target.rel), groups.map((g) => g.group), heroGroup ?? null);
  if (unreviewed.length) warnings.push(`${unreviewed.length} of the scene's ${countOf(targets.length, 'Game Target')} ${unreviewed.length === 1 ? 'has' : 'have'} no reviewer in lenses ${lenses.join(', ')} (${unreviewed.slice(0, 6).join(', ')}${unreviewed.length > 6 ? ', …' : ''}): they stay unscored this round; a full round (no --lenses) scores them`);
  writeFileSync(path.join(dir, 'targets.json'), `${JSON.stringify(targets, null, 2)}\n`);

  // the briefs and the workflow, every path inline
  let minutes = opts.minutes ?? null;
  if (!minutes) {
    try {
      minutes = budgetReport(readProject(root), { now }).caps.agentMinutes ?? null;
    } catch {
      minutes = null;
    }
  }
  minutes = Math.max(CAPS.minMinutes, Math.min(CAPS.maxMinutes, minutes || DEFAULT_MINUTES));
  const abs = slashed(dir);
  const rootAbs = slashed(root);
  const relDir = toPosix(path.relative(root, dir));
  const recordCommand = `pixelriver scene record ${id} "${abs}" --cwd "${rootAbs}"`;
  const heroes = heroRegions(scene).map((r) => {
    const got = closeups?.heroes.find((h) => h.region === r.name);
    const miss = closeups?.missing.find((m) => m.region === r.name);
    // heroRegions keeps only the regions whose hero is a record with techniques (scene-store.mts:571)
    return { region: r.name, techniques: [...r.hero!.techniques], state: r.hero!.closeup ?? null, ...(got ? { strip: `closeups/${got.strip}`, motionShare: got.motionShare, still: got.still } : {}), ...(miss ? { missing: miss.reason } : {}) };
  });
  const p = {
    judging: FRESH_JUDGE,
    scene: id,
    round: n,
    at: now.toISOString(),
    root: rootAbs,
    abs,
    dir: relDir,
    commit: state?.commit ?? null,
    dirty: state?.dirty ?? null,
    codeDirty,
    build: served.kind,
    renderer,
    target: { file: leadFile, lead: target.rel, size: sizeOf(target.abs) },
    capture: { script: framing, shot: shotWanted, file: frameShot?.file ?? null, size: frameShot ? sizeOf(path.join(dir, frameShot.file)) : null },
    captures,
    regions: (regions?.regions ?? []).map((r) => ({ name: r.name, closeness: r.empty ? null : r.closeness, note: r.note ?? null, hero: heroes.some((h) => h.region === r.name) })),
    accents: compare ? accentBrief(compare.accents) : null,
    lenses,
    groups: groups.map((g) => ({ ...g, brief: `brief-${g.group}.md`, out: `lens-${g.group}.json`, notes: `notes-${g.group}.md`, work: `work-${g.group}` })),
    heroGroup: heroGroup ?? null,
    heroes,
    targets,
    closeups,
    lensFiles,
    minutes,
    recordCommand,
    warnings,
    notes,
    durationMs: 0,
  };
  for (const g of p.groups) writeFileSync(path.join(dir, g.brief), groupBrief(p, g, { heroesHere: g.group === heroGroup }));
  writeFileSync(path.join(dir, `brief-${FILL_GROUP}.md`), groupBrief(p, { group: FILL_GROUP, lenses }, { heroesHere: true }));
  writeFileSync(path.join(dir, 'brief.md'), indexBrief(p));
  const at = (f: string) => `${abs}/${f}`;
  const wf = perRoundScript({
    scene: id,
    round: n,
    root: rootAbs,
    packet: abs,
    minutes,
    recordCommand,
    // each group's target count and whether it judges the heroes: a Fill reviewer scores only what a reviewer that stopped left
    groups: p.groups.map((g) => ({ group: g.group, lenses: g.lenses, brief: at(g.brief), out: at(g.out), notes: at(g.notes), work: at(g.work), targets: targets.filter((t) => t.reviewer === g.group).length, heroes: g.group === heroGroup && heroes.length > 0 })),
    fill: { group: FILL_GROUP, brief: at(`brief-${FILL_GROUP}.md`), out: at(`lens-${FILL_GROUP}.json`), notes: at(`notes-${FILL_GROUP}.md`), work: at(`work-${FILL_GROUP}`) },
  });
  writeFileSync(path.join(dir, 'workflow.js'), wf);
  p.durationMs = Date.now() - started;
  writeFileSync(path.join(dir, 'packet.json'), `${JSON.stringify(p, null, 2)}\n`);
  return p;
}

/**
 * The refusal when no script of the capture set captured (every run failed or ended on the wrong scene: a build without
 * the playtest kit, a page that never loads): a packet with no capture has nothing to review, so the
 * round's last packet stays as it was. Null when one captured.
 */
export function captureRefusal(id: string, captures: CaptureRecord[]) {
  if (captures.some((c) => c.ok)) return null;
  const why = captures.map((c) => `${c.script}: ${clip(c.error ?? 'not run', 160)}`).join('; ');
  return fail(`no script of ${id}'s capture set captured (${why || 'none ran'}): the packet would have nothing to review`, 'scene-capture-failed', `check that the served build runs the playtest kit (pixelriver playtest script ${captures[0]?.script ?? '<file.json>'} shows each step; a Vite game needs npm install, or serve a playtest-mode build and pass --url), then pixelriver scene packet ${id} again`);
}

/**
 * The packet's warnings about its one capture size (DEFAULT_VIEWPORT): a script that names other sizes is still
 * captured at that size alone, and a lead whose aspect differs from the capture's is fit by its short side, its long
 * side centred, so the crop pairs and numbers compare another framing.
 * @param fit the framing capture's fit (measureScene)
 */
export function viewportWarnings(parsed: Array<{ rel: string; script: { sizes?: string[] } }>, fit: { aspectDiff: number; clipped?: boolean } | null) {
  const size = `${DEFAULT_VIEWPORT.width}x${DEFAULT_VIEWPORT.height}`;
  const out = [];
  for (const s of parsed) {
    const sizes = Array.isArray(s.script?.sizes) ? s.script.sizes : [];
    if (sizes.some((x) => x !== DEFAULT_VIEWPORT.id)) out.push(`${s.rel} names the sizes ${sizes.join(', ')}: a packet captures every script at ${size} (${DEFAULT_VIEWPORT.id}) only`);
  }
  if (fit && fit.aspectDiff > ASPECT_TOLERANCE) out.push(`the lead's aspect and the ${size} capture's differ by ${Math.round(fit.aspectDiff * 100)}%: the long side is centred${fit.clipped ? ' and part of the lead falls outside the capture' : ''}, so the crop pairs and numbers compare another framing`);
  return out;
}

/** The packet's report lines; a packet whose framing shot was not captured leads with that. */
export function packetText(p: Packet) {
  const shots = p.captures.reduce((s, c) => s + c.shots.length, 0);
  const noFraming = !p.capture?.file;
  const lines = [
    ...(noFraming ? [`error: the framing shot ${p.capture?.shot ?? '?'} of ${p.capture?.script ?? '?'} was not captured, so this round would have no capture, crop pairs or numbers: fix the framing script (pixelriver playtest script ${p.capture?.script ?? '<file.json>'} shows each step) and make the packet again`] : []),
    `Scene packet ${p.dir}/ (round ${p.round}; ${p.renderer?.label ?? 'renderer unknown'}; ${p.build} build): ${countOf(shots, 'capture')} from ${countOf(p.captures.length, 'script')}, ${countOf(p.regions.length, 'crop pair')}, ${countOf(p.groups.length, 'reviewer group')} (${p.lenses.length === 15 ? '01-15' : p.lenses.join(', ')}), ${countOf(p.targets.filter((t) => t.reviewer !== null).length, 'Game Target')} to score.`,
  ];
  for (const c of p.captures.filter((x) => x.retries.length && x.ok)) lines.push(`  ${c.script}: retried ${c.retries.length}x (${c.retries[0]})`);
  lines.push(...closeupLines(p.closeups).map((l) => `  close-ups: ${l}`));
  for (const w of p.warnings) lines.push(`warning: ${w}`);
  lines.push(FRESH_JUDGE.instructions);
  lines.push(`${noFraming ? 'Only to review the other captures without the framing: run' : 'Run:'} the Workflow tool with scriptPath ${p.abs}/workflow.js; no workflows: give ${p.groups.map((g) => g.brief).join(', ')} to fresh reviewers, each writes its lens-<group>.json.`);
  lines.push(`Cost: ${countOf(p.groups.length, 'reviewer')} of up to ${p.minutes} min each, about 0.2M tokens per reviewer.`);
  lines.push(`Then: ${p.recordCommand}`);
  return lines.join('\n');
}

