// A scene's Game Targets: the accepted targets a scene review scores (of the scene, of its regions, or drawn
// from its lead), and which lens group's reviewer scores each. A built-in category goes to its lens group; any other
// category (a game's own slug, such as "harbor") goes by the words of its statement (water, a guard or a
// throw to the moves reviewer, the HUD or a sound to the play reviewer, light or a hue to the frame reviewer, rock and
// walls to the world reviewer), else to the frame reviewer; a target linked to a hero region goes to the reviewer who judges the hero close-ups. No import of
// scene-record.mts here (it records these targets' scene pass): the group names are GROUP_CATEGORIES' keys.
import path from 'node:path';
import { readTargets } from './game-targets.mts';
import { HERO_CAPS } from './hero-rules.mts';
import { heroRegions, type Scene } from './scene-store.mts';

/** Game Target categories each lens group scores (scene-review.md's lenses: frame 01-04, world 05-08, moves 09-12, play 13-15). */
export const GROUP_CATEGORIES: Readonly<Record<string, readonly unknown[]>> = Object.freeze({
  frame: Object.freeze(['art-style', 'palette', 'composition', 'camera', 'lighting', 'sky', 'mood']),
  world: Object.freeze(['environments', 'terrain', 'architecture', 'vegetation', 'props', 'materials', 'features']),
  moves: Object.freeze(['characters', 'creatures', 'animation', 'vfx', 'performance']),
  play: Object.freeze(['ui', 'mechanics', 'audio']),
});
const GROUPS = Object.keys(GROUP_CATEGORIES);
/**
 * The words that route a target of any other category: the statement's first such word (its subject: "The shield
 * guard stands on the platform before the gate" is the moves reviewer's, "Weathered crates sit in the warm light"
 * the world reviewer's), else the category's own words, else the frame.
 */
export const ROUTE_WORDS: ReadonlyArray<readonly [string, RegExp]> = Object.freeze([
  ['play', /\b(hud|ui|menus?|buttons?|health ?bars?|ammo|crosshairs?|reticles?|prompts?|fonts?|icons?|sounds?|music|audio|sfx|voices?|controls?)\b/i],
  ['moves', /\b(water|waterfalls?|rivers?|falls|foam|spray|splash(?:es)?|mist|steam|smoke|fire|flames?|sparks?|explosions?|blasts?|muzzle|particles?|vfx|effects?|characters?|players?|enem(?:y|ies)|troopers?|soldiers?|guards?|boss(?:es)?|creatures?|monsters?|npcs?|animations?|animated|throws?|attacks?|reloads?|poses?|rigs?)\b/i],
  ['frame', /\b(light|lights|lighting|hues?|palette|colou?r grade|mood|composition|framing|camera|sky)\b/i],
  ['world', /\b(rocks?|caves?|caverns?|walls?|floors?|ceilings?|platforms?|walkways?|bridges?|truss(?:es)?|pipes?|crates?|props?|buildings?|terrain|ground|cliffs?|trees?|grass|materials?|textures?|concrete|steel|metal|wood|doors?|bulkheads?)\b/i],
]);

/**
 * The lens group whose reviewer scores a target: a hero region's target goes to `heroGroup`; a built-in category to its
 * group; any other category by its statement's words, else the frame.
 */
export function routeTarget(t: { category: unknown; statement?: unknown; region?: unknown }, { heroes = new Set(), heroGroup = 'moves' }: { heroes?: ReadonlySet<unknown>; heroGroup?: string } = {}) {
  if (typeof t.region === 'string' && heroes.has(t.region)) return heroGroup;
  const fixed = GROUPS.find((g) => GROUP_CATEGORIES[g].includes(t.category));
  if (fixed) return fixed;
  const first = (text: string) => {
    let best: { group: string; at: number } | null = null;
    for (const [group, re] of ROUTE_WORDS) {
      const m = re.exec(text);
      if (m && (!best || m.index < best.at)) best = { group, at: m.index };
    }
    return best?.group ?? null;
  };
  return first(String(t.statement ?? '')) ?? first(String(t.category ?? '').replace(/-/g, ' ')) ?? 'frame';
}

/** The scene's Game Targets: accepted ones of this scene (subject), of its regions, or drawn from its lead. */
export function sceneTargets(root: string, id: string, scene: Scene, leadRel: string | null) {
  const r = readTargets(root);
  if (!r.ok || !r.data) return [];
  const regions = new Set((scene.regions ?? []).map((x) => x.name));
  // heroRegions keeps only the regions with a hero block
  const heroes = new Map(heroRegions(scene).map((x) => [x.name, x.hero!.techniques]));
  const heroNames = new Set(heroes.keys());
  const leadName = leadRel ? path.posix.basename(leadRel).toLowerCase() : null;
  // drawn from the lead: a source of the lead's file name, however its path is written, but never a subject review's
  // image of that name (subjects/<slug>/play.png is not the play lead)
  const fromLead = (image: string) => {
    const p = image.replace(/\\/g, '/').toLowerCase();
    return path.posix.basename(p) === leadName && !/(?:^|\/)subjects\//.test(p);
  };
  return r.data.targets
    .filter((t) => t.state === 'accepted')
    .filter((t) => t.subject === id || (typeof t.region === 'string' && regions.has(t.region) && (!t.subject || t.subject === id)) || (leadName && typeof t.source?.image === 'string' && fromLead(t.source.image)))
    .map((t) => ({
      id: t.id,
      category: t.category,
      importance: t.importance,
      statement: t.statement,
      latest: t.scores?.length ? t.scores[t.scores.length - 1].score : null,
      ...(t.region ? { region: t.region } : {}),
      ...(t.region && heroes.has(t.region) ? { hero: { techniques: heroes.get(t.region)!, caps: { absent: HERO_CAPS.absent, partial: HERO_CAPS.partial } } } : {}),
      group: routeTarget(t, { heroes: heroNames }),
    }));
}

/**
 * Who scores each target in a packet: `reviewer`, its group when that group is in scope (a hero target: the hero
 * group's reviewer), else null. `unreviewed`: the targets no reviewer in scope scores (a scoped round, --lenses).
 * @param inScope the groups in scope
 * @param heroGroup the group that judges the hero close-ups
 */
export function assignReviewers(targets: ReturnType<typeof sceneTargets>, inScope: string[], heroGroup: string | null) {
  const out = targets.map((t) => ({ ...t, reviewer: t.hero && heroGroup ? heroGroup : inScope.includes(t.group) ? t.group : null }));
  return { targets: out, unreviewed: out.filter((t) => !t.reviewer).map((t) => t.id) };
}

/** The accepted target ids a scene's rounds score (its scene pass keeps their weighted score). */
export function sceneTargetIds(root: string, id: string, scene: Scene, leadRel: string | null) {
  try {
    return sceneTargets(root, id, scene, leadRel).map((t) => t.id);
  } catch {
    return [];
  }
}
