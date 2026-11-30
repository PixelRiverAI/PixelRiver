// Hero elements: a named region of a scene that carries a technique list and a
// close-up state in pixelriver/targets/scenes.json (`pixelriver scene regions <scene> --hero plunge --techniques "flow-map foam,
// normal waves, broken lamp reflections, impact churn, lit spray" --closeup hero-plunge`). The close-up set
// (closeups.mts) always captures its strip, and a hero score is capped by its techniques: at most 4 while any listed
// technique is absent, at most 7 while any is partial. A technique no one judged counts as absent: brightness alone
// can pass a fog card as water. Pure rules here (no store, no files): scene-hero.mts applies them.

import { isRecord } from './guards.mts';

/** What a check says of one of a hero's techniques. */
export type HeroStatus = 'present' | 'partial' | 'absent';
/** The highest score a hero may get while any technique has this status. */
export const HERO_CAPS = Object.freeze({ absent: 4, partial: 7, present: 10 });
export const MAX_TECHNIQUES = 12;
const MAX_TECHNIQUE = 80;
/**
 * Words in a target statement that make it a hero element's (lint `hero-missing`): water, fire, smoke, hair and kin.
 * Not the everyday senses, each told by the words right beside it: counted or enemy waves ("three waves of 5"), a
 * weapon or a player that fires ("fires a tracer", "fires every 2 s", "the player fires twin streams", "to fire", "rapid
 * fire", "fire rate"), "blaze" as a verb ("ticks blaze brighter": only "a blaze", "the roaring blaze" count), a splash
 * screen, the Steam store, page or Deck, and a sea, ocean or river "of" something (a figure of speech: "a sea of fog",
 * "an ocean of stars"; a "river of lava" still names lava). A fire or waves that are simply somewhere ("the fire at the
 * centre", "fires on the hills", "many waves roll in") stay hero words.
 */
export const HERO_WORDS_RE = new RegExp(String.raw`\b(water|waterfalls?|(?:rivers?|oceans?|seas?)(?!\s+of\b)|${[
  String.raw`(?<!\b(?:\d+|two|three|four|five|six|seven|eight|nine|ten|enemy|attack|zombie|monster)\s+)waves(?!\s+of\b)`,
  'rapids',
  'foam',
  'spray',
  String.raw`splash(?:es)?(?!\s+(?:screens?|pages?|art)\b)`,
  String.raw`(?<!\b(?:to|rapid|cease|ceasefire|auto|alt|primary|secondary)\s+)fire(?!\s+(?:a|an|rate|button|key|mode|once|twice)\b)`,
  String.raw`(?<!\b(?:player|ship|it|he|she|they|gun|turret|cannon|enemy|boss|weapon|tower|hero|character|mech|tank|that|which|who|also|then)\s+)fires(?!\s+(?:a|an|the|every|once|twice|\d+|twin|two|three|four|back|at|off|bullets?|lasers?|shots?|projectiles?|missiles?|rockets?|streams?|beams?|bolts?|bursts?|volleys?|salvos?|rounds?|darts?|arrows?|automatically|forward)\b)`,
  'flames?',
  // a noun only: after a determiner, with at most two words between that are no plural subject ("the roaring blaze",
  // "a ferocious blaze", "the enormous blaze": an ending in -us, -ss or -is is an adjective's; never "the ticks blaze
  // brighter" or "the lanterns blaze gold"), and no verb's continuation after it
  String.raw`(?<=\b(?:a|an|the|this|that|its|their|his|her|our|your)\s+(?:[a-z-]*(?:[a-rt-z-]|us|ss|is)\s+){0,2})blaze(?!\s+(?:brighter|bright|up|with|into|across|out|forth|through)\b)`,
  'embers?',
  'lava',
  'smoke',
  String.raw`steam(?!\s+(?:deck|page|store|achievements?|workshop|client|sale|overlay)\b)`,
  'hair',
  'fur',
].join('|')})\b`, 'i');
/** The light word right before embers in their own phrase: "neon embers", "pixel embers". */
const LIGHT_BEFORE_RE = /\b(?:neon|light|pixel|particle|laser|plasma|spark)\s+$/i;
/** The light words right after embers in their own phrase: "ember particles", "embers of (neon) light". */
const LIGHT_AFTER_RE = /^\s+(?:particles?\b|of\s+(?:[a-z-]+\s+)?(?:neon|light|particles?|plasma|pixels?)\b)/i;

/**
 * The first hero word in a target statement (HERO_WORDS_RE), or null. Embers tied to light in their own phrase ("neon
 * embers", "ember particles", "glowing embers of neon particles") are that style's light, not a fire, so they do not
 * count; glowing embers, or embers in a statement that names neon elsewhere, still do.
 */
export function heroWord(statement: string): string | null {
  for (const m of statement.matchAll(new RegExp(HERO_WORDS_RE.source, 'gi'))) {
    if (/^embers?$/i.test(m[1])) {
      const at = m.index + m[0].indexOf(m[1]);
      if (LIGHT_BEFORE_RE.test(statement.slice(0, at)) || LIGHT_AFTER_RE.test(statement.slice(at + m[1].length))) continue;
    }
    return m[1];
  }
  return null;
}

/**
 * Built-in target categories where such a word never names a rendered thing (a colour, a framing, a rule, a sound, a
 * frame time): skipped. Every other category counts, a game's own slugs too (such as a "harbor" waterfall).
 */
export const NOT_HERO_CATEGORIES = Object.freeze(['palette', 'camera', 'composition', 'features', 'ui', 'mechanics', 'audio', 'performance']);
/** Whole-look categories: a target of one that spans several scenes is the game's look, not one region's (not flagged). */
export const WHOLE_LOOK_CATEGORIES = Object.freeze(['mood', 'lighting', 'art-style']);

/** "Flow-map foam" and "flow map  foam" are one technique. */
export const techniqueKey = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** A technique list from "a, b; c" or an array: trimmed, empty ones and repeats dropped. */
export function parseTechniques(v: unknown): string[] {
  const list = Array.isArray(v) ? v : String(v ?? '').split(/[,;\n]/);
  const out: string[] = [];
  for (const raw of list) {
    const t = String(raw ?? '').replace(/\s+/g, ' ').trim();
    if (t && !out.some((x) => techniqueKey(x) === techniqueKey(t))) out.push(t);
  }
  return out;
}

/** The problems of a region's hero block (empty when it is valid or absent). */
export function heroProblems(hero: unknown, who: string): string[] {
  if (hero === undefined || hero === null) return [];
  if (!isRecord(hero)) return [`${who}: hero must be { techniques, closeup }`];
  const p = [];
  if (!Array.isArray(hero.techniques) || !hero.techniques.length || hero.techniques.length > MAX_TECHNIQUES || !hero.techniques.every((t) => typeof t === 'string' && t.trim() && t.length <= MAX_TECHNIQUE)) {
    p.push(`${who}: hero.techniques must list 1-${MAX_TECHNIQUES} techniques, each at most ${MAX_TECHNIQUE} characters (e.g. flow-map foam, normal waves)`);
  }
  if (hero.closeup !== undefined && hero.closeup !== null && !(typeof hero.closeup === 'string' && /^[\w.-]{1,60}$/.test(hero.closeup))) p.push(`${who}: hero.closeup must name the setup scenario that frames it up close (letters, digits, . _ -)`);
  if (hero.crop !== undefined && !(['region', 'frame'] as readonly unknown[]).includes(hero.crop)) p.push(`${who}: hero.crop must be region or frame`);
  return p;
}

/** A status word as reviewers write it: present (yes, done, shown), partial (some, weak), absent (no, missing). */
export function statusOf(v: unknown): HeroStatus | null {
  const s = String(v ?? '').trim().toLowerCase();
  if (/^(present|yes|done|shown|full|ok|true)$/.test(s)) return 'present';
  if (/^(partial|partly|some|weak|half)$/.test(s)) return 'partial';
  if (/^(absent|no|none|missing|false|not shown)$/.test(s)) return 'absent';
  return null;
}

/**
 * Every listed technique's status from what a reviewer wrote: `[{ name, status }]` or `{ name: status }`. A listed
 * technique with no status (or one not read) is absent; a technique the hero does not list is named in `unknown`.
 * @param listed the hero's techniques
 */
export function techniqueStatuses(listed: string[], given: unknown): { statuses: Record<string, HeroStatus>; unknown: string[]; unjudged: string[] } {
  const pairs = Array.isArray(given)
    ? given.filter(isRecord).map((t) => [t.name ?? t.technique ?? t.id, t.status ?? t.state])
    : isRecord(given) ? Object.entries(given) : [];
  const byKey = new Map(listed.map((t): [string, string] => [techniqueKey(t), t]));
  const statuses: Record<string, HeroStatus> = {};
  const unknown: string[] = [];
  for (const [name, st] of pairs) {
    const t = byKey.get(techniqueKey(name));
    if (!t) {
      if (String(name ?? '').trim()) unknown.push(String(name).slice(0, MAX_TECHNIQUE));
      continue;
    }
    const s = statusOf(st);
    if (s) statuses[t] = s;
  }
  const unjudged = listed.filter((t) => !statuses[t]);
  for (const t of unjudged) statuses[t] = 'absent';
  return { statuses, unknown, unjudged };
}

/** The cap the statuses put on a hero score, and the techniques that set it. */
export function heroCap(statuses: Record<string, HeroStatus>) {
  const absent = Object.keys(statuses).filter((t) => statuses[t] === 'absent');
  const partial = Object.keys(statuses).filter((t) => statuses[t] === 'partial');
  if (absent.length) return { cap: HERO_CAPS.absent, by: 'absent', techniques: absent };
  if (partial.length) return { cap: HERO_CAPS.partial, by: 'partial', techniques: partial };
  return { cap: HERO_CAPS.present, by: null, techniques: [] };
}

/** The refusal text for a hero score above its cap, or null when it is within it. */
export function capProblem(who: string, score: unknown, statuses: Record<string, HeroStatus>, { unjudged = [] }: { unjudged?: string[] } = {}) {
  const c = heroCap(statuses);
  if (!(typeof score === 'number') || score <= c.cap + 1e-9) return null;
  const names = c.techniques.slice(0, 4).join(', ');
  const why = c.by === 'absent' ? `${names} ${c.techniques.length === 1 ? 'is' : 'are'} absent${unjudged.length ? ` (${unjudged.slice(0, 3).join(', ')} not judged: a technique no one judged counts as absent)` : ''}` : `${names} ${c.techniques.length === 1 ? 'is' : 'are'} partial`;
  return `${who} scored ${score} while ${why}: a hero element scores at most ${HERO_CAPS.absent} while a listed technique is absent and at most ${HERO_CAPS.partial} while one is partial; score it ${c.cap} or lower, or show the technique in its close-up first`;
}
