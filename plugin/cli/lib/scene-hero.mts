// Hero elements against the stores: which Game Target belongs to which hero region (a target's optional `region`,
// with its `subject` naming the scene when two scenes share a region name), the hero scores a scene review gives
// (`heroes` in a lens file or review.json), the cap on Game Target scores (`pixelriver targets score`, and the target pass a
// scene record writes), and the lint rule for a water/fire/hair/smoke target with no hero block. The rules
// themselves (caps, statuses) are hero-rules.mts.
import { readTargets } from './game-targets.mts';
import type { Target } from './game-targets.mts';
import { capProblem, heroCap, heroWord, NOT_HERO_CATEGORIES, techniqueStatuses, WHOLE_LOOK_CATEGORIES } from './hero-rules.mts';
import { heroRegions, readScenes } from './scene-store.mts';
import type { SceneHero, SceneRegion, ScenesData } from './scene-store.mts';
import { field, isRecord } from './guards.mts';

const clip = (s: unknown, n: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/**
 * The hero region a target belongs to: its `region` in its `subject` scene, else in the one scene that has a hero
 * region of that name. Null when it names none (or a plain region).
 */
export function heroOfTarget(scenes: ScenesData | null, target: { region?: string | null; subject?: string | null }): { scene: string; region: SceneRegion & { hero: SceneHero } } | null {
  if (!scenes || typeof target?.region !== 'string') return null;
  const ids = target.subject && scenes.scenes[target.subject] ? [target.subject] : Object.keys(scenes.scenes);
  for (const id of ids) {
    const r = heroRegions(scenes.scenes[id]).find((x) => x.name === target.region);
    // heroRegions keeps only the regions with a hero block
    if (r) return { scene: id, region: r as SceneRegion & { hero: SceneHero } };
  }
  return null;
}

type JudgedRound = { n: number; heroes?: Record<string, unknown> | null };

/** The latest recorded round's judgement of a hero region in a scene: its technique statuses, or null. */
export function latestHeroJudgement(scene: { rounds?: JudgedRound[] } | null | undefined, name: string) {
  const rounds = [...(scene?.rounds ?? [])].sort((a, b) => b.n - a.n);
  for (const r of rounds) {
    const h = r.heroes?.[name];
    if (isRecord(h) && isRecord(h.techniques)) return { round: r.n, statuses: h.techniques };
  }
  return null;
}

type ReviewHero = { score: number | null; techniques: Record<string, string>; cap: number; motion?: string };

/**
 * Check a review's hero scores against the scene's hero regions: each { region, score, techniques } entry (from any
 * group), every listed technique given a status (a missing one is absent), the score within its cap. Returns the
 * round's heroes and the problems (a refusal: score above its cap, an unknown region) and notes (unknown techniques,
 * hero regions no reviewer scored).
 */
export function checkReviewHeroes(scene: Parameters<typeof heroRegions>[0], entries: unknown[]): { heroes: Record<string, ReviewHero>; problems: string[]; notes: string[] } {
  const regions = heroRegions(scene);
  const heroes: Record<string, ReviewHero> = {};
  const problems: string[] = [];
  const notes: string[] = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!isRecord(e)) continue;
    const name = String(e.region ?? e.name ?? '').trim();
    const r = regions.find((x) => x.name === name);
    if (!r) {
      problems.push(`hero "${clip(name, 40)}" is not a hero region of this scene${regions.length ? ` (hero regions: ${regions.map((x) => x.name).join(', ')})` : ' (it has none)'}`);
      continue;
    }
    if (heroes[name]) {
      problems.push(`hero ${name} is scored twice`);
      continue;
    }
    const score = typeof e.score === 'string' && e.score.trim() !== '' ? Number(e.score) : e.score;
    if (score !== undefined && score !== null && !(typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 10)) {
      problems.push(`hero ${name}: the score must be 0-10`);
      continue;
    }
    // heroRegions keeps only the regions with a hero block
    const t = techniqueStatuses(r.hero!.techniques, e.techniques);
    if (t.unknown.length) notes.push(`hero ${name}: ${t.unknown.slice(0, 3).join(', ')} ${t.unknown.length === 1 ? 'is' : 'are'} not in its technique list (${r.hero!.techniques.join(', ')}): left out`);
    const bad = typeof score === 'number' ? capProblem(`hero ${name}`, score, t.statuses, { unjudged: t.unjudged }) : null;
    if (bad) problems.push(bad);
    heroes[name] = { score: typeof score === 'number' ? score : null, techniques: t.statuses, cap: heroCap(t.statuses).cap, ...(typeof e.motion === 'string' ? { motion: clip(e.motion, 40) } : {}) };
  }
  const unscored = regions.filter((r) => !heroes[r.name]).map((r) => r.name);
  if (unscored.length) notes.push(`hero ${unscored.join(', ')} not scored this round: judge each listed technique in its close-up (closeups/hero-<name>-strip.png) next round`);
  return { heroes, problems, notes };
}

/**
 * The refusals for Game Target scores above a hero's cap: a target whose region is a hero region is capped by the
 * technique statuses the score entry gives (`techniques`), else this round's hero judgement (`roundHeroes`, a scene
 * record), else the scene's latest recorded round; with none, its techniques are unjudged and nothing caps it.
 */
export function targetHeroProblems(root: string, scores: Array<Record<string, any>>, opts: { roundHeroes?: Record<string, { techniques?: unknown }> | null; sceneId?: string | null } = {}): string[] {
  return heroCapsOver(root, scores, opts).map((x) => x.text);
}

/**
 * Each Game Target score above its hero's cap (targetHeroProblems' rule) with what it is capped at and why.
 */
export function heroCapsOver(root: string, scores: unknown, opts: { roundHeroes?: Record<string, { techniques?: unknown }> | null; sceneId?: string | null } = {}): Array<{ id: string; score: number; cap: number; by: string | null; techniques: string[]; hero: string; from: string; text: string }> {
  return heroJudgements(root, scores, opts).over;
}

/**
 * The hero targets among some scores: `over`, each score above the cap its judged techniques set (with the cap and
 * why); `unjudged`, each whose techniques nobody judged (no statuses in the score, no scene round): no cap applies to
 * those, since nobody was asked to judge them (a hero defined while a check ran), and the next check judges them.
 */
export function heroJudgements(root: string, scores: unknown, { roundHeroes = null, sceneId = null }: { roundHeroes?: Record<string, { techniques?: unknown }> | null; sceneId?: string | null } = {}): {
  over: Array<{ id: string; score: number; cap: number; by: string | null; techniques: string[]; hero: string; from: string; text: string }>;
  unjudged: Array<{ id: string; score: number; hero: string; techniques: string[] }>;
} {
  const t = readTargets(root);
  const s = readScenes(root);
  if (!t.ok || !t.data || !s.ok || !s.data) return { over: [], unjudged: [] };
  const byId: ReadonlyMap<unknown, Target> = new Map(t.data.targets.map((x) => [x.id, x]));
  const out: Array<{ id: string; score: number; cap: number; by: string | null; techniques: string[]; hero: string; from: string; text: string }> = [];
  const unjudged: Array<{ id: string; score: number; hero: string; techniques: string[] }> = [];
  for (const sc of Array.isArray(scores) ? scores : []) {
    if (!isRecord(sc) || typeof sc.score !== 'number') continue;
    const target = byId.get(sc.id);
    const hero = target ? heroOfTarget(s.data, target) : null;
    if (!hero) continue;
    const listed = hero.region.hero.techniques;
    let given = sc.techniques;
    let from = 'the score';
    if (given === undefined && roundHeroes && (!sceneId || sceneId === hero.scene) && roundHeroes[hero.region.name]) {
      given = roundHeroes[hero.region.name].techniques;
      from = 'this round';
    }
    if (given === undefined) {
      const j = latestHeroJudgement(s.data.scenes[hero.scene], hero.region.name);
      if (j) {
        given = j.statuses;
        from = `round ${j.round}`;
      }
    }
    // sc.id found its target in byId: it is that target's id
    if (given === undefined) {
      unjudged.push({ id: sc.id as string, score: sc.score, hero: `${hero.scene}/${hero.region.name}`, techniques: [...listed] });
      continue;
    }
    const st = techniqueStatuses(listed, given);
    const bad = capProblem(`${sc.id} (hero ${hero.scene}/${hero.region.name}, statuses from ${from})`, sc.score, st.statuses, { unjudged: st.unjudged });
    if (!bad) continue;
    const c = heroCap(st.statuses);
    out.push({ id: sc.id as string, score: sc.score, cap: c.cap, by: c.by, techniques: c.techniques, hero: `${hero.scene}/${hero.region.name}`, from, text: bad });
  }
  return { over: out, unjudged };
}

/**
 * `pixelriver targets score`'s hero rule: each score above its hero's cap is recorded AT the cap (never refused whole: one
 * hero target over its cap must not throw away a target check's other scores), its gap saying so. The cap needs a
 * judgement of the techniques (statuses in the score, or a scene round): a hero target nobody judged keeps the
 * scorer's number, marked `techniquesUnjudged` (the target stays open until a check judges them).
 */
export function capHeroScores<T>(root: string, scores: T[], opts: { roundHeroes?: Record<string, { techniques?: unknown }> | null; sceneId?: string | null } = {}): { scores: T[]; capped: ReturnType<typeof heroCapsOver>; unjudged: ReturnType<typeof heroJudgements>['unjudged'] } {
  const { over: capped, unjudged } = heroJudgements(root, scores, opts);
  if (!capped.length && !unjudged.length) return { scores, capped, unjudged };
  const byId = new Map(capped.map((c) => [c.id, c]));
  const open = new Set(unjudged.map((u) => u.id));
  const out = (Array.isArray(scores) ? scores : []).map((sc): T => {
    if (!isRecord(sc) || typeof sc.id !== 'string') return sc;
    if (open.has(sc.id)) return { ...sc, techniquesUnjudged: true };
    const c = byId.get(sc.id);
    if (!c) return sc;
    const why = `capped at ${c.cap} from ${c.score}: ${c.techniques.slice(0, 3).join(', ')}${c.techniques.length > 3 ? ', …' : ''} ${c.by === 'absent' ? 'absent' : 'partial'}`;
    // the reviewer's gap first, as much of it as fits beside why it was capped (none when fewer than 24 characters of it
    // would fit: a gap cut to a word or two reads as nothing)
    const room = 296 - why.length;
    const gap = typeof sc.gap === 'string' && sc.gap.trim() && room >= 24 ? `${clip(sc.gap, room)} (${why})` : why;
    return { ...sc, score: c.cap, gap: clip(gap, 300) };
  });
  return { scores: out, capped, unjudged };
}

/** A "(region: waterfall)" hint in a statement (a slug only), or null. */
export const regionHint = (statement: unknown) => /\(region:\s*([a-z0-9]+(?:-[a-z0-9]+)*)\s*\)/i.exec(String(statement ?? ''))?.[1]?.toLowerCase() ?? null;

/** The scenes a statement names by their id or lead state ("Harbor Dusk" for harbor-dusk), in store order. */
export function scenesNamed(scenes: { scenes?: Record<string, unknown> } | null | undefined, statement: unknown) {
  const text = String(statement ?? '');
  const out: string[] = [];
  for (const [id, sc] of Object.entries(scenes?.scenes ?? {})) {
    // the filter keeps the non-empty strings
    const words = [...new Set([id, field(sc, 'fromState')].filter((w) => typeof w === 'string' && w) as string[])];
    if (words.some((w) => new RegExp(`(^|[^a-z0-9])${w.split('-').join('[\\s_-]+')}($|[^a-z0-9])`, 'i').test(text))) out.push(id);
  }
  return out;
}

type HeroMissing = { id: string; word: string; region: string | null; scene: string | null; regionExists: boolean; regionHero: boolean; linked: boolean; split: string[] | null };

/**
 * Lint `hero-missing`: an accepted or proposed target of importance 2+ that names water, fire, hair, smoke and the
 * like (any category but the non-rendered ones: a game's own slugs count) but links to no hero region, so nothing caps a
 * fog card that passes for water. Each comes with what fixes it: its scene and region when known (the target's
 * `region`/`subject`, a "(region: x)" hint in its statement, the one scene with that region, or the one scene it
 * names); a target that names several scenes is to be split per scene, except a whole-look one (mood, lighting, art
 * style across scenes), which no region judges and which is not flagged.
 */
export function heroMissing(root: string): HeroMissing[] {
  const t = readTargets(root);
  if (!t.ok || !t.data) return [];
  const s = readScenes(root);
  const scenes = s.ok ? s.data : null;
  const out: HeroMissing[] = [];
  for (const x of t.data.targets) {
    if (!['accepted', 'proposed'].includes(x.state) || !(x.importance >= 2) || NOT_HERO_CATEGORIES.includes(x.category)) continue;
    const word = heroWord(String(x.statement ?? ''));
    if (!word) continue;
    if (heroOfTarget(scenes, x)) continue;
    const named = scenesNamed(scenes, x.statement);
    if (named.length >= 2 && !x.subject) {
      if (WHOLE_LOOK_CATEGORIES.includes(x.category)) continue;
      out.push({ id: x.id, word: word.toLowerCase(), region: null, scene: null, regionExists: false, regionHero: false, linked: false, split: named });
      continue;
    }
    const region = typeof x.region === 'string' ? x.region : regionHint(x.statement);
    const all = Object.entries(scenes?.scenes ?? {});
    const withRegion = region ? all.filter(([, sc]) => (sc.regions ?? []).some((r) => r.name === region)).map(([id]) => id) : [];
    const scene = (x.subject && scenes?.scenes?.[x.subject] ? x.subject : null) ?? (withRegion.length === 1 ? withRegion[0] : null) ?? (named.length === 1 ? named[0] : null);
    // a scene is found only among the scenes read (its subject's, withRegion's, scenesNamed's), and r only with a scene
    const r = scene && region ? (scenes!.scenes[scene].regions ?? []).find((y) => y.name === region) : null;
    out.push({ id: x.id, word: word.toLowerCase(), region, scene, regionExists: Boolean(r), regionHero: Boolean(r && heroRegions(scenes!.scenes[scene!]).includes(r)), linked: typeof x.region === 'string', split: null });
  }
  return out;
}

/** The fix line of a `hero-missing` finding: the commands that make its region a hero and link the target to it. */
export function heroMissingFix(h: HeroMissing) {
  if (h.split) return `it names ${h.word} in ${h.split.length} scenes (${h.split.join(', ')}), and one hero region cannot judge that: split it into one target per scene (pixelriver targets add, then pixelriver targets set ${h.id} --state superseded --reason "split per scene"), each linked to its scene's hero region (pixelriver targets set <id> --region <name> --subject <scene>)`;
  const sc = h.scene ?? '<scene>';
  const link = `pixelriver targets set ${h.id} --region ${h.region ?? '<name>'} --subject ${sc}`;
  // --crop region: a close-up of a general play state cropped to the whole frame shows nothing of the hero, and several
  // heroes on one state come out as the same picture; a state that frames the hero up close needs no crop (a region
  // crop takes the region's rect on the lead's framing: closeups.mts heroRect)
  const hero = (name: string) => `pixelriver scene regions ${sc} --hero ${name} --techniques "<technique>, <technique>, …" --closeup <setup scenario> (add --crop region when that state shows the whole scene; leave it out for a state that frames the hero up close)`;
  // a check already running scored without the techniques: the cap applies once a check or a scene round judges them
  const capped = '; its linked targets are capped by their techniques from the next target check (or scene round) that judges them, not in one already running';
  if (h.region && h.regionHero) return `link it to its hero region: ${link}${capped}`;
  if (h.region && h.regionExists) return `make ${sc}/${h.region} a hero: ${hero(h.region)}${h.linked ? '' : `, then ${link}`}${capped}`;
  if (h.region) return `name its region and make it a hero: pixelriver scene regions ${sc} --add ${h.region}=x,y,w,h --px, then ${hero(h.region)}, then ${link}${capped}`;
  return `name its region and make it a hero: pixelriver scene regions ${sc} --add <name>=x,y,w,h --px, then ${hero('<name>')}, then ${link}${capped}`;
}
