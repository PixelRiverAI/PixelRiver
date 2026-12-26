// `pixelriver kit add`: copy the playtest kit (plugin/kit/) into a game, idempotently, and say how to wire it.
import { createHash } from 'node:crypto';
import type { Dirent } from 'node:fs';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { KIT_NOTICE_FIELDS, NOTICE_FILE, noticeText } from './credit.mts';
import { field, isRecord } from './guards.mts';
import { CliError } from './output.mts';
import { getVersion, isInsideRel, linkOnTheWay, PLUGIN_ROOT, toPosix } from './paths.mts';
import { findProjectRoot, PROJECT_FILE } from './project.mts';

export const KIT_ROOT = path.join(PLUGIN_ROOT, 'kit');
export const KIT_ENGINES = ['phaser', 'three', 'canvas'];
export const DEFAULT_KIT_DIR = 'src/playtest';
export const KIT_MANIFEST = 'kit.json';
export const SCENARIOS_DIR = path.join('pixelriver', 'scenarios');

const COMMON = ['playtest-core.js', 'playtest-core.d.ts', 'editor-core.js', 'editor-core.d.ts', 'editor-gizmo.js', 'editor-gizmo.d.ts', 'editor-ui.js', 'editor-ui.d.ts', 'index.js', 'index.d.ts'];
const PHASER = ['phaser.js', 'phaser.d.ts'];
/** three.js helpers: warm-up and a fixed light pool, holding one object in a hand, pose limits and clips by speed band, animation states. */
const THREE = ['three-warmup.js', 'three-warmup.d.ts', 'three-hold.js', 'three-hold.d.ts', 'three-pose.js', 'three-pose.d.ts', 'three-anim.js', 'three-anim.d.ts'];

/** Kit files a game needs for its engine (three and canvas share the generic loop binding; three adds its helpers). */
export function kitFilesFor(engine: string) {
  return engine === 'phaser' ? [...COMMON, ...PHASER] : engine === 'three' ? [...COMMON, ...THREE] : [...COMMON];
}

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
/** Content hash that ignores line endings (git may rewrite them on checkout). */
const contentHash = (text: unknown) => sha(String(text).replace(/\r\n/g, '\n'));

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

/** phaser | three | canvas from package.json dependencies (canvas when neither engine is there). */
export function detectKitEngine(root: string) {
  const pkg = readJson(path.join(root, 'package.json'));
  const deps: Record<string, unknown> = { ...(field(pkg, 'dependencies') ?? {}), ...(field(pkg, 'devDependencies') ?? {}) };
  if (deps.phaser) return 'phaser';
  if (deps.three) return 'three';
  return 'canvas';
}

/** The kit is dev-only through import.meta.env, so it needs Vite; anything else takes the n/a path. */
export const NO_VITE =
  'The playtest kit needs a Vite project (vite in package.json or a vite.config): it relies on import.meta.env so it never ships to players. ' +
  'For this game write "playtest kit: n/a: <reason>" in pixelriver/wiki/tech/verification.md and verify with pixelriver playtest (one-shot) plus ad-hoc scripts; the scenario gate does not apply.';

function usesVite(root: string) {
  const pkg = readJson(path.join(root, 'package.json'));
  const deps: Record<string, unknown> = { ...(field(pkg, 'dependencies') ?? {}), ...(field(pkg, 'devDependencies') ?? {}) };
  return Boolean(deps.vite) || ['vite.config.ts', 'vite.config.js', 'vite.config.mjs', 'vite.config.mts', 'vite.config.cts', 'vite.config.cjs'].some((f) => existsSync(path.join(root, f)));
}

/** What a Babylon Lite game writes in pixelriver/wiki/tech/verification.md: the kit has no Babylon Lite binding yet. */
export const KIT_NA_BABYLON = 'playtest kit: n/a (no binding yet)';

/**
 * Babylon Lite owns its render loop and the kit has no binding for it: `pixelriver kit add` refuses such a game, and
 * `pixelriver scenario run` / `pixelriver playtest script` stop with this before opening a page (never "run pixelriver kit add").
 */
export const BABYLON_LITE_NA =
  'This is a Babylon Lite (@babylonjs/lite) game and the playtest kit has no Babylon Lite binding yet, so pixelriver kit add, ' +
  'pixelriver scenario run and pixelriver playtest script do not apply to it. ' +
  `Write "${KIT_NA_BABYLON}" in pixelriver/wiki/tech/verification.md and verify with pixelriver playtest (one-shot; it re-runs WebGPU games in a WebGPU-capable browser) ` +
  'plus ad-hoc scripts on the dev-only window.__pixelriver test hook; the scenario gate does not apply.';

/** The folder's package.json depends on Babylon Lite (@babylonjs/lite). */
export function usesBabylonLite(root: string) {
  const pkg = readJson(path.join(root, 'package.json'));
  const deps: Record<string, unknown> = { ...(field(pkg, 'dependencies') ?? {}), ...(field(pkg, 'devDependencies') ?? {}) };
  return Boolean(deps['@babylonjs/lite']);
}

/**
 * A Babylon Lite game: the project root, or any folder from `gameDir` (a game in a subfolder, the
 * kit's folder) up to the root, depends on @babylonjs/lite. The kit has no binding for it yet.
 */
export function isBabylonLiteGame(root: string, gameDir = root) {
  if (usesBabylonLite(root)) return true;
  for (let d = path.resolve(gameDir); ; d = path.dirname(d)) {
    if (!isInsideRel(path.relative(root, d))) return false;
    if (usesBabylonLite(d)) return true;
  }
}

/**
 * Copy the kit into <root>/<dir> (default src/playtest). Vite projects only. Files that match the kit are left
 * alone; files the kit wrote earlier and nobody edited are upgraded; edited copies are refused
 * unless `force`.
 */
export function kitAdd(cwd: string, { engine = 'auto', force = false, dir = DEFAULT_KIT_DIR, kitRoot = KIT_ROOT }: { engine?: string; force?: boolean; dir?: string; kitRoot?: string } = {}) {
  const root = findProjectRoot(cwd);
  const requested = String(engine ?? 'auto').toLowerCase();
  if (requested === 'babylon') throw new CliError(BABYLON_LITE_NA, 1);
  if (requested !== 'auto' && !KIT_ENGINES.includes(requested)) throw new CliError(`Unknown engine "${engine}". Choose one of: ${KIT_ENGINES.join(', ')}, auto.`, 2);
  // --dir is relative to the project root (the folder holding pixelriver/project.json), not to the current folder
  const dest = path.resolve(root, dir);
  const rel = toPosix(path.relative(root, dest)) || '.';
  if (rel !== '.' && !isInsideRel(path.relative(root, dest))) throw new CliError(`--dir must be inside the project (${root})`, 2);
  if (/^(pixelriver|\.pixelriver)(\/|$)/i.test(rel)) throw new CliError('--dir must not be inside pixelriver/ or .pixelriver/ (the kit is game code)', 2);
  // Babylon Lite games have no kit binding yet (any folder from the kit up to the root counts), whatever --engine says.
  if (isBabylonLiteGame(root, path.dirname(dest))) throw new CliError(BABYLON_LITE_NA, 1);
  // The game may live in a subfolder (--dir game/src/playtest): its Vite project is the nearest one from the kit up to
  // the root, and the engine is read from that folder's package.json
  const viteDir = nearestViteDir(root, dest);
  if (!viteDir) {
    const where = dir === DEFAULT_KIT_DIR ? '' : ` (--dir ${dir} is read from the project root, ${root}, not the current folder; no folder from ${rel} up to it is a Vite project)`;
    throw new CliError(`${NO_VITE}${where}`, 1);
  }
  const finalEngine = requested === 'auto' ? detectKitEngine(viteDir) : requested;
  // nothing is written through a link (a cloned folder may hold one that points out of it), --force or not
  const links = [...new Set([...kitFilesFor(finalEngine), KIT_MANIFEST, NOTICE_FILE].map((f) => linkOnTheWay(root, rel === '.' ? f : `${rel}/${f}`)).filter((l) => l !== null))];
  if (links.length) {
    throw new CliError(`Refusing to write the playtest kit through ${links.length === 1 ? 'a symbolic link' : 'symbolic links'}: ${links.join(', ')}. A link can point out of the project, so a write would land elsewhere. Remove ${links.length === 1 ? 'it' : 'them'} and run ${kitAddCommand(rel)} again.`, 1, { links });
  }

  const manifestPath = path.join(dest, KIT_MANIFEST);
  const manifest = readJson(manifestPath);
  const manifestFiles = field(manifest, 'files');
  // kit.json's `files` is checked to be an object (or null) only: its values stay unknown
  const recorded: Readonly<Record<string, unknown>> | null = manifest && typeof manifestFiles === 'object' ? (manifestFiles as Readonly<Record<string, unknown>> | null) : {};
  const plan = kitFilesFor(finalEngine).map((name) => {
    const source = readFileSync(path.join(kitRoot, name), 'utf8');
    const target = path.join(dest, name);
    if (!existsSync(target)) return { name, source, action: 'create' };
    const current = readFileSync(target, 'utf8');
    if (contentHash(current) === contentHash(source)) return { name, source, action: 'unchanged' };
    if (recorded[name] && recorded[name] === contentHash(current)) return { name, source, action: 'update' };
    return { name, source, action: 'modified' };
  });
  const modified = plan.filter((p) => p.action === 'modified').map((p) => `${rel}/${p.name}`);
  if (modified.length && !force) {
    throw new CliError(
      `Refusing to overwrite edited kit file${modified.length === 1 ? '' : 's'}: ${modified.join(', ')}. They differ from the kit and from what "pixelriver kit add" wrote. ` +
        'Re-run with --force to replace them (your edits are lost), or keep them as they are.',
      1,
      { modified },
    );
  }
  mkdirSync(dest, { recursive: true });
  const created: string[] = [];
  const updated: string[] = [];
  const overwritten: string[] = [];
  const unchanged: string[] = [];
  for (const p of plan) {
    const out = `${rel}/${p.name}`;
    if (p.action === 'unchanged') {
      unchanged.push(out);
      continue;
    }
    writeFileSync(path.join(dest, p.name), p.source);
    (p.action === 'create' ? created : p.action === 'update' ? updated : overwritten).push(out);
  }
  const files = Object.fromEntries(plan.map((p) => [p.name, contentHash(p.source)]));
  // the kit is Game Code: kit.json names it, its owner, licence and home beside the hashes, and the notice file says it in words
  const nextManifest = { kit: 'playtest-kit', ...KIT_NOTICE_FIELDS, protocol: 2, cliVersion: getVersion(), engine: finalEngine, files };
  const manifestText = JSON.stringify(nextManifest, null, 2) + '\n';
  const prevText = existsSync(manifestPath) ? readFileSync(manifestPath, 'utf8') : null;
  // `{} | null | undefined` is unknown spelled as a type a spread takes: it claims nothing about the file
  if (prevText === null || JSON.stringify({ ...(readJson(manifestPath) as {} | null | undefined), cliVersion: null }) !== JSON.stringify({ ...nextManifest, cliVersion: null })) {
    writeFileSync(manifestPath, manifestText);
  }
  const notice = writeNotice(dest, 'kit');

  const notes: string[] = [];
  const hasProject = existsSync(path.join(root, PROJECT_FILE));
  return {
    engine: finalEngine,
    engineSource: requested === 'auto' ? 'detected' : 'flag',
    root,
    dir: rel,
    created,
    updated,
    overwritten,
    unchanged,
    idempotent: created.length + updated.length + overwritten.length === 0,
    notice: { file: `${rel}/${NOTICE_FILE}`, action: notice },
    snippet: integrationSnippet(finalEngine, importPrefix(toPosix(path.relative(viteDir, dest)) || '.')),
    next: nextSteps(hasProject, finalEngine),
    notes,
  };
}

/**
 * Write PIXELRIVER-NOTICE.md (credit.mts noticeText) into `dir` when it is missing or says something else: the notice is
 * PixelRiver's, like kit.json. `place`: beside the kit, or in src/ of a starter with no kit.
 */
export function writeNotice(dir: string, place: 'kit' | 'starter'): 'created' | 'updated' | 'unchanged' {
  const file = path.join(dir, NOTICE_FILE);
  const text = noticeText(place);
  const before = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (before !== null && before.replace(/\r\n/g, '\n') === text) return 'unchanged';
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, text);
  return before === null ? 'created' : 'updated';
}

/**
 * The folder of the game's Vite project for a kit copy at `dest`: the nearest folder from the kit's parent (the kit's
 * own folder when it is the root) up to the project root that has vite in package.json or a vite.config; null when none.
 */
function nearestViteDir(root: string, dest: string): string | null {
  const top = path.resolve(root);
  for (let d = path.resolve(dest) === top ? top : path.dirname(path.resolve(dest)); ; d = path.dirname(d)) {
    if (usesVite(d)) return d;
    if (d === top || path.dirname(d) === d) return null;
  }
}

/** Import specifier prefix from the usual entry (src/main.* of the game's Vite project) to the kit folder (`rel`: from that project's folder). */
function importPrefix(rel: string) {
  if (rel.startsWith('src/')) return `./${rel.slice(4)}`;
  return `./${rel}`;
}

/** The integration snippet `pixelriver kit add` prints (10 lines; three adds its warm-up, light pool, game.gl and holds). */
export function integrationSnippet(engine: string, prefix = './playtest') {
  if (engine === 'phaser') {
    return [
      `import { startPhaser } from '${prefix}/phaser.js';`,
      `import { definePlaytest, emit, random, now, setReady } from '${prefix}/index.js';`,
      'const game = new Phaser.Game(config);',
      'setReady(false); startPhaser(game);      // the kit owns the clock; call setReady(true) when the title is up',
      'definePlaytest({',
      "  state: () => ({ scene, score, lives, level, player: { x, y } }),",
      "  objectives: [{ id: 'win', describe: 'Reach the victory screen', done: () => scene === 'victory' }],",
      "  scenarios: { boss: () => jumpToBoss() }, actions: { start: { legal: () => scene === 'title', apply: () => start() } },",
      '});',
      "// Gameplay: random() not Math.random(), now() for timers; emit('pickup', { kind }) on every game event.",
    ].join('\n');
  }
  if (engine === 'three') {
    return [
      `import { startLoop, definePlaytest, emit, random, now, setReady } from '${prefix}/index.js';`,
      `import { warmUp, lightPool, relinkWatch } from '${prefix}/three-warmup.js';`,
      `import { createHolds } from '${prefix}/three-hold.js';   // attachHeld, addMarkers, handFrame: held objects; three-pose.js: IK roll limits, pickClip; three-anim.js: createAnimator (a character's clip states)`,
      'setReady(false);   // scenarios wait for the warm-up',
      'const lights = lightPool(scene, { count: 4, make: () => new THREE.PointLight(0xffaa66, 0, 6, 2) });   // every light at boot: acquire() / release(), never add, remove or hide one in play',
      'const gl = relinkWatch(renderer), holds = createHolds();',
      'startLoop({ update: (dtMs) => game.update(dtMs / 1000), render: () => { renderer.render(scene, camera); gl.sample(); } });   // replaces your rAF loop',
      '// load every model first and show the loader; once it has painted (two frames), link every program behind it (one hidden instance of each later effect; a composer: target: composer.readBuffer)',
      'requestAnimationFrame(() => requestAnimationFrame(() => warmUp(renderer, scene, camera, { effects: [/* debris, scorch, muzzle flash */], watch: gl }).finally(() => setReady(true))));',
      "definePlaytest({ state: () => ({ scene, score, gl: gl.state(), holds: holds.state() }), objectives: [/* ... */], scenarios: {}, actions: { start: { legal: () => scene === 'title', apply: () => start() } } });",
      "// Gameplay: random() not Math.random(); now() (game time) for timers; emit('explosion') on every game event a scenario should see.",
    ].join('\n');
  }
  const render = 'game.draw()';
  return [
    `import { startLoop, definePlaytest, emit, random, now } from '${prefix}/index.js';`,
    `startLoop({ update: (dtMs) => game.update(dtMs / 1000), render: () => ${render} });   // replaces your rAF loop`,
    'definePlaytest({',
    "  state: () => ({ scene, score, lives, level, player: { x, y } }),",
    "  objectives: [{ id: 'win', describe: 'Reach the victory screen', done: () => scene === 'victory' }],",
    "  scenarios: { boss: () => jumpToBoss() },",
    "  actions: { start: { legal: () => scene === 'title', apply: () => start() } },",
    '});',
    '// Gameplay: random() not Math.random(); now() (game time) for timers and hit-stop, not performance.now().',
    "// emit('pickup', { kind }) on every game event a scenario should see.",
  ].join('\n');
}

/** The warm-up scenario an existing three game copies into pixelriver/scenarios/ once game.gl is in its state (its steps are the game's own). */
export const THREE_RELINK_SCENARIO = {
  name: 'warm-no-relink',
  proves: 'The boot warm-up links every shader program: a run to the first explosion links none (game.gl.late names any that did, and says when a light-count change made it: lightPool, not more warm-up, fixes that)',
  seed: 1,
  steps: [{ act: { id: 'start' } }, { watch: { event: '<the first explosion or effect event>', maxFrames: 1800 } }, { tick: 120 }],
  expect: { state: [{ path: 'game.gl.warmed', op: '>', value: 0 }, { path: 'game.gl.relinked', op: '==', value: 0 }, { path: 'game.gl.late', op: '==', value: 'none' }] },
};

function nextSteps(hasProject: boolean, engine: string | null = null) {
  return [
    'Wire the snippet into the entry file: the loop, definePlaytest (state, objectives, setup scenarios, actions), emit() on game events.',
    'Route gameplay randomness through random() and game timers through now().',
    ...(engine === 'three'
      ? [
          'three: run warmUp() (src/playtest/three-warmup.js) after every model has loaded, behind the loader, with one hidden instance of each later effect; after a later load (a level, a section) await warmUp again with { watch: gl }. Make every light at boot (lightPool) and never add, remove or hide one in play: set its intensity. Held objects hang from the hand bone with three-hold.js attachHeld() and report game.holds.',
          `three: once game.gl is in the state, add the warm-up scenario as ${toPosix(SCENARIOS_DIR)}/warm-no-relink.json with your own start and first-explosion steps: ${JSON.stringify(THREE_RELINK_SCENARIO)}`,
        ]
      : []),
    `Write one scenario per Asked-for item in ${toPosix(SCENARIOS_DIR)}/<name>.json (format: pixelriver-build references/playtest-kit.md)${hasProject ? '' : ' (no pixelriver/project.json here: scenarios still live in pixelriver/scenarios/)'}.`,
    'Run: pixelriver scenario run --all   (the full gate: milestone close and Finishing; commits between them: pixelriver scenario run --quick --commit -m "<msg>")',
  ];
}

export function formatKitAdd(r: ReturnType<typeof kitAdd>) {
  const lines = [`Playtest kit (${r.engine}, ${r.engineSource}) in ${r.dir}/`];
  if (r.created.length) lines.push(`created: ${r.created.join(', ')}`);
  if (r.updated.length) lines.push(`updated (unedited older copies): ${r.updated.join(', ')}`);
  if (r.overwritten.length) lines.push(`overwrote (--force): ${r.overwritten.join(', ')}`);
  if (r.idempotent) lines.push('already installed and current: nothing changed');
  if (r.notice && r.notice.action !== 'unchanged') lines.push(`${r.notice.action === 'created' ? 'wrote' : 'refreshed'} ${r.notice.file} (the kit is PixelRiver Game Code: use it inside this game; a released game shows the PixelRiver credit)`);
  for (const n of r.notes) lines.push(`note: ${n}`);
  lines.push('', 'Integration (entry file):', ...r.snippet.split('\n').map((l) => `  ${l}`), '', 'next:');
  r.next.forEach((s, i) => lines.push(`  ${i + 1}. ${s}`));
  return lines.join('\n');
}

const KIT_SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'pixelriver', 'public', 'coverage']);

/** Is `m` pixelriver kit add's manifest (a game may have a kit.json of its own)? */
const isKitManifest = (m: unknown): m is Record<string, unknown> => Boolean(m) && field(m, 'kit') === 'playtest-kit';

/**
 * The game's kit copies: src/playtest (pixelriver kit add's default) when it holds one (a playtest-core.js or a kit.json),
 * else every folder under the game that holds a playtest-core.js or kit add's manifest (`pixelriver kit add --dir <dir>`, a
 * game in a subfolder), build output, node_modules and dot folders skipped (a few levels down, a few thousand folders
 * at most). Paths relative to the game, "/"-separated. The one lookup of a game's kit: installedKit (the status Kit:
 * line, pixelriver model check's hints) and kit-copy.mts (the stage() checks) both read it, so they never disagree.
 */
export function kitCopyDirs(root: string, { maxDepth = 6, maxDirs = 3000 } = {}): string[] {
  const def = path.join(root, ...DEFAULT_KIT_DIR.split('/'));
  if (existsSync(path.join(def, 'playtest-core.js')) || existsSync(path.join(def, KIT_MANIFEST))) return [DEFAULT_KIT_DIR];
  const found: string[] = [];
  let seen = 0;
  const visit = (abs: string, depth: number): void => {
    if (depth > maxDepth || seen++ > maxDirs) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    const files = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
    if (files.has('playtest-core.js') || (files.has(KIT_MANIFEST) && isKitManifest(readJson(path.join(abs, KIT_MANIFEST))))) {
      found.push(toPosix(path.relative(root, abs)) || '.');
      return;
    }
    for (const e of entries) if (e.isDirectory() && !e.name.startsWith('.') && !KIT_SKIP_DIRS.has(e.name)) visit(path.join(abs, e.name), depth + 1);
  };
  visit(root, 0);
  return found;
}

/** The `pixelriver kit add` that refreshes the copy in `dir` (a copy outside src/playtest needs its --dir, or a second copy is written). */
export const kitAddCommand = (dir: string | null | undefined) => `pixelriver kit add${!dir || dir === DEFAULT_KIT_DIR ? '' : ` --dir ${dir}`}`;

/**
 * The game's playtest kit as installed: the first of its kit copies (kitCopyDirs: src/playtest first, then a bounded
 * search for a copy elsewhere) with kit add's manifest, the PixelRiver version that wrote it and which of its engine's kit
 * files it lacks (an older kit lacks the three helpers). null when the game has none.
 */
export function installedKit(root: string): { dir: string; cliVersion: string | null; engine: string; missing: string[] } | null {
  const read = (file: string) => {
    const m = readJson(file);
    // the check on this line proves `files` a non-null object
    return isKitManifest(m) && typeof m.files === 'object' && m.files ? (m as Record<string, unknown> & { files: object }) : null;
  };
  const found = kitCopyDirs(root).map((d) => path.join(root, ...d.split('/'), KIT_MANIFEST)).find((f) => existsSync(f) && read(f)) ?? null;
  if (!found) return null;
  // found is the file the find above kept for a non-null read(f); this reads it again
  const m = read(found)!;
  const engine = typeof m.engine === 'string' && KIT_ENGINES.includes(m.engine) ? m.engine : detectKitEngine(nearestViteDir(root, path.dirname(found)) ?? root);
  return { dir: toPosix(path.relative(root, path.dirname(found))) || '.', cliVersion: typeof m.cliVersion === 'string' ? m.cliVersion : null, engine, missing: kitFilesFor(engine).filter((f) => !(f in m.files)) };
}

/** The example scenarios a scaffolded starter ships, from its template folders (only into a PixelRiver project without scenarios). */
export function installSampleScenario(root: string, folders: readonly string[]) {
  const sources = folders.filter((f) => existsSync(f)).flatMap((f) => readdirSync(f).filter((n) => n.endsWith('.json')).map((name) => ({ name, from: path.join(f, name) })));
  if (!sources.length || !existsSync(path.join(root, PROJECT_FILE))) return [];
  const dir = path.join(root, SCENARIOS_DIR);
  if (existsSync(dir) && readdirSync(dir).some((f) => f.toLowerCase().endsWith('.json'))) return [];
  mkdirSync(dir, { recursive: true });
  const written: string[] = [];
  for (const { name, from } of sources.sort((a, b) => a.name.localeCompare(b.name))) {
    writeFileSync(path.join(dir, name), readFileSync(from));
    written.push(toPosix(path.join(SCENARIOS_DIR, name)));
  }
  return written;
}
