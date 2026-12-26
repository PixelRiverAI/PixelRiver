// `pixelriver styles`: the style atlas as an agent reads it, and the style review the user answers in the game's
// Home page (the Style Browser, at `#/review/styles`).
//   pixelriver styles list [--route <r>] [--family <f>]   every style: id, name, tier, route, and whether the user can
//                                                         make it now
//   pixelriver styles show [<id>]                         one style in full: what sets it apart, how PixelRiver builds
//                                                         it, its prompt block and avoid words; with no id, the game's
//                                                         own style (project.json `style`); a name in quotes finds
//                                                         the style someone names in words (its name, another name
//                                                         of it, or a search word the atlas never shows)
//   pixelriver styles use <id> [--from pick|picture|named|agent] [--why "<reasons>"]
//                                                         record the game's style: project.json `style` and the
//                                                         `- Style:` line on art/direction.md (../game-style.mts)
//   pixelriver styles guess <picture> [--top <n> | --compare <id>[,<id>…] | --family <f>]
//                                                         shortlist the styles closest to the creator's picture by its
//                                                         numbers, or compare the styles the agent chose, with
//                                                         comparison sheets; the agent decides (./styles-guess.mts)
//   pixelriver styles browse [--max <1-4>] [--note "<game>"] [--suggest <id>[,<id>…]] [--no-browser]
//                                                         open the style review (a pending one is kept) and print the
//                                                         link line to it in Home; picks that were sent and never
//                                                         handed to a wait are printed instead, and nothing opens
//   pixelriver styles picks                               the styles the user sent, in order, and what they asked to
//                                                         have set up
//   pixelriver styles wait [--timeout <duration>]         block until the picks are sent or a setup is asked for
// The review's state is ../styles-review.mts; the row it gives `pixelriver turn` is in ../turns.mts.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isoDateTime } from '../dates.mts';
import { DIRECTION_REL, FROM_WORDS, STYLE_FROM, STYLE_SECTION, readGameStyle, styleLine, whyProblem, whyText, withDirectionStyle } from '../game-style.mts';
import type { GameStyle, StyleFrom } from '../game-style.mts';
import { ownerLink } from '../home-link.mts';
import { CliError, count } from '../output.mts';
import { PLUGIN_ROOT, toPosix } from '../paths.mts';
import { nearestProjectRoot, readProject, updateProject } from '../project.mts';
import { pixelriverHome } from '../services/home.mts';
import { parseDuration } from '../services/pages.mts';
import { PIXEL_TECHNIQUE, STYLE_FAMILIES, STYLE_ROUTES, abilitiesNow, canMakeNow, currentStyleId, galleryPath, loadAtlas, styleById, styleByWords } from '../styles.mts';
import type { Abilities, StyleEntry, StyleNeed, StyleRoute } from '../styles.mts';
import { STYLES_MAX, inspectStylesReview, markHandedOver, notHandedOver, openStylesReview } from '../styles-review.mts';
import type { SetupService, StylesReview } from '../styles-review.mts';
import type { CommandContext, CommandResult } from './index.mts';
import type { GuessDeps } from './styles-guess.mts';

/**
 * Test seams: `abilitiesNow` in place of the services read, `ownerLink` in place of the Home page, `now` in place of the
 * clock, `recipesDir` in place of the folder of style recipes.
 */
type Deps = { abilitiesNow?: typeof abilitiesNow; ownerLink?: typeof ownerLink; now?: Date; recipesDir?: string } & GuessDeps;
type Ctx = CommandContext & { env?: Record<string, string | undefined>; deps?: Deps };
/** A style in a list: what `styles list` and `styles picks` say of it. */
type StyleRow = { id: string; name: string; family: string; tier: string; route: StyleRoute; needs: StyleNeed[]; canMakeNow: boolean };
/** A pick as `styles picks` and a wait give it: "can make now" is null when what the user can make could not be read. */
type PickRow = Omit<StyleRow, 'canMakeNow'> & { canMakeNow: boolean | null };
/** What the user can make now, or why it could not be read. */
type AbilitiesRead = { abilities: Abilities } | { abilities: null; why: string };

/** The review's place in the game's Home page. */
const STYLES_PLACE = '/review/styles';
const WAIT_DEFAULT_MS = 10 * 60 * 1000;
const WAIT_POLL_MS = 250;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const SERVICE_WORDS: Record<SetupService, string> = { image: 'image generation', models3d: '3D models', blender: 'Blender' };
const NEED_WORDS: Record<StyleNeed, string> = { 'image-gen': 'image generation', '3d-models': 'a 3D model service' };
/** What the agent does about a setup request: the command to run, or what only the user can do. */
const SETUP_HOW: Record<SetupService, string> = {
  image: 'run pixelriver keys add openai (it opens the key page for the user; the key never passes through you)',
  models3d: 'run pixelriver services setup --need 3d-gen (the 3D model services and how each is connected), then connect one with the user',
  blender: 'ask the user to install Blender; PixelRiver finds it on its own (pixelriver services show blender says whether it did)',
};

function usage(message: string): never {
  throw new CliError(message, 2);
}

/** The project the command is about: refused outside one. */
function requireProject(cwd: string): string {
  const root = nearestProjectRoot(cwd);
  if (!root) throw new CliError('this is not a PixelRiver project (no pixelriver/project.json)', 1, { error: { code: 'not-a-project', fix: 'run it inside the game project (pixelriver init creates pixelriver/project.json)' } });
  return root;
}

/** The game's style review, or the refusal that says what is wrong with its file and what to run. */
function requireReview(root: string): { review: StylesReview; notes: string[] } {
  const read = inspectStylesReview(root);
  if (read.state === 'missing') throw new CliError('this game has no style review', 1, { error: { code: 'styles-no-review', fix: 'pixelriver styles browse (it opens one in Home for the user)' } });
  if (read.state === 'unreadable') {
    throw new CliError(`.pixelriver/styles/review.json is no style review: ${read.why}`, 1, { error: { code: 'styles-review-unreadable', fix: 'pixelriver styles browse (it replaces the file with a new review; the user picks again)' } });
  }
  return { review: read.review, notes: read.notes };
}

const abilitiesOf = (ctx: Ctx, root: string): Promise<Abilities> => (ctx.deps?.abilitiesNow ?? abilitiesNow)(root, { env: ctx.env ?? process.env });

/**
 * What the user can make now, or why it could not be read (a services status that fails). The picks need no service,
 * so `styles picks` and a wait that hands them over print them either way, without "can make now".
 */
async function abilitiesOrWhy(ctx: Ctx, root: string): Promise<AbilitiesRead> {
  try {
    return { abilities: await abilitiesOf(ctx, root) };
  } catch (err) {
    return { abilities: null, why: err instanceof Error ? err.message : String(err) };
  }
}

/** `image generation: ready · 3D models: not set up · Blender: not found`. */
const abilitiesLine = (ab: Abilities) => [
  `${SERVICE_WORDS.image}: ${ab.image ? 'ready' : 'not set up'}`,
  `${SERVICE_WORDS.models3d}: ${ab.models3d ? 'ready' : 'not set up'}`,
  `${SERVICE_WORDS.blender}: ${ab.blender ? 'ready' : 'not found'}`,
].join(' · ');

const rowOf = (e: StyleEntry, ab: Abilities): StyleRow => ({ id: e.id, name: e.name, family: e.family, tier: e.tier, route: e.route, needs: [...e.needs], canMakeNow: canMakeNow(e, ab) });

/** "can make now", or what is missing: "needs image generation". */
function nowWords(row: StyleRow, ab: Abilities): string {
  if (row.canMakeNow) return 'can make now';
  const missing = row.needs.filter((need) => !(need === 'image-gen' ? ab.image : ab.models3d));
  return `needs ${missing.map((need) => NEED_WORDS[need]).join(' and ')}`;
}

/** A flag that takes a value, when given: its text. */
function valueFlag(flags: Ctx['flags'], name: string, what: string): string | undefined {
  const v = flags[name];
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v === '') usage(`--${name} needs ${what}`);
  return v;
}

/** `pixelriver styles list [--route <r>] [--family <f>]`. */
async function list(ctx: Ctx, rest: string[]): Promise<CommandResult> {
  if (rest.length) usage('pixelriver styles list takes no arguments (--route <route> and --family <family> narrow it; pixelriver styles show <id> prints one style)');
  const route = valueFlag(ctx.flags, 'route', `a route: ${STYLE_ROUTES.join(', ')}`);
  if (route !== undefined && !STYLE_ROUTES.some((r) => r === route)) usage(`--route takes one of: ${STYLE_ROUTES.join(', ')}`);
  const family = valueFlag(ctx.flags, 'family', `a family: ${STYLE_FAMILIES.map((f) => f.id).join(', ')}`);
  if (family !== undefined && !STYLE_FAMILIES.some((f) => f.id === family)) usage(`--family takes one of: ${STYLE_FAMILIES.map((f) => f.id).join(', ')}`);
  const atlas = loadAtlas();
  const abilities = await abilitiesOf(ctx, ctx.cwd);
  const entries = atlas.filter((e) => (route === undefined || e.route === route) && (family === undefined || e.family === family));
  const rows = entries.map((e) => rowOf(e, abilities));
  const narrowed = [route === undefined ? null : `route ${route}`, family === undefined ? null : `family ${family}`].filter((s) => s !== null);
  const head = `styles: ${narrowed.length ? `${rows.length} of ${atlas.length} (${narrowed.join(', ')})` : rows.length}, ${rows.filter((r) => r.canMakeNow).length} the user can make now (${abilitiesLine(abilities)})`;
  const width = Math.max(0, ...rows.map((r) => r.id.length));
  const lines = [head];
  for (const f of STYLE_FAMILIES) {
    const mine = entries.filter((e) => e.family === f.id);
    if (!mine.length) continue;
    lines.push(`${f.title} (${mine.length})`);
    for (const e of mine) {
      const tier = e.tier === 'sub' && e.parent ? `sub-style of ${e.parent}` : e.tier;
      lines.push(`  ${e.id.padEnd(width)}  ${e.name} · ${tier} · ${e.route} · ${nowWords(rowOf(e, abilities), abilities)}`);
    }
  }
  if (rows.length) lines.push('next: pixelriver styles show <id> (one style in full) · pixelriver styles browse (the user picks in Home)');
  return { data: { count: rows.length, abilities, styles: rows }, text: lines.join('\n') };
}

/** A value of a style's `defaults` as text. */
const plainValue = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));

/** The refusal for an id that is no style of the atlas. */
const notAStyle = (id: string) => new CliError(`no style has the id "${id.slice(0, 64)}"`, 2, { error: { code: 'style-not-found', fix: 'pixelriver styles list prints every style with its id' } });

/** The folder of the style recipes (a style's own method, for the styles that have one): pixelriver-target-art's references. */
const RECIPES_DIR = path.join(PLUGIN_ROOT, 'skills', 'pixelriver-target-art', 'references', 'recipes');

/** The recipe of a style, by its absolute path, or null when the style has none. */
function recipeOf(ctx: Ctx, id: string): string | null {
  const file = path.join(ctx.deps?.recipesDir ?? RECIPES_DIR, `${id}.md`);
  return existsSync(file) ? file : null;
}

/** The refusal for a project.json that does not read. */
const projectError = (err: unknown) => new CliError(err instanceof Error ? err.message : String(err), 1, { error: { code: 'project-invalid', fix: 'fix pixelriver/project.json by hand or restore it from git' } });

/** The game's style as project.json records it, or the refusal that names pixelriver styles use. */
function requireGameStyle(root: string): GameStyle {
  let project: Record<string, unknown>;
  try {
    project = readProject(root);
  } catch (err) {
    throw projectError(err);
  }
  const read = readGameStyle(project);
  if (read.state === 'none') {
    throw new CliError('this game has no style recorded (pixelriver/project.json has no style)', 1, { error: { code: 'style-none', fix: 'pixelriver styles use <id> records it (the user picks one with pixelriver styles browse; pixelriver styles list prints the ids)' } });
  }
  if (read.state === 'invalid') {
    throw new CliError(`pixelriver/project.json style does not read: ${read.why}`, 1, { error: { code: 'style-invalid', fix: 'pixelriver styles use <id> writes it again' } });
  }
  return read.style;
}

/** `pixelriver styles show [<id>]`: with no id, the game's own style. */
function show(ctx: Ctx, rest: string[]): CommandResult {
  if (rest.length > 1) usage("usage: pixelriver styles show [<id> | \"<words>\"] (pixelriver styles list prints the ids; a style's name or a search word goes in quotes; with no id, the game's own style)");
  const game = rest.length ? null : requireGameStyle(requireProject(ctx.cwd));
  const id = game ? game.id : rest[0];
  // an id, or (for a style someone names in words) its name, another name of it or a search word: "the Supergiant look"
  const e = styleById(id) ?? (game ? null : styleByWords(id));
  if (!e && game) throw new CliError(`the game's style "${id.slice(0, 64)}" (pixelriver/project.json style) is no style of the atlas`, 1, { error: { code: 'style-not-found', fix: 'pixelriver styles use <id> records one that is (pixelriver styles list prints the ids)' } });
  if (!e) throw notAStyle(id);
  const family = STYLE_FAMILIES.find((f) => f.id === e.family)?.title ?? e.family;
  const made = [
    e.examples.imagegen ? `image-generated (${[e.examples.imagegen.model, e.examples.imagegen.quality, e.examples.imagegen.date].filter(Boolean).join(', ')})` : null,
    e.examples.agent ? `agent-built (${[e.examples.agent.model, e.examples.agent.effort, e.examples.agent.date].filter(Boolean).join(', ')})` : null,
  ].filter((s) => s !== null);
  // each example picture on disk, by its absolute path: the reference for a pick the user cannot make now
  const pictures: { imagegen?: string; agent?: string } = {};
  for (const version of ['imagegen', 'agent'] as const) {
    const file = galleryPath(e, version);
    if (file && existsSync(file)) pictures[version] = file;
  }
  // how the style is drawn decides how a frame of it is measured (style-recipes.md step 3)
  const technique = e.axes.technique;
  const lines = [
    game ? `the game's style (pixelriver/project.json): ${FROM_WORDS[game.from]}, ${game.at}${game.why ? `: ${game.why}` : ''}` : null,
    `${e.name} (${e.id}) · ${family} · ${e.tier === 'sub' && e.parent ? `sub-style of ${e.parent}` : e.tier}`,
    e.description,
    e.aka.length ? `also called: ${e.aka.join(', ')}` : null,
    `route: ${e.route} · ${e.needs.length ? `needs ${e.needs.map((need) => NEED_WORDS[need]).join(' and ')}` : 'needs no service (made in code)'}${e.optional ? ` · optional: ${e.optional}` : ''}`,
    `how PixelRiver builds it: ${e.method}`,
    technique === undefined ? null : `technique: ${technique} (${technique === PIXEL_TECHNIQUE
      ? "drawn on a pixel grid: pixelriver pixel stats --height auto finds a frame's art pixels"
      : 'not drawn on a pixel grid: pixelriver pixel stats measures a frame at its own size, and its dither lines are information'})`,
    'tells (what sets it apart in a picture):',
    ...e.tells.map((t) => `  - ${t}`),
    `cameras: ${e.cameras.join(', ')}`,
    `genres: ${e.genres.join(', ')}${e.genresAll.length ? ` (also: ${e.genresAll.join(', ')})` : ''}`,
    e.tones.length ? `tones: ${e.tones.join(', ')}` : null,
    Object.keys(e.defaults).length ? 'defaults:' : null,
    ...Object.entries(e.defaults).map(([k, v]) => `  ${k}: ${plainValue(v)}`),
    e.value ? `value key (how dark its frames run: pixelriver pixel stats checks a frame against it): ${e.value.text}` : null,
    "prompt block (the style's words for the Style: part of an image prompt):",
    `  ${e.prompt}`,
    `avoid: ${e.avoid}`,
    'what an interface in this style can be made of (what the menus are comes from the game: pixelriver guide interface-design):',
    `  ${e.ui.direction}`,
    `  lettering: ${e.ui.type}`,
    `  example colours: plate ${e.ui.plate}, ink ${e.ui.ink}, accent ${e.ui.accent}, signal ${e.ui.signal}`,
    e.subs.length ? `sub-styles: ${e.subs.join(', ')}` : null,
    `neighbours: ${e.neighbours}`,
    `confidence: ${e.confidence}`,
    `example pictures: ${made.length ? made.join(' · ') : 'none made yet'}`,
    pictures.imagegen ? `  image-generated: ${pictures.imagegen}` : null,
    pictures.agent ? `  agent-built: ${pictures.agent}` : null,
    `references (for a person to look up; never put a title in a prompt): ${e.refs.join('; ')}`,
  ];
  // the search words are never shown, so the JSON leaves them out as the text does
  // and the interface's example game (its title, readouts and layout, for the Style Browser's picture) stays out too
  const { search: _hidden, ui, ...shown } = e;
  const { direction, type, plate, ink, accent, signal } = ui;
  const style = { ...shown, ui: { direction, type, plate, ink, accent, signal } };
  return { data: { style, pictures, ...(game ? { game } : {}) }, text: lines.filter((l) => l !== null).join('\n') };
}

const isFrom = (v: string): v is StyleFrom => STYLE_FROM.some((f) => f === v);

/** What `styles use` says of the direction page: the line was already there, replaced one, filled the TODO line, … */
const PAGE_WORDS = {
  kept: 'already says it', replaced: 'replaced the earlier style line', todo: 'filled the section\'s TODO line',
  added: 'added the line', section: `added the ## ${STYLE_SECTION} section`, missing: 'the page does not exist',
} as const;

/** What `styles use` did to project.json's style: set it, kept it, replaced another style, or changed how it was chosen. */
function projectWasWords(how: 'kept' | 'set' | 'replaced', before: GameStyle | null, now: GameStyle): string {
  if (how === 'kept') return 'style already this style';
  if (how === 'set' || before === null) return 'style set';
  if (before.id === now.id && before.from !== now.from) return `style kept, how it was chosen now ${now.from} (it was ${before.from})`;
  if (before.id === now.id) return 'style kept, its why changed';
  if (currentStyleId(before.id) === now.id) return `style kept, under its id of now (it was ${before.id})`;
  return `style replaced (it was ${before.name}, ${before.id})`;
}

/**
 * `pixelriver styles use <id> [--from pick|picture|named|agent] [--why "<reasons>"]`: the game's style, recorded in
 * project.json (`style`) and on art/direction.md (`- Style: <id> (<name>)` under `## Style`, with `, <how it was
 * chosen>: <why>` after it when there is a why), with a Decision line in the wiki log when either changed. Run again
 * with the same style it changes nothing; `--from` and `--why` left out keep an earlier record's of the same style (a
 * new one: pick, and no why).
 */
async function use(ctx: Ctx, rest: string[]): Promise<CommandResult> {
  const [id, ...extra] = rest;
  if (id === undefined || extra.length) usage('usage: pixelriver styles use <id> [--from pick|picture|named|agent] [--why "<reasons>"] (pixelriver styles list prints the ids)');
  const fromText = valueFlag(ctx.flags, 'from', `how the style was chosen: ${STYLE_FROM.join(', ')}`);
  if (fromText !== undefined && !isFrom(fromText)) usage(`--from takes one of: ${STYLE_FROM.join(', ')} (pick: in the Style Browser; picture: matched to the creator's picture; named: the creator named it; agent: your own pick, in a build that asks nothing)`);
  const from: StyleFrom | undefined = fromText;
  const whyGiven = valueFlag(ctx.flags, 'why', 'the reasons in a line: --why "<why this style, and how the game departs from it>"');
  const why = whyGiven === undefined ? undefined : whyText(whyGiven);
  const whyBad = why === undefined ? null : whyProblem(why);
  if (whyBad !== null) usage(`--why ${whyBad}: the reasons this style was chosen, and how the game departs from it, in a line`);
  const e = styleById(id);
  if (!e) throw notAStyle(id);
  const root = requireProject(ctx.cwd);
  const now = ctx.deps?.now ?? new Date();
  // what project.json held, and the record written (null: it already held this style)
  const was: { style: GameStyle | null; wrote: GameStyle | null } = { style: null, wrote: null };
  let project: Record<string, unknown>;
  try {
    project = updateProject(root, (p) => {
      const read = readGameStyle(p);
      const before = read.state === 'ok' ? read.style : null;
      was.style = before;
      // the same style under an id of before (a game made with an earlier PixelRiver) keeps how it was chosen and
      // its why, and is written again under its id of now
      const same = before !== null && currentStyleId(before.id) === e.id && before.name === e.name;
      if (same && before.id === e.id && (from === undefined || from === before.from) && (why === undefined || why === before.why)) return false;
      const kept = same ? before.why : undefined;
      const reasons = why ?? kept;
      const wrote: GameStyle = { id: e.id, name: e.name, from: from ?? (same ? before.from : 'pick'), at: isoDateTime(now), ...(reasons === undefined ? {} : { why: reasons }) };
      was.wrote = wrote;
      p.style = wrote;
      return p;
    });
  } catch (err) {
    throw projectError(err);
  }
  const style = was.wrote ?? was.style;
  if (style === null) throw new CliError('pixelriver/project.json did not take the style', 1);
  const { appendLog, wikiRootFor } = await import('../wiki.mts');
  const wikiRoot: string = wikiRootFor(root, project);
  const page = path.join(wikiRoot, ...DIRECTION_REL.split('/'));
  const pageRel = toPosix(path.relative(root, page));
  let how: keyof typeof PAGE_WORDS = 'missing';
  if (existsSync(page)) {
    const edit = withDirectionStyle(readFileSync(page, 'utf8'), style);
    if (edit.changed) writeFileSync(page, edit.text);
    how = edit.how;
  }
  const changed = was.wrote !== null || (how !== 'kept' && how !== 'missing');
  if (changed && existsSync(wikiRoot)) {
    appendLog(wikiRoot, `Art style: ${style.name} (${style.id}), ${FROM_WORDS[style.from]}. See [art direction](/${DIRECTION_REL}).`, { kind: 'Decision', date: now });
  }
  // a pixel kit copy in the game starts in the style's dither: its style file follows the record (also when the style was already recorded)
  const { DEFAULT_PIXEL_DIR, PIXEL_STYLE_FILE, syncKitStyle } = await import('../pixel-tools.mts');
  const kit = syncKitStyle(root);
  const addKit = (dir: string) => `pixelriver pixel add${dir === DEFAULT_PIXEL_DIR ? '' : ` --dir ${dir}`}`;
  const kitLines = kit.flatMap((k) => (k.action === 'written' ? [`${k.file}: the pixel kit ${k.dither === null ? 'has no dither style now' : `starts in dither ${k.dither} now`}`]
    : k.action === 'edited' ? [`warning: ${k.file} was edited by hand and left as it is, so that kit does not follow the style: delete the file and run ${addKit(k.dir)}`]
    : k.action === 'older-kit' ? [`warning: the pixel kit in ${k.dir} predates ${PIXEL_STYLE_FILE} and starts in heavy whatever the style: ${addKit(k.dir)} upgrades it`]
    : []));
  const recipe = recipeOf(ctx, e.id);
  // the recipe by the name pixelriver guide prints it under: helper prompts carry the name, never a plugin path
  const recipeGuide = recipe ? `pixelriver guide recipes/${e.id}` : null;
  const projectWas = was.wrote === null ? 'kept' : was.style === null ? 'set' : 'replaced';
  const lines = [
    `${changed ? 'style recorded' : 'style already recorded (nothing changed)'}: ${e.name} (${e.id}) · ${FROM_WORDS[style.from]}${style.why ? `: ${style.why}` : ''}`,
    `pixelriver/project.json: ${projectWasWords(projectWas, was.style, style)}`,
    `${pageRel}: ${PAGE_WORDS[how]} (${styleLine(style)} under ## ${STYLE_SECTION})`,
    how === 'missing' ? `warning: ${pageRel} does not exist, so the style is only in project.json (pixelriver init writes the wiki's pages)` : null,
    `route: ${e.route} · ${e.needs.length ? `needs ${e.needs.map((need) => NEED_WORDS[need]).join(' and ')}` : 'needs no service (made in code)'}`,
    recipeGuide ? `recipe: ${recipeGuide} (name it so in helper prompts)` : null,
    ...kitLines,
    "next: pixelriver styles show (the game's style in full: its prompt block for the Style: part of an image prompt, its avoid words and how PixelRiver builds it)",
    recipeGuide ? `next: read the recipe before the next frame or the first asset: ${recipeGuide}` : `next: no recipe for this style: pixelriver styles show is its whole method (the general method: pixelriver guide style-recipes)`,
  ].filter((l) => l !== null);
  const data = { style, changed, before: was.style, project: projectWas, direction: { page: pageRel, how }, route: e.route, needs: [...e.needs], recipe, recipeGuide, pixelKit: kit };
  return { data, text: lines.join('\n') };
}

/** `--max <1-4>`, when given. */
function maxFlag(flags: Ctx['flags']): number | undefined {
  const text = valueFlag(flags, 'max', `a number from 1 to ${STYLES_MAX}`);
  if (text === undefined) return undefined;
  const n = /^[0-9]+$/.test(text) ? Number(text) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > STYLES_MAX) usage(`--max takes a whole number from 1 to ${STYLES_MAX}: how many styles the user may pick (each pick becomes a target frame of its own)`);
  return n;
}

const upTo = (max: number) => (max === 1 ? 'one style' : `up to ${max} styles`);

/**
 * `--suggest <id>[,<id>…]`, when given: different styles of the atlas (an unknown id is style-not-found), at most `max`
 * of them (the review's own max when --max is not given).
 */
function suggestFlag(flags: Ctx['flags'], max: number): string[] | undefined {
  const text = valueFlag(flags, 'suggest', 'style ids, comma-separated: --suggest moody-pixel,noir-pixel');
  if (text === undefined) return undefined;
  const given = text.split(',').map((s) => s.trim()).filter((s) => s !== '');
  if (!given.length) usage('--suggest needs style ids, comma-separated: --suggest moody-pixel,noir-pixel');
  // each style under its id of now (an id of before names the same style)
  const ids = given.map((id) => {
    const e = styleById(id);
    if (!e) throw notAStyle(id);
    return e.id;
  });
  if (new Set(ids).size !== ids.length) usage('--suggest names a style twice');
  if (ids.length > max) usage(`--suggest names ${ids.length} styles but the user may pick ${upTo(max)} (--max sets it, up to ${STYLES_MAX})`);
  return ids;
}

/** `pixelriver styles browse [--max <1-4>] [--note "<game>"] [--suggest <id>[,<id>…]] [--no-browser]`. */
async function browse(ctx: Ctx, rest: string[]): Promise<CommandResult> {
  if (rest.length) usage('pixelriver styles browse takes no arguments (--max <1-4>: how many styles the user may pick; --note "<the game in a line>"; --suggest <id>[,<id>…]: the styles that look like the creator\'s picture, picked and marked; --no-browser opens no browser)');
  const max = maxFlag(ctx.flags);
  const note = ctx.flags.note;
  if (note !== undefined && typeof note !== 'string') usage('--note needs the game in a line: --note "<game>"');
  if (ctx.flags.browser !== undefined && typeof ctx.flags.browser !== 'boolean') usage('--no-browser takes no value');
  const root = requireProject(ctx.cwd);
  const env = ctx.env ?? process.env;
  const deps = ctx.deps ?? {};
  const before = inspectStylesReview(root);
  const pendingMax = before.state === 'ok' && before.review.status === 'pending' ? before.review.max : STYLES_MAX;
  // with no --max, more suggestions than a pending review's max raise it to fit, as --max would
  const suggest = suggestFlag(ctx.flags, max ?? STYLES_MAX);
  const raised = max === undefined && suggest !== undefined && suggest.length > pendingMax ? suggest.length : undefined;
  // picks the user sent while no wait ran are still to be handed over (a sent review is no row, so nothing else
  // says they are there): they are printed as a wait prints them and the review stays; the next browse opens a new one
  if (before.state === 'ok' && notHandedOver(root, before.review).picks) {
    const r = picksResult(before.review, await abilitiesOrWhy(ctx, root), before.notes);
    markHandedOver(root, before.review);
    const dropped = suggest === undefined ? '' : `\nthe suggestions were not applied (${suggest.join(', ')}): the picks below come first; pixelriver styles browse --suggest ${suggest.join(",")} again opens a review with them`;
    const text = `the user already sent their picks: no new review was opened (pixelriver styles browse again opens one)${dropped}\n${r.text}`;
    return { data: { state: 'sent', opened: false, ...r.data, ...(suggest === undefined ? {} : { suggested: null }) }, text };
  }
  const abilities = await abilitiesOf(ctx, root);
  const { review, kept } = openStylesReview(root, { max: max ?? raised, note, abilities, suggest, now: deps.now });
  const link = await (deps.ownerLink ?? ownerLink)(root, { to: STYLES_PLACE, home: pixelriverHome(env), env, browser: ctx.flags.browser !== false, deps });
  const linkLine = `**[Your turn: pick your look](${link.url})**`;
  const able = loadAtlas().filter((e) => canMakeNow(e, abilities)).length;
  const text = [
    kept
      ? `style review still open: ${upTo(review.max)}${review.draft.length ? ` · ${review.draft.length} picked so far (kept)` : ''}`
      : `style review opened: ${upTo(review.max)}`,
    raised !== undefined ? `the review's max was ${pendingMax}: raised to ${raised} to hold the ${raised} suggestions (--max sets it)` : null,
    review.note ? `the game: ${review.note}` : null,
    review.suggested.length ? `suggested (picked, marked "Looks like your picture"; the user can unpick them): ${review.suggested.map((id) => `${styleById(id)?.name ?? id} (${id})`).join(', ')}` : null,
    `the user can make ${able} of ${loadAtlas().length} styles now (${abilitiesLine(abilities)})`,
    before.state === 'unreadable' ? `warning: .pixelriver/styles/review.json was no style review (${before.why}): a new review replaced it` : null,
    before.state === 'ok' && before.review.status === 'sent' ? `a new review: the one before was sent (${count(before.review.picks.length, 'pick')})` : null,
    ...(before.state === 'ok' && kept ? before.notes.map((n) => `warning: review.json was changed by hand: ${n}`) : []),
    'next: pixelriver turn wait (in the background)',
    'link line (the last line of your message, alone, bold):',
    linkLine,
  ].filter((l) => l !== null).join('\n');
  const data = {
    review: review.id, status: review.status, max: review.max, note: review.note, kept, abilities, draft: review.draft, suggested: review.suggested,
    url: link.url, linkLine, tokened: link.tokened, browser: link.opened ? 'opened' : ctx.flags.browser === false ? 'skipped' : 'not-opened',
  };
  return { data, text };
}

/** The styles with these ids, as rows (an id the atlas lost is left out: the review's reader already did); `ab` null: "can make now" unknown. */
function styleRows(ids: readonly string[], ab: Abilities | null): PickRow[] {
  const rows: PickRow[] = [];
  for (const id of ids) {
    const e = styleById(id);
    if (e) rows.push(ab ? rowOf(e, ab) : { id: e.id, name: e.name, family: e.family, tier: e.tier, route: e.route, needs: [...e.needs], canMakeNow: null });
  }
  return rows;
}

/** `  1. Name (id) · route · can make now`; without what the user can make, no last part. */
const styleLines = (rows: readonly PickRow[], ab: Abilities | null) => rows.map((r, i) => {
  const known = ab !== null && r.canMakeNow !== null ? ` · ${nowWords({ ...r, canMakeNow: r.canMakeNow }, ab)}` : '';
  return `  ${i + 1}. ${r.name} (${r.id}) · ${r.route}${known}`;
});

/** A setup request as the agent reads it: `setup asked: image generation: run pixelriver keys add openai (…)`. */
const setupLine = (service: SetupService) => `setup asked: ${SERVICE_WORDS[service]}: ${SETUP_HOW[service]}`;
const SETUP_NEXT = 'next: once it is set up, pixelriver styles browse (it reads again what the user can make and prints the link line), then pixelriver turn wait';

/** The services of `setup`, each once, in the order first asked. */
const servicesOf = (setup: StylesReview['setup']): SetupService[] => [...new Set(setup.map((s) => s.service))];

/**
 * What `styles picks` and a wait that ended on the picks give: the review, its picks as rows, and what was asked to be
 * set up. `read` is what the user can make now, or why it could not be read: then every `canMakeNow` and `abilities`
 * are null, `abilitiesError` says why and a warning line too.
 */
function picksResult(review: StylesReview, read: AbilitiesRead, notes: readonly string[]): { data: Record<string, unknown>; text: string } {
  const ab = read.abilities;
  const sent = review.status === 'sent';
  const picks = styleRows(review.picks, ab);
  const draft = styleRows(review.draft, ab);
  const asked = servicesOf(review.setup);
  const data = {
    review: review.id, status: review.status, max: review.max, note: review.note, at: review.at, sentAt: review.sentAt ?? null,
    picks, draft, setup: review.setup.map((s) => ({ ...s, how: SETUP_HOW[s.service] })), abilities: ab, notes: [...notes],
    ...('why' in read ? { abilitiesError: read.why } : {}),
  };
  const lines = sent
    ? [`styles picked: ${picks.length} (the user could pick ${upTo(review.max)})`, ...styleLines(picks, ab)]
    : [`styles: not sent yet (the user may pick ${upTo(review.max)}; ${draft.length} picked so far)`, ...styleLines(draft, ab)];
  lines.push(...notes.map((n) => `warning: review.json was changed by hand: ${n}`));
  if ('why' in read) lines.push(`warning: what the user can make is unknown: ${read.why}`);
  // a sent review's setup requests are history: the picks say what is needed now
  if (!sent) lines.push(...asked.map(setupLine));
  lines.push(sent
    ? "next: pixelriver styles show <id> for each pick (its prompt block and how PixelRiver builds it); a pick that needs a service the user does not have gets that service's setup first"
    : 'next: pixelriver turn wait (pixelriver styles browse prints the link line again)');
  return { data, text: lines.join('\n') };
}

/** `pixelriver styles picks`. */
async function picks(ctx: Ctx, rest: string[]): Promise<CommandResult> {
  if (rest.length) usage('pixelriver styles picks takes no arguments');
  const root = requireProject(ctx.cwd);
  const { review, notes } = requireReview(root);
  return picksResult(review, await abilitiesOrWhy(ctx, root), notes);
}

/**
 * `pixelriver styles wait [--timeout <duration>]`: block until the user sends their picks or asks for a service to be
 * set up, reading the review's own state. A setup request is handed over once: the next wait goes on waiting. The
 * picks, once sent, are what every later wait returns.
 */
async function wait(ctx: Ctx, rest: string[]): Promise<CommandResult> {
  if (rest.length) usage('pixelriver styles wait takes no arguments (--timeout <duration>: 30s, 10m or 2h; default 10m)');
  const timeout = valueFlag(ctx.flags, 'timeout', 'a duration (30s, 10m, 2h)');
  const timeoutMs = timeout === undefined ? WAIT_DEFAULT_MS : parseDuration(timeout);
  const root = requireProject(ctx.cwd);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { review, notes } = requireReview(root);
    if (review.status === 'sent') {
      const r = picksResult(review, await abilitiesOrWhy(ctx, root), notes);
      markHandedOver(root, review);
      return { data: { state: 'sent', ...r.data }, text: r.text, exitCode: 0 };
    }
    const fresh = notHandedOver(root, review).setup;
    if (fresh.length) {
      markHandedOver(root, review);
      const text = [...servicesOf(fresh).map(setupLine), `the review stays open in Home${review.draft.length ? ` with the ${count(review.draft.length, 'style')} picked so far` : ''}`, SETUP_NEXT].join('\n');
      return { data: { state: 'setup', review: review.id, setup: fresh.map((s) => ({ ...s, how: SETUP_HOW[s.service] })), draft: review.draft }, text, exitCode: 0 };
    }
    if (Date.now() >= deadline) {
      return { data: { state: 'pending', review: review.id }, text: 'styles: still waiting for the user to pick in the Home page (pixelriver styles browse prints its link line again). Run pixelriver styles wait again.', exitCode: 1 };
    }
    await sleep(Math.min(WAIT_POLL_MS, Math.max(1, deadline - Date.now())));
  }
}

export async function run(ctx: Ctx): Promise<CommandResult> {
  const [sub, ...rest] = ctx.argv;
  if (sub === 'list') return list(ctx, rest);
  if (sub === 'show') return show(ctx, rest);
  if (sub === 'use') return use(ctx, rest);
  if (sub === 'guess') {
    // the guess reads pictures and draws its sheet with Chromium: loaded only for it
    const root = requireProject(ctx.cwd);
    const { guess } = await import('./styles-guess.mts');
    return guess(ctx, rest, root);
  }
  if (sub === 'browse') return browse(ctx, rest);
  if (sub === 'picks') return picks(ctx, rest);
  if (sub === 'wait') return wait(ctx, rest);
  return usage('usage: pixelriver styles <list|show|use|guess|browse|picks|wait> (pixelriver styles --help says what each does)');
}
