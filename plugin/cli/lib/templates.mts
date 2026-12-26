// Wiki templates: loads plugin/templates/** and falls back to a minimal built-in set
// when plugin/templates/wiki/manifest.json is absent.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { errorMessage } from './guards.mts';
import { TEMPLATES_ROOT } from './paths.mts';

export type TemplateSet = { source: 'plugin'|'builtin', root: string|null, standard: string[], templates: Record<string,string>,
  warnings: string[], read(rel: string): string|null, templateFor(type: string): { path: string, text: string }|null,
  agentsBlock(): string };

/**
 * Templates root: explicit option, else env PIXELRIVER_TEMPLATES_DIR (testing / integration checks), else plugin/templates.
 */
export function loadTemplates({ templatesRoot = process.env.PIXELRIVER_TEMPLATES_DIR || TEMPLATES_ROOT }: { templatesRoot?: string } = {}): TemplateSet {
  const manifestPath = path.join(templatesRoot, 'wiki', 'manifest.json');
  const warnings = [];
  let manifest = null;
  if (existsSync(manifestPath)) {
    try {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
      if (!Array.isArray(manifest?.standard)) throw new Error('"standard" must be an array');
    } catch (err) {
      warnings.push(`Ignoring invalid ${manifestPath}: ${errorMessage(err)}; using built-in templates`);
      manifest = null;
    }
  }
  const builtin = builtinSet();
  if (!manifest) return makeSet('builtin', null, builtin.standard, builtin.templates, (rel: string) => builtin.files[rel] ?? null, () => BUILTIN_AGENTS_BLOCK, warnings);

  const wikiRoot = path.join(templatesRoot, 'wiki');
  const read = (rel: string) => {
    const abs = path.join(wikiRoot, rel);
    if (existsSync(abs)) return readFileSync(abs, 'utf8');
    return builtin.files[rel] ?? null;
  };
  const block = () => {
    const abs = path.join(templatesRoot, 'agents-block.md');
    return existsSync(abs) ? readFileSync(abs, 'utf8') : BUILTIN_AGENTS_BLOCK;
  };
  const templates = manifest.templates && typeof manifest.templates === 'object' ? manifest.templates : {};
  return makeSet('plugin', templatesRoot, manifest.standard.filter((s: unknown) => typeof s === 'string'), templates, read, block, warnings);
}

function makeSet(source: TemplateSet['source'], root: string | null, standard: string[], templates: Record<string, string>, read: (rel: string) => string | null, agentsBlock: () => string, warnings: string[]): TemplateSet {
  return {
    source,
    root,
    standard,
    templates,
    warnings,
    read,
    agentsBlock,
    templateFor(type: string) {
      if (!type) return null;
      const key = Object.keys(templates).find((k) => k.toLowerCase() === String(type).toLowerCase());
      if (!key) return null;
      const text = read(templates[key]);
      return text === null ? null : { path: templates[key], text };
    },
  };
}

/** True for standard entries that denote a generated index only (e.g. "decisions/" or "decisions/index.md"). */
export function isIndexEntry(entry: string) {
  return entry.endsWith('/') || entry === 'index.md' || entry.endsWith('/index.md');
}

const PLACEHOLDER_RE = /\{\{\s*(\w+)\s*\}\}/g;

/**
 * Fill {{placeholders}}. Inside YAML frontmatter values are escaped for their quoting context so
 * titles like `Kaiju: "Defense"` stay valid YAML. Unknown placeholders are left untouched.
 */
export function fillTemplate(text: string, vars: Record<string, string>) {
  const src = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = src.split('\n');
  if (!/^---[ \t]*$/.test(lines[0])) return fillRaw(src, vars);
  let close = -1;
  for (let i = 1; i < lines.length; i++) {
    if (/^(---|\.\.\.)[ \t]*$/.test(lines[i])) {
      close = i;
      break;
    }
  }
  if (close < 0) return fillRaw(src, vars);
  const fm = [];
  let blockIndent = -1; // indentation of a `key: |` / `key: >` line whose continuation we are inside
  for (const line of lines.slice(1, close)) {
    const indent = /^[ \t]*/.exec(line)![0].length; // the pattern matches the empty string, so it always matches
    if (blockIndent >= 0) {
      if (line.trim() === '' || indent > blockIndent) {
        fm.push(fillRaw(line, vars)); // block scalar content is literal text: never quote
        continue;
      }
      blockIndent = -1;
    }
    fm.push(fillYamlLine(line, vars));
    if (/:[ \t]*[|>][-+0-9]*[ \t]*(#.*)?$/.test(line)) blockIndent = indent;
  }
  const body = fillRaw(lines.slice(close + 1).join('\n'), vars);
  return [lines[0], ...fm, lines[close]].join('\n') + '\n' + body;
}

function knownValue(vars: Record<string, string>, name: string) {
  return Object.hasOwn(vars, name) && vars[name] != null ? String(vars[name]) : null;
}

function fillRaw(text: string, vars: Record<string, string>) {
  return text.replace(PLACEHOLDER_RE, (m: string, name: string) => knownValue(vars, name) ?? m);
}

function hasKnownPlaceholder(text: string, vars: Record<string, string>) {
  for (const m of text.matchAll(PLACEHOLDER_RE)) if (knownValue(vars, m[1]) !== null) return true;
  return false;
}

const LINE_RE = /^(\s*(?:-[ \t]+)?(?:[A-Za-z0-9_.-]+:[ \t]+)?)(.*?)([ \t]*)$/;

/**
 * Fill one frontmatter line. A bare scalar value is filled and quoted as a whole; otherwise each
 * placeholder is encoded for its own context: inside "…" → JSON-escaped, inside '…' → '' doubled,
 * bare inside a flow collection → a JSON string.
 */
function fillYamlLine(line: string, vars: Record<string, string>) {
  if (!hasKnownPlaceholder(line, vars)) return line;
  const m = LINE_RE.exec(line);
  if (!m) return fillRaw(line, vars);
  const [, prefix, value, trail] = m;
  const first = value[0];
  if (first !== '"' && first !== "'" && first !== '[' && first !== '{') {
    return prefix + JSON.stringify(fillRaw(value, vars)) + trail;
  }
  return prefix + fillScanned(value, vars) + trail;
}

function fillScanned(value: string, vars: Record<string, string>) {
  let out = '';
  let quote = null; // '"' | "'" | null
  let prevSignificant = ''; // last non-space char outside quotes
  let i = 0;
  while (i < value.length) {
    if (value.startsWith('{{', i)) {
      const m = /^\{\{\s*(\w+)\s*\}\}/.exec(value.slice(i));
      const v = m ? knownValue(vars, m[1]) : null;
      if (v !== null) {
        if (quote === '"') out += JSON.stringify(v).slice(1, -1);
        else if (quote === "'") out += v.replace(/'/g, "''");
        else {
          out += JSON.stringify(v);
          prevSignificant = '"';
        }
        i += m![0].length; // v is not null only when m matched
        continue;
      }
    }
    const ch = value[i];
    if (quote === '"') {
      if (ch === '\\' && i + 1 < value.length) {
        out += value.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (ch === '"') quote = null;
    } else if (quote === "'") {
      if (ch === "'") {
        if (value[i + 1] === "'") {
          out += "''";
          i += 2;
          continue;
        }
        quote = null;
      }
    } else if ((ch === '"' || ch === "'") && ['', '[', '{', ',', ':'].includes(prevSignificant)) {
      quote = ch; // a quote only opens a scalar at the start of a flow token
    } else if (!/\s/.test(ch)) {
      prevSignificant = ch;
    }
    out += ch;
    i += 1;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Built-in fallback set (minimal versions of the wiki pages; plugin/templates/wiki holds the real ones).

/** A section of a page: its heading, then its hint (a line of text, or a list of lines for a section with fixed text). */
type Section = [string, string | string[]];
type StandardDef = [string, string, string, string, string[], Section[]];

const GENERATED = 'generated:\n  by: "{{generated_by}}"\n  at: "{{datetime}}"';

/** A hint that is already a placeholder for a section filled at Finishing ("Not run yet (…)", "Not filled yet (…)"). */
export const LATER_RE = /^Not (?:run|filled) yet \(/;

function pageText({ type, title, description, tags, sections, intro = '' }: { type: string; title: string; description: string; tags: string[]; sections: Section[]; intro?: string }) {
  const fm = [
    '---',
    `type: ${type}`,
    `title: ${title.includes('{{') ? title : JSON.stringify(title)}`,
    `description: ${JSON.stringify(description)}`,
    `tags: [${tags.join(', ')}]`,
    'status: draft',
    GENERATED,
    '---',
  ].join('\n');
  const heading = title.includes('{{') ? title.replace(/^"|"$/g, '') : title;
  const parts = [`# ${heading}`, ''];
  if (intro) parts.push(intro, '');
  // a section filled only at Finishing carries a plain placeholder, not a marker (todo-unfilled would flag it earlier);
  // a list of lines is the section's fixed text (plan.md's Finishing tasks)
  for (const [h, hint] of sections) parts.push(`## ${h}`, '', Array.isArray(hint) ? hint.join('\n') : LATER_RE.test(hint) ? hint : `TODO(pixelriver): ${hint}`, '');
  parts.push('## Open questions', '');
  return `${fm}\n${parts.join('\n')}`;
}

/** The line under plan.md's `## Finishing` (templates/wiki/plan.md says the same). */
export const FINISHING_INTRO = 'The fixed last milestone of every plan, after the last M<n>: tick each task with its evidence (pixelriver wiki tick plan.md "<task>" --evidence <ref…>), or mark one that does not apply to this game n/a (pixelriver wiki tick plan.md "<task>" --na "<why>").';
/** The tasks of plan.md's fixed `## Finishing` milestone, in order (templates/wiki/plan.md lists the same). */
export const FINISHING_TASKS = Object.freeze([
  'Asset pass and target match at every screen size (pixelriver playtest --sizes auto) — accept: no placeholder art, every size readable in the captures, and pixelriver targets check complete (a game without Game Targets: art/direction.md ## Target match filled)',
  'Critic rounds, as many as the time allows (pixelriver budget) — accept: polish/juice.md ## Critic pass has every dimension at the bar, or fresh critics judged the fixes and the rest are known gaps',
  "Fun pass: its top change built — accept: the change is in the game and the next critic round rates it (n/a when pixelriver budget says the fun pass is off)",
  'Correctness review — accept: pixelriver review status shows 0 open findings',
  'Ship checks — accept: pixelriver ship-check passes',
  'Done audit — accept: tech/verification.md ## Done audit ends "Result: pass"',
  'Final note written and the game started for the owner — accept: game.md ## Final note (pixelriver wiki note final) and the URL given',
]);

// Mirrors templates/wiki (page list, types, titles and section headings); keep the two in step. The hints are
// shorter.
// [path, type, title, description, tags, [[heading, hint], …]]
const STANDARD_DEFS: StandardDef[] = [
  ['design/concept.md', 'Concept', 'Concept', 'Hook, player fantasy, references, audience, tone and pillar rationale.', ['design', 'concept'], [
    ['Hook', 'the one-sentence hook that makes someone want to play.'],
    ['Player fantasy', 'what the player gets to be or do.'],
    ['References and inspirations', 'per named game or film. Take: what this game wants from it. Keep: for a named reference game, what stays from it (camera, layout, rules); each departure the user chose gets a `[^interview]` footnote. Do not take: what would make this a copy.'],
    ['Audience', 'who it is for and where they play (device, session length).'],
    ['Tone', 'mood words plus one concrete example scene.'],
    ['Pillars rationale', 'why each pillar on the game page matters.'],
  ]],
  ['design/core-loop.md', 'Core Loop', 'Core loop', 'Verbs, moment-to-moment and session loops, win/lose, first 30 seconds.', ['design', 'core-loop', 'gameplay'], [
    ['Verbs', 'the player verbs (move, jump, shoot, place...).'],
    ['Moment-to-moment loop', 'what the player does every few seconds.'],
    ['Session loop', 'what one run/level/session looks like start to end.'],
    ['Meta and progression', 'what carries over between sessions.'],
    ['Win and lose', 'exact win and lose conditions and what happens next.'],
    ['The first 30 seconds', "second-by-second description of a new player's first 30 seconds."],
  ]],
  ['design/scope.md', 'Scope', 'Scope', 'Shape of work, target playtime, in/out, review points and Definition of Done.', ['design', 'scope', 'planning'], [
    ['Shape of work', 'demo / vertical slice / full game / staged / exploration.'],
    ['Target playtime', 'minutes of play for a first full playthrough, and the time budget as in pixelriver/project.json budget, only when the user named a time, else "No time budget".'],
    ['Asked for', 'every concrete thing the user asked for, with [^interview] footnotes.'],
    ['Capped by the brief', 'the critic dimensions (contentVariety, progressionGoals, completeness) the user\'s own quoted words cap, or None.'],
    ['Signature hook', 'the one thing that makes this more than the reference game it resembles, and the main mode (behind the big Play button) it lives in.'],
    ['In', 'features and content that are in scope.'],
    ['Out', 'things explicitly out of scope.'],
    ['Involvement and review points', 'when the user wants to review and how hands-on they are.'],
    ['Assumptions', 'defaults chosen without asking, each marked as an assumption.'],
    ['Definition of Done', 'checkable criteria that mean the game is finished.'],
  ]],
  ['design/controls.md', 'Controls', 'Controls', 'Input map and feel parameters.', ['design', 'controls', 'input', 'game-feel'], [
    ['Input map', 'keyboard / mouse / gamepad / touch bindings per action (web: all four; n/a only as the user\'s quoted opt-out with [^interview]).'],
    ['Orientation', 'one line: Orientation: landscape, portrait or any, chosen from the camera (pixelriver scaffold --orientation records it).'],
    ['Feel parameters', 'speeds, acceleration, jump buffer, coyote time (numbers).'],
  ]],
  ['design/progression.md', 'Progression', 'Progression', 'Content roster with counts, authored sequence, goals, difficulty curve, economy, minutes per segment, gameplay checklist.', ['design', 'progression', 'content', 'difficulty', 'goals'], [
    ['Content roster', 'a table "| Kind | Count | Members and how each changes play |" with at least 3 kinds (threats, tools, pickups, places, puzzles, characters, bosses; never cosmetic skins); counts are the user\'s own numbers where given, else at least the genre\'s floor; a kind the players would miss left out only with "design reason:" in design/scope.md Out, or a line "minimal-by-request: <the user\'s words>".'],
    ['Content list', 'the authored levels / waves / stages in order, what makes each different, which roster members each introduces.'],
    ['Goals', 'what the player works toward minute by minute (a stage, a medal, an unlock, a find, a scene); what persists.'],
    ['Difficulty curve', 'how challenge ramps and where it breathes, and a table "| Band | Target clumsy-bot outcome | Measured | Knobs |" with measured bot sweeps (several seeds) per band.'],
    ['Economy and upgrades', 'currencies, costs, upgrades (numbers).'],
    ['Estimated minutes per segment', 'estimated minutes per level/segment.'],
    ['Gameplay checklist', 'at least 6 "- [ ] <claim with numbers>" items from the pixelriver-polish gameplay catalog, ticked with evidence.'],
  ]],
  ['art/direction.md', 'Art Direction', 'Art direction', 'Palette, camera, sizes, silhouettes, lighting, animation, typography, avoid-list, target frames.', ['art', 'visual', 'direction'], [
    ['Style', 'the atlas style as `- Style: <id> (<name>)`, written by `pixelriver styles use`.'],
    ['Palette', 'four layers: Key (value band, hues, value keys per state), Ramp families by purpose (anchors, steps, where used, value range, never), Ramp steps (every #RRGGBB step), Hierarchy rules, Reserved signals.'],
    ['Camera and perspective', 'side / top-down / isometric / 3D camera details.'],
    ['Resolution and on-screen sizes', 'base resolution and sprite/tile sizes in px.'],
    ['Silhouettes and readability', 'how player, enemies and pickups read at a glance; then `- Play lane: <where gameplay objects move>`: no decoration in it brighter or more saturated than a pickup, no large bright shape (a sun, a glow) behind moving objects, every gameplay kind at least 20 L* from what it passes in front of; then `- Value plan (L*): background <lo>-<hi> · play lane <n> · player <n> · threats <n> · pickups <n>` (each group\'s fill in CIE L*, read off the target frame or planned from the palette).'],
    ['Shading and lighting', 'flat / cel / pixel / lit, light direction. A gameplay timing, speed or position the code reads is a row of design/controls.md `## Feel parameters`, linked from here, never restated.'],
    ['Animation style', 'frame counts, easing, squash and stretch. Every gameplay timing, speed and position is a row of design/controls.md `## Feel parameters`, linked from here, never restated.'],
    ['UI typography', 'fonts, sizes, colors.'],
    ['Avoid', 'styles and elements to avoid.'],
    ['Target frames', 'chosen target images (art/targets/...) and what each shows.'],
    ['Look breakdown', '"Pending the target pick" until the pick; then one "### <aspect>" per art aspect: Look (what makes the target look that way), Methods (why each can or cannot reach it), Decision (one clear fit, or a bake-off of the 2-3 credible ones), Winner, Still differs (and what was done); Winner and Still differs "pending (art trial)" until known. Art drawn in code, with no art trial: Winner names the code that draws it, and Still differs is written from an in-game capture beside the target, or the written direction with no target frame, at the milestone close (until then "pending (critic round: drawn in code, no art trial)"), never "pending (art trial)"; at Finishing no line is pending.'],
    ['Art trial', 'Not run yet (keep this line until the first art trial, or replace it with "n/a: <reason>"; art drawn in code: "n/a: drawn in code, no bulk spend; look judged in the critic round"): before a family is made in bulk by a paid or generated method, one representative asset of it at game scale in the running game, accepted, as "### <family>" with Representative, Covers, Checks (pixelriver model check for 3D), Strip (idle, move, turn, attack, hurt in the game camera for a character) and "- accepted: <evidence>" (or rejected: <why>, pending: <what is left>; pixelriver-target-art references/art-trial.md).'],
    ['Target match', 'Not filled yet (Finishing 3; keep this line until then; no target frame: "n/a: no target frame"; with Game Targets, once pixelriver targets check is complete, a link to /targets/game-targets.md): at Finishing, from pixelriver compare sheets: | Axis | Gap | Game change | per gradeable axis (palette, silhouette, scale, composition, contrast, lighting direction, UI legibility, visual density).'],
    ['Asset production', 'how in-game art is made (code / procedural / generated assets).'],
  ]],
  ['audio/direction.md', 'Audio Direction', 'Audio direction', 'Music, sound effects per action, mix rules and implementation.', ['audio', 'music', 'sfx', 'direction'], [
    ['Music', 'genre, instrumentation, tempo, mood, loops per scene.'],
    ['Sound effects', 'one sound per player action and game event.'],
    ['Mix rules', 'loudness targets (music at -16 LUFS ± 2, no file above -1 dBTP true peak, variants of one sound within 4 LU: measured with pixelriver audio levels), relative volumes, ducking, limits on simultaneous sounds.'],
    ['Implementation', 'Web Audio / Howler / procedural, file formats; per audio aspect: the method used and why it reaches the sound (one line each).'],
  ]],
  ['ui/flow.md', 'UI Flow', 'UI flow', 'The interface: the one idea its screens and HUD come from, what the player does on each, how they connect.', ['ui', 'menus', 'hud', 'flow'], [
    ['Interface direction', 'the one idea the menus come from and the ideas it beat, the Menus & HUD mode, the protected play region.'],
    ['Screens', 'each moment (the way in, time stopped, changing sound and controls, the endings, credits): what it is in this world and what the player does there.'],
    ['HUD', 'player decisions, state, priorities, anchors, visibility, extremes, feedback and phone layout.'],
    ['Transitions', 'how each screen leads to the next (inputs, animations).'],
    ['Navigation and input', 'how each screen is driven with each supported input.'],
  ]],
  ['tech/stack.md', 'Tech Stack', 'Tech stack', 'Engine/framework and why, commands, architecture map, conventions.', ['tech', 'stack', 'architecture', 'commands'], [
    ['Engine and framework', 'the choice and why.'],
    ['Commands', 'install / dev / build / test / playtest commands.'],
    ['Architecture map', 'modules and their responsibilities.'],
    ['Conventions', 'naming, folders, code style rules.'],
  ]],
  ['tech/verification.md', 'Verification', 'Verification', 'How to run and check the game: playtest commands, playtest state, declared objectives, scenarios.', ['tech', 'verification', 'playtest', 'testing', 'scenarios'], [
    ['Playtest commands', 'exact commands (pixelriver scenario run --quick --commit between milestone closes, --all at milestone close and Finishing, --changed to pay what is owed; pixelriver playtest script, pixelriver playtest <dir>).'],
    ['Playtest state', 'definePlaytest state() fields and entity ids, and what they mean.'],
    ['Editor', 'what the game declares to the PixelRiver Editor, as pixelriver editor prints it: knob sets (every feel row names a knob) and, where the user edits in the play window, entity types with their items, readouts and labelled test actions.'],
    ['Declared objectives', 'one row per objective id: describe, and the Asked-for item it proves.'],
    ['Scenarios', 'one row per pixelriver/scenarios/*.json: what it proves, its inject setup, last result.'],
    ['Setup scenarios', 'declared inject names (stages, bosses, endings) and dev-only deep links.'],
    ['Audio coverage', 'Not run yet (Finishing 3; pixelriver audio coverage --write replaces this line with its block): which shipped audio files the playtest and scenario runs started; a file never started is a gap.'],
    ['Done audit', 'Not run yet (Finishing 7; keep this line until then): the fresh-context done audit: date, who, each check, "Audited commit: <sha>", known gaps on a "Known gaps:" line, and "Result: pass".'],
    ['Known flaky areas', 'anything that fails intermittently.'],
  ]],
  ['tech/services.md', 'Services', 'Services', 'Services, local apps and models the game uses, why, allowances, sourcing and license obligations.', ['tech', 'services', 'assets', 'licenses', 'sourcing'], [
    ['Chosen services', 'one row per service in pixelriver/project.json services: what it makes, why, allowance (or "None: all made in code").'],
    ['Sourcing', 'sourcing default and bake-off reviewer, and each decided aspect with its source and who decided.'],
    ['License obligations', 'commercial or not, credit lines (pixelriver services licenses --write), anything not cleared.'],
  ]],
  ['polish/juice.md', 'Polish Plan', 'Polish plan', 'The turn-it-to-11 checklist for this game with status per item.', ['polish', 'juice', 'game-feel', 'quality'], [
    ['Game feel', 'checkable feel items (hit-stop, screen shake, easing) as - [ ] boxes.'],
    ['Visual effects', 'particles, flashes, trails as - [ ] boxes.'],
    ['Audio', 'sound and music polish items as - [ ] boxes.'],
    ['Menus, screens and transitions', 'menu and transition polish items as - [ ] boxes.'],
    ['HUD and onboarding', 'HUD clarity and first-time guidance items as - [ ] boxes.'],
    ['Accessibility and performance', 'readability, remapping, frame-rate items as - [ ] boxes.'],
    ['Critic pass', 'Not run yet (keep this line until then): one "### Round <n>" per round with a | Dimension | Score | Biggest flaw | Evidence | table (13 dimensions), the critics\' handoff table and a "Next round:" line; "n/a: <reason>" if not needed.'],
  ]],
  ['plan.md', 'Plan', 'Plan', 'Milestones and tasks with acceptance criteria; current milestone; DoD.', ['plan', 'milestones', 'tasks'], [
    ['Goal', 'what done means for this build; link the scope page Definition of Done.'],
    ['Current milestone', 'which milestone is in progress (pixelriver milestone close M<n> rewrites it at each close).'],
    ['Milestones', 'milestones with - [ ] tasks and acceptance criteria (under a time budget, each heading with its target time from pixelriver budget); the Finishing tasks below are not repeated here.'],
    ['Finishing', [FINISHING_INTRO, '', ...FINISHING_TASKS.map((t) => `- [ ] ${t}`)]],
  ]],
  ['learnings.md', 'Learnings', 'Learnings', 'Gotchas discovered while building; read before similar work.', ['learnings', 'gotchas', 'bugs'], [
    ['Entries', 'engine quirks, bugs and their fixes (one bullet each).'],
  ]],
];

// [type, path, [section headings]] — same order as plugin/templates/wiki/manifest.json.
const TYPE_DEFS: [string, string, string[]][] = [
  ['Character', 'world/characters/_template.md', ['Role', 'Abilities', 'Look', 'Animations', 'Sounds', 'Implementation']],
  ['Enemy', 'world/enemies/_template.md', ['Behavior', 'Telegraph', 'Stats', 'Counterplay', 'Look', 'Implementation']],
  ['Level', 'world/levels/_template.md', ['Layout', 'Goals', 'New mechanic introduced', 'Enemies and hazards', 'Estimated minutes', 'Implementation']],
  ['Environment', 'world/environments/_template.md', ['Biome look', 'Hazards', 'Palette variations', 'Implementation']],
  ['Item', 'world/items/_template.md', ['Effect', 'Rarity and placement', 'Pickup feedback', 'Look', 'Implementation']],
  ['Mechanic', 'design/mechanics/_template.md', ['Rules', 'Tuning values', 'Interactions', 'Feedback', 'Implementation']],
  ['Story', 'narrative/_template.md', ['Premise', 'Beats', 'Dialogue style', 'Implementation']],
  ['Asset', 'assets/_template.md', ['Files', 'Source', 'Prompt or recipe', 'License', 'Integration']],
  ['Decision', 'decisions/_template.md', ['Context', 'Decision', 'Alternatives considered', 'Consequences']],
  ['Setting', 'world/_template.md', ['Premise', 'Places', 'Factions and inhabitants', 'Rules of the world']],
];

type BuiltinSet = { standard: string[]; templates: Record<string, string>; files: Record<string, string> };
let builtinCache: BuiltinSet | undefined;
function builtinSet(): BuiltinSet {
  if (builtinCache) return builtinCache;
  const files: Record<string, string> = {};
  const link = (p: string) => {
    const d = STANDARD_DEFS.find(([q]) => q === p);
    return `[${d ? d[2] : p}](/${p})`;
  };
  files['game.md'] = [
    '---',
    'type: Game',
    'title: "{{title}}"',
    'description: "Start here: pitch, pillars, current status and a map of the whole wiki."',
    'tags: [game, overview, start-here]',
    'status: draft',
    GENERATED,
    '---',
    '# {{title}}',
    '',
    'TODO(pixelriver): one-line pitch.',
    '',
    '## Start here',
    '',
    'Read this page first, then [the plan](/plan.md) and [learnings](/learnings.md). Keep Current status true.',
    '',
    '## Pillars',
    '',
    '1. TODO(pixelriver): pillar one.',
    '2. TODO(pixelriver): pillar two.',
    '3. TODO(pixelriver): pillar three.',
    '',
    '## Current status',
    '',
    'TODO(pixelriver): a first line "Stage: building" (later finishing, then done, as pixelriver project set stage=…), then what works today and what is next (see the plan).',
    '',
    '## Wiki map',
    '',
    `- Design: ${['design/concept.md', 'design/core-loop.md', 'design/scope.md', 'design/controls.md', 'design/progression.md'].map(link).join(' · ')}`,
    `- Look and sound: ${['art/direction.md', 'audio/direction.md', 'ui/flow.md'].map(link).join(' · ')}`,
    `- Tech: ${['tech/stack.md', 'tech/verification.md', 'tech/services.md'].map(link).join(' · ')}`,
    `- Work: ${link('plan.md')} · ${link('polish/juice.md')} · [Decisions](/decisions/index.md) · ${link('learnings.md')}`,
    '',
    '## World and content',
    '',
    'TODO(pixelriver): link each game-specific page (setting, characters, enemies, levels, items, mechanics, story, assets) as it is created.',
    '',
    '## Open questions',
    '',
  ].join('\n');
  for (const [p, type, title, description, tags, sections] of STANDARD_DEFS) {
    files[p] = pageText({ type, title, description, tags, sections });
  }
  const templates: Record<string, string> = {};
  for (const [type, p, sections] of TYPE_DEFS) {
    templates[type] = p;
    files[p] = pageText({
      type,
      title: '{{title}}',
      description: `${type}: TODO(pixelriver) one-line summary.`,
      tags: [type.toLowerCase()],
      sections: sections.map((s) => [s, `${s.toLowerCase()} for this ${type.toLowerCase()}.`]),
    });
  }
  // decisions/index.md is generated by `pixelriver wiki index` (an index entry, never a template page).
  const standard = ['game.md', ...STANDARD_DEFS.filter(([p]) => p !== 'learnings.md').map(([p]) => p), 'decisions/index.md', 'learnings.md'];
  builtinCache = { standard, templates, files };
  return builtinCache;
}

export const BUILTIN_AGENTS_BLOCK = `## PixelRiver

This is a PixelRiver game project. Its knowledge base is the OKF wiki in \`pixelriver/wiki/\`: start at \`pixelriver/wiki/game.md\`.

- Read the wiki where it pays (the \`pixelriver-wiki\` skill): \`game.md\` and \`plan.md\` at session start; reread a page when another agent or session wrote it, after a compaction, or before changing a fact it owns; at milestone start or after a failure, \`pixelriver wiki brief <area>\` gives the area's learnings and the open questions (never read \`learnings.md\` whole). \`pixelriver wiki owners <file>\` names the owning page; \`pixelriver wiki search "<topic>"\` is optional. Helpers that edit code or make assets get \`pixelriver wiki brief <area|file> --out .pixelriver/briefs/<name>.md\` in their prompt, and every helper its time box; with no PixelRiver hook output, run \`pixelriver wiki owners --changed\` after edits.
- After meaningful changes, update the one canonical wiki page for each fact (tool workarounds: \`pixelriver wiki learn\`), then, once at the end of the change and in one call (the Bash tool on Windows: PowerShell 5.1 has no \`&&\`), \`pixelriver wiki index && pixelriver wiki log "<what changed>" && pixelriver wiki lint\` and fix every lint error (during a build \`pixelriver milestone close\` does all three).
- Before claiming anything works, run \`pixelriver playtest <dir>\` and look at the screenshots (\`pixelriver-build\` references/verify.md).
- Look and feel: go past the plain version, with depth, light and shadow, things that react, and a title screen and menus only this game could have. The owner asks to pause or stop: \`pixelriver hold "<their words>"\`; to go on: \`pixelriver hold --end\`.
- Assets: every file that goes into the game (a picture, a sprite, a model, a clip, a sound) comes from a recipe run (\`pixelriver recipe list\`). None fits: make it your own way (your image tool, a script, Blender) in \`.pixelriver/drafts/<name>/\` and hand the file, or the folder of parts, in with one \`pixelriver recipe run custom --file file=<path> …\` (\`pixelriver guide asset-recipes --section "In short"\`). What no run can hold: \`pixelriver made <file>… --tool <name> --what "<words>"\`. Target images never ship.
- Services: this game's services are in \`pixelriver/project.json\` (\`services\`) and \`pixelriver/wiki/tech/services.md\`. The session-start brief lists what is usable here (\`pixelriver services status\`; under Codex, the gateway tool \`services_status\`): use only what is ready, free or unverified, and ask the user before anything that costs money; to set up services with the user, \`pixelriver services setup\` (under Codex, \`services_status\` with \`setup: true\`). Never ask for a key in chat: run \`pixelriver keys add <name>\` yourself; the user pastes the key on the page it opens (under Codex, call the gateway's \`keys_add\`: on Windows, for an approved card, it opens the page itself, else relay exactly the absolute command it gives). Never print, echo or log a key or its env var (\`echo $OPENAI_API_KEY\`, \`env\`, \`printenv\`). Use keys only through \`pixelriver http\` (full \`https://\` URL) / \`pixelriver run\`, never in game code or a build (\`pixelriver-services\` skill).
- CLI: \`pixelriver <command>\` (on Windows in the Bash tool; PowerShell may lack it on PATH), else the stable launcher \`node "\${PIXELRIVER_HOME:-$HOME/.pixelriver}/bin/pixelriver.mjs" <command>\` (the session-start hook's \`PixelRiver CLI:\` line prints its path); only if that is missing, yourself, \`node "<pixelriver plugin dir>/cli/pixelriver.mjs"\` (two levels above the folder that holds any pixelriver skill's SKILL.md). Helper prompts and committed scripts use bare \`pixelriver\` or the launcher, never a versioned plugin path. \`pixelriver status\` gives a one-screen orientation. Load the PixelRiver skills with your host's skill tool (Claude Code: the Skill tool; Codex: open its SKILL.md, listed as pixelriver:<name>; Copilot or VS Code: its skill tool or /pixelriver:...); after a compaction reload the one in use and rebuild your task list from \`pixelriver status --tasklist --json\`.
- Windows: run pixelriver in the Bash tool (PowerShell may lack it on PATH, so its "not recognized" is no proof pixelriver is missing); write multi-line files with the file-edit tool or a script file, never quoted heredocs or \`node -e\`; use \`pixelriver zoom\`, \`pixelriver sheet\`, \`pixelriver sprite check\`, \`pixelriver compare\` or ffmpeg rather than a Python imaging library; strip CR characters from generated path lists; start dev servers only through pixelriver commands or your host's preview tool, or stop them by their own handle.
`;
