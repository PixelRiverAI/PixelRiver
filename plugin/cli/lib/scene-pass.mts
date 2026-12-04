// Scoped expert passes (owner idea 2; pixelriver-target-art references/scene-pass.md): the interview's experts called for one
// level, area, feature, asset family, character, boss, screen or effect at any point in the build, not only at the
// start. A scene IS the subject: its record in pixelriver/targets/scenes.json (scene-store.mts) gains its kind, title,
// milestone, plan task, the time it was opened, its scoped interview answers, its asset plan and its close; its Game
// Targets carry `subject` (the scene id, the field scene reviews link a target to its scene with) and `region`
// (a region name of that scene, or "frame") in game-targets.json. Every stage is derived from facts, never a stored
// stage flag: opened → interview noted → lead → targets with regions → asset plan → framing → reviewed → scored → met →
// closed, and `pixelriver scene show` prints the one next command.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { budgetOf } from './budget.mts';
import { headingSections } from './brief-blocks.mts';
import { isoDateTime, localDay, localStamp } from './dates.mts';
import { normalizeText } from './frontmatter.mts';
import { ID_RE, checkTargets, countsInScore, readTargets, setTarget } from './game-targets.mts';
import type { Target, TargetsData } from './game-targets.mts';
import { DEFAULT_KIT_DIR } from './kit.mts';
import { kitStage } from './kit-copy.mts';
import { CliError, count as countOf } from './output.mts';
import { toPosix } from './paths.mts';
import { errorMessage, isRecord } from './guards.mts';
import { claimOf, clip } from './progress.mts';
import { controlOf, readProject } from './project.mts';
import { grantedProject } from './machine-record.mts';
import { LENSES, stopVerdict } from './scene-record.mts';
import { MAX_SCENE_ID, RESERVED_IDS, ensureScene, heroRegions, isSceneId, kebabName, lastRoundN, loadScenes, lockedLeads, passFloor, readScenes, sceneTarget, updateScenes } from './scene-store.mts';
import type { Scene, ScenesData, measureScene } from './scene-store.mts';
import { closeStoppedCommand, stopDecision, stoppedText } from './scene-stopped.mts';
import { routeTarget } from './scene-targets.mts';
import { BRIEF_FILE, appendLog, checklistItems, fenceBlanked, wikiRootFor } from './wiki.mts';
import { LOCK_DIR, withLock } from './wiki-learn.mts';
import { styled, textStyle } from './eol.mts';
import { addPlanTask, appendBriefBlock, cardsForRedaction, fencedWords, readBrief, redactRequest, requestStamp } from './wiki-request.mts';

/** The kinds a pass is opened with (scene-store.mts SCENE_KINDS also keeps "scene", the kind of scenes made before). */
export const PASS_KINDS = Object.freeze(['level', 'area', 'feature', 'family', 'character', 'boss', 'screen', 'effect']);
/** Kinds judged as a look against a locked lead: the lead is a stage of their pass (a feature or an effect may have none). */
const NEEDS_LEAD: ReadonlySet<unknown> = new Set(['scene', 'level', 'area', 'family', 'character', 'boss', 'screen']);
/** Kinds whose pass covers a place lead (`pixelriver status`'s owed look passes). */
const PLACE_KINDS: ReadonlySet<unknown> = new Set(['scene', 'level', 'area', 'boss']);
const ALL_LENSES = Object.freeze(LENSES.map((l) => l.id));
/** The scene-review lenses each kind's reviewers score (scene-review.md's table). */
export const LENS_SETS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  scene: ALL_LENSES,
  level: ALL_LENSES,
  area: ALL_LENSES,
  character: Object.freeze(['01', '03', '09', '10', '11', '12', '14']),
  boss: Object.freeze(['01', '03', '09', '10', '11', '12', '14']),
  family: Object.freeze(['01', '05', '06', '12']),
  screen: Object.freeze(['01', '13', '14', '15']),
  effect: Object.freeze(['03', '10', '11', '14', '15']),
  feature: Object.freeze(['03', '10', '11', '14', '15']),
});
/** The critic dimensions a scoped critic round scores for the kinds that play (critic-round's "scope"). */
export const CRITIC_SCOPE: Readonly<Record<string, readonly string[]>> = Object.freeze({
  feature: Object.freeze(['coreLoop', 'controlsFeel', 'challengePacing', 'effectsJuice', 'audio']),
  boss: Object.freeze(['challengePacing', 'controlsFeel', 'effectsJuice', 'graphicsArt', 'audio']),
  screen: Object.freeze(['uiUx', 'graphicsArt', 'mobileReadiness', 'completeness']),
  effect: Object.freeze(['effectsJuice', 'graphicsArt', 'audio', 'stabilityPerf']),
});
/** A target's region that is the whole frame (the regions table's whole-frame row). */
export const FRAME_REGION = 'frame';
/**
 * A place lead: a locked lead that is no title, menu, HUD or other screen, no result or transition moment, and not the
 * game-wide gameplay lead the interview locks (core-gameplay, gameplay, overview), which the game-wide targets judge
 * (owed a look pass when no scene covers it).
 */
const NOT_A_PLACE_RE = /(?:^|-)(?:title|menu|main-menu|pause|settings|options|hud|ui|screen|loading|splash|credits|logo|icon|cover|game-?over|victory|win|lose|defeat|end|ending|results?|summary|scores?|clear|cleared|complete|completed|success|fail|failed|failure|intro|outro|cutscene|shop|inventory|map|core|gameplay|overview)(?:-|$)/;
/** An orientation or device variant of another lead (portrait-gameplay, title-landscape, phone-portrait). */
const VARIANT_RE = /(?:^|-)(?:portrait|landscape|phone|mobile|tablet|desktop)(?:-|$)/;
const MAX_TITLE = 60;
const MAX_ANSWER = 4000;
const MAX_ASSETS = 60;
const MAX_NEED = 200;
const MAX_WHY = 400;
const SOURCE_RE = /^(?:(reuse|method):(\S.{0,198})|(bakeoff))$/;
const fail = (message: string, code: string, fix?: string) => new CliError(message, 1, { error: { code, ...(fix ? { fix } : {}) } });
/** "a feature", "an area". */
export const article = (w: unknown) => `${/^[aeiou]/i.test(String(w)) ? 'an' : 'a'} ${w}`;
const titleCase = (slug: string) => String(slug).split('-').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');
/**
 * A command argument as a printed command shows it: bare when plain, else in double quotes; one holding $ or a
 * backtick (which bash and PowerShell expand inside double quotes) in single quotes unless it also holds one.
 */
const q = (s: unknown) => {
  const t = String(s);
  if (!/[\s"'$`]/.test(t)) return t;
  if (/[$`]/.test(t) && !t.includes("'")) return `'${t}'`;
  return `"${t.replace(/["$`\\]/g, '\\$&')}"`;
};

/** A scene opened with `pixelriver scene open` (scenes made before by scene set, regions or record were not). */
export const isOpened = (s: Record<string, unknown> | null | undefined) => isRecord(s?.opened);
const answersOf = (s: Record<string, unknown> | null | undefined) => (Array.isArray(s?.answers) ? s.answers.filter((a) => isRecord(a) && Number.isSafeInteger(a.q)) : []);
const assetsOf = (s: Record<string, unknown> | null | undefined) => (Array.isArray(s?.assets) ? s.assets.filter((a) => isRecord(a) && typeof a.need === 'string') : []);

/** The lens ids of a kind as groups: "frame 01-04, world 05-08" or "frame 01, 03; moves 09-12; play 14". */
export function lensText(kind: string) {
  const ids = LENS_SETS[kind] ?? ALL_LENSES;
  const groups: Array<{ group: string; ids: string[] }> = [];
  for (const l of LENSES) {
    if (!ids.includes(l.id)) continue;
    const g = groups.at(-1);
    if (g?.group === l.group) g.ids.push(l.id);
    else groups.push({ group: l.group, ids: [l.id] });
  }
  const run = (xs: string[]) => {
    const n = xs.map(Number);
    return n.every((v, i) => !i || v === n[i - 1] + 1) && xs.length > 2 ? `${xs[0]}-${xs.at(-1)}` : xs.join(', ');
  };
  return groups.map((g) => `${g.group} ${run(g.ids)}`).join('; ');
}

/** Lens ids as `pixelriver scene packet --lenses` takes them: "01,03,09-12,14" (three or more in a row as a range). */
export function lensSpec(ids: string[]) {
  const out = [];
  for (let i = 0; i < ids.length; ) {
    let j = i;
    while (j + 1 < ids.length && Number(ids[j + 1]) === Number(ids[j]) + 1) j += 1;
    if (j - i >= 2) out.push(`${ids[i]}-${ids[j]}`);
    else out.push(...ids.slice(i, j + 1));
    i = j + 1;
  }
  return out.join(',');
}

/**
 * The lenses a pass's scene packet runs (`pixelriver scene packet --lenses`; scene-packet.mts scores a target only when its
 * reviewer's group is in scope): the kind's set (LENS_SETS), widened so its own targets all get scored: a scene with
 * hero elements gets the moves reviewer who judges the hero close-ups (11 VFX, 12 technical art) when the set has no
 * moves lens, and a target routed to another group out of scope (scene-targets.mts routeTarget) gets that group's
 * first lens. Null when that is all 15 (a full round: no --lenses).
 * @param targets the pass's own targets (passTargets)
 */
export function packetLenses(kind: string, scene: Pick<Scene, 'regions'>, targets: Array<Parameters<typeof routeTarget>[0]> = []): string | null {
  const ids = new Set(LENS_SETS[kind] ?? ALL_LENSES);
  const groupOf = (id: string) => LENSES.find((l) => l.id === id)?.group;
  const inScope = (g: string) => [...ids].some((id) => groupOf(id) === g);
  const heroes = new Set(heroRegions(scene).map((r) => r.name));
  if (heroes.size && !inScope('moves')) ['11', '12'].forEach((id) => ids.add(id));
  for (const t of targets) {
    const g = routeTarget(t, { heroes, heroGroup: 'moves' });
    // routeTarget gives a group of LENSES: frame, world, moves or play (scene-targets.mts:13-30 GROUP_CATEGORIES and ROUTE_WORDS)
    if (!inScope(g)) ids.add(LENSES.find((l) => l.group === g)!.id);
  }
  const list = ALL_LENSES.filter((id) => ids.has(id));
  return list.length === ALL_LENSES.length ? null : lensSpec(list);
}

// --------------------------------------------------------------------------------------------- facts

/** Width and height from a PNG's header, or null. */
function pngSize(file: string) {
  try {
    const b = readFileSync(file).subarray(0, 24);
    if (b.length < 24 || b.readUInt32BE(12) !== 0x49484452) return null;
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  } catch {
    return null;
  }
}

/** The regex that finds a scene named in text: its title and its id as words ("Harbor Dusk", "harbor dusk", "forest camp"). */
export function nameRe(id: unknown, title: unknown) {
  const names = [...new Set([String(title ?? ''), String(id ?? '').replace(/-/g, ' ')].map((s) => s.trim().toLowerCase()).filter((s) => s.length >= 3))];
  if (!names.length) return null;
  const alt = names.map((n) => n.replace(/s$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s-]+')).join('|');
  return new RegExp(`\\b(?:${alt})s?\\b`, 'i');
}

/** Every content line of every wiki page (frontmatter, log.md, index pages and the generated targets/ pages left out). */
function wikiLines(wikiRoot: string) {
  const out: Line[] = [];
  const walk = (dir: string, rel: string, depth: number) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (depth < 4 && !(rel === '' && e.name === 'targets')) walk(path.join(dir, e.name), r, depth + 1);
        continue;
      }
      if (!e.name.endsWith('.md') || e.name === 'index.md' || r === 'log.md') continue;
      let text;
      try {
        text = normalizeText(readFileSync(path.join(dir, e.name), 'utf8'));
      } catch {
        continue;
      }
      const lines = text.split('\n');
      let start = 0;
      if (lines[0] === '---') {
        const end = lines.indexOf('---', 1);
        if (end > 0) start = end + 1;
      }
      const blanked = fenceBlanked(lines.join('\n'));
      for (let i = start; i < lines.length; i++) {
        const t = lines[i].trim();
        if (!t || /^\|?\s*:?-{3,}/.test(t) || /^!\[/.test(t) || /TODO\(pixelriver\)/.test(t) || blanked[i] !== lines[i]) continue;
        out.push({ file: r, line: i + 1, text: t.replace(/^[-*+]\s+/, '').replace(/^#+\s+/, '') });
      }
    }
  };
  walk(wikiRoot, '', 0);
  return out;
}

/** The lead's caption in art/direction.md: the first text line after the image of targets/<state>.<ext>. */
function captionOf(wikiRoot: string, state: string) {
  let lines;
  try {
    lines = normalizeText(readFileSync(path.join(wikiRoot, 'art', 'direction.md'), 'utf8')).split('\n');
  } catch {
    return null;
  }
  const re = new RegExp(`!\\[[^\\]]*\\]\\((?:\\.?/?)(?:art/)?targets/${state.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(?:png|jpe?g|webp)\\)`, 'i');
  const at = lines.findIndex((l) => re.test(l));
  if (at < 0) return null;
  for (let i = at + 1; i < Math.min(lines.length, at + 4); i++) {
    const t = lines[i].trim();
    if (!t) continue;
    if (/^!\[|^#/.test(t)) return null;
    return { text: t, ref: `art/direction.md:${i + 1}` };
  }
  return null;
}

/** The clauses of a target's statement that name the scene (a list sentence split at ; and then at commas). */
function namingClause(statement: unknown, re: RegExp | null) {
  const s = String(statement ?? '');
  if (!re) return clip(s, 140);
  const clauses = s.split(/;\s+|\.\s+/).filter((c) => re.test(c));
  if (!clauses.length) return clip(s, 140);
  const parts = clauses.flatMap((c) => (c.length > 150 ? c.split(/,\s+/).filter((x) => re.test(x)) : [c]));
  return clip((parts.length ? parts : clauses).join('; '), 160);
}

/**
 * What the wiki and the project already say about a scene: its lead and caption, the lines that name it, the Game
 * Targets that cite it, the aim, the stop rules and the project's control, budget, orientation and aspects.
 */
export function sceneFacts(root: string, id: string, scene: Scene) {
  let project = null;
  try {
    // a hands-off control level only where the user gave that yes (machine-record.mts)
    project = grantedProject(root, readProject(root));
  } catch {
    project = null;
  }
  const wikiRoot = wikiRootFor(root, project);
  const lead = sceneTarget(root, scene);
  const re = nameRe(id, scene.title);
  const lines = existsSync(wikiRoot) ? wikiLines(wikiRoot) : [];
  // the pass's own plan task (scene open wrote it) says nothing about the part
  const own = `scene ${id})`;
  const mentions = re ? lines.filter((l) => re.test(l.text) && !l.text.includes(own)) : [];
  const read = readTargets(root);
  const data = read.ok ? read.data : null;
  const leadFile = lead ? path.posix.basename(lead.rel).toLowerCase() : `${scene.fromState}.png`;
  const citing = (data?.targets ?? []).filter((t) => t.state === 'accepted' && t.subject !== id && ((re && re.test(`${t.statement} ${t.source?.ref ?? ''}`)) || String(t.source?.image ?? '').toLowerCase().endsWith(`/${leadFile}`)));
  const scenes = readScenes(root);
  // the filter kept the scenes with a stop rule
  const otherRules = Object.entries(scenes.ok ? scenes.data?.scenes ?? {} : {}).filter(([sid, s]) => sid !== id && s.stop?.gain).map(([sid, s]) => ({ id: sid, gain: s.stop!.gain, why: s.stop!.why }));
  const brief = normalizeText(readBrief(root) ?? '').split('\n');
  const briefStops = brief.map((t, i) => ({ file: BRIEF_FILE, line: i + 1, text: t.trim() })).filter((l) => /\b(?:two|2)\s+(?:more\s+)?(?:scored\s+)?rounds?\b.*\bunder\s+\+?\d*\.\d|\bmove on only if\b/i.test(l.text));
  let scenarios: Array<{ name: string; proves: string }> = [];
  try {
    scenarios = readdirSync(path.join(root, 'pixelriver', 'scenarios')).filter((f) => f.endsWith('.json')).map((f) => {
      try {
        const j = JSON.parse(readFileSync(path.join(root, 'pixelriver', 'scenarios', f), 'utf8'));
        return { name: f.replace(/\.json$/, ''), proves: typeof j.proves === 'string' ? j.proves : '' };
      } catch {
        return { name: f.replace(/\.json$/, ''), proves: '' };
      }
    }).filter((s) => re && re.test(`${s.name.replace(/-/g, ' ')} ${s.proves}`));
  } catch {
    scenarios = [];
  }
  return {
    project,
    wikiRoot,
    control: controlOf(project),
    budget: budgetOf(project),
    lead: lead ? { ...lead, size: pngSize(lead.abs) } : null,
    caption: captionOf(wikiRoot, scene.fromState),
    re,
    lines,
    mentions,
    targets: data,
    citing,
    aim: data?.aim ?? null,
    otherRules,
    briefStops,
    scenarios,
  };
}

// --------------------------------------------------------------------------------------- the interview

type Line = { file: string; line: number; text: string };
type Facts = ReturnType<typeof sceneFacts>;
type Prefill = { text: string; from: string[]; weak: boolean };
type Question = { key: string; ask: string; hint: string; parts: Array<(f: Facts, s: Scene) => Prefill | null> };
type AssetOpts = { add?: unknown; source?: unknown; why?: unknown; forList?: unknown[] | null; aspect?: string | boolean | null; remove?: unknown; now?: Date; env?: Record<string, string | undefined> };
const PREFER = (...dirs: string[]) => (l: Line) => {
  const i = dirs.findIndex((d) => l.file.startsWith(d));
  return i < 0 ? dirs.length : i;
};
/** The lines naming the scene that also match `re`, the preferred folders first, at most `n`. */
function picked(f: Facts, re: RegExp | null, n: number, prefer = PREFER('world/', 'design/', 'art/', 'tech/', 'ui/')) {
  const hits = f.mentions.filter((l) => !re || re.test(l.text)).map((l, i) => ({ l, i, p: prefer(l) })).sort((a, b) => a.p - b.p || a.i - b.i);
  return hits.slice(0, n).map((x) => x.l);
}
const cite = (l: Line) => `"${clip(l.text, 150)}" (${l.file}:${l.line})`;
const part = (text: string, from: string[] = [], weak = false) => (text ? { text, from, weak } : null);

const P = {
  lead: (f: Facts) => (f.lead ? part(`the lead ${f.lead.rel}${f.lead.size ? ` (${f.lead.size.width}x${f.lead.size.height})` : ''}`, [f.lead.rel]) : null),
  caption: (f: Facts) => (f.caption ? part(`it settles "${clip(f.caption.text.replace(/^[^:]{1,40}:\s*settles\s+/i, ''), 160)}"`, [f.caption.ref]) : null),
  capture: (f: Facts, s: Scene) => (s.capture?.script ? part(`framed by ${s.capture.script} shot ${s.capture.shot ?? '?'}`, [s.capture.script]) : null),
  regions: (f: Facts, s: Scene) => (s.regions?.length ? part(`named regions ${s.regions.map((r) => r.name).join(', ')}`, ['pixelriver/targets/scenes.json']) : null),
  mentions: (re: RegExp | null, n: number, prefer?: (l: Line) => number) => (f: Facts) => {
    const ls = picked(f, re, n, prefer);
    return ls.length ? part(ls.map(cite).join('; '), ls.map((l) => `${l.file}:${l.line}`)) : null;
  },
  anywhere: (dir: string, re: RegExp, n: number) => (f: Facts) => {
    const ls = f.lines.filter((l) => l.file.startsWith(dir) && re.test(l.text)).slice(0, n);
    return ls.length ? part(ls.map(cite).join('; '), ls.map((l) => `${l.file}:${l.line}`)) : null;
  },
  targets: (cats: readonly unknown[] | null, n: number, { ids = false } = {}) => (f: Facts) => {
    const ts = f.citing.filter((t) => !cats || cats.includes(t.category)).slice(0, n);
    if (!ts.length) return null;
    const more = !cats && f.citing.length > n ? ` and ${f.citing.length - n} more` : '';
    return part(ids ? `Game Targets that cite it: ${ts.map((t) => t.id).join(', ')}${more}` : ts.map((t) => `${t.id}: ${namingClause(t.statement, f.re)}`).join('; '), ts.map((t) => t.id));
  },
  aim: (f: Facts) => (f.aim ? part(`the game's aim: every accepted target of importance ≥ ${f.aim.importance} at ${Number(f.aim.min).toFixed(1)}+ ("${clip(f.aim.why, 90)}")`, ['pixelriver/targets/game-targets.json']) : null),
  stop: (f: Facts, s: Scene) => {
    if (s.stop?.gain) return part(`this scene's rule: two rounds in a row each under +${s.stop.gain} ("${clip(s.stop.why, 120)}")`, ['pixelriver/targets/scenes.json']);
    if (f.otherRules.length) {
      const r = f.otherRules[0];
      return part(`the rule the user gave for ${r.id}: two rounds in a row each under +${r.gain} ("${clip(r.why, 120)}")`, ['pixelriver/targets/scenes.json']);
    }
    if (f.briefStops.length) return part(f.briefStops.slice(0, 1).map(cite).join('; '), f.briefStops.slice(0, 1).map((l) => `${l.file}:${l.line}`));
    return part('the default only: two full rounds in a row each gaining under +0.5 (the user may give their own)', [], true);
  },
  budget: (f: Facts) => (f.budget ? part(`a ${f.budget.hours} h budget (project.json): budget mode, adopt the lead, importance 2-3 targets only, one review round`, ['pixelriver/project.json']) : part('no time budget (project.json)', ['pixelriver/project.json'])),
  inputs: () => part('keyboard (+mouse), gamepad and touch: every web game takes all three', ['pixelriver-build']),
  orientation: (f: Facts) => (f.project?.orientation ? part(`orientation ${f.project.orientation}: desktop and the ${f.project.orientation} phone sizes (pixelriver playtest --sizes auto)`, ['pixelriver/project.json']) : null),
  scenarios: (f: Facts) => (f.scenarios.length ? part(`committed scenarios naming it: ${f.scenarios.map((s) => s.name).join(', ')}`, f.scenarios.map((s) => `pixelriver/scenarios/${s.name}.json`)) : null),
  // a scene's kind: scene open and scene set write one of the kinds (scene-pass.mts:542, scene-store.mts:359); validateScenes does not check it
  critic: (f: Facts, s: Scene) => (CRITIC_SCOPE[s.kind as string] ? part(`a scoped critic round on ${CRITIC_SCOPE[s.kind as string].join(', ')}`, ['critic-round']) : null),
  aspects: (keys: string[]) => (f: Facts) => {
    const a = f.project?.aspects ?? {};
    const hit = Object.entries(a).filter(([k]) => keys.some((x) => k.startsWith(x)));
    return hit.length ? part(hit.map(([k, v]) => `${k}: ${v.source ?? v.mode ?? '?'}${v.mode === 'bakeoff' ? ' (a bake-off)' : ''}`).join('; '), ['pixelriver/project.json aspects']) : null;
  },
};

const LIGHT_RE = /\b(?:light|lamp|lit|palette|warm|cool|amber|colou?r|grade|tone|shadow|glow|tungsten)\w*/i;
const ROUTE_RE = /(?:>|\broute\b|\blayout\b|\bx\s?-?\d|\bcamera\b|\broom\b|\bsection\b|\bfirst\b|\bthen\b)/i;
const STAYS_RE = /\b(?:enem|trooper|guard|shield|layout|route|stairs?|ladders?|door|bulkhead|checkpoint|spawn|keep|stay|never|ruled)\w*/i;
const BUDGET_RE = /\bbudgets?\b/i;
const area: Question[] = [
  { key: 'shot', ask: 'Which shot does the lead set?', hint: 'where in the level the scored framing sits (a setup and its camera) and what of the lead\'s composition stays', parts: [P.lead, P.caption, P.capture, P.mentions(ROUTE_RE, 2, PREFER('world/levels', 'world/', 'design/'))] },
  { key: 'scope', ask: 'What is in scope?', hint: 'the parts this pass builds and scores, and what only gets the kit and a check capture', parts: [P.caption, P.regions, P.targets(null, 8, { ids: true })] },
  { key: 'light', ask: 'Palette and light?', hint: 'the dominant light and its sources, shadow depth, the accents, the grade', parts: [P.targets(['palette', 'lighting', 'mood', 'sky'], 3), P.mentions(LIGHT_RE, 1, PREFER('art/', 'world/'))] },
  { key: 'stays', ask: 'What stays?', hint: 'layout, gameplay and positions that must not change, and anything ruled out', parts: [P.mentions(STAYS_RE, 3, PREFER('world/levels', 'world/', 'design/', 'decisions/'))] },
  { key: 'aim', ask: 'The aim?', hint: 'the score that ends the pass: every scene target at N+, the lens mean', parts: [P.aim] },
  { key: 'stop', ask: 'When does it stop?', hint: 'the stop rule in the user\'s words (two rounds each under a gain), else the default', parts: [P.stop] },
  { key: 'budgets', ask: 'Budgets?', hint: 'time, lights, draw calls and frame time; the hitch probe each wave', parts: [P.budget, P.anywhere('tech/', BUDGET_RE, 1)] },
];
const done: Question[] = [
  { key: 'aim', ask: 'The aim?', hint: 'the score that ends it: its targets at N+', parts: [P.aim] },
  { key: 'stop', ask: 'When does it stop?', hint: 'the stop rule in the user\'s words, else the default', parts: [P.stop] },
];
/** The scoped interview by kind: 3-7 questions, each with the facts that prefill it. */
export const QUESTIONS: Readonly<Record<string, readonly Question[]>> = Object.freeze({
  area,
  level: area,
  scene: area,
  feature: [
    { key: 'verb', ask: 'What does the player do?', hint: 'the verb, its input on keys (+mouse), pad and touch, and what it changes in play', parts: [P.mentions(/\b(?:press|hold|tap|button|key|input|throw|fire|aim|jump|use|swing)\w*/i, 2, PREFER('design/controls', 'design/', 'world/')), P.inputs] },
    { key: 'feedback', ask: 'How does it read?', hint: 'what the player sees and hears when it happens: telegraph, effect, result', parts: [P.targets(['vfx', 'ui', 'audio', 'animation', 'mechanics'], 3), P.mentions(/\b(?:see|hear|sound|flash|arc|telegraph|shake|particle|preview|glow|bright)\w*/i, 1)] },
    { key: 'where', ask: 'Where does it appear?', hint: 'the level or area, its first use, and how the player learns it', parts: [P.mentions(/(?:level|section|area|first|teach|tutorial|introduc|>)/i, 2, PREFER('world/levels', 'design/progression', 'design/'))] },
    { key: 'stays', ask: 'What stays?', hint: 'rules, numbers and controls it must not break (feel contract rows, other mechanics)', parts: [P.mentions(/\b(?:rule|never|always|must|keep|limit|max|cooldown|damage|count|radius)\w*/i, 2, PREFER('design/feel', 'design/', 'world/'))] },
    { key: 'check', ask: 'How is it checked?', hint: 'the committed scenario that proves it, and the critic dimensions this pass scores', parts: [P.scenarios, P.critic] },
    ...done,
  ],
  screen: [
    { key: 'purpose', ask: 'What does the screen show, and when?', hint: 'its job, the game state it belongs to, what the player decides there', parts: [P.lead, P.caption, P.mentions(null, 2, PREFER('ui/', 'design/'))] },
    { key: 'reference', ask: 'What does it match?', hint: 'the lead, or the screens and HUD it must sit with', parts: [P.targets(['ui'], 3)] },
    { key: 'inputs', ask: 'How is it driven?', hint: 'keys, pad (the focus order) and touch targets', parts: [P.inputs, P.mentions(/\b(?:focus|button|tap|pad|key|select)\w*/i, 1, PREFER('ui/', 'design/controls'))] },
    { key: 'sizes', ask: 'At which sizes?', hint: 'desktop and the phone sizes of the orientation, safe areas', parts: [P.orientation] },
    ...done,
  ],
  effect: [
    { key: 'trigger', ask: 'What triggers it, and what does it tell the player?', hint: 'the event and its meaning', parts: [P.mentions(null, 2), P.targets(['vfx'], 2)] },
    { key: 'reference', ask: 'What does it look like?', hint: 'the lead\'s crop or a reference image', parts: [P.lead, P.caption, P.targets(['vfx', 'lighting'], 2)] },
    { key: 'timing', ask: 'How long, and how does it move?', hint: 'duration, frames, easing, what it leaves behind', parts: [P.mentions(/\b(?:ms|seconds?|frames?|duration|fade|loop)\b/i, 2)] },
    { key: 'budgets', ask: 'Budgets?', hint: 'particles, draw calls and frame cost at its peak', parts: [P.budget, P.anywhere('tech/', BUDGET_RE, 1)] },
    ...done.slice(1),
  ],
  character: [
    { key: 'reference', ask: 'What is the reference?', hint: 'the lead or reference images, and what they settle', parts: [P.lead, P.caption, P.targets(['characters', 'creatures'], 2)] },
    { key: 'look', ask: 'Silhouette and palette?', hint: 'what reads at play size: shape, colours, the one detail', parts: [P.mentions(/\b(?:silhouette|jacket|armou?r|colou?r|vest|helmet|visor|outfit|coat)\w*/i, 2, PREFER('world/characters', 'world/enemies', 'art/'))] },
    { key: 'moves', ask: 'Which moves are in scope?', hint: 'idle, locomotion, attacks, hits, deaths; the holds', parts: [P.targets(['animation'], 2), P.mentions(/\b(?:walk|run|idle|attack|throw|aim|crouch|death|anim)\w*/i, 2)] },
    { key: 'seen', ask: 'Where is it seen?', hint: 'the close-up framing that scores it and the shots it appears in', parts: [P.capture, P.mentions(/(?:level|section|close|camera|shot)/i, 1, PREFER('world/levels', 'world/'))] },
    { key: 'method', ask: 'How is it made?', hint: 'the pipeline that made its kind before (reuse), or a bake-off only when 2-3 credible methods differ', parts: [P.aspects(['character', 'creature', 'enem'])] },
    ...done.slice(1),
  ],
  boss: [
    { key: 'shot', ask: 'Which shot does the lead set?', hint: 'the arena framing that scores the fight', parts: [P.lead, P.caption, P.capture] },
    { key: 'fight', ask: 'How does the fight go?', hint: 'phases, telegraphs, the weak point, what kills the player', parts: [P.mentions(/\b(?:phase|telegraph|attack|weak|hp|health|jets?|charge)\w*/i, 3, PREFER('world/enemies', 'world/levels', 'design/'))] },
    { key: 'look', ask: 'Its look?', hint: 'silhouette, palette, the boss bar and alarms', parts: [P.targets(['characters', 'vfx', 'ui'], 3)] },
    { key: 'stays', ask: 'What stays?', hint: 'arena layout and rules that must not change', parts: [P.mentions(STAYS_RE, 2, PREFER('world/levels', 'world/'))] },
    ...done,
    { key: 'budgets', ask: 'Budgets?', hint: 'lights, effects and frame time at the busiest moment', parts: [P.budget, P.anywhere('tech/', BUDGET_RE, 1)] },
  ],
  family: [
    { key: 'members', ask: 'What is in the family?', hint: 'each member and its role in play', parts: [P.mentions(null, 2), P.targets(['props', 'environments', 'architecture', 'vegetation', 'terrain'], 3)] },
    { key: 'look', ask: 'What does it match?', hint: 'the lead or references, the materials', parts: [P.lead, P.caption, P.targets(['materials', 'art-style'], 2)] },
    { key: 'method', ask: 'How is it made?', hint: 'reuse a source that made its kind before, or a bake-off only when 2-3 credible methods differ (matching-the-look.md)', parts: [P.aspects(['prop', 'environment', 'kit'])] },
    { key: 'budgets', ask: 'Scale and budgets?', hint: 'game scale, triangles, texture memory', parts: [P.budget, P.anywhere('tech/', BUDGET_RE, 1)] },
    { key: 'seen', ask: 'Where is it seen?', hint: 'the rooms and shots that show it', parts: [P.mentions(/(?:level|section|room|area)/i, 2, PREFER('world/levels', 'world/'))] },
    ...done.slice(1),
  ],
});

/** The questions of a scene's kind. */
export const questionsOf = (kind: string) => QUESTIONS[kind] ?? QUESTIONS.area;

/**
 * The scoped interview of a scene: each question with its prefill (from the facts), its answer if noted, and what to do
 * with it under the project's control: `ask` the user, or `assume` it (record your answer as an assumption).
 * close: ask every question; normal: ask the ones the facts do not answer (no prefill, or the default only); hands-off:
 * ask none.
 */
export function scopeOf(root: string, id: string, scene: Scene, facts: Facts | null = null) {
  const f = facts ?? sceneFacts(root, id, scene);
  const answers = answersOf(scene);
  // a scene's kind: scene open and scene set write one of the kinds (scene-pass.mts:542, scene-store.mts:359); validateScenes does not check it
  const qs = questionsOf(scene.kind as string).map((x, i) => {
    const parts = x.parts.map((fn) => fn(f, scene)).filter(Boolean) as Prefill[]; // each part gives part()'s object or null, and the filter drops the nulls
    const prefill = parts.length ? { text: parts.map((p) => p.text).join('; '), from: [...new Set(parts.flatMap((p) => p.from))], weak: parts.every((p) => p.weak) } : null;
    const answer = [...answers].reverse().find((a) => a.q === i + 1) ?? null;
    const strong = prefill && !prefill.weak;
    const action = answer ? 'noted' : f.control === 'close' ? 'ask' : f.control === 'hands-off' ? 'assume' : strong ? 'assume' : 'ask';
    return { n: i + 1, key: x.key, ask: x.ask, hint: x.hint, prefill, answer, action };
  });
  return { control: f.control, questions: qs, facts: f };
}

/** The question a --q names: its number (1-based) or its key ("shot"). */
export function questionIndex(kind: string, raw: unknown) {
  const qs = questionsOf(kind);
  const s = String(raw ?? '').trim().toLowerCase();
  const n = /^q?(\d{1,2})$/.exec(s);
  if (n && Number(n[1]) >= 1 && Number(n[1]) <= qs.length) return Number(n[1]);
  const k = qs.findIndex((x) => x.key === s);
  if (k >= 0) return k + 1;
  throw fail(`--q takes a question of the ${kind} interview: 1-${qs.length} or its key (${qs.map((x, i) => `${i + 1} ${x.key}`).join(', ')})`, 'scene-question');
}

/** A pass's open or reopen as openScene writes it on the scene (opened, reopened): when, by whom, the last round before it. */
export type PassMark = { at: string; by: string; after?: number };
/** A pass's close as closeScene writes it on the scene (closed): when, how it was met, the call's words and who made it. */
export type PassClose = { at: string; how: string; why?: string | null; by?: string | null };
/** The call a pass closed on before it was met, as closeScene writes it on the scene (decision). */
export type PassDecision = { at: string; by: string | null; why: string | null; choice: 'stop' };

// ------------------------------------------------------------------------------------------------ open

/** A pass's plan task: its claim names the title, the kind and the "(<kind> scene <id>)" marker a later open finds. */
const passTask = (name: string, kind: string, id: string) => `${name} scoped expert pass (${kind} scene ${id}) — accept: pixelriver scene close ${id} succeeds (its aim or stop rule met, or the user's call recorded)`;
const esc = (s: unknown) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const markerRe = (id: string) => new RegExp(`\\((?:${[...PASS_KINDS, 'scene'].join('|')}) scene ${esc(id)}\\)`);
/**
 * The `pixelriver wiki tick plan.md` selector of a pass's plan task: its "(<kind> scene <id>)" marker, which no other
 * task's claim contains (the closing parenthesis ends the id), never a clipped claim (a selector matches as a whole).
 * Null for a scene with no plan task of its own.
 */
export function tickSelector(scene: Record<string, unknown> | null | undefined, id: string) {
  if (typeof scene?.task !== 'string' || !scene.task) return null;
  return markerRe(id).exec(scene.task)?.[0] ?? scene.task;
}

/**
 * Rewrite the pass's own plan task in place (a new --title or --kind): the line whose claim is `oldClaim`, else the one
 * carrying the "(<kind> scene <id>)" marker. Its checkbox, its accept text and any evidence after it stay. Null when
 * plan.md has no such line (then the open adds one).
 */
function rewritePlanTask(wikiRoot: string, id: string, oldClaim: string, task: string) {
  const file = path.join(wikiRoot, 'plan.md');
  if (!existsSync(file)) return null;
  const raw = readFileSync(file, 'utf8');
  const text = normalizeText(raw);
  const items = checklistItems({ text }, null);
  const marker = markerRe(id);
  const hit = items.find((it) => claimOf(it.text) === oldClaim) ?? items.find((it) => marker.test(it.text));
  if (!hit) return null;
  const lines = text.split('\n');
  const line = lines[hit.line - 1];
  const at = line.indexOf(hit.text);
  if (at < 0) return null;
  const was = claimOf(hit.text);
  const next = `${claimOf(task)}${hit.text.slice(was.length)}`;
  lines[hit.line - 1] = `${line.slice(0, at)}${next}${line.slice(at + hit.text.length)}`;
  writeFileSync(file, styled(lines.join('\n'), textStyle(raw)));
  return { milestone: hit.milestone === null ? '-' : `M${hit.milestone}`, line: hit.line, text: lines[hit.line - 1].trim(), added: false, created: false, rewritten: true };
}

/**
 * Every Game Target linked to the plan task `from` is linked to `to` instead: how many moved, and the targets that did
 * not take the change (they keep the old link), each with why.
 */
function relinkTargets(root: string, from: string | null, to: string): { moved: number; failed: Array<{ id: string; why: string }> } {
  const read = readTargets(root);
  const out: { moved: number; failed: Array<{ id: string; why: string }> } = { moved: 0, failed: [] };
  if (!read.ok || !read.data) return out;
  for (const t of read.data.targets) {
    if (!Array.isArray(t.tasks) || !(t.tasks as readonly unknown[]).includes(from)) continue;
    try {
      setTarget(root, t.id, { tasks: [...new Set(t.tasks.map((x) => (x === from ? to : x)))] });
      out.moved += 1;
    } catch (err) {
      out.failed.push({ id: t.id, why: clip(String(errorMessage(err) ?? err).split('\n')[0], 120) });
    }
  }
  return out;
}

/**
 * `pixelriver scene open`: the scene record (kind, title, milestone, lead state, opened), one plan task under the milestone
 * (wiki-request.mts addPlanTask, so a second open finds it), and the targets that already cite its lead. A scene with
 * no locked lead yet starts on its own id as the lead state (a feature or an effect may never need one).
 */
export function openScene(root: string, id: string, { kind, title = null, milestone = null, fromState = null, by = 'agent', now = new Date(), env = process.env }: { kind: string; title?: string | boolean | null; milestone?: string | boolean | null; fromState?: string | null; by?: string; now?: Date; env?: Record<string, string | undefined> }) {
  if (!PASS_KINDS.includes(kind)) throw fail(`--kind must be one of ${PASS_KINDS.join(', ')}`, 'scene-kind');
  if (!isSceneId(id)) throw fail(`"${String(id ?? '').slice(0, 60)}" is not a scene id: a slug of at most ${MAX_SCENE_ID} characters (e.g. harbor-dusk, forest-camp)`, 'scene-id', kebabName(id ?? '') ? `pixelriver scene open ${kebabName(id)} --kind ${kind}` : undefined);
  if (RESERVED_IDS.has(id)) throw fail(`"${id}" is reserved for a wiki page: pick another scene id`, 'scene-id');
  const raw = String(title ?? '').replace(/\s+/g, ' ').trim();
  if (raw.length > MAX_TITLE) throw fail(`--title is longer than ${MAX_TITLE} characters`, 'scene-title');
  // the title goes into scenes.json, plan.md and brief.md, all committed
  const titled = redact(root, raw, env);
  const given = titled.text;
  let ms = null;
  if (milestone !== null && milestone !== undefined) {
    const m = /^m?(\d{1,3})$/i.exec(String(milestone).trim());
    if (!m) throw fail('--milestone must look like M3', 'scene-milestone');
    ms = `M${Number(m[1])}`;
  }
  // the store changes under its lock, the plan task written inside it (its milestone and claim go on the scene)
  const { scene, existed, firstOpen, reopened, notes, name, wikiRoot, plan } = updateScenes(root, (data) => {
    const existed = Boolean(data.scenes[id]);
    let scene;
    if (fromState || lockedLeads(root).has(fromState ?? id) || existed) scene = ensureScene(root, data, id, { fromState }).scene;
    else {
      scene = { kind, milestone: null, fromState: id, targetSha: null, capture: null, stop: null, regions: [], rounds: [] };
      data.scenes[id] = scene;
    }
    const reopened = Boolean(scene.closed);
    const firstOpen = !isOpened(scene);
    const notes = titled.count ? [`${countOf(titled.count, 'value')} in --title that looked like a key replaced with [redacted…]`] : [];
    // an open again without --title keeps the title (the plan task's text, which a second open finds, holds it)
    const name = given || (typeof scene.title === 'string' && scene.title) || titleCase(id);
    const prevKind = scene.kind;
    // another kind asks other questions: an answer moves to the new kind's question with its key, else it goes
    if (!firstOpen && prevKind && prevKind !== kind) {
      const keys = questionsOf(kind).map((x) => x.key);
      const kept = [];
      const dropped = [];
      for (const a of answersOf(scene)) {
        // a scene's kind: scene open and scene set write one of the kinds (scene-pass.mts:542, scene-store.mts:359); validateScenes does not check it
        const key = a.key ?? questionsOf(prevKind as string)[a.q - 1]?.key;
        const at = keys.indexOf(key);
        if (at < 0) dropped.push(`Q${a.q} ${key ?? '?'}`);
        else kept.push({ ...a, q: at + 1, key });
      }
      scene.answers = kept.sort((x, y) => x.q - y.q);
      notes.push(`kind ${prevKind} -> ${kind}: ${countOf(kept.length, 'answer')} kept by their key${dropped.length ? `; dropped ${dropped.join(', ')} (no such question for ${article(kind)}; brief.md keeps the words)` : ''}`);
    }
    scene.kind = kind;
    scene.title = name;
    let project = null;
    try {
      project = readProject(root);
    } catch {
      project = null;
    }
    const wikiRoot = wikiRootFor(root, project);
    const task = passTask(name, kind, id);
    let plan = null;
    const oldTask = typeof scene.task === 'string' ? scene.task : null;
    try {
      // a new --title or --kind rewrites the pass's own task in place (found by its "(<kind> scene <id>)" marker), so
      // one pass keeps one task and the targets linked to it follow. plan.md is written under the lock `pixelriver wiki
      // tick` holds, so a tick running meanwhile never loses this task or its box
      const planLock = path.join(root, LOCK_DIR, 'wiki-tick.lock');
      if (!firstOpen && oldTask && oldTask !== claimOf(task)) plan = withLock(planLock, () => rewritePlanTask(wikiRoot, id, oldTask, task), { what: 'the plan page' });
      if (plan) {
        const moved = relinkTargets(root, oldTask, claimOf(task));
        notes.push(`its plan task now reads "${claimOf(task)}"${moved.moved ? `; ${countOf(moved.moved, 'target')} linked to it follow` : ''}`);
        for (const f of moved.failed) notes.push(`${f.id} still links the old task (${f.why}): pixelriver targets set ${f.id} --task "${claimOf(task)}"`);
      } else plan = withLock(planLock, () => addPlanTask(wikiRoot, { task, time: null, milestone: ms ?? (scene.milestone as string | null | undefined) ?? null, title: name }), { what: 'the plan page' }); // a scene's milestone: scene open and scene set write M<n> or null (scene-pass.mts:613, scene-store.mts:367); validateScenes does not check it
    } catch (err) {
      // withLock, rewritePlanTask, relinkTargets or addPlanTask threw (an Error: the lock, plan.md's read or write)
      notes.push(`no plan task written (${String((err as Error).message).split('\n')[0]}): add "- [ ] ${task}" under its milestone by hand`);
    }
    scene.milestone = plan && plan.milestone !== '-' ? plan.milestone : ms ?? scene.milestone ?? null;
    scene.task = claimOf(task);
    // the rounds recorded before this pass (a scene set or recorded before its first open, or the closed pass a reopen
    // starts over from) are marked: its stop rule, its recorded stop and its plateau count only the rounds after them
    const after = lastRoundN(scene);
    if (firstOpen) {
      scene.opened = { at: isoDateTime(now), by, ...(after ? { after } : {}) };
      if (after) notes.push(`it has rounds from before this pass (up to r${after}): its stop rule starts over and counts only the rounds after r${after}`);
    }
    if (reopened) {
      // reopened: the scene has a close, which closeScene writes (scene-pass.mts:1225); validateScenes does not check it
      notes.push(`reopened: it was closed ${localDay((scene.closed as PassClose).at)} (${clip((scene.closed as PassClose).why ?? (scene.closed as PassClose).how ?? '', 80)}); that call no longer counts${after ? `, and its stop rule starts over (only the rounds after r${after} count)` : ''}`);
      scene.closed = null;
      // the call that closed it closed that pass: a reopened pass is met again only by its aim, its stop rule or a new call
      delete scene.decision;
      scene.reopened = { at: isoDateTime(now), by, ...(after ? { after } : {}) };
    }
    scene.answers = answersOf(scene);
    scene.assets = assetsOf(scene);
    return { scene, existed, firstOpen, reopened, notes, name, wikiRoot, plan };
  });
  if (firstOpen && existsSync(wikiRoot)) {
    try {
      appendLog(wikiRoot, `Scene ${id} opened: ${kind} "${name}"${scene.milestone ? ` (${scene.milestone})` : ''}, its scoped expert pass`, { kind: 'Update', date: now });
    } catch {
      // no log.md: the store and the plan task are the record
    }
  }
  if (reopened && planTaskTicked(wikiRoot, id)) notes.push('its plan task in plan.md is still ticked from its close: untick it by hand ("- [ ]") while the pass is open');
  const facts = sceneFacts(root, id, scene);
  return { id, scene, created: !existed, firstOpen, reopened, plan, facts, notes };
}

/** Whether the pass's plan task (its "(<kind> scene <id>)" marker) is ticked in plan.md. */
function planTaskTicked(wikiRoot: string, id: string) {
  let text;
  try {
    text = normalizeText(readFileSync(path.join(wikiRoot, 'plan.md'), 'utf8'));
  } catch {
    return false;
  }
  const marker = markerRe(id);
  return checklistItems({ text }, null).some((it) => it.ticked && marker.test(it.text));
}

// ------------------------------------------------------------------------------------------------ note

/**
 * Record an interview answer (`pixelriver scene note`): on the scene, and in brief.md's "Scene: <Title>" block (made on the
 * first answer through appendBriefBlock, then extended in place under the brief lock). An agent's answer is marked
 * an assumption. Re-noting a question keeps the newest answer on the scene; brief.md keeps both.
 */
export function noteScene(root: string, id: string, { q: raw, answer, by = 'agent', now = new Date(), env = process.env }: { q: unknown; answer: unknown; by?: string | boolean; now?: Date; env?: Record<string, string | undefined> }): { n: number; key: string; by: string; brief: { heading: string; created: boolean }; redacted: number } {
  if (!(['user', 'agent'] as readonly unknown[]).includes(by)) throw fail('--by takes user (their words, word for word) or agent (your assumption)', 'scene-note-by');
  const words = String(answer ?? '').replace(/\r\n?/g, '\n').trim();
  if (!words) throw fail('give the answer: pixelriver scene note <scene> --q <n> "<answer>"', 'scene-note');
  if (words.length > MAX_ANSWER) throw fail(`the answer is longer than ${MAX_ANSWER} characters: keep the record short, the detail goes on the wiki`, 'scene-note');
  // brief.md and scenes.json are committed: anything that looks like a key is replaced first, as every brief writer does
  const safe = redact(root, words, env);
  const text = safe.text;
  const { scene, n, question } = updateScenes(root, (data) => {
    const s = data.scenes[id];
    if (!s) throw fail(`no scene "${String(id).slice(0, 60)}"`, 'scene-unknown', `open it first: pixelriver scene open ${isSceneId(id) ? id : '<scene>'} --kind <kind>`);
    // a scene's kind: scene open and scene set write one of the kinds (scene-pass.mts:542, scene-store.mts:359); validateScenes does not check it
    const k = questionIndex(s.kind as string, raw);
    const qn = questionsOf(s.kind as string)[k - 1];
    s.answers = [...answersOf(s).filter((a) => a.q !== k), { q: k, key: qn.key, answer: text, by, at: isoDateTime(now) }].sort((a, b) => a.q - b.q);
    return { scene: s, n: k, question: qn };
  });
  const title = scene.title ?? titleCase(id);
  const stamp = requestStamp(now);
  const body = [`Q${n} ${question.key}: ${question.ask} ${by === 'user' ? '(the user\'s words)' : '(agent assumption)'}, ${stamp}:`, '', ...fencedWords(text, { redacted: safe.count })];
  const brief = writeSceneBlock(root, { title, id, kind: scene.kind, milestone: scene.milestone, heading: typeof scene.brief === 'string' ? scene.brief : null, body, now });
  // the block's heading is kept on the scene: later notes find exactly that block (a retitled pass, a title that begins
  // another's: "Valve" and "Valve Room")
  if (brief.heading !== scene.brief) {
    updateScenes(root, (again) => {
      if (again.scenes[id]) again.scenes[id].brief = brief.heading;
    });
  }
  // the check at the top: by is user or agent
  return { n, key: question.key, by: by as string, brief, redacted: safe.count };
}

/**
 * Text with key-shaped values and secret-named env values replaced (wiki-request.mts redactRequest, with the cards):
 * the words a scene command stores in the committed scenes.json, brief.md, plan.md or log.md go through it (a title,
 * an answer, a stop rule's or a close's why, an asset entry, a region's note, an accepted change's why, who recorded a
 * round and its renderer). A hero's technique list and a review file's own text are stored as given.
 */
export function redact(root: string, text: string, env: Record<string, string | undefined> = process.env): { text: string; count: number } {
  return redactRequest(text, { env, cards: cardsForRedaction(root) });
}

/** Heading text as brief-blocks.mts headingSections reads it: emphasis marks (* _ `) dropped. */
const headingText = (s: unknown) => String(s).replace(/[*_`]/g, '').trim();
/** A "Scene: <Title> (<stamp>)" heading of exactly that title (never "Scene: <Title> Room (…)"), as headingSections reads it. */
const sceneHeadRe = (title: unknown) => new RegExp(`^Scene:\\s+${esc(headingText(title))}\\s+\\(\\d{4}-\\d\\d-\\d\\d[ T]`);

/** Append lines to brief.md's "Scene: <Title>" block (`heading`: the one the scene keeps), making the block on the first answer. */
function writeSceneBlock(root: string, { title, id, kind, milestone, heading = null, body, now }: { title: unknown; id: string; kind: unknown; milestone: unknown; heading?: string | null; body: string[]; now: Date }) {
  const head = sceneHeadRe(title);
  const isOurs = (h: ReturnType<typeof headingSections>[number]) => (heading ? h.text === headingText(heading) : head.test(h.text));
  const file = path.join(root, ...BRIEF_FILE.split('/'));
  const has = () => {
    const lines = normalizeText(readBrief(root) ?? '').split('\n');
    return headingSections(fenceBlanked(lines.join('\n'))).find(isOurs) ?? null;
  };
  if (!has()) {
    const r = appendBriefBlock(root, {
      now,
      heading: (time) => `Scene: ${title} (${time})`,
      lines: () => ['', `The scoped interview of the ${kind} scene ${id}${milestone ? ` (${milestone})` : ''}, recorded by pixelriver scene note: the user's answers word for word; an agent assumption is the agent's own answer, for the user to confirm or change.`, '', ...body],
    });
    return { heading: r.heading, created: true };
  }
  return withLock(path.join(root, LOCK_DIR, 'brief.lock'), () => {
    const raw = readBrief(root) ?? '';
    const lines = normalizeText(raw).replace(/\s+$/, '').split('\n');
    const h = headingSections(fenceBlanked(lines.join('\n'))).find(isOurs);
    const made = `Scene: ${title} (${requestStamp(now)})`;
    if (!h) {
      // the block went away meanwhile (a hand edit): a new one at the end
      lines.push('', `## ${made}`, '', ...body);
    } else {
      let at = h.end;
      while (at > h.line + 1 && !lines[at - 1].trim()) at -= 1;
      lines.splice(at, 0, '', ...body, ...(at < lines.length ? [''] : []));
    }
    // brief.md is small: a plain write under the lock, in the file's own line endings and BOM
    writeFileSync(file, styled(`${lines.join('\n')}\n`, textStyle(raw)));
    return { heading: h ? heading ?? h.text : made, created: !h };
  }, { timeoutMs: 1500, orRun: true, what: BRIEF_FILE });
}

// ---------------------------------------------------------------------------------------- scoped targets

/**
 * The pass's own Game Targets (accepted unless `all`): those whose `subject` is the scene, what its aim and stages are
 * judged on. Not scene-targets.mts sceneTargets (what a scene round scores: these, targets on its regions and
 * game-wide targets drawn from its lead): a pass closes on its own targets, the game-wide ones close in target checks.
 */
export function passTargets(data: TargetsData | null, id: string, { all = false } = {}) {
  return (data?.targets ?? []).filter((t) => t.subject === id && (all || t.state === 'accepted'));
}

const latest = (t: Target) => (t.scores?.length ? t.scores[t.scores.length - 1].score : null);
/** "(region: rock-wall)" written into a statement: the free-text region of a target written before regions were fields. */
const STATEMENT_REGION_RE = /\(region:\s*([^)]+)\)/i;

/**
 * `pixelriver targets add --scene <id>`: the list made scoped before addTargets checks it. Ids are GT-<id>-NN (a missing id
 * gets the next free number), `subject` is stamped, the category defaults to the scene id, the source to the scene's
 * lead, and `region` must name one of the scene's regions (or "frame", the whole frame). Each target is linked to
 * `task` (default: the scene's plan task). A statement that names its region as free text gets a hint.
 */
export function scopeTargetList(root: string, id: string, list: unknown, { task = null }: { task?: string | null } = {}): { list: object[]; problems: string[]; hints: string[]; task: string | null } {
  const scenes = loadScenes(root);
  const scene = scenes.scenes[id];
  if (!scene) throw fail(`no scene "${String(id).slice(0, 60)}"`, 'scene-unknown', `open it first: pixelriver scene open ${isSceneId(id) ? id : '<scene>'} --kind <kind>`);
  if (!Array.isArray(list) || !list.length) return { list: [], problems: ['give a JSON list of targets'], hints: [], task: null };
  const read = readTargets(root);
  const taken = new Set((read.ok ? read.data?.targets ?? [] : []).map((t) => t.id));
  const prefix = `GT-${id}-`;
  const names = new Set((scene.regions ?? []).map((r) => r.name));
  const lead = sceneTarget(root, scene);
  // a scene's plan task: scene open writes its claim (scene-pass.mts:614); validateScenes does not check it
  const link = task ? claimOf(task) : (scene.task as string | undefined) ?? null;
  const problems: string[] = [];
  const hints: string[] = [];
  let next = 1;
  const nextId = () => {
    while (taken.has(`${prefix}${String(next).padStart(2, '0')}`)) next += 1;
    const v = `${prefix}${String(next).padStart(2, '0')}`;
    taken.add(v);
    return v;
  };
  for (const t of list) if (isRecord(t) && typeof t.id === 'string') taken.add(t.id);
  const out = list.map((t, i) => {
    if (!isRecord(t)) return t;
    const x = { ...t };
    x.id ??= nextId();
    const who = typeof x.id === 'string' ? x.id : `target ${i + 1}`;
    if (typeof x.id === 'string' && !x.id.startsWith(prefix)) problems.push(`${who}: a target of scene ${id} has an id that starts ${prefix} (e.g. ${prefix}01), or no id (the next free number is given)`);
    else if (typeof x.id === 'string' && !ID_RE.test(x.id)) problems.push(`${who}: the id must be ${prefix}<nn> (two or three digits)`);
    // `subject` names the scene (`scene` is taken as its spelling here, never stored)
    for (const k of ['subject', 'scene']) if (x[k] !== undefined && x[k] !== id) problems.push(`${who}: its ${k} is ${String(x[k]).slice(0, 40)}, not ${id}`);
    delete x.scene;
    x.subject = id;
    x.category ??= id.slice(0, 24).replace(/-+$/, '');
    // the scene's lead is the source unless the target names another: a measured number names only its kind and ref
    if (x.source === undefined) x.source = { image: lead?.rel ?? null, ref: typeof x.region === 'string' ? x.region : 'whole frame', kind: 'image' };
    else if (isRecord(x.source) && x.source.image === undefined) x.source = { ...x.source, image: lead?.rel ?? null };
    if (x.region !== undefined && x.region !== null) {
      if (typeof x.region !== 'string' || !(x.region === FRAME_REGION || names.has(x.region))) {
        problems.push(`${who}: region "${clip(String(x.region), 30)}" is not a region of ${id}${names.size ? ` (regions: ${[...names].join(', ')}, or ${FRAME_REGION} for the whole frame)` : ` (it has none yet: name them first, pixelriver scene regions ${id} --add <name>=x,y,w,h --px)`}`);
      }
    } else {
      const m = STATEMENT_REGION_RE.exec(String(x.statement ?? ''));
      if (m) {
        const guess = m[1].split(/\s+(?:and|\+|,)\s*|[,+]/).map((s) => kebabName(s.replace(/\bthe\b/gi, ''))).find((s) => names.has(s)) ?? (/whole frame/i.test(m[1]) ? FRAME_REGION : null);
        hints.push(`${who} names its region in the statement ("${clip(m[1], 30)}"): give it "region": "${guess ?? '<a region of ' + id + '>'}" so a round's region closeness points at it (pixelriver targets set ${who} --region ${guess ?? '<name>'})`);
      }
    }
    if (link) {
      const tasks = Array.isArray(x.tasks) ? [...x.tasks] : [];
      if (!tasks.includes(link)) tasks.push(link);
      x.tasks = tasks;
    }
    return x;
  });
  return { list: out, problems, hints, task: link };
}

/**
 * Refuse a `pixelriver targets set --region/--subject` that names nothing in pixelriver/targets/scenes.json (a typo links nothing):
 * the subject must be a scene, the region a region of the target's scene (or "frame", its whole frame), else, for a
 * target of no scene, a region of some scene. "none" clears either. The same rule as checkLink.
 * @param id the target
 */
export function checkLink(root: string, id: string, { region, subject }: { region?: string | boolean; subject?: string | boolean } = {}) {
  const read = readTargets(root);
  const target = (read.ok ? read.data?.targets ?? [] : []).find((x) => x.id === id);
  if (!target) throw fail(`there is no target ${id}`, 'targets-unknown', 'pixelriver targets list shows the ids');
  const scenes = loadScenes(root).scenes;
  const ids = Object.keys(scenes);
  const subj = typeof subject === 'string' && subject !== 'none' ? subject : null;
  if (subj && !scenes[subj]) throw fail(`there is no scene "${clip(subj, 40)}"${ids.length ? ` (scenes: ${ids.join(', ')})` : ' (no scene yet)'}`, 'targets-subject', '--subject names a scene of pixelriver/targets/scenes.json (pixelriver scene status lists them; pixelriver scene open <scene> --kind <kind> starts one)');
  const reg = typeof region === 'string' && region !== 'none' ? region : null;
  if (!reg) return;
  const owner = subj ?? (subject === 'none' ? null : target.subject ?? null);
  if (reg === FRAME_REGION) {
    if (!owner) throw fail(`${id} belongs to no scene: ${FRAME_REGION} is the whole frame of one scene (give --subject <scene>)`, 'targets-region');
    return;
  }
  const pool: Array<[string, Scene]> = owner ? [[owner, scenes[owner]]] : Object.entries(scenes);
  if (pool.some(([, s]) => (s?.regions ?? []).some((r) => r.name === reg))) return;
  // a hero element is marked (its targets' scores are capped by its techniques)
  const names = pool.flatMap(([sid, s]) => (s?.regions ?? []).map((r) => `${pool.length > 1 ? `${sid}/` : ''}${r.name}${heroRegions(s).includes(r) ? ' (hero)' : ''}`));
  throw fail(`${owner ? `"${clip(reg, 30)}" is not a region of ${owner}` : `no scene has a region "${clip(reg, 30)}"`} (regions: ${names.slice(0, 20).join(', ') || 'none yet'}${owner ? `, or ${FRAME_REGION} for the whole frame` : ''})`, 'targets-region', `name it first: pixelriver scene regions ${owner ?? '<scene>'} --add ${kebabName(reg) || '<name>'}=x,y,w,h --px`);
}

/**
 * Game Targets checked over one scene's targets (`pixelriver targets check --scene`): the scene's targets alone, each pass's
 * weighted score recomputed over them (a pass that scored none of them is left out), the game's aim and decisions.
 */
export function sceneCheck(data: TargetsData | null, id: string) {
  const targets = passTargets(data, id, { all: true });
  const acc = targets.filter((t) => t.state === 'accepted');
  const passes = [];
  for (const p of data?.passes ?? []) {
    if (!acc.some((t) => t.scores?.some((s) => s.pass === p.n))) continue;
    // the builder's own choices stay out of the weighted score, as in the game's (game-targets.mts countsInScore)
    const look = acc.filter(countsInScore);
    const total = look.reduce((s, t) => s + t.importance, 0);
    const at = (t: Target) => [...(t.scores ?? [])].filter((s) => s.pass <= p.n).at(-1)?.score ?? 0;
    passes.push({ ...p, n: passes.length + 1, weighted: total ? Math.round((look.reduce((s, t) => s + t.importance * at(t), 0) / total) * 100) / 100 : 0 });
  }
  const scoped = { ...(data ?? {}), targets, passes, decisions: data?.decisions ?? [], locks: data?.locks ?? [], aim: data?.aim ?? null };
  return { check: checkTargets(scoped), data: scoped };
}

/** A target as regionTargets lists it under its region: its id, importance and latest score. */
type RegionTarget = { id: unknown; importance: Target['importance']; score: number | null };
/**
 * The targets each region of a scene carries (`pixelriver scene regions`): region → [{ id, importance, score }], with
 * `frame` (the whole frame) and `none` (targets without a region).
 */
export function regionTargets(root: string, id: string) {
  const read = readTargets(root);
  const out = new Map<string, RegionTarget[]>();
  if (!read.ok) return out;
  for (const t of passTargets(read.data, id)) {
    const k = typeof t.region === 'string' ? t.region : 'none';
    if (!out.has(k)) out.set(k, []);
    out.get(k)!.push({ id: t.id, importance: t.importance, score: latest(t) });
  }
  return out;
}

/** The lines `pixelriver scene regions` adds: per region its closeness and the targets it carries, then the rest. */
export function regionTargetLines(root: string, id: string, measured: ReturnType<typeof measureScene>) {
  const by = regionTargets(root, id);
  if (!by.size) return [];
  const t = (xs: RegionTarget[]) => xs.map((x) => `${x.id} (${x.importance}${x.score === null ? '' : `, ${x.score.toFixed(1)}`})`).join(', ');
  const lines = [];
  for (const r of measured.regions ?? []) {
    if (!by.has(r.name)) continue;
    lines.push(`  ${r.name} ${r.empty ? '(outside the capture)' : r.closeness}: ${t(by.get(r.name)!)}`);
  }
  if (by.has(FRAME_REGION) && measured.frame) lines.push(`  whole frame ${measured.frame.closeness}: ${t(by.get(FRAME_REGION)!)}`);
  const named = new Set([...(measured.regions ?? []).map((r) => r.name), FRAME_REGION, 'none']);
  const lost = [...by.keys()].filter((k) => !named.has(k));
  if (lost.length) lines.push(`  not measured here: ${lost.map((k) => `${k} (${t(by.get(k)!)})`).join('; ')}`);
  if (by.has('none')) lines.push(`  no region: ${t(by.get('none')!)}`);
  return lines.length ? [`targets by region (closeness, then each target's importance and latest score; pixelriver targets list --scene ${id}):`, ...lines] : [];
}

// ---------------------------------------------------------------------------------------------- assets

/** Tokens of a need or a region name, plurals cut back ("waterfalls" → waterfall). */
const tokens = (s: unknown) => new Set(String(s ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3).map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)));

/** Which accepted scene targets an asset plan covers: by an entry's --for (ids or regions), else by shared words. */
export function assetCoverage(scene: Scene, targets: Target[]) {
  const entries = assetsOf(scene);
  const covered = new Map();
  for (const t of targets) {
    const hit = entries.find((e) => {
      const f = Array.isArray(e.for) ? e.for : [];
      if (f.includes(t.id) || (t.region && f.includes(t.region))) return true;
      if (f.length) return false;
      const need = tokens(e.need);
      return [...tokens(t.region ?? '')].some((w) => need.has(w));
    });
    if (hit) covered.set(t.id, hit.n);
  }
  return { covered, uncovered: targets.filter((t) => !covered.has(t.id)) };
}

/** The bake-off folder of an aspect, newest first (.pixelriver/bakeoffs/<aspect>/<time>/), or null. */
function bakeoffOf(root: string, aspect: string) {
  try {
    const dir = path.join(root, '.pixelriver', 'bakeoffs', aspect);
    const runs = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
    return runs.length ? `.pixelriver/bakeoffs/${aspect}/${runs.at(-1)}` : null;
  } catch {
    return null;
  }
}

/**
 * Change a scene's asset plan (`pixelriver scene assets --add/--remove`): each entry a need, its source (reuse:<what>,
 * method:<how> or bakeoff), why, the regions or targets it is for and, for a bake-off, the aspect `pixelriver bakeoff new`
 * opens it under.
 */
export function editAssets(root: string, id: string, opts: AssetOpts) {
  return updateScenes(root, (data) => applyAssets(root, data, id, opts));
}

/** editAssets' change, applied to the loaded store. */
function applyAssets(root: string, data: ScenesData, id: string, { add = null, source = null, why = null, forList = null, aspect = null, remove = null, now = new Date(), env = process.env }: AssetOpts) {
  const scene = data.scenes[id];
  if (!scene) throw fail(`no scene "${String(id).slice(0, 60)}"`, 'scene-unknown', `open it first: pixelriver scene open ${isSceneId(id) ? id : '<scene>'} --kind <kind>`);
  const assets = assetsOf(scene);
  scene.assets = assets;
  let changed = null;
  if (remove !== null) {
    const n = Number(remove);
    const i = assets.findIndex((e) => e.n === n || e.need === remove);
    if (i < 0) throw fail(`${id} has no asset entry "${clip(remove, 40)}" (entries: ${assets.map((e) => `${e.n} ${clip(e.need, 30)}`).join(', ') || 'none'})`, 'scene-asset');
    changed = { removed: assets.splice(i, 1)[0] };
  }
  if (add !== null) {
    const need = String(add).replace(/\s+/g, ' ').trim();
    if (!need || need.length > MAX_NEED) throw fail(`--add takes the need in words (1-${MAX_NEED} characters), e.g. --add "rock kit"`, 'scene-asset');
    const src = SOURCE_RE.exec(String(source ?? '').trim());
    if (!src) throw fail('--source takes reuse:<what is reused> (an existing asset, kit or service that made its kind), method:<how it is made> (one credible method), or bakeoff (2-3 credible methods differ: matching-the-look.md)', 'scene-asset-source', `pixelriver scene assets ${id} --add "${clip(need, 40)}" --source reuse:<what> --why "<why>"`);
    if (typeof why !== 'string' || !why.trim() || why.length > MAX_WHY) throw fail(`--why says why this source (1-${MAX_WHY} characters)`, 'scene-asset-why');
    const f = (forList ?? []).map((s) => String(s).trim()).filter(Boolean);
    const names = new Set([...(scene.regions ?? []).map((r) => r.name), FRAME_REGION]);
    const bad = f.filter((x) => !names.has(x) && !/^GT-[a-z0-9-]+-\d{2,3}$/.test(x));
    if (bad.length) throw fail(`--for takes regions of ${id} (${[...names].join(', ')}) or target ids: ${bad.join(', ')} is neither`, 'scene-asset-for');
    const kind = src[3] ? 'bakeoff' : src[1];
    const asp = kind === 'bakeoff' ? (aspect ? kebabName(aspect) : kebabName(need)) : null;
    if (kind === 'bakeoff' && !asp) throw fail('--aspect names the bake-off\'s aspect (a slug)', 'scene-asset');
    // scenes.json is committed: key-shaped text in the need, the source or the why is replaced first
    const [n1, s1, w1] = [need, src[2]?.trim() ?? '', why.trim()].map((t) => redact(root, t, env));
    const existing = assets.find((e) => e.need.toLowerCase() === n1.text.toLowerCase());
    const entry = { n: existing?.n ?? Math.max(0, ...assets.map((e) => e.n ?? 0)) + 1, need: n1.text, source: kind === 'bakeoff' ? 'bakeoff' : `${kind}:${s1.text}`, why: w1.text, ...(f.length ? { for: f } : {}), ...(asp ? { aspect: asp } : {}), at: isoDateTime(now) };
    if (existing) assets[assets.indexOf(existing)] = entry;
    else assets.push(entry);
    if (assets.length > MAX_ASSETS) throw fail(`at most ${MAX_ASSETS} asset entries a scene`, 'scene-asset');
    changed = { ...(changed ?? {}), [existing ? 'replaced' : 'added']: entry, ...(n1.count + s1.count + w1.count ? { redacted: n1.count + s1.count + w1.count } : {}) };
  }
  return { scene, changed };
}

/** The asset plan as a table (`table`: false gives only the flags) and its flags: uncovered targets, bake-offs not opened yet. */
export function assetsText(root: string, id: string, scene: Scene, { table = true } = {}) {
  const read = readTargets(root);
  const targets = read.ok ? passTargets(read.data, id) : [];
  const entries = assetsOf(scene);
  const lines = [];
  if (!table) lines.push(`${id} asset plan: ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} (pixelriver scene assets ${id} prints the table)`);
  else if (!entries.length) lines.push(`${id}: no asset plan yet`);
  else {
    lines.push(`${id} asset plan (${entries.length}):`, '  n  need | source | for | why');
    // the lead is hashed once for the table (sceneTarget reads the whole image)
    const lead = entries.some((e) => e.source === 'bakeoff') && scene.fromState ? sceneTarget(root, scene) : null;
    for (const e of entries) {
      const bo = e.source === 'bakeoff' ? bakeoffOf(root, e.aspect) : null;
      const src = e.source === 'bakeoff' ? `bakeoff ${e.aspect}${bo ? ` (${bo})` : ` (not opened: pixelriver bakeoff new ${e.aspect} --brief "${clip(e.need, 60)}"${lead ? ` --target ${lead.rel}` : ''})`}` : e.source;
      lines.push(`  ${String(e.n).padStart(2)} ${clip(e.need, 50)} | ${src} | ${(e.for ?? []).join(', ') || '(by words)'} | ${clip(e.why, 90)}`);
    }
  }
  const { covered, uncovered } = assetCoverage(scene, targets);
  if (targets.length) {
    lines.push(uncovered.length
      ? `no plan entry for ${uncovered.length} of ${countOf(targets.length, 'target')}: ${uncovered.map((t) => `${t.id}${t.region ? ` (${t.region})` : ''}`).join(', ')}: pixelriver scene assets ${id} --add "<need>" --source reuse:<what>|method:<how>|bakeoff --why "<why>" --for ${uncovered[0].region ?? uncovered[0].id}`
      : `every target of ${id} has a plan entry (${covered.size} of ${targets.length})`);
  }
  return { lines, uncovered, covered };
}

// ------------------------------------------------------------------------------------------- the stages

/** The newest critic packet's time (ms) and the next critic round number. */
function criticRounds(root: string) {
  let newest = 0;
  let max = 0;
  try {
    for (const e of readdirSync(path.join(root, '.pixelriver', 'critic'), { withFileTypes: true })) {
      const m = /^r(\d{1,3})$/.exec(e.name);
      if (!e.isDirectory() || !m) continue;
      max = Math.max(max, Number(m[1]));
      try {
        newest = Math.max(newest, statSync(path.join(root, '.pixelriver', 'critic', e.name, 'packet.json')).mtimeMs);
      } catch {
        // no packet in it
      }
    }
  } catch {
    // no critic rounds
  }
  return { newest, next: max + 1 };
}

/**
 * Where a scene's pass stands, from facts only: each stage met or not, the first one not met, and the one next command.
 * A scene made before `scene open` (scene set, regions or record) skips the opened, interview, targets and asset
 * stages it never had, and the scored stage when it has no targets of its own.
 */
export function passState(root: string, id: string, given: { scenes?: Pick<ScenesData, 'scenes'>; targets?: TargetsData | null } = {}): { id: string; kind: string; title: string; milestone: string | null; stage: string; stages: Array<{ stage: string; met: boolean | null; why: string }>; next: string; notes: string[]; working: string | null; metBy: string | null; stopped: ReturnType<typeof stopDecision> | null } {
  const data = given.scenes ?? loadScenes(root);
  const scene = data.scenes[id];
  if (!scene) throw fail(`no scene "${String(id).slice(0, 60)}"${Object.keys(data.scenes).length ? ` (scenes: ${Object.keys(data.scenes).join(', ')})` : ''}`, 'scene-unknown', `open it: pixelriver scene open ${isSceneId(id) ? id : '<scene>'} --kind <kind> --title "<name>" --milestone M<n>`);
  const tdata = given.targets !== undefined ? given.targets : (() => {
    const r = readTargets(root);
    return r.ok ? r.data : null;
  })();
  const opened = isOpened(scene);
  // a scene's kind and title: scene open and scene set write a kind and scene open a title (scene-pass.mts:542 and
  // 587, scene-store.mts:359); validateScenes does not check them
  const kind = (scene.kind as string | undefined) ?? 'scene';
  const title = (scene.title as string | undefined) ?? titleCase(id);
  const lead = sceneTarget(root, scene);
  const answers = answersOf(scene);
  const qs = questionsOf(kind);
  const open = qs.map((x, i) => i + 1).filter((n) => !answers.some((a) => a.q === n));
  const targets = passTargets(tdata, id);
  const withRegion = targets.filter((t) => typeof t.region === 'string');
  const entries = assetsOf(scene);
  const { uncovered } = assetCoverage(scene, targets);
  // a critic round is the review of a feature or an effect; a boss or a screen also gets one, but a scene round reviews it
  const critic = CRITIC_SCOPE[kind] && !NEEDS_LEAD.has(kind) ? criticRounds(root) : null;
  // the pass's own review: a reopen, or a first open on a scene with rounds, starts over (passFloor: the rounds before it)
  // opened and reopened as openScene writes them (scene-pass.mts:619, 628); validateScenes does not check them
  const openedAt = opened ? Date.parse((scene.reopened as PassMark | undefined)?.at ?? (scene.opened as PassMark).at) : NaN;
  const reviewedByCritic = Boolean(critic && Number.isFinite(openedAt) && critic.newest > openedAt);
  const floor = passFloor(scene);
  const allRounds = (scene.rounds ?? []).length;
  const ownRounds = (scene.rounds ?? []).filter((r) => !(r?.n <= floor)).length;
  const unscored = targets.filter((t) => latest(t) === null);
  const aim = tdata?.aim ?? null;
  const failing = aim ? targets.filter((t) => t.importance >= aim.importance && (latest(t) ?? 0) < aim.min) : [];
  const stop = stopVerdict(scene, id);
  // the user's answer to "move on?" recorded somewhere (a decision page, the log, a targets decision)
  let stopped = null;
  try {
    stopped = stop.met && !scene.closed ? stopDecision(root, id, scene) : null;
  } catch {
    stopped = null;
  }
  const lastPass = tdata?.passes?.at(-1) ?? null;
  const lastDecision = tdata?.decisions?.at(-1) ?? null;
  // a game-wide stop decision counts after the last pass that scored its targets, and never one from before the pass
  // was opened or reopened (a reopened pass starts over: the call that closed it is gone with its close)
  // opened, reopened and decision as openScene and closeScene write them (scene-pass.mts:619, 628, 1225-1226);
  // validateScenes does not check them
  const since = Date.parse((scene.reopened as PassMark | undefined)?.at ?? (scene.opened as PassMark | undefined)?.at ?? '');
  const decided = (scene.decision as PassDecision | undefined) ?? (lastDecision?.choice === 'stop' && targets.some((t) => t.scores?.some((s) => s.pass === lastPass?.n)) && (!lastPass || Date.parse(lastDecision.at) >= Date.parse(lastPass.at)) && !(Date.parse(lastDecision.at) < since) ? lastDecision : null);
  const stages: Array<{ stage: string; met: boolean | null; why: string }> = [];
  const add = (stage: string, met: boolean | null, why: string) => stages.push({ stage, met, why });
  add('opened', opened ? true : null, opened ? `${localStamp((scene.opened as PassMark).at)} by ${(scene.opened as PassMark).by}` : 'made before pixelriver scene open: no scoped interview, targets or asset plan on record');
  add('interview', opened ? !open.length : null, opened ? (open.length ? `${qs.length - open.length} of ${qs.length} noted (open: Q${open.join(', Q')})` : `${qs.length} of ${qs.length} noted`) : 'skipped');
  add('lead', lead ? true : NEEDS_LEAD.has(kind) ? false : null, lead ? lead.rel : NEEDS_LEAD.has(kind) ? `no locked lead for ${scene.fromState}` : `no lead (a ${kind} may need none)`);
  const regionsNeeded = Boolean(lead) && targets.length > 0 && !withRegion.length;
  add('targets', opened || targets.length ? targets.length > 0 && !regionsNeeded : null, targets.length ? `${targets.length} accepted, ${withRegion.length} with a region${scene.regions?.length ? ` (${scene.regions.length} regions named)` : ''}` : opened ? 'none yet' : 'none of its own');
  add('assets', opened || entries.length ? entries.length > 0 && !uncovered.length : null, entries.length ? `${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}${uncovered.length ? `; no entry for ${uncovered.map((t) => t.id).join(', ')}` : ''}` : opened ? 'no plan yet' : 'none');
  const roundCapture = (scene.rounds ?? []).find((r) => typeof r.capture === 'string')?.capture ?? null;
  add('framing', Boolean(scene.capture?.script || roundCapture), scene.capture?.script ? `${scene.capture.script} shot ${scene.capture.shot ?? '?'}` : roundCapture ? `no script set; rounds keep their captures (${roundCapture})` : 'no capture recipe');
  const before = allRounds - ownRounds;
  const began = scene.reopened ? 'reopened' : 'opened';
  add('reviewed', ownRounds > 0 || reviewedByCritic, ownRounds ? `${countOf(ownRounds, 'scene round')}${before ? ` of this pass (${before} from before it ${began})` : ''}` : reviewedByCritic ? `a critic round since it ${began}` : before ? `no round of this pass yet (its ${countOf(before, 'round')} up to r${floor} came before it ${began}: only the rounds after r${floor} count)` : 'no review round');
  add('scored', targets.length ? !unscored.length : null, targets.length ? `${targets.length - unscored.length} of ${targets.length} targets scored` : 'no targets of its own');
  const aimMet = Boolean(aim) && targets.length > 0 && !unscored.length && !failing.length;
  const met = aimMet || stop.met || Boolean(decided);
  // met by its stop rule alone: the user is told and asked before it closes (stopVerdict's line, scene-pass.md §7)
  const metBy = aimMet ? 'aim' : decided ? 'decision' : stop.met ? 'stop' : null;
  // aimMet: an aim is set
  add('met', met, aimMet ? `aim ${Number(aim!.min).toFixed(1)} met by every target of importance ≥ ${aim!.importance}` : decided ? `the ${decided.by}'s call: ${clip(decided.why, 80)}` : stopped ? `its stop rule is met and ${stoppedText(stopped)}` : stop.met ? 'its stop rule is met (the user is asked before it closes)' : `${!targets.length ? 'no targets yet' : aim ? `${failing.length} of ${countOf(targets.length, 'target')} below the aim ${Number(aim.min).toFixed(1)}${unscored.length ? ` (${unscored.length} unscored)` : ''}` : 'no aim set (pixelriver targets aim)'}; ${stop.wouldMeet ? 'the default stop rule would be met (no rule of its own)' : 'stop rule not met'}`);
  // a close as closeScene writes it (scene-pass.mts:1225); validateScenes does not check it
  add('closed', Boolean(scene.closed), scene.closed ? `${localDay((scene.closed as PassClose).at)}: ${clip((scene.closed as PassClose).why ?? (scene.closed as PassClose).how, 80)}` : 'open');
  // `stage`: the furthest stage reached in order (skipped ones pass); `working`: the first one not met yet
  // a closed scene is closed, whatever stages it skipped on the way (a call closes it early)
  const at = scene.closed ? -1 : stages.findIndex((s) => s.met === false);
  const working = at < 0 ? null : stages[at].stage;
  const stage = at < 0 ? 'closed' : ([...stages.slice(0, at)].reverse().find((s) => s.met === true)?.stage ?? 'none');
  const notes = [];
  if (targets.length && withRegion.length < targets.length && lead) notes.push(`${countOf(targets.length - withRegion.length, 'target')} without a region (${targets.filter((t) => typeof t.region !== 'string').map((t) => t.id).join(', ')}): a round's region numbers cannot point at them`);
  if (stop.wouldMeet && !met) notes.push(stop.line);
  const next = stopped && working === 'closed' ? `${stoppedText(stopped)}: record it on the scene, ${closeStoppedCommand(id, stopped)}` : nextCommand(root, { id, scene, kind, title, working, lead, open, targets, uncovered, critic, unscored, stopUnset: stop.wouldMeet, metBy });
  // a scene's milestone: scene open and scene set write M<n> or null (scene-pass.mts:613, scene-store.mts:367); validateScenes does not check it
  return { id, kind, title, milestone: (scene.milestone as string | null | undefined) ?? null, stage, working, stages, next, notes, metBy, stopped };
}


/** The framing step: the stage step needs a kit copy that has stage(), refreshed first when it is older. */
function framingCommand(root: string, id: string) {
  const set = `pixelriver scene set ${id} --script scripts/${id}-target.json --shot ${id}-target`;
  const { has, dir } = kitStage(root);
  if (has === false) return `refresh the game's kit copy first: pixelriver kit add${dir === DEFAULT_KIT_DIR ? '' : ` --dir ${dir}`} (its ${dir}/playtest-core.js predates stage(): definePlaytest({ stage }) throws on it while the game loads); then write the framing script (stage its cast with a {"stage": {...}} step, playtest-kit.md) and set it: ${set}`;
  return `write the framing script (stage its cast with a {"stage": {...}} step, playtest-kit.md${has ? '' : '; a kit copy older than stage() throws on definePlaytest({ stage }): pixelriver kit add first'}) and set it: ${set}`;
}

/** A scene round from its packet, over the lenses its kind and its own targets need (packetLenses). */
function packetCommand(id: string, kind: string, scene: Scene, targets: Target[]) {
  const spec = packetLenses(kind, scene, targets);
  return `pixelriver scene packet ${id}${spec ? ` --lenses ${spec}` : ''}, run its workflow.js, then pixelriver scene record ${id} <packet folder>`;
}

/** What nextCommand reads of where a scene's pass stands (passState passes it). */
type NextFacts = { id: string; scene: Scene; kind: string; title: string; working: string | null; lead: ReturnType<typeof sceneTarget>; open: number[]; targets: Target[]; uncovered: Target[]; critic: ReturnType<typeof criticRounds> | null; unscored: Target[]; stopUnset: boolean; metBy: string | null };
/** The one next command of a scene: the one that meets the stage it is working on. */
function nextCommand(root: string, { id, scene, kind, title, working, lead, open, targets, uncovered, critic, unscored, stopUnset, metBy }: NextFacts) {
  switch (working) {
    case 'opened':
      return `pixelriver scene open ${id} --kind ${kind === 'scene' ? '<kind>' : kind} --title ${q(title)} --milestone M<n>`;
    case 'interview':
      return `pixelriver scene scope ${id} (prefills each answer), then pixelriver scene note ${id} --q ${open[0]} "<answer>" [--by user] for Q${open.join(', Q')}`;
    case 'lead': {
      const leads = [...lockedLeads(root).keys()].filter((s) => s !== scene.fromState);
      return `make and lock its lead: pixelriver targets review <images> --scope ${q(`${titleCase(kind)}: ${title}`)} (the look review), then pixelriver targets lock ${scene.fromState}=<chosen image>${leads.length ? `; or adopt a locked lead: pixelriver scene set ${id} --from-state <${leads.slice(0, 3).join('|')}>` : ''}`;
    }
    case 'targets':
      if (lead && !scene.regions?.length) return `name the parts that matter on the lead: pixelriver scene regions ${id} --add <name>=x,y,w,h --px (one --add per part), then pixelriver targets add --scene ${id} <targets.json>`;
      if (targets.length) return `give the targets their regions: pixelriver targets set <id> --region <${(scene.regions ?? []).slice(0, 3).map((r) => r.name).join('|') || 'name'}|frame>`;
      return `write its Game Targets (importance 1-3, one checkable statement each${lead ? ', "region": a region of the scene or frame' : ''}) and add them: pixelriver targets add --scene ${id} <targets.json> (ids ${`GT-${id}-NN`} are given, each linked to its plan task)`;
    case 'assets':
      return `record the asset plan before building: pixelriver scene assets ${id} --add "<need>" --source reuse:<what>|method:<how>|bakeoff --why "<why>"${uncovered.length ? ` --for ${uncovered[0].region ?? uncovered[0].id} (no entry yet for ${uncovered.map((t) => t.id).join(', ')})` : ''}`;
    case 'framing':
      return framingCommand(root, id);
    case 'reviewed':
      if (critic && !(scene.rounds ?? []).length && !NEEDS_LEAD.has(kind)) return `a scoped critic round: pixelriver critic packet --round ${critic.next} --states <its setup>, then /pixelriver:critic-round {"packet": "<abs .pixelriver/critic/r${critic.next}>", "round": ${critic.next}, "scope": ${JSON.stringify(CRITIC_SCOPE[kind])}}`;
      return `${packetCommand(id, kind, scene, targets)} (its reviewers score the scene's ${countOf(targets.length, 'target')})`;
    case 'scored': {
      // a scene round's record scores the scene's own targets (scene-record.mts recordPacket: a Game Targets scene pass)
      const left = `${unscored.length} unscored: ${unscored.slice(0, 4).map((t) => t.id).join(', ')}${unscored.length > 4 ? ', …' : ''}`;
      if (lead) return `a scene round scores them (${left}): ${packetCommand(id, kind, scene, targets)}; or a target check: pixelriver targets packet --scene ${id}, then /pixelriver:target-check and its recordCommand (pixelriver targets score <its output file>)`;
      return `score its targets: pixelriver targets packet --scene ${id}, then /pixelriver:target-check and its recordCommand (pixelriver targets score <its output file>; Codex: game-targets.md §8) (${unscored.length} unscored)`;
    }
    case 'met':
      return stopUnset
        ? `record the user's stop rule or ask them whether to move on: pixelriver scene set ${id} --stop-gain <n> --why "<their words>", or close it on their call: pixelriver scene close ${id} --why "<their words>" --by user`
        : `the next wave (pixelriver scene gaps ${id} --min 7 --out .pixelriver/briefs/${id}.md), then a new round; or close it on the user's call: pixelriver scene close ${id} --why "<their words>" --by user`;
    case 'closed': {
      // a scene made before scene open has no plan task of its own: no tick line (its id would match other tasks)
      const tick = scene.task ? `, then tick its plan task (pixelriver wiki tick plan.md "${tickSelector(scene, id)}" --evidence <ref>)` : '';
      if (metBy === 'stop') return `its stop rule is met: tell the user and ask whether to move on (hands-off: decide and say why), then pixelriver scene close ${id} --why "<their answer>" --by user (hands-off: --by agent)${tick}`;
      return `pixelriver scene close ${id}${tick}`;
    }
    default:
      return 'none: closed';
  }
}

/** One line per stage, for `pixelriver scene show`. */
export function showLines(s: ReturnType<typeof passState>) {
  const lines = [`${s.id} (${s.kind} "${s.title}"${s.milestone ? `, ${s.milestone}` : ''}): stage ${s.stage}${s.working ? `, working on ${s.working}` : ''}`];
  for (const x of s.stages) lines.push(`  ${x.met === true ? '[x]' : x.met === false ? '[ ]' : '[-]'} ${x.stage.padEnd(9)} ${x.why}`);
  for (const n of s.notes) lines.push(`note: ${n}`);
  lines.push(`next: ${s.next}`);
  return lines;
}

// ----------------------------------------------------------------------------------------------- close

/**
 * Close a scene (`pixelriver scene close`): refused until it is met (its aim, its stop rule, or a decision after the last
 * pass), unless `why` records the user's or the agent's call to close it now. Met by its stop rule alone, it closes on
 * the answer to "move on?" (`why`): the user is told and asked first (hands-off: the agent decides and says why).
 */
export function closeScene(root: string, id: string, { why = null, by = null, now = new Date(), env = process.env }: { why?: string | null; by?: string | null; now?: Date; env?: Record<string, string | undefined> } = {}) {
  const st = passState(root, id);
  const current = loadScenes(root).scenes[id];
  if (current.closed) return { scene: current, already: true, state: st };
  // passState adds a met stage to every state it returns (scene-pass.mts:1114)
  const met = st.stages.find((x) => x.stage === 'met')!;
  const called = typeof why === 'string' && why.trim();
  if (!met.met && !called) {
    throw fail(`${id} is not met yet (${met.why}), at ${st.stage}`, 'scene-not-met', `go on: ${st.next}; or close it on a call: pixelriver scene close ${id} --why "<the user's words, or your reason>" --by user|agent`);
  }
  if (st.metBy === 'stop' && !called) {
    throw fail(`${id}'s stop rule is met: tell the user and ask whether to move on before it closes`, 'scene-ask', `ask (hands-off: decide and say why), then pixelriver scene close ${id} --why "<their answer, or your reason>" --by user|agent`);
  }
  if (why && !(['user', 'agent'] as readonly unknown[]).includes(by)) throw fail('--why goes with --by user (their words) or --by agent (your reason, hands-off)', 'scene-close-by');
  if (why && why.length > MAX_WHY) throw fail(`--why is longer than ${MAX_WHY} characters`, 'scene-close');
  // scenes.json and log.md are committed: key-shaped text in a call is replaced, as in every brief writer
  const said = called ? redact(root, why.trim(), env).text : null;
  const scene = updateScenes(root, (data) => {
    const s = data.scenes[id];
    s.closed = met.met ? { at: isoDateTime(now), how: st.metBy === 'stop' ? 'its stop rule is met' : met.why, ...(said ? { why: said, by } : {}) } : { at: isoDateTime(now), how: 'decision', why: said, by };
    if (!met.met) s.decision = { at: isoDateTime(now), by, why: said, choice: 'stop' };
    return s;
  });
  let logged = null;
  try {
    const project = readProject(root);
    const wikiRoot = wikiRootFor(root, project);
    // the close written above (scene-pass.mts:1225)
    if (existsSync(wikiRoot)) logged = appendLog(wikiRoot, `Scene ${id} closed: ${clip((scene.closed as PassClose).why ?? (scene.closed as PassClose).how, 120)}`, { kind: 'Update', date: now }).entry;
  } catch {
    logged = null;
  }
  return { scene, already: false, state: st, logged };
}

// --------------------------------------------------------------------------------------------- pointers

/** The kind a look pass of a lead opens with: boss-* leads are bosses, level-* leads levels, the rest areas. */
const leadKind = (state: string) => (/(?:^|-)boss(?:-|$)/.test(state) ? 'boss' : /(?:^|-)level(?:-|$)/.test(state) ? 'level' : 'area');

/**
 * The scenes for `pixelriver status`: the open ones with their stage and next step, and the place leads no scene covers
 * (owed a look pass, each with the kind to open it as). Owed passes are named only in a game that does scene passes
 * (scenes.json has a scene) and only while it builds: at Finishing or done the leads are finished work. Null when
 * there is nothing to say.
 */
export function scenesSummary(root: string) {
  const read = readScenes(root);
  if (!read.ok) return null;
  const scenes = read.data?.scenes ?? {};
  let tdata = null;
  const t = readTargets(root);
  if (t.ok) tdata = t.data;
  const open = [];
  for (const id of Object.keys(scenes)) {
    if (scenes[id].closed) continue;
    try {
      const s = passState(root, id, { scenes: read.data ?? { scenes }, targets: tdata });
      open.push({ id, kind: s.kind, milestone: s.milestone, stage: s.stage, working: s.working, metBy: s.metBy, opened: isOpened(scenes[id]), stopped: s.stopped ?? null });
    } catch {
      // a scene that does not read: scene show says why
    }
  }
  let stage = null;
  try {
    stage = readProject(root)?.stage ?? null;
  } catch {
    stage = null;
  }
  // a place lead is covered by a look pass of a place (a feature or a character that adopts it covers nothing)
  const covered = new Set(Object.values(scenes).filter((s) => PLACE_KINDS.has(s.kind ?? 'scene')).map((s) => s.fromState));
  const building = !['finishing', 'done'].includes(stage);
  const owed = building && Object.keys(scenes).length
    ? [...lockedLeads(root).keys()].filter((state) => !covered.has(state) && !NOT_A_PLACE_RE.test(state) && !VARIANT_RE.test(state)).map((state) => ({ state, kind: leadKind(state) }))
    : [];
  if (!open.length && !owed.length) return null;
  return { open, owed };
}

/** "Scenes: harbor-dusk (area, M2) at targets: pixelriver scene show harbor-dusk; …; look pass owed: gallery, …" (one line). */
export function scenesLine(s: ReturnType<typeof scenesSummary>) {
  if (!s) return null;
  const parts = s.open.slice(0, 3).map((x) => {
    if (x.working !== 'closed') return `${x.id} (${x.kind}${x.milestone ? `, ${x.milestone}` : ''}) next ${x.working}: pixelriver scene show ${x.id}`;
    // met by its stop rule alone: the user is asked before it closes
    if (x.stopped) return `${x.id} ${stoppedText(x.stopped)}: ${closeStoppedCommand(x.id, x.stopped)}`;
    return x.metBy === 'stop' ? `${x.id} stop rule met: ask the user whether to move on, then pixelriver scene close ${x.id} --why "<their answer>" --by user` : `${x.id} met: pixelriver scene close ${x.id}`;
  });
  if (s.open.length > 3) parts.push(`${s.open.length - 3} more (pixelriver scene status)`);
  if (s.owed.length) {
    const kinds = [...new Set(s.owed.map((x) => x.kind))];
    parts.push(`look pass owed: ${s.owed.map((x) => (kinds.length > 1 ? `${x.state} (${x.kind})` : x.state)).join(', ')} (pixelriver scene open <state> --kind ${kinds.length > 1 ? `<${kinds.join('|')}>` : kinds[0]} --milestone M<n>)`);
  }
  return `Scenes: ${parts.join('; ')}`;
}

/** The warnings `pixelriver milestone close M<n>` prints: each scene linked to M<n> that is not closed. */
export function milestoneSceneWarnings(root: string, n: string | number) {
  const read = readScenes(root);
  if (!read.ok || !read.data) return [];
  const out = [];
  for (const [id, s] of Object.entries(read.data.scenes)) {
    if (s.closed || String(s.milestone ?? '').toUpperCase() !== `M${n}`) continue;
    let st = null;
    try {
      st = passState(root, id, { scenes: read.data });
    } catch {
      st = null;
    }
    out.push(`scene ${id} (M${n}) is still open${st ? `, working on ${st.working}: ${st.next}` : `: pixelriver scene show ${id}`} (a known gap if it stays open; pixelriver scene close ${id} closes it when met or on the user's call)`);
  }
  return out;
}

/** Verbs that make something; they count only before a word that makes the noun new ("add a …", "build another …"). */
const MAKE_RE = /^(?:add|adds|adding|build|builds|building|create|creates|creating|make|makes|making|design|designs|designing|introduce|introduces|introducing)$/;
/** The words after a making verb that make its noun a new one. */
const DET = new Set(['a', 'an', 'another', 'new', 'second', 'third', 'fourth', 'extra']);
/** The words that make a noun new with no verb ("a new boss for the dam"), unless a definite word comes first ("the new level is too dark"). */
const NEW_DET = new Set(['new', 'another', 'second', 'third', 'fourth', 'extra']);
const DEFINITE = new Set(['the', 'this', 'that', 'these', 'those', 'my', 'our', 'your', 'its', 'their', 'his', 'her']);
/** Words that end the noun phrase: prepositions, conjunctions and the verbs a request goes on with. */
const NP_END = new Set(['for', 'in', 'at', 'on', 'with', 'where', 'which', 'that', 'who', 'to', 'before', 'after', 'when', 'while', 'and', 'or', 'like', 'so', 'but', 'is', 'are', 'was', 'were', 'be', 'feels', 'looks', 'should', 'could', 'would', 'can', 'will', 'please', 'into', 'from', 'of', 'than', 'then', 'etc', 'between', 'under', 'over', 'near', 'by', 'about', 'as', 'if']);
/** Head nouns that stand for the word before them ("a new enemy type", "a boss fight"). */
const TRANSPARENT = new Set(['type', 'types', 'kind', 'kinds', 'variant', 'variants', 'fight', 'fights', 'battle', 'battles']);
const KIND_WORDS: Array<[RegExp, string]> = [
  [/^(?:level|stage)s?$/, 'level'],
  [/^(?:area|section|room|biome|zone|chapter|dungeon|map)s?$/, 'area'],
  [/^boss(?:es)?$/, 'boss'],
  [/^(?:enemy|enemies|character|characters|npcs?|creatures?)$/, 'character'],
  [/^(?:screens?|menus?|hud|ui)$/, 'screen'],
  [/^(?:effects?|vfx)$/, 'effect'],
  [/^(?:features?|mechanics?|weapons?|abilit(?:y|ies)|power-?ups?)$/, 'feature'],
];
const FILLER = new Set(['a', 'an', 'the', 'one', 'more', 'second', 'third', 'extra', 'whole', 'new', 'another', 'some', 'of', 'to', 'for', 'in', 'on', 'and', 'or', 'my', 'our', 'your', 'this', 'that']);

/**
 * Does a request ask for a new level, area, boss, character, screen, effect or feature ("add a sewer level", "a new
 * boss for the dam", "adding a new level or new feature")? Only a noun made new counts: a making verb before a, an,
 * another or new ("add a pause menu"), or new/another with no definite word before it ("a new boss"); the kind is the
 * noun phrase's head, so "add screen shake", "make the boss easier", "make the HUD bigger", "the new level is too dark"
 * and "a menu music track" are no new scope. The kind, a slug guess and the head word; null when not.
 */
export function newScopeKind(words: unknown) {
  for (const clause of String(words ?? '').split(/[.,;:!?()[\]]+/)) {
    const toks = clause.split(/[^A-Za-z0-9'-]+/).filter(Boolean).map((x) => x.toLowerCase());
    for (let i = 0; i < toks.length; i++) {
      let start = -1;
      if (MAKE_RE.test(toks[i]) && DET.has(toks[i + 1] ?? '')) start = i + 1;
      else if (NEW_DET.has(toks[i]) && !DEFINITE.has(toks[i - 1] ?? '') && !MAKE_RE.test(toks[i - 1] ?? '')) start = i;
      if (start < 0) continue;
      let j = start;
      while (j < toks.length && DET.has(toks[j])) j += 1;
      // the noun phrase: up to 4 words before one that ends it; its last word is the head ("a sewer level")
      const np = [];
      while (j < toks.length && np.length < 4 && !NP_END.has(toks[j]) && !DEFINITE.has(toks[j])) np.push(toks[j++]);
      let h = np.length - 1;
      while (h > 0 && TRANSPARENT.has(np[h])) h -= 1;
      const head = np[h];
      const hit = head ? KIND_WORDS.find(([re]) => re.test(head)) : null;
      if (!hit) continue;
      const middle = np.slice(0, h).filter((x) => !FILLER.has(x));
      // "a new boss for the dam": the place after it names it
      if (!middle.length && /^(?:for|in|at|on)$/.test(toks[j] ?? '')) {
        const after = toks.slice(j + 1, j + 3).find((x) => !FILLER.has(x) && !NP_END.has(x));
        if (after) middle.push(after);
      }
      const kind = hit[1];
      const slug = kind === 'level' || kind === 'area' ? kebabName(middle.join('-')) : middle.length ? kebabName([...middle, head].join('-')) : '';
      return { kind, slug: slug || null, word: head };
    }
  }
  return null;
}

/** The names a game already has (scene ids, locked leads, wiki pages under world/): a request naming one is no new scope. */
function knownNames(root: string) {
  const out = new Set();
  try {
    const r = readScenes(root);
    if (r.ok) for (const id of Object.keys(r.data?.scenes ?? {})) out.add(id);
  } catch {
    // no scenes
  }
  try {
    for (const s of lockedLeads(root).keys()) out.add(s);
  } catch {
    // no leads
  }
  try {
    let project = null;
    try {
      project = readProject(root);
    } catch {
      project = null;
    }
    const walk = (dir: string, depth: number) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory() && depth < 2) walk(path.join(dir, e.name), depth + 1);
        else if (e.name.endsWith('.md') && e.name !== 'index.md') out.add(e.name.slice(0, -3).toLowerCase());
      }
    };
    walk(path.join(wikiRootFor(root, project), 'world'), 0);
  } catch {
    // no world pages
  }
  return out;
}

/**
 * The one line a request that reads as a new level, area, … gets (pixelriver wiki request, the prompt hook); null when it
 * does not, or (with `root`) when its slug names a scene, a lead or a world page the game already has.
 */
export function scenePointer(words: string, { milestone = null, root = null }: { milestone?: string | null; root?: string | null } = {}) {
  const k = newScopeKind(words);
  if (!k) return null;
  if (root && k.slug && knownNames(root).has(k.slug)) return null;
  return `This reads as a new ${k.kind}: open its scoped expert pass (interview, lead, targets with regions, asset plan, reviews) with pixelriver scene open ${k.slug ?? '<slug>'} --kind ${k.kind} --title "<name>"${milestone ? ` --milestone ${milestone}` : ' --milestone M<n>'}; graybox and mechanics go ahead, its art waits for its lead (scene-pass.md).`;
}
