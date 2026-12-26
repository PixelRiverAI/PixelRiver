// `pixelriver scaffold`: copy a starter into the project root, filling __SLUG__ / __TITLE__ / __PORT__: the toolkit every
// stack shares (plugin/templates/toolkit/: input, screens and focus, touch, saving, sound, scaling and juice as behaviour,
// with no sample game and no made screens) and what is the stack's own (plugin/templates/games/<stack>/), plus the
// playtest kit (plugin/kit/ -> src/playtest/) for the stacks with a kit binding (phaser, three, canvas; babylon has none
// yet and keeps its own dev-only test hook). Every public release shows the PixelRiver credit badge: the scaffold copies
// the official badges unaltered from plugin/brand/ into public/pixelriver/ (credit.mts), and writes the Game Code notice
// (PIXELRIVER-NOTICE.md) beside the kit, or in src/ for babylon. Never touches AGENTS.md or CLAUDE.md, and in .pixelriver/
// writes only the starter record of a scaffold before pixelriver init (STARTER_RECORD); in pixelriver/ it only adds the
// starter's example scenarios (marked `"example": true`: example-scenarios.mts) to pixelriver/scenarios/ when that folder has none,
// and the done audit's scripts (pixelriver/audit/behaviour.json, touch.json) that are not there yet. It writes
// .gitignore and .gitattributes (LF line ends, binary assets) and merges the missing entries into ones the project
// already has, never overwriting them, and .claude/launch.json (the game's dev server for hosts that start a preview
// from it) when there is none.
// --orientation and --pixel-art rewrite the VIEW literals of src/core/constants.ts (`orientation: 'any',`,
// `pixelArt: false,`, `pixelShort: 360,`) and record orientation, pixelArt and pixelShort in pixelriver/project.json; the phone
// sizes of pixelriver/scenarios/*.json and pixelriver/audit/*.json follow the orientation. Without a stack (setView) the same flags
// set only the view of the game here, before or after its scaffold, and copy no template file.
// Existing template files, src/ or package.json are a conflict that needs --force, unless they are the same stack's
// starter as an earlier scaffold wrote it, every file unchanged (STARTER_RECORD): the scaffold after init writes over it,
// its README too, and removes what this version's starter no longer has, by name.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { BRAND_ROOT, CREDIT_TEXT, GAME_BRAND_DIR, LICENSE_TITLE, NOTICE_FILE, README_GAME_CODE_LINE, STARTER_BADGES } from './credit.mts';
import { CliError, count as countOf } from './output.mts';
import { field, isInt } from './guards.mts';
import { linkOnTheWay, TEMPLATES_ROOT, toPosix } from './paths.mts';
import { findProjectRoot, PROJECT_FILE, readProject, setProject } from './project.mts';
import { DEFAULT_KIT_DIR, installSampleScenario, KIT_ENGINES, KIT_MANIFEST, KIT_NA_BABYLON, kitAdd, kitFilesFor, writeNotice } from './kit.mts';
import { wikiRootFor } from './wiki.mts';

export const GAME_STACKS = ['phaser', 'three', 'canvas', 'babylon'];
/** The `engine` pixelriver/project.json gets for each starter. */
const STACK_ENGINES: Readonly<Record<string, string>> = Object.freeze({ phaser: 'phaser', three: 'three.js', canvas: 'canvas', babylon: 'babylon.js-lite' });
export const PORT_MIN = 5200;
export const PORT_MAX = 5899;

/** Where the placeholder game lives (the file the agent replaces first). */
export const CORE_LOOP = 'src/game/game.ts';

/** The folder of the templates root that holds what the stacks share, and its entries that are no file of the game. */
const TOOLKIT = 'toolkit';
const TOOLKIT_APART = /^(?:README\.md$|audit\/|scenarios\/)/;
/** The line of a stack's README the toolkit's README takes the place of. */
const TOOLKIT_README_LINE = '<!-- toolkit/README.md -->';

const STACK_LABEL: Record<string, string> = {
  phaser: 'Phaser + Vite + TypeScript (2D action / arcade / platformer)',
  three: 'Three.js + Vite + TypeScript (3D)',
  canvas: 'Canvas 2D + DOM + Vite + TypeScript (puzzle / card / board / UI-heavy)',
  babylon: 'Babylon.js Lite + Havok + Vite + TypeScript (3D, when the user asks for Babylon or Havok; WebGPU only)',
};

/**
 * The templates pin everything except TypeScript: the agent looks up the newest stable release
 * (the `latest` dist-tag only, never beta/rc/next, never a remembered version) and installs exactly it.
 */
export const TYPESCRIPT_LOOKUP = 'npm view typescript dist-tags.latest';
export const TYPESCRIPT_INSTALL = 'npm install -D --save-exact typescript@<that version>';
export const TYPESCRIPT_CHECK = 'npx tsc -v';

/** Top-level names a scaffold must never write. */
const PROTECTED = new Set(['pixelriver', '.pixelriver', 'agents.md', 'claude.md', '.claude', '.git']);
/** Template-side files that are never copied (left behind by a local test of the template). */
const SKIP = new Set(['node_modules', 'dist', 'package-lock.json', '.DS_Store', 'Thumbs.db']);
/** Kept when the project already has one, even with --force (never a conflict). */
const KEEP_EXISTING = new Set(['README.md']);
/** Title used when neither --title nor pixelriver/project.json names the game: obviously temporary. */
export const TEMP_TITLE = 'Untitled — restyle me';
/** Merged line by line (.gitattributes: pattern by pattern) when the project already has one. */
const MERGE_LINES = new Set(['.gitignore', '.gitattributes']);
/** Existing entries that block a scaffold unless --force. */
const GUARDED = ['package.json', 'src'];
/**
 * Ignore root build output and dependencies at every depth. Provenance mirrors asset paths, so keep both
 * pixelriver/provenance/dist/ and the records for bundled package files. The exception comes after the
 * node_modules rule even when the template or the project's existing .gitignore supplies it.
 */
export const DEFAULT_GITIGNORE = 'node_modules/\n/dist/\n.env*\n.claude/settings.local.json\n!/pixelriver/provenance/node_modules/\n';
/** Asset types git must never convert (text=auto would detect most; these never go through a line-end filter). */
const BINARY_PATTERNS = [
  'png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'ico',
  'mp3', 'ogg', 'wav', 'm4a', 'flac', 'mp4', 'webm',
  'glb', 'bin', 'ktx2', 'hdr', 'fbx', 'blend',
  'woff', 'woff2', 'ttf', 'otf', 'wasm', 'zip', 'pdf',
];
/**
 * The game repo's line-end rules: every text file is LF in the index and in every checkout, Windows
 * (core.autocrlf=true) included, so a word list or level file never comes back CRLF from a checkout, restore or
 * stash, and LF-anchored edits keep matching. Windows batch files stay CRLF (cmd.exe misreads labels and goto in an
 * LF .cmd/.bat). Binary assets are never converted.
 */
export const DEFAULT_GITATTRIBUTES = [
  '# LF line ends in every checkout (Windows too), CRLF batch files for cmd.exe; binary assets are never converted.',
  '* text=auto eol=lf',
  '*.cmd text eol=crlf',
  '*.bat text eol=crlf',
  ...BINARY_PATTERNS.map((ext) => `*.${ext} binary`),
  '',
].join('\n');
/** Files the scaffold writes from a constant when the template has none (some packagers drop dotfiles). */
const DOTFILE_DEFAULTS: Record<string, string> = { '.gitignore': DEFAULT_GITIGNORE, '.gitattributes': DEFAULT_GITATTRIBUTES };

/**
 * `current` plus the lines of `wanted` it lacks (.gitignore: `dist` and `dist/` count as the same entry), appended in
 * order; unchanged when nothing is missing.
 */
export function withLines(current: string, wanted: string) {
  const have = new Set(current.split(/\r?\n/).map((l) => l.trim()));
  const add = wanted.split(/\r?\n/).filter((l) => l.trim() && !have.has(l.trim()) && !have.has(l.trim().replace(/\/$/, '')) && !have.has(`${l.trim()}/`));
  // the added lines take the file's own line ends
  const eol = /\r\n/.test(current) ? '\r\n' : '\n';
  return add.length ? `${current}${current.endsWith('\n') || !current ? '' : eol}${add.join(eol)}${eol}` : current;
}

const attrPattern = (line: string) => {
  const t = line.trim();
  return !t || t.startsWith('#') ? null : t.split(/\s+/)[0];
};

/**
 * Merge `wanted` (.gitattributes rules) into an existing file without changing any rule it has: a pattern the file
 * already names keeps its own attributes, the catch-all `*` rule goes first (later lines override it, so the project's
 * own rules keep winning) and the other missing patterns go last. Keeps the file's line ends.
 * @returns catchAllWithoutLf: the project's own
 *   `*` rule when it sets neither eol=lf nor -text (a Windows clone may then check text files out CRLF)
 */
export function mergeGitattributes(current: string, wanted = DEFAULT_GITATTRIBUTES): { text: string; added: string[]; catchAllWithoutLf: string | null } {
  const eol = /\r\n/.test(current) ? '\r\n' : '\n';
  const have = new Set(current.split(/\r?\n/).map(attrPattern).filter(Boolean));
  const add = wanted.split(/\r?\n/).filter((l) => attrPattern(l) && !have.has(attrPattern(l)));
  const first = add.filter((l) => attrPattern(l) === '*');
  const last = add.filter((l) => attrPattern(l) !== '*');
  let text = current;
  if (last.length) text = `${text}${text === '' || /\n$/.test(text) ? '' : eol}${last.join(eol)}${eol}`;
  if (first.length) text = `${first.join(eol)}${eol}${text}`;
  const own = current.split(/\r?\n/).map((l) => l.trim()).filter((l) => attrPattern(l) === '*');
  const lf = (rule: string) => /(?:^|\s)eol=lf(?:\s|$)/.test(rule) || /(?:^|\s)-text(?:\s|$)/.test(rule) || /(?:^|\s)binary(?:\s|$)/.test(rule);
  const catchAllWithoutLf = own.length && !own.some(lf) ? own[own.length - 1] : null;
  return { text, added: add, catchAllWithoutLf };
}
const TEXT_EXT = new Set(['', '.ts', '.tsx', '.js', '.mjs', '.cjs', '.json', '.html', '.css', '.md', '.txt', '.svg', '.glsl']);

// --- phone orientation and pixel art ---------------------------------------------------------------

/** VIEW.orientation values (src/core/constants.ts) and pixelriver/project.json `orientation`. */
export const ORIENTATIONS = Object.freeze(['any', 'landscape', 'portrait']);
/** The pixel-art short side (VIEW.pixelShort, in art pixels) --short accepts: 180 and 360 are the usual grids. */
export const PIXEL_SHORT_MIN = 90;
export const PIXEL_SHORT_MAX = 1080;
/** The file whose VIEW literals --orientation and --pixel-art rewrite. */
export const CONSTANTS_FILE = 'src/core/constants.ts';

/**
 * The phone viewport presets a game is checked at for its orientation: landscape games at phone-landscape, portrait
 * games at phone-portrait, and both when it is 'any' or not recorded yet.
 */
export function phoneSizes(orientation: unknown) {
  if (orientation === 'landscape') return 'phone-landscape';
  if (orientation === 'portrait') return 'phone-portrait';
  return 'phone-landscape,phone-portrait';
}

const isLock = (o: unknown) => o === 'landscape' || o === 'portrait';
const PHONE_PRESET_RE = /^phone-(?:landscape|portrait)$/;
const SIZES_FIELD_RE = /("sizes"\s*:\s*")([^"\n]*)(")/g;
const SIZES_FLAG_RE = /(--sizes\s+)([\w,-]+)/g;
const sortedList = (list: string) => list.split(',').sort().join(',');

/**
 * Move the phone sizes of a scenario or audit script (its "sizes" field and the --sizes of its run command) from one
 * orientation to another: the phone presets of `from` become those of `to`, desktop and other sizes stay. Between two
 * locks the presets swap, so a rotate-card check at the other phone size follows too. Only a list whose phone presets
 * are exactly `from`'s is rewritten.
 */
export function reorientSizes(text: string, from: unknown, to: unknown) {
  const a = phoneSizes(from);
  const b = phoneSizes(to);
  if (a === b) return text;
  const map = new Map([[sortedList(a), b]]);
  if (isLock(from) && isLock(to)) map.set(sortedList(b), a);
  const move = (list: string) => {
    const items = list.split(',');
    const phones = items.filter((s) => PHONE_PRESET_RE.test(s.trim()));
    const next = phones.length ? map.get(sortedList(phones.map((s) => s.trim()).join(','))) : undefined;
    if (!next) return list;
    const first = items.findIndex((s) => PHONE_PRESET_RE.test(s.trim()));
    const rest = items.filter((s) => !PHONE_PRESET_RE.test(s.trim()));
    return [...rest.slice(0, first), ...next.split(','), ...rest.slice(first)].join(',');
  };
  return text.replace(SIZES_FIELD_RE, (_: string, pre: string, list: string, post: string) => `${pre}${move(list)}${post}`).replace(SIZES_FLAG_RE, (_: string, pre: string, list: string) => `${pre}${move(list)}`);
}

/** Set the phone sizes of a template scenario or audit script (written for orientation 'any') for `orientation`. */
export function orientSizes(text: string, orientation: unknown) {
  return reorientSizes(text, 'any', orientation);
}

/**
 * Move the phone sizes of every pixelriver/scenarios/*.json and pixelriver/audit/*.json to `to`: first from the orientation recorded
 * before (`from`, when it changes), then the template's 'any' sizes still left. Only a list that holds exactly the old
 * presets changes.
 * @returns the files rewritten (posix, project-relative)
 */
export function reorientProjectFiles(root: string, from: unknown, to: unknown): string[] {
  const changed = [];
  for (const dir of [path.join('pixelriver', 'scenarios'), AUDIT_DIR]) {
    let names = [];
    try {
      names = readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.json')).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      const file = path.join(root, dir, name);
      let text;
      try {
        if (!statSync(file).isFile()) continue;
        text = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      let next = isLock(from) && from !== to ? reorientSizes(text, from, to) : text;
      next = orientSizes(next, to);
      if (next !== text) {
        writeFileSync(file, next);
        changed.push(toPosix(path.join(dir, name)));
      }
    }
  }
  return changed;
}

/** [start, end) of the `export const VIEW = { … }` object in constants.ts (string and comment aware), or null. */
function viewBlock(text: string) {
  const m = /export\s+const\s+VIEW\b[^=]*=\s*\{/.exec(text);
  if (!m) return null;
  let depth = 0;
  for (let i = m.index + m[0].length - 1; i < text.length; i++) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') i = text.indexOf('\n', i) < 0 ? text.length : text.indexOf('\n', i);
    else if (c === '/' && text[i + 1] === '*') i = text.indexOf('*/', i + 2) < 0 ? text.length : text.indexOf('*/', i + 2) + 1;
    else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === '\\' ? 2 : 1;
      i = j;
    } else if (c === '{') depth += 1;
    else if (c === '}' && (depth -= 1) === 0) return [m.index, i + 1];
  }
  return null;
}

/** The VIEW literals: one line each, `orientation: 'any',`, `pixelArt: false,`, `pixelShort: 360,`. */
const VIEW_LITERALS = {
  orientation: { re: /^(\s*orientation\s*:\s*)(['"])(?:any|landscape|portrait)\2/m, put: (pre: string, q: string, v: string) => `${pre}${q}${v}${q}` },
  pixelArt: { re: /^(\s*pixelArt\s*:\s*)(?:true|false)\b/m, put: (pre: string, _q: string, v: string) => `${pre}${v}` },
  pixelShort: { re: /^(\s*pixelShort\s*:\s*)\d+\b/m, put: (pre: string, _q: string, v: string) => `${pre}${v}` },
};

/**
 * Set VIEW.orientation, VIEW.pixelArt and VIEW.pixelShort in constants.ts text (only the options given). A literal the
 * VIEW object does not hold (a template older than this CLI) is reported in `missing`, never added.
 */
export function applyViewOptions(text: string, { orientation = null, pixelArt = false, pixelShort = null }: { orientation?: string | null; pixelArt?: boolean; pixelShort?: number | null } = {}): { text: string; changed: string[]; missing: string[] } {
  const wanted = {
    ...(orientation ? { orientation } : {}),
    ...(pixelArt ? { pixelArt: 'true' } : {}),
    ...(pixelShort ? { pixelShort: String(pixelShort) } : {}),
  };
  const block = viewBlock(text);
  const changed = [];
  const missing = [];
  let view = block ? text.slice(block[0], block[1]) : '';
  for (const [field, value] of Object.entries(wanted)) {
    const { re, put } = VIEW_LITERALS[field as keyof typeof VIEW_LITERALS];
    const m = re.exec(view);
    if (!m) {
      missing.push(field);
      continue;
    }
    const next = put(m[1], m[2], value);
    if (next !== m[0]) changed.push(field);
    view = view.slice(0, m.index) + next + view.slice(m.index + m[0].length);
  }
  return { text: block ? text.slice(0, block[0]) + view + text.slice(block[1]) : text, changed, missing };
}

// --- .claude/launch.json -----------------------------------------------------------------------------

const LAUNCH_FILE = '.claude/launch.json';

/** The dev-server entry hosts start a preview from: the game slug, `npm run dev`, the project port. */
export function launchConfig(slug: string, port: number) {
  return { version: '0.0.1', configurations: [{ name: slug, runtimeExecutable: 'npm', runtimeArgs: ['run', 'dev'], port }] };
}

/**
 * Write .claude/launch.json when there is none; never overwrite one, and never write through a linked .claude folder.
 */
export function writeLaunchConfig(root: string, slug: string, port: number): { action: 'created' | 'kept' | 'skipped'; note: string | null } {
  const dir = path.join(root, '.claude');
  const file = path.join(root, ...LAUNCH_FILE.split('/'));
  let dirStat = null;
  try {
    dirStat = lstatSync(dir);
  } catch {
    dirStat = null;
  }
  if (dirStat && (dirStat.isSymbolicLink() || !dirStat.isDirectory())) {
    return { action: 'skipped', note: `.claude is ${dirStat.isSymbolicLink() ? 'a link' : 'not a folder'}, so ${LAUNCH_FILE} was not written: add {"name": "${slug}", "runtimeExecutable": "npm", "runtimeArgs": ["run", "dev"], "port": ${port}} to the host's launch configurations by hand.` };
  }
  if (existsSync(file)) {
    let ports = [];
    try {
      const cfg = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      ports = (Array.isArray(cfg?.configurations) ? cfg.configurations : []).map((c: unknown) => field(c, 'port'));
    } catch {
      return { action: 'kept', note: `Kept ${LAUNCH_FILE}, which is not valid JSON: fix it so hosts can start the dev server on port ${port}.` };
    }
    return { action: 'kept', note: ports.includes(port) ? null : `Kept ${LAUNCH_FILE}; it has no configuration on port ${port}: add {"name": "${slug}", "runtimeExecutable": "npm", "runtimeArgs": ["run", "dev"], "port": ${port}}.` };
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, `${JSON.stringify(launchConfig(slug, port), null, 2)}\n`);
  return { action: 'created', note: null };
}

/** URL/package-safe slug: lowercase ASCII letters, digits and dashes, never "pixelriver" (falls back to "game"). */
export function slugify(title: unknown) {
  const s = String(title ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/pixelriver/g, '-')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return s || 'game';
}

export function randomPort(rand = Math.random) {
  return PORT_MIN + Math.floor(rand() * (PORT_MAX - PORT_MIN + 1));
}

export function isValidPort(n: unknown) {
  return isInt(n) && n >= 1 && n <= 65535;
}

const inRange = (n: unknown) => isInt(n) && n >= PORT_MIN && n <= PORT_MAX;
const PIXELRIVER_RE = /pixelriver/i;

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Encode a value for the file it lands in: JSON/JS string bodies, HTML text, raw elsewhere. */
export function encodeFor(rel: string, value: unknown) {
  const ext = path.extname(rel).toLowerCase();
  if (['.ts', '.tsx', '.js', '.mjs', '.cjs', '.json'].includes(ext)) return JSON.stringify(String(value)).slice(1, -1);
  if (ext === '.html' || ext === '.svg') return String(value).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
  return String(value);
}

export function fillPlaceholders(rel: string, text: string, vars: Record<string, unknown>) {
  return text.replace(/__(SLUG|TITLE|PORT)__/g, (m: string, key: string) => (Object.hasOwn(vars, key) ? encodeFor(rel, vars[key]) : m));
}

/** All template files as posix-relative paths (sorted), skipping build leftovers. */
export function listTemplateFiles(dir: string) {
  const out: string[] = [];
  const visit = (rel: string) => {
    for (const name of readdirSync(path.join(dir, rel)).sort()) {
      if (SKIP.has(name)) continue;
      const r = rel ? `${rel}/${name}` : name;
      if (statSync(path.join(dir, r)).isDirectory()) visit(r);
      else out.push(r);
    }
  };
  visit('');
  return out;
}

/**
 * Every file a stack's starter gives a game: its path there and the template file it comes from, the toolkit's or the
 * stack's own, which wins.
 */
export function starterSources(stack: string, templatesRoot = TEMPLATES_ROOT): Map<string, string> {
  const out = new Map<string, string>();
  const shared = path.join(templatesRoot, TOOLKIT);
  if (existsSync(shared)) for (const rel of listTemplateFiles(shared)) if (!TOOLKIT_APART.test(rel)) out.set(rel, path.join(shared, rel));
  const own = path.join(templatesRoot, 'games', stack);
  for (const rel of listTemplateFiles(own)) out.set(rel, path.join(own, rel));
  return out;
}

/** A starter's text file as the game gets it, before its placeholders are filled: the stack's README holds the toolkit's. */
export function starterText(rel: string, source: string, templatesRoot = TEMPLATES_ROOT): string {
  const text = readFileSync(source, 'utf8');
  if (rel !== 'README.md' || !text.includes(TOOLKIT_README_LINE)) return text;
  return text.replace(TOOLKIT_README_LINE, () => readFileSync(path.join(templatesRoot, TOOLKIT, 'README.md'), 'utf8').trim());
}

/** Where the example scenarios (`scenarios`) or the done audit's scripts (`audit`) of a stack come from, in order. */
function starterFolders(kind: 'scenarios' | 'audit', stack: string, templatesRoot: string): string[] {
  return [path.join(templatesRoot, TOOLKIT, kind), ...(kind === 'scenarios' ? [path.join(templatesRoot, kind, stack)] : [])];
}

/**
 * The "Dev port" row of the wiki's tech/stack.md (in the folder project.json `paths.wiki` names, else pixelriver/wiki),
 * when it holds a port in range.
 */
export function portFromStackPage(root: string, project: Record<string, any> | null = null) {
  const file = path.join(wikiRootFor(root, project), 'tech', 'stack.md');
  if (!existsSync(file)) return null;
  const m = /^\|\s*Dev port\s*\|\s*`?(\d{2,5})\b/im.exec(readFileSync(file, 'utf8'));
  const n = m ? Number(m[1]) : NaN;
  return isValidPort(n) ? n : null;
}

/** The dev-server port of an existing vite.config.* (re-scaffolding keeps the project's port). */
export function portFromViteConfig(root: string) {
  for (const name of ['vite.config.ts', 'vite.config.mjs', 'vite.config.js', 'vite.config.mts', 'vite.config.cts', 'vite.config.cjs']) {
    const file = path.join(root, name);
    if (!existsSync(file)) continue;
    const m = /server\s*:\s*\{[^}]*\bport\s*:\s*(\d{2,5})\b/.exec(readFileSync(file, 'utf8'));
    const n = m ? Number(m[1]) : NaN;
    if (isValidPort(n)) return n;
  }
  return null;
}

function readProjectOrThrow(root: string) {
  try {
    return readProject(root);
  } catch (err) {
    // readProject throws an Error (project-root.mts readProject) or an fs error
    throw new CliError((err as Error).message, 1);
  }
}

/**
 * Where pixelriver/project.json's stage stands before the build: `unset` (missing, null or blank) or `interviewing`;
 * null at building, finishing or done, and for any other value (a hand-written word the stage readers take as they find
 * it). The interview ends with stage=building and the pixelriver-build skill loaded, and an agent that went from the
 * interview straight to code (a hands-off one-shot that handed the design pages to a helper) did neither. Lint and the
 * hooks read an unset stage as building once plan.md has a ticked task, and stage=interviewing as the interview (after
 * a compaction the session-start hook reloads pixelriver-new-game), so they never say it: the stack scaffold's next steps
 * and the milestone close do (START_BUILD).
 */
export function stageBeforeBuild(stage: unknown): 'unset' | 'interviewing' | null {
  if (stage === undefined || stage === null || (typeof stage === 'string' && !stage.trim())) return 'unset';
  return typeof stage === 'string' && stage.trim().toLowerCase() === 'interviewing' ? 'interviewing' : null;
}

/** The step that starts the build by its skill while the stage is before it (stageBeforeBuild). */
export const START_BUILD = "pixelriver project set stage=building, and load the pixelriver-build skill with your host's skill tool (Codex: open its SKILL.md) unless it is loaded";

/** Refuse an unknown --orientation and a --short outside the range. */
function checkViewFlags({ orientation, pixelShort }: { orientation?: string; pixelShort?: number }) {
  if (orientation !== undefined && !ORIENTATIONS.includes(orientation)) {
    throw new CliError(`--orientation must be one of ${ORIENTATIONS.join(', ')} (got "${orientation}"): landscape for wide or diagonal scrolling, portrait for a tall view, any otherwise`, 2);
  }
  if (pixelShort !== undefined && !(Number.isInteger(pixelShort) && pixelShort >= PIXEL_SHORT_MIN && pixelShort <= PIXEL_SHORT_MAX)) {
    throw new CliError(`--short must be an integer from ${PIXEL_SHORT_MIN} to ${PIXEL_SHORT_MAX} (the art's short side in pixels, usually 180 or 360; got ${pixelShort})`, 2);
  }
}

/** pixelriver/project.json `orientation`, or null when it records none. */
const recordedOrientation = (project: ReturnType<typeof readProject> | null) => (ORIENTATIONS.includes(project?.orientation) ? project!.orientation : null); // project!: an orientation was found in it
const validShort = (n: unknown) => isInt(n) && n >= PIXEL_SHORT_MIN && n <= PIXEL_SHORT_MAX;

/** The starters whose renderer reads VIEW.pixelArt (whole-device-pixel scaling); three and babylon render 3D and ignore it. */
export const PIXEL_ART_STACKS = Object.freeze(['phaser', 'canvas']);

/**
 * The view options a scaffold applies: the flags, else what pixelriver/project.json already records (orientation, pixelArt,
 * pixelShort, the pixel-art trait). Refuses a --short without pixel art, and --pixel-art (or --short) for a 3D stack
 * (`stack`: the one scaffolded, else pixelriver/project.json's), whose renderer ignores VIEW.pixelArt; pixel art that only
 * project.json records is left out there with a note (`skipped`).
 */
function viewOptions(project: ReturnType<typeof readProject> | null, { orientation, pixelArt, pixelShort, stack = project?.stack }: { orientation?: string; pixelArt?: boolean; pixelShort?: number; stack?: string }) {
  const trait = Array.isArray(project?.traits) && project.traits.includes('pixel-art');
  const pixelSource = pixelArt === true ? '--pixel-art' : trait ? 'the pixel-art trait in pixelriver/project.json' : project?.pixelArt === true ? 'pixelriver/project.json pixelArt' : null;
  if (pixelShort !== undefined && !pixelSource) throw new CliError('--short sets the pixel-art short side: pass it with --pixel-art', 2);
  const view = {
    orientation: orientation ?? recordedOrientation(project),
    pixelArt: Boolean(pixelSource),
    pixelSource,
    pixelShort: pixelShort ?? (pixelSource && validShort(project?.pixelShort) ? project!.pixelShort : null), // project!: validShort found a number in it
    skipped: null,
  };
  if (!view.pixelArt || !GAME_STACKS.includes(stack) || PIXEL_ART_STACKS.includes(stack)) return view;
  const why = `the ${stack} starter renders 3D and ignores VIEW.pixelArt: whole-device-pixel scaling is in the ${PIXEL_ART_STACKS.join(' and ')} starters (pixelriver scaffold <${PIXEL_ART_STACKS.join('|')}> --pixel-art)`;
  if (pixelArt === true || pixelShort !== undefined) throw new CliError(`--pixel-art${pixelShort !== undefined ? ' and --short' : ''} refused: ${why}. A pixel look in 3D is a rendering choice (a low-resolution render target scaled up with nearest filtering), not this flag.`, 2);
  return { ...view, pixelArt: false, pixelShort: null, skipped: `Pixel art (${pixelSource}) is not applied to the view: ${why}.` };
}

/** The pixelriver/project.json assignments that record the view: a given --orientation, pixel art and its short side. */
function viewAssignments(project: ReturnType<typeof readProject>, view: ReturnType<typeof viewOptions>, orientationFlag: string | undefined) {
  const out = [];
  if (orientationFlag !== undefined) out.push(`orientation=${orientationFlag}`);
  if (view.pixelArt && project.pixelArt !== true) out.push('pixelArt=true');
  if (view.pixelArt && view.pixelShort && project.pixelShort !== view.pixelShort) out.push(`pixelShort=${view.pixelShort}`);
  return out;
}

/** The note naming the scenarios and audit scripts whose phone sizes moved. */
const reorientedNote = (files: string[], orientation: unknown) =>
  `Moved the phone sizes of ${countOf(files.length, 'existing file')} to ${phoneSizes(orientation)} (orientation ${orientation ?? 'any'}): ${files.join(', ')}; lists with other phone sizes are left as written.`;

/**
 * The starter's credit badges (credit.mts STARTER_BADGES) as the scaffold writes them into GAME_BRAND_DIR: created, kept
 * (already there, the same bytes) or overwritten (there and different: a conflict without --force). A badge missing
 * from the plugin stops the scaffold before anything is written.
 */
function badgePlan(root: string): Array<{ rel: string; bytes: Buffer; action: 'create' | 'keep' | 'overwrite' }> {
  return Object.values(STARTER_BADGES).map((name) => {
    const from = path.join(BRAND_ROOT, name);
    let bytes: Buffer;
    try {
      bytes = readFileSync(from);
    } catch (err) {
      throw new CliError(`The PixelRiver badge ${toPosix(from)} could not be read (${err instanceof Error ? err.message : String(err)}): the plugin install is incomplete; reinstall PixelRiver`, 1);
    }
    const rel = `${GAME_BRAND_DIR}/${name}`;
    const dest = path.join(root, ...rel.split('/'));
    if (!existsSync(dest)) return { rel, bytes, action: 'create' };
    return { rel, bytes, action: readFileSync(dest).equals(bytes) ? 'keep' : 'overwrite' };
  });
}

/** The next step for the credits, which the game makes itself. */
const CREDITS_STEP = `Fill CREDITS in src/core/constants.ts with the people who made the game and the credit lines pixelriver services licenses lists, and give the game a credits page of its own that ends with the "${CREDIT_TEXT}" badge (creditBadge in src/ui/credit.ts), never on the title: every public release shows it (${LICENSE_TITLE}).`;

/** The links (paths.mts linkOnTheWay) on the way to any of `rels` below `root`, each once, in order. */
function linksOnTheWay(root: string, rels: string[]): string[] {
  const out = new Set<string>();
  for (const rel of rels) {
    const link = linkOnTheWay(root, rel);
    if (link !== null) out.add(link);
  }
  return [...out];
}

/**
 * The files of pixelriver/ a scaffold may write: the sample scenarios and the done audit's scripts (template names) and
 * the scenarios and scripts already there, whose phone sizes it may move. "/"-separated, from the root.
 */
function projectFolderWrites(root: string, stack: string, templatesRoot: string): string[] {
  const names = (dir: string): string[] => {
    try {
      return readdirSync(dir).filter((f) => f.endsWith('.json'));
    } catch {
      return [];
    }
  };
  const scenarios = toPosix(path.join('pixelriver', 'scenarios'));
  const audit = toPosix(AUDIT_DIR);
  return [
    ...[...starterFolders('scenarios', stack, templatesRoot), path.join(root, 'pixelriver', 'scenarios')].flatMap(names).map((f) => `${scenarios}/${f}`),
    ...[...starterFolders('audit', stack, templatesRoot), path.join(root, AUDIT_DIR)].flatMap(names).map((f) => `${audit}/${f}`),
  ];
}

/**
 * What a scaffold before pixelriver init wrote, each file by its content hash: `{ schema, stack, files: { <posix path>:
 * <sha256> } }`. pixelriver init leaves out of its folder scan the files that still hold those bytes, so a folder holding
 * only the starter as the scaffold wrote it is a new game, and one whose files were changed or added to is classified as
 * any other.
 */
export const STARTER_RECORD = '.pixelriver/starter.json';
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

function writeStarterRecord(root: string, stack: string, rels: string[]) {
  const files: Record<string, string> = {};
  for (const rel of [...new Set(rels)].sort()) files[rel] = sha256(readFileSync(path.join(root, ...rel.split('/'))));
  const file = path.join(root, ...STARTER_RECORD.split('/'));
  mkdirSync(path.dirname(file), { recursive: true });
  // local state, as pixelriver init keeps it: never committed
  const ignore = path.join(path.dirname(file), '.gitignore');
  if (!existsSync(ignore)) writeFileSync(ignore, '*\n');
  writeFileSync(file, `${JSON.stringify({ schema: 1, stack, files }, null, 2)}\n`);
}

/**
 * The starter of this folder when every file its record (STARTER_RECORD) names still holds the bytes the scaffold wrote,
 * else null: no record, one that does not read as one (a link, not JSON, an unknown stack, a hash that is no sha256), or
 * a starter file changed or removed (the owner began the game: the folder is scanned whole). `untouched(rel)`: the file
 * is one of the starter's, `files` all of them. `engine`: the engine pixelriver/project.json gets for the stack.
 */
export function untouchedStarter(root: string): { stack: string; engine: string; files: string[]; untouched: (rel: string) => boolean } | null {
  const file = path.join(root, ...STARTER_RECORD.split('/'));
  let data: unknown;
  try {
    if (!lstatSync(file).isFile()) return null;
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null; // no record, or one that does not read: the folder is scanned whole
  }
  const stack = field(data, 'stack');
  const files = field(data, 'files');
  if (typeof stack !== 'string' || !GAME_STACKS.includes(stack) || typeof files !== 'object' || files === null || Array.isArray(files)) return null;
  const entries = Object.entries(files);
  if (!entries.length) return null;
  for (const [rel, hash] of entries) {
    if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) return null;
    // a path out of the folder is no file a scaffold wrote
    if (path.isAbsolute(rel) || rel.split('/').includes('..')) return null;
    const abs = path.join(root, ...rel.split('/'));
    try {
      if (!lstatSync(abs).isFile() || sha256(readFileSync(abs)) !== hash) return null;
    } catch {
      return null; // removed since the scaffold
    }
  }
  const names = new Set(entries.map(([rel]) => rel));
  return { stack, engine: STACK_ENGINES[stack], files: [...names], untouched: (rel) => names.has(rel) };
}

/**
 * Whether every entry below the folder `rel` of `root` is a plain file of the starter (`untouched`): a link, or any file
 * the starter did not write, says no.
 */
function onlyStarterFiles(root: string, rel: string, untouched: (rel: string) => boolean): boolean {
  let names: string[];
  try {
    names = readdirSync(path.join(root, ...rel.split('/')));
  } catch {
    return false;
  }
  return names.every((name) => {
    const r = `${rel}/${name}`;
    let st;
    try {
      st = lstatSync(path.join(root, ...r.split('/')));
    } catch {
      return false;
    }
    return st.isDirectory() ? onlyStarterFiles(root, r, untouched) : st.isFile() && untouched(r);
  });
}

/** Delete a file below `root`, and the folders it leaves empty. */
function removeWithEmptyFolders(root: string, rel: string) {
  rmSync(path.join(root, ...rel.split('/')), { force: true });
  for (let dir = path.posix.dirname(rel); dir !== '.'; dir = path.posix.dirname(dir)) {
    const abs = path.join(root, ...dir.split('/'));
    if (!existsSync(abs) || readdirSync(abs).length) return;
    rmdirSync(abs);
  }
}

/** The note for a game without a recorded orientation: how to lock one. */
const NO_ORIENTATION_NOTE = `No orientation recorded: VIEW.orientation stays 'any' (both phone orientations). For a locked one, run pixelriver scaffold --orientation landscape (or portrait): it sets VIEW.orientation, records it in pixelriver/project.json and moves the phone sizes of pixelriver/scenarios/*.json and pixelriver/audit/*.json.`;

export function scaffold(cwd: string, { stack, title, port, force = false, orientation, pixelArt = false, pixelShort, templatesRoot = TEMPLATES_ROOT, rand = Math.random }: {
    stack: string; title?: string; port?: number; force?: boolean; orientation?: string; pixelArt?: boolean;
    pixelShort?: number; templatesRoot?: string; rand?: () => number;
  }) {
  if (!GAME_STACKS.includes(stack)) {
    throw new CliError(`Unknown stack "${stack}". Choose one of: ${GAME_STACKS.join(', ')}.`, 2);
  }
  if (port !== undefined && !isValidPort(port)) throw new CliError(`--port must be an integer 1-65535 (got ${port})`, 2);
  checkViewFlags({ orientation, pixelShort });
  const templateDir = path.join(templatesRoot, 'games', stack);
  if (!existsSync(templateDir)) throw new CliError(`Template not found: ${templateDir}`, 1);

  const root = findProjectRoot(cwd);
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new CliError(`Folder does not exist: ${root}`, 1);
  const hasProject = existsSync(path.join(root, PROJECT_FILE));
  const project = hasProject ? readProjectOrThrow(root) : null;
  const view = viewOptions(project, { orientation, pixelArt, pixelShort, stack });

  const flagTitle = (title ?? '').trim();
  const projectTitle = typeof project?.title === 'string' ? project.title.trim() : '';
  const finalTitle = flagTitle || projectTitle || TEMP_TITLE;
  if (PIXELRIVER_RE.test(finalTitle) && !force) {
    throw new CliError(
      `The title "${finalTitle}" (from ${flagTitle ? '--title' : 'pixelriver/project.json'}) contains "pixelriver", which must never ship in a production build. ` +
        'Pass the game\'s real name with --title (and "pixelriver project set title=..."), or --force to keep it (the package name and save key drop "pixelriver" either way).',
      1,
    );
  }
  const slug = slugify(finalTitle);
  let finalPort = port;
  let portSource = 'flag';
  if (finalPort === undefined && isValidPort(project?.port)) [finalPort, portSource] = [project!.port, 'project.json']; // project!: isValidPort found a port in it
  if (finalPort === undefined) {
    const fromWiki = portFromStackPage(root, project);
    if (fromWiki) [finalPort, portSource] = [fromWiki, toPosix(path.relative(root, path.join(wikiRootFor(root, project), 'tech', 'stack.md')))];
  }
  if (finalPort === undefined) {
    const fromVite = portFromViteConfig(root);
    if (fromVite) [finalPort, portSource] = [fromVite, 'vite.config'];
  }
  if (finalPort === undefined) [finalPort, portSource] = [randomPort(rand), 'random'];

  // --- plan ------------------------------------------------------------------------------------
  const sources = starterSources(stack, templatesRoot);
  const files = [...sources.keys()].sort().filter((rel) => !PROTECTED.has(rel.split('/')[0].toLowerCase()));
  // Some packagers drop dotfiles; a game project always gets a .gitignore and a .gitattributes (LF line ends).
  for (const dot of Object.keys(DOTFILE_DEFAULTS).reverse()) if (!files.includes(dot)) files.unshift(dot);
  // the starter an earlier scaffold wrote here, every file still as written: its files are no one's work
  const own = untouchedStarter(root);
  const conflicts: string[] = [];
  for (const g of GUARDED) if (existsSync(path.join(root, g))) conflicts.push(g === 'src' ? 'src/' : g);
  const plan = files.map((rel) => {
    const exists = existsSync(path.join(root, rel));
    let action = 'create';
    if (exists && MERGE_LINES.has(rel)) action = 'merge';
    else if (exists && KEEP_EXISTING.has(rel) && !own?.untouched(rel)) action = 'keep';
    else if (exists) action = 'overwrite';
    if (action === 'overwrite' && !conflicts.includes(rel) && !(rel.startsWith('src/') && conflicts.includes('src/'))) conflicts.push(rel);
    return { rel, action };
  });
  // the credit badges, copied unaltered from the plugin's brand folder (one source: never a copy kept in the template)
  const badges = badgePlan(root);
  for (const b of badges) if (b.action === 'overwrite') conflicts.push(b.rel);
  const kitRels = KIT_ENGINES.includes(stack) ? [...kitFilesFor(stack), KIT_MANIFEST, NOTICE_FILE].map((f) => `${DEFAULT_KIT_DIR}/${f}`) : [`src/${NOTICE_FILE}`];
  // what that starter had and this one has not (another version of it, or another stack's): left there, the build fails on it
  const written = new Set([...files, ...badges.map((b) => b.rel), ...kitRels, LAUNCH_FILE]);
  const removed = (own?.files ?? []).filter((rel) => !written.has(rel)).sort();
  // nothing is written through a link: a cloned or unpacked folder may hold one that points out of it (a .gitignore
  // linked to ~/.ssh/config, a dangling README.md linked to a shell startup file); refused by name, --force or not
  const links = linksOnTheWay(root, [
    ...plan.filter((p) => p.action !== 'keep').map((p) => p.rel),
    ...badges.filter((b) => b.action !== 'keep').map((b) => b.rel),
    ...kitRels,
    ...removed,
    ...projectFolderWrites(root, stack, templatesRoot),
    ...(hasProject ? [] : [STARTER_RECORD, '.pixelriver/.gitignore']),
  ]);
  if (links.length) {
    throw new CliError(
      `Refusing to write through ${links.length === 1 ? 'a symbolic link' : 'symbolic links'} in ${root}: ${links.join(', ')}. A link can point out of the folder, so a write would land elsewhere, and --force does not change that. ` +
        `Remove ${links.length === 1 ? 'it' : 'them'} (put the real file or folder there if the game needs one) and run pixelriver scaffold again.`,
      1,
      { links },
    );
  }
  // the same stack's (the scaffold before pixelriver init, run again after it): writing over it is no conflict and needs
  // no --force
  if (own && own.stack === stack) {
    const mine = (rel: string) => (rel === 'src/' ? onlyStarterFiles(root, 'src', own.untouched) : own.untouched(rel));
    conflicts.splice(0, conflicts.length, ...conflicts.filter((c) => !mine(c)));
  }
  if (conflicts.length && !force) {
    throw new CliError(
      `Refusing to overwrite existing ${conflicts.join(', ')} in ${root}. ` +
        'Re-run with --force to overwrite the template files (pixelriver/, .pixelriver/, AGENTS.md and CLAUDE.md are never touched).',
      1,
      { conflicts },
    );
  }

  // Files already in src/ that the template does not provide (reported after a --force scaffold).
  const strays = [];
  if (force && existsSync(path.join(root, 'src')) && statSync(path.join(root, 'src')).isDirectory()) {
    const templateSrc = new Set([...files, ...kitRels, ...removed]);
    for (const f of listTemplateFiles(path.join(root, 'src'))) if (!templateSrc.has(`src/${f}`)) strays.push(`src/${f}`);
  }

  // --- write -----------------------------------------------------------------------------------
  const vars = { SLUG: slug, TITLE: finalTitle, PORT: String(finalPort) };
  const created: string[] = [];
  const overwritten: string[] = [];
  const merged: string[] = [];
  const kept: string[] = [];
  const notes = [];
  const viewChanged = [];
  const viewMissing = [];
  for (const rel of removed) removeWithEmptyFolders(root, rel);
  for (const { rel, action } of plan) {
    const src = sources.get(rel);
    const dest = path.join(root, rel);
    if (action === 'keep') {
      kept.push(rel);
      continue;
    }
    const isText = TEXT_EXT.has(path.extname(rel).toLowerCase());
    let content;
    if (src === undefined) content = DOTFILE_DEFAULTS[rel];
    else content = isText ? fillPlaceholders(rel, starterText(rel, src, templatesRoot), vars) : readFileSync(src);
    if (rel === '.gitignore') content = withLines(String(content), DEFAULT_GITIGNORE);
    if (rel === CONSTANTS_FILE && isText) {
      const v = applyViewOptions(String(content), view);
      content = v.text;
      viewChanged.push(...v.changed);
      viewMissing.push(...v.missing);
    }
    if (action === 'merge' && rel === '.gitattributes') {
      const m = mergeGitattributes(readFileSync(dest, 'utf8'), String(content));
      if (m.added.length) {
        writeFileSync(dest, m.text);
        merged.push(rel);
        if (m.added.some((l) => attrPattern(l) === '*')) {
          notes.push(`.gitattributes now starts with \`${m.added.find((l) => attrPattern(l) === '*')}\`: text files committed with CRLF line ends show as changed until they are renormalized (git add --renormalize . in its own commit).`);
        }
      } else {
        kept.push(rel);
      }
      if (m.catchAllWithoutLf) {
        notes.push(`.gitattributes keeps its own \`${m.catchAllWithoutLf}\` rule, which sets no eol=lf: on Windows a checkout, restore or stash can turn text files (word lists, level files, code) CRLF; add eol=lf to it unless the project needs CRLF.`);
      }
      continue;
    }
    if (action === 'merge') {
      const current = readFileSync(dest, 'utf8');
      const next = withLines(current, String(content));
      if (next !== current) {
        writeFileSync(dest, next);
        merged.push(rel);
      } else {
        kept.push(rel);
      }
      continue;
    }
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, content);
    (action === 'create' ? created : overwritten).push(rel);
  }
  for (const b of badges) {
    if (b.action === 'keep') {
      kept.push(b.rel);
      continue;
    }
    const dest = path.join(root, ...b.rel.split('/'));
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, b.bytes);
    (b.action === 'create' ? created : overwritten).push(b.rel);
  }

  // --- playtest kit + example scenario (stacks with a kit binding; Babylon Lite has none yet) ------
  const kit = KIT_ENGINES.includes(stack) ? kitAdd(root, { engine: stack, force: true }) : null;
  if (kit) {
    created.push(...kit.created);
    overwritten.push(...kit.updated, ...kit.overwritten);
  }
  // the Game Code notice: beside the kit (kit add writes it), else in src/
  const notice = kit ? kit.notice : { file: `src/${NOTICE_FILE}`, action: writeNotice(path.join(root, 'src'), 'starter') };
  if (notice.action === 'created') created.push(notice.file);
  else if (notice.action === 'updated') overwritten.push(notice.file);
  const scenarios = kit ? installSampleScenario(root, starterFolders('scenarios', stack, templatesRoot)) : [];
  created.push(...scenarios);
  // the done audit's scripts for the starter's screens (they run on the production build, no kit needed; not babylon:
  // `playtest script` has no WebGPU browser yet, so a Babylon Lite game would only show its WebGPU notice)
  const audit = stack === 'babylon' ? [] : installAuditScripts(root, starterFolders('audit', stack, templatesRoot));
  created.push(...audit);
  const behaviour = audit.find((f) => f === toPosix(BEHAVIOUR_SCRIPT)) ?? null;
  const touch = audit.find((f) => f === toPosix(TOUCH_SCRIPT)) ?? null;
  // their phone sizes, and those of the scenarios and scripts already there, follow the orientation (the templates ship
  // both phone sizes, for 'any'; a changed lock moves the old one)
  const fresh = new Set([...scenarios, ...audit]);
  const reoriented = hasProject ? reorientProjectFiles(root, recordedOrientation(project), view.orientation).filter((f) => !fresh.has(f)) : [];
  if (own?.untouched(LAUNCH_FILE)) rmSync(path.join(root, LAUNCH_FILE), { force: true }); // written anew: this name, this port
  const launch = writeLaunchConfig(root, slug, finalPort);
  if (launch.action === 'created') created.push(LAUNCH_FILE);
  else if (launch.action === 'kept') kept.push(LAUNCH_FILE);
  if (launch.note) notes.push(launch.note);
  // before pixelriver init: what this run wrote whole, so init knows the folder as this starter untouched (a new game)
  // and not as an existing project because of the starter's own package.json
  if (!hasProject) writeStarterRecord(root, stack, [...created, ...overwritten, ...(kit ? [`${kit.dir}/${KIT_MANIFEST}`] : [])]);

  // --- project.json ----------------------------------------------------------------------------
  let projectUpdate = null;
  if (project) {
    const assignments = [`port=${finalPort}`, ...viewAssignments(project, view, orientation)];
    const stackValue = project.stack;
    if (stackValue === null || stackValue === undefined || stackValue === '' || GAME_STACKS.includes(stackValue)) assignments.push(`stack=${stack}`);
    else notes.push(`pixelriver/project.json keeps stack ${JSON.stringify(stackValue)}.`);
    // the engine too: an empty one, or one an earlier scaffold set, follows the stack
    const engineValue = project.engine;
    if (engineValue === null || engineValue === undefined || engineValue === '' || Object.values(STACK_ENGINES).includes(engineValue)) assignments.push(`engine=${STACK_ENGINES[stack]}`);
    else notes.push(`pixelriver/project.json keeps engine ${JSON.stringify(engineValue)}.`);
    try {
      projectUpdate = setProject(root, assignments);
    } catch (err) {
      // setProject throws an Error (project.mts setProject) or an fs error
      throw new CliError(`Files were written, but updating ${PROJECT_FILE} failed: ${(err as Error).message}`, 1);
    }
  }

  if (PIXELRIVER_RE.test(finalTitle)) notes.push('The title contains "pixelriver" (kept with --force): production builds must not contain that string, so rename the game before shipping.');
  if (finalTitle === TEMP_TITLE) notes.push(`No title given: the game is "${TEMP_TITLE}" until you pass --title or set GAME.title in src/core/constants.ts.`);
  if (!inRange(finalPort)) notes.push(`Port ${finalPort} (${portSource}) is outside ${PORT_MIN}-${PORT_MAX}; other agents' games may collide with it.`);
  if (kept.includes('README.md')) notes.push(`Kept the existing README.md; the template guide is ${toPosix(path.join(templateDir, 'README.md'))} with ${toPosix(path.join(templatesRoot, TOOLKIT, 'README.md'))}. Where the game's source is published, its README says it holds PixelRiver Game Code: "${README_GAME_CODE_LINE}"`);
  if (strays.length) {
    notes.push(`src/ also holds ${countOf(strays.length, 'file')} the template did not write (${strays.slice(0, 5).join(', ')}${strays.length > 5 ? ', …' : ''}); delete any left over from an earlier stack.`);
  }
  if (viewMissing.length) {
    const want: Record<string, string> = { orientation: `orientation: '${view.orientation}',`, pixelArt: 'pixelArt: true,', pixelShort: `pixelShort: ${view.pixelShort},` };
    notes.push(`${CONSTANTS_FILE} has no ${viewMissing.join(', ')} line in VIEW (a template older than this CLI), so it was not set: add ${viewMissing.map((f) => `\`${want[f]}\``).join(', ')} to VIEW by hand.`);
  }
  if (view.pixelArt && view.pixelSource !== '--pixel-art') notes.push(`Pixel art is on (${view.pixelSource}): VIEW.pixelArt scales the view by whole device pixels.`);
  if (view.skipped) notes.push(view.skipped);
  if (!view.orientation && hasProject) {
    notes.push(NO_ORIENTATION_NOTE);
  }
  if (reoriented.length) notes.push(reorientedNote(reoriented, view.orientation));

  const phone = phoneSizes(view.orientation);
  const rotateCard = view.orientation === 'landscape' || view.orientation === 'portrait'
    ? `; run phone-${view.orientation === 'landscape' ? 'portrait' : 'landscape'} only to confirm the rotate card shows`
    : '';
  // a starter scaffolded before pixelriver init: no scenarios, audit scripts or project.json record, and a later plain
  // init would take the starter's package.json for an existing game
  // both commands repeat what this run was given, so running them loses none of it: the engine (init would read the
  // starter's package.json as "vite"), the title and the view flags
  const viewFlags = `${orientation !== undefined ? ` --orientation ${orientation}` : ''}${pixelArt ? ' --pixel-art' : ''}${pixelShort !== undefined ? ` --short ${pixelShort}` : ''}`;
  const titleFlag = flagTitle ? ` --title ${JSON.stringify(flagTitle)}` : '';
  const initFirst = hasProject ? null : `pixelriver init --mode new --engine ${STACK_ENGINES[stack]}${titleFlag}, then pixelriver scaffold ${stack}${titleFlag} --port ${finalPort}${viewFlags}   (no ${toPosix(PROJECT_FILE)} here yet; init knows this starter by ${STARTER_RECORD} while its files are unchanged; the second scaffold adds the scenarios, the audit scripts and the stack and port in ${toPosix(PROJECT_FILE)}, and writes over the starter the first one wrote while it is unchanged)`;
  if (!hasProject) {
    notes.push(`No ${toPosix(PROJECT_FILE)} here: this scaffold set up no scenarios gate, no done-audit scripts and no project.json stack, engine or port. Run pixelriver init first (the first next step).`);
  }
  // the stack scaffold is M1's first command: a stage still before the build (read before this run's project set, which
  // sets no stage) means nothing has started the build by its skill yet
  const before = project ? stageBeforeBuild(project.stage) : null;
  const startBuild = before ? `${START_BUILD}: M1 runs by it (${toPosix(PROJECT_FILE)} ${before === 'unset' ? 'has no stage yet' : 'still says stage=interviewing'})` : null;
  const readToolkit = `Read README.md, then put the game where it says: its rules in files that import no engine, with a test in Node; the game in place of the placeholder in ${CORE_LOOP}; an interface of its own, drawn from this game's world and target pictures (pixelriver guide interface-design) and wired by src/ui/menu.ts, so that on every device the player can pause, go on, start over and leave, and reach loudness, mute, reduced motion and the controls`;
  const next = [
    ...(initFirst ? [initFirst] : []),
    ...(startBuild ? [startBuild] : []),
    `${TYPESCRIPT_LOOKUP}   (newest stable TypeScript: the "latest" dist-tag only, never a beta, rc or next tag, never a remembered version)`,
    'npm install',
    `${TYPESCRIPT_INSTALL}   (the template does not pin TypeScript; install exactly what the lookup printed)`,
    `${TYPESCRIPT_CHECK}   (must print that version; if newer TypeScript flags code, fix the code, never downgrade)`,
    ...(kit
      ? [
          `npm run dev   (http://localhost:${finalPort}/ ; dev build with the playtest kit, window.__playtest)`,
          `${readToolkit}; its feel values as knobs and each placed kind of thing as an entity type as you build (pixelriver guide pixelriver-editor).`,
          CREDITS_STEP,
          scenarios.length
            ? `pixelriver scenario run --all   (${scenarios.join(', ')} pass; write the game's own, one per Asked-for item, and point these at the game's own events as they come; each says "example": true: once the running game refuses a name one uses, it leaves the gate by itself with a note, so drop that field from the ones you point at the game's own)`
            : 'Write scenarios in pixelriver/scenarios/ (one per Asked-for item), then: pixelriver scenario run --all',
        ]
      : [
          `npm run dev   (http://localhost:${finalPort}/ ; dev build with the test hook)`,
          `${readToolkit}.`,
          CREDITS_STEP,
          `No playtest kit here (it has no Babylon Lite binding yet): verify with pixelriver playtest (it re-runs WebGPU games in a WebGPU-capable browser) and the dev-only window.__pixelriver test hook${hasProject ? `; write "${KIT_NA_BABYLON}" in pixelriver/wiki/tech/verification.md` : ''}`,
        ]),
    ...(hasProject ? [`Record the stack (${stack}), the port (${finalPort}) and the module map in pixelriver/wiki/tech/stack.md.`] : []),
    ...(behaviour || touch
      ? [
          `Keep ${[
            behaviour && `${behaviour} (the done audit's behaviour checks: pixelriver playtest script ${behaviour} --prod --sizes auto --audio-coverage, which runs desktop,${phone}${rotateCard})`,
            touch && `${touch} (the touch path at ${phone}: pixelriver playtest script ${touch} --prod)`,
          ].filter(Boolean).join(' and ')} in step with the screens; add the game's end screens and modes to them.`,
        ]
      : []),
  ];
  return {
    stack,
    label: STACK_LABEL[stack],
    root,
    title: finalTitle,
    slug,
    port: finalPort,
    portSource,
    coreLoop: CORE_LOOP,
    created,
    overwritten,
    merged,
    kept,
    removed,
    project: projectUpdate ? { file: toPosix(PROJECT_FILE), changed: projectUpdate.changed } : null,
    kit: kit ? { dir: kit.dir, engine: kit.engine } : null,
    credit: { badges: badges.map((b) => b.rel), notice: notice.file },
    scenarios,
    behaviour,
    audit,
    reoriented,
    launch: launch.action,
    view: { orientation: view.orientation, pixelArt: view.pixelArt, pixelShort: view.pixelShort, phoneSizes: phone, set: [...new Set(viewChanged)] },
    notes,
    next,
  };
}

/**
 * `pixelriver scaffold --orientation <o> [--pixel-art [--short N]]` without a stack: set the view of the PixelRiver game here, before
 * or after its scaffold, without copying the template (so the game's code is never overwritten): VIEW in
 * src/core/constants.ts when it is there, pixelriver/project.json, and the phone sizes of pixelriver/scenarios/*.json and
 * pixelriver/audit/*.json. A later `pixelriver scaffold <stack>` applies what it records.
 */
export function setView(cwd: string, { orientation, pixelArt = false, pixelShort }: { orientation?: string; pixelArt?: boolean; pixelShort?: number } = {}) {
  checkViewFlags({ orientation, pixelShort });
  if (orientation === undefined && !pixelArt && pixelShort === undefined) {
    throw new CliError(`pixelriver scaffold needs a stack (${GAME_STACKS.join(' | ')}), or --orientation, --pixel-art or --short to set the view of the game here`, 2);
  }
  const root = findProjectRoot(cwd);
  if (!existsSync(path.join(root, PROJECT_FILE))) {
    throw new CliError(`No pixelriver/project.json in ${root} or above: pixelriver scaffold without a stack sets the view of a PixelRiver game (run pixelriver init first), or name a stack to scaffold one: pixelriver scaffold <${GAME_STACKS.join('|')}> --orientation <o>`, 1);
  }
  const project = readProjectOrThrow(root);
  const view = viewOptions(project, { orientation, pixelArt, pixelShort });
  const notes = [];
  const constantsPath = path.join(root, ...CONSTANTS_FILE.split('/'));
  const hasConstants = existsSync(constantsPath) && statSync(constantsPath).isFile();
  let set: string[] = [];
  if (hasConstants) {
    const text = readFileSync(constantsPath, 'utf8');
    const v = applyViewOptions(text, view);
    if (v.text !== text) writeFileSync(constantsPath, v.text);
    set = v.changed;
    if (v.missing.length) {
      const want: Record<string, string> = { orientation: `orientation: '${view.orientation}',`, pixelArt: 'pixelArt: true,', pixelShort: `pixelShort: ${view.pixelShort},` };
      notes.push(`${CONSTANTS_FILE} has no ${v.missing.join(', ')} line in VIEW (a template older than this CLI), so it was not set: add ${v.missing.map((f) => `\`${want[f]}\``).join(', ')} to VIEW by hand.`);
    }
  }
  const reoriented = reorientProjectFiles(root, recordedOrientation(project), view.orientation);
  if (reoriented.length) notes.push(reorientedNote(reoriented, view.orientation));
  const assignments = viewAssignments(project, view, orientation);
  let projectUpdate = null;
  if (assignments.length) {
    try {
      projectUpdate = setProject(root, assignments);
    } catch (err) {
      // setProject throws an Error (project.mts setProject) or an fs error
      throw new CliError(`Updating pixelriver/project.json failed: ${(err as Error).message}`, 1);
    }
  }
  if (view.pixelArt && view.pixelSource !== '--pixel-art') notes.push(`Pixel art is on (${view.pixelSource}).`);
  if (view.skipped) notes.push(view.skipped);
  const phone = phoneSizes(view.orientation);
  const rotate = isLock(view.orientation) ? `; phone-${view.orientation === 'landscape' ? 'portrait' : 'landscape'} only to confirm the rotate card shows` : '';
  const next = hasConstants
    ? [`npm run dev, then pixelriver scenario run --all   (the phone checks run at ${phone}${rotate})`, 'Keep the Orientation line of pixelriver/wiki/design/controls.md in step.']
    : [`pixelriver scaffold <${GAME_STACKS.join('|')}>   (no ${CONSTANTS_FILE} yet: the scaffold applies what pixelriver/project.json now records)`];
  return {
    root,
    view: { orientation: view.orientation, pixelArt: view.pixelArt, pixelShort: view.pixelShort, phoneSizes: phone, set },
    constants: hasConstants ? CONSTANTS_FILE : null,
    reoriented,
    project: projectUpdate,
    notes,
    next,
  };
}

/** Human-readable summary of a stack-less `pixelriver scaffold` (the view only). */
export function formatView(r: ReturnType<typeof setView>) {
  const pixel = r.view.pixelArt ? `, pixel art${r.view.pixelShort ? ` (short side ${r.view.pixelShort})` : ''}` : '';
  const lines = [`View of the game in ${r.root}: orientation ${r.view.orientation ?? 'any (not recorded)'}${pixel}; phone checks at ${r.view.phoneSizes}`];
  if (r.constants) lines.push(`${r.constants}: ${r.view.set.length ? `set ${r.view.set.join(', ')}` : 'unchanged'}`);
  if (r.project) lines.push(`pixelriver/project.json: ${r.project.changed.length ? `set ${r.project.changed.join(', ')}` : 'unchanged'}`);
  for (const n of r.notes) lines.push(`note: ${n}`);
  lines.push('next:');
  r.next.forEach((step, i) => lines.push(`  ${i + 1}. ${step}`));
  return lines.join('\n');
}

/** Where the starter's done-audit scripts go (steps files for `pixelriver playtest script --prod`). */
export const AUDIT_DIR = path.join('pixelriver', 'audit');
/** The behaviour checks at desktop and phone sizes: settings, URL handling, one press one action, the pad. */
const BEHAVIOUR_SCRIPT = path.join(AUDIT_DIR, 'behaviour.json');
/** The touch path at the phone size(s) (its own "sizes"): the touch controls exist only on touch devices. */
const TOUCH_SCRIPT = path.join(AUDIT_DIR, 'touch.json');

/**
 * Copy each audit script of `folders` (templates/toolkit/audit/) the PixelRiver project does not have into
 * pixelriver/audit/: the done audit's checks for the title, settings, pause, URL handling, pad and touch. Never overwrites.
 * @returns the files written (posix, project-relative)
 */
function installAuditScripts(root: string, folders: readonly string[]): string[] {
  if (!existsSync(path.join(root, PROJECT_FILE))) return [];
  const written = [];
  for (const src of folders.filter((f) => existsSync(f))) for (const name of readdirSync(src).filter((f) => f.endsWith('.json')).sort()) {
    const dest = path.join(root, AUDIT_DIR, name);
    if (existsSync(dest)) continue;
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, readFileSync(path.join(src, name)));
    written.push(toPosix(path.join(AUDIT_DIR, name)));
  }
  return written;
}

/** Human-readable summary for the CLI. */
export function formatScaffold(r: ReturnType<typeof scaffold>) {
  const summarize = (list: string[]) => {
    const top = list.filter((f) => !f.includes('/'));
    const dirs = new Map<string, number>();
    for (const f of list.filter((x) => x.includes('/'))) {
      const d = f.split('/')[0];
      dirs.set(d, (dirs.get(d) ?? 0) + 1);
    }
    return [...top, ...[...dirs].map(([d, n]) => `${d}/ (${n} file${n === 1 ? '' : 's'})`)].join(', ');
  };
  const lines = [`Scaffolded the ${r.stack} starter "${r.title}" in ${r.root}`, `  ${r.label}`, `  port ${r.port} (${r.portSource}), package "${r.slug}"`];
  if (r.view) {
    const pixel = r.view.pixelArt ? `, pixel art${r.view.pixelShort ? ` (short side ${r.view.pixelShort})` : ''}` : '';
    lines.push(`  orientation ${r.view.orientation ?? 'any (not recorded)'}${pixel}; phone checks at ${r.view.phoneSizes}`);
  }
  if (r.created.length) lines.push(`created ${countOf(r.created.length, 'file')}: ${summarize(r.created)}`);
  if (r.overwritten.length) lines.push(`overwrote ${countOf(r.overwritten.length, 'file')}: ${summarize(r.overwritten)}`);
  if (r.removed.length) lines.push(`removed ${countOf(r.removed.length, 'file')} of the starter that was here, unchanged since it was scaffolded and not in this one: ${r.removed.join(', ')}`);
  if (r.merged.length) lines.push(`merged: ${r.merged.join(', ')}`);
  if (r.kept.length) lines.push(`kept existing: ${r.kept.join(', ')}`);
  if (r.project) lines.push(`pixelriver/project.json: ${r.project.changed.length ? `set ${r.project.changed.join(', ')}` : 'unchanged'}`);
  for (const n of r.notes) lines.push(`note: ${n}`);
  lines.push('next:');
  r.next.forEach((step, i) => lines.push(`  ${i + 1}. ${step}`));
  return lines.join('\n');
}
