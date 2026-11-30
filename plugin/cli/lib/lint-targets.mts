// Game Targets lint rules (pixelriver-target-art references/game-targets.md), loaded by `pixelriver wiki lint` (wiki.mts
// LINT_MODULES):
//   targets-missing   target images in the wiki's art/targets/ but no Game Targets (no lock, or nothing accepted);
//   target-untasked   an accepted target linked to no plan task and not deferred with a reason;
//   targets-invalid   pixelriver/targets/game-targets.json that does not read (bad JSON, duplicate ids, a score out of range);
//   target-vague      an accepted or proposed target whose statement leans on a vague word with nothing measurable
//                     (no number, colour, size, position, count or named thing a capture can show);
//   targets-findings-open  findings still proposed: shown to the user by control level, answered before Finishing.
//   hero-missing      an importance-2+ target that names water, fire, hair, smoke and the like (any category but the
//                     non-rendered ones, a game's own slugs too) but links to no hero region (a technique list and a
//                     close-up state in scenes.json), so nothing caps a fog card that passes for water; the fix names
//                     its scene and region when known, or says to split a target that spans scenes (a warning;
//                     scene-hero.mts).
//   style-missing     a target is locked but pixelriver/project.json has no style: the look was chosen, the atlas style
//                     it is made in was never recorded (a warning).
//   style-drift       project.json's style and the `- Style:` line under `## Style` on art/direction.md differ (one of
//                     them missing, another style, or a project.json style that does not read; an id a style had
//                     before, styles.mts RENAMED_STYLE_IDS, is that style); a warning (game-style.mts).
//   palette-hex-shared one hex in two placed ramps of art/direction.md (Ramp families rows, Ramp steps lines): a warning,
//                     for a pixel-art game only (the pixel-art trait, the pixel kit in tools/pixel-kit, or a style drawn
//                     on a pixel grid: pixel-tools.mts pixelArtOf), whose nearest-colour snaps misfile a shared hex.
//   value-key-invalid a `- Value key (<state>): …` line on art/direction.md that pixel stats would not read or would misread
//                     (a part it does not know, the line wrapped, a bold or state-less item): an error at any stage.
// Warnings while building, errors at Finishing (warnings in an onboarded game). Target checks meeting Finishing 3's
// Target match are in wiki.mts (target-match-missing). The wiki is the one being linted (ctx.wikiDir; without it the project's own:
// game-targets.mts wikiRelOf), and each finding's path is wiki-relative.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { checkTargets, readTargets, TARGET_ART_REL, TARGETS_FILE, TARGETS_PAGE_REL, wikiRelOf } from './game-targets.mts';
import { heroMissing, heroMissingFix } from './scene-hero.mts';
import { count as countOf } from './output.mts';
import { DIRECTION_REL, STYLE_SECTION, directionStyle, readGameStyle } from './game-style.mts';
import { VALUE_KEY_GRAMMAR, currentStyleId, styleById, valueKeyLineProblems } from './styles.mts';
import { sharedRampHexes } from './sprite.mts';
import { pixelArtOf } from './pixel-tools.mts';

/** Whether the atlas has a style with this id; null when the atlas does not read (the styles commands say why). */
function atlasHas(id: string): boolean | null {
  try {
    return styleById(id) !== null;
  } catch {
    return null;
  }
}

/** Words that say nothing a capture can show on their own (pixelriver-target-art references/game-targets.md §5). */
export const VAGUE_WORDS = Object.freeze(['nice', 'cute', 'cool', 'good', 'great', 'clean', 'polished', 'juicy', 'vibrant', 'atmospheric', 'epic', 'detailed', 'modern', 'beautiful', 'awesome', 'stylish', 'appealing', 'engaging', 'immersive', 'fun']);
const VAGUE_RE = new RegExp(`\\b(${VAGUE_WORDS.join('|')})\\b`, 'i');
/** Something measurable: a number, a hex colour, a share or size, a position, a count word, a colour name. */
const MEASURABLE_RE = /\d|#[0-9a-f]{3,8}\b|\b(px|percent|half|third|quarter|left|right|top|bottom|centre|center|above|below|behind|every|each|outline|shadow|silhouette|red|orange|yellow|green|teal|blue|purple|violet|pink|brown|grey|gray|black|white|gold)\b/i;
const IMAGE_RE = /\.(png|jpe?g|webp)$/i;

type Finding = { path: string; rule: string; message: string; severity: 'error' | 'warning' | 'note' };
type Ctx = { root?: string; wikiDir?: string; project?: Record<string, any> | null; finishing?: boolean; stage?: string; readPage?: (rel: string) => { text: string } | null };

export function lintRules(ctx: Ctx): Finding[] {
  const root = ctx?.root;
  if (!root) return [];
  const project = ctx.project ?? null;
  const finishing = Boolean(ctx.finishing) || ctx.stage === 'finishing';
  const severity = finishing && project?.mode !== 'existing' ? 'error' : 'warning';
  const read = readTargets(root);
  if (!read.ok) {
    return [{ path: TARGETS_PAGE_REL, rule: 'targets-invalid', severity: 'error', message: `${TARGETS_FILE} does not read: ${read.problems.slice(0, 3).join('; ')}. Fix it by hand (or restore it from git); pixelriver targets list checks it` }];
  }
  const out: Finding[] = [];
  const dir = path.join(ctx.wikiDir ?? path.join(root, wikiRelOf(root, project)), TARGET_ART_REL);
  const images = existsSync(dir) ? readdirSync(dir).filter((n) => IMAGE_RE.test(n)) : [];
  const data = read.data;
  const check = checkTargets(data);
  if (images.length && (!data?.locks?.length || check.accepted === 0)) {
    out.push({ path: `${TARGET_ART_REL}/${images[0]}`, rule: 'targets-missing', severity, message: 'Target images exist but Game Targets do not: lock them (pixelriver targets lock) and write the list (pixelriver-target-art references/game-targets.md)' });
  }
  for (const t of data?.targets ?? []) {
    if (!['accepted', 'proposed'].includes(t.state)) continue;
    const word = VAGUE_RE.exec(t.statement)?.[1];
    if (word && !MEASURABLE_RE.test(t.statement)) out.push({ path: TARGETS_PAGE_REL, rule: 'target-vague', severity: 'warning', message: `${t.id}: "${word}" says nothing a capture can show: restate it with shapes, colours, sizes, positions or counts (add a corrected target under a new id with pixelriver targets add, then pixelriver targets set ${t.id} --state superseded --reason "restated")` });
  }
  if (check.openFindings.length) {
    out.push({ path: TARGETS_PAGE_REL, rule: 'targets-findings-open', severity, message: `${countOf(check.openFindings.length, 'finding')} still proposed (${check.openFindings.slice(0, 6).join(', ')}): show them to the user by control level (hands-off: accept them), then pixelriver targets set <id> --state accepted|dropped` });
  }
  for (const id of check.untasked) {
    out.push({ path: TARGETS_PAGE_REL, rule: 'target-untasked', severity, message: `${id} is accepted but linked to no plan task: cite ${id} in the line of the plan.md task that builds it and run pixelriver targets link (it links every cited id at once), or pixelriver targets set ${id} --task "<plan task>"; or --state deferred --reason "<why>"` });
  }
  for (const h of heroMissing(root)) {
    out.push({ path: TARGETS_PAGE_REL, rule: 'hero-missing', severity: 'warning', message: `${h.id} names ${h.word} at importance 2+ but no hero element judges it (a technique list and a close-up), so brightness alone can pass a fog card for it: ${heroMissingFix(h)}` });
  }
  out.push(...styleRules(ctx, { locked: Boolean(data?.locks?.length) }));
  out.push(...valueKeyRules(ctx));
  return out;
}

/** value-key-invalid: each value-key line of art/direction.md as pixel stats reads it (one line, the parts alone). */
function valueKeyRules(ctx: Ctx): Finding[] {
  const root = ctx.root;
  if (!root) return [];
  const text = directionText(ctx, ctx.wikiDir ?? path.join(root, wikiRelOf(root, ctx.project ?? null)));
  if (text === null) return [];
  const shape = `"- Value key (<state>): ${VALUE_KEY_GRAMMAR}" on one line (any of the parts, nothing else on the line; words about it go on the line above)`;
  // the snap that misfiles a shared hex is a pixel-art tool's: a vector, ink, paint or 3D game never runs one
  const shared = pixelArtOf(root, ctx.project ?? null).pixel !== true ? [] : sharedRampHexes(text).map((s) => ({ path: DIRECTION_REL, rule: 'palette-hex-shared', severity: 'warning' as const, message: `${DIRECTION_REL}: ${s.hex} is in the ramps ${s.ramps.join(' and ')}: a nearest-colour snap (sprite clean --palette, pal.fromImage, rimStats) files its pixels under one of them, so give each ramp its own hex (move one by a level)` }));
  return [...shared, ...valueKeyLineProblems(text).map((p) => ({ path: DIRECTION_REL, rule: 'value-key-invalid', severity: 'error' as const, message: `${DIRECTION_REL} line ${p.line}: the value key${p.state ? ` (${p.state})` : ''} ${p.problem}, so pixel stats ${/^is not in the shape/.test(p.problem) ? 'skips it' : 'holds the frame to no value key or misreads it'}: write it as ${shape}` }))];
}

/** The art direction page as the lint reads it (ctx.readPage), else from the wiki folder; null when there is none. */
function directionText(ctx: Ctx, wikiDir: string): string | null {
  if (ctx.readPage) return ctx.readPage(DIRECTION_REL)?.text ?? null;
  const file = path.join(wikiDir, ...DIRECTION_REL.split('/'));
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}

/** style-missing and style-drift: the game's style in project.json, against a locked target and the direction line. */
function styleRules(ctx: Ctx, { locked }: { locked: boolean }): Finding[] {
  const root = ctx.root;
  if (!root) return [];
  const read = readGameStyle(ctx.project ?? null);
  const text = directionText(ctx, ctx.wikiDir ?? path.join(root, wikiRelOf(root, ctx.project ?? null)));
  const line = text === null ? null : directionStyle(text);
  const where = `## ${STYLE_SECTION}`;
  // a line that names no atlas style: its id is no command's argument, so the fix names the right one
  if (line && atlasHas(line.id) === false) {
    const fix = read.state === 'ok' ? `pixelriver styles use ${read.style.id} rewrites it as project.json's style` : 'pixelriver styles use <id> rewrites it (pixelriver styles list prints the ids)';
    return [{ path: DIRECTION_REL, rule: 'style-drift', severity: 'warning', message: `${DIRECTION_REL} line ${line.line} names the style "${line.id}", which is no atlas style id: ${fix}` }];
  }
  if (read.state === 'none') {
    if (line) {
      return [{ path: DIRECTION_REL, rule: 'style-drift', severity: 'warning', message: `${DIRECTION_REL} names the style ${line.id} (line ${line.line}) but pixelriver/project.json has no style: pixelriver styles use ${line.id} records it in both (or pixelriver styles use <id> for another style)` }];
    }
    if (locked) {
      return [{ path: DIRECTION_REL, rule: 'style-missing', severity: 'warning', message: 'A target is locked but pixelriver/project.json has no style: record the atlas style the look is made in with pixelriver styles use <id> (pixelriver styles list prints the ids; the style the user picked in the Style Browser: pixelriver styles picks)' }];
    }
    return [];
  }
  if (read.state === 'invalid') {
    return [{ path: DIRECTION_REL, rule: 'style-drift', severity: 'warning', message: `pixelriver/project.json style does not read (${read.why}), so it cannot agree with ${DIRECTION_REL}: pixelriver styles use ${line?.id ?? '<id>'} writes both again` }];
  }
  const style = read.style;
  // a wiki with no direction page has no line to drift from
  if (text === null) return [];
  if (!line) {
    return [{ path: DIRECTION_REL, rule: 'style-drift', severity: 'warning', message: `pixelriver/project.json names the style ${style.id} but ${DIRECTION_REL} has no "- Style: ${style.id} (${style.name})" line under ${where}: pixelriver styles use ${style.id} writes it` }];
  }
  // compared as the ids of now: a renamed style's old id in one place and its new id in the other is the same style
  if (currentStyleId(line.id) !== currentStyleId(style.id)) {
    return [{ path: DIRECTION_REL, rule: 'style-drift', severity: 'warning', message: `${DIRECTION_REL} names the style ${line.id} (line ${line.line}) but pixelriver/project.json names ${style.id}: pixelriver styles use <the style the game is made in> writes both (pixelriver styles use ${style.id} keeps project.json's, pixelriver styles use ${line.id} the page's)` }];
  }
  return [];
}
