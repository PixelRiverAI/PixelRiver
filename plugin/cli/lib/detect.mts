// Folder classification: blank | context-only | existing-project | pixelriver-project.
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { field } from './guards.mts';
import { count as countOf } from './output.mts';

/** The most context files (docs, images, notes) listed, and separately the most code and manifest files. */
export const MAX_FILES = 5000;
/** The most folders read. */
export const MAX_DIRS = 3000;
const MAX_CONTEXT_FILES = 50;
const MIN_CODE_FILES = 3;

/** Directories never walked (plus every dot-directory). */
const SKIP_DIRS = new Set(['node_modules', 'pixelriver', 'dist', 'build', '__pycache__', 'venv', 'Library', 'Temp', 'obj', 'target']);
/** OS junk that is neither code nor context. */
const JUNK_FILES = new Set(['thumbs.db', 'desktop.ini']);

const CODE_LANG: Record<string, string | undefined> = {
  '.js': 'javascript', '.mjs': 'javascript', '.jsx': 'javascript',
  '.ts': 'typescript', '.tsx': 'typescript',
  '.py': 'python', '.gd': 'gdscript', '.cs': 'csharp',
  '.cpp': 'c/c++', '.c': 'c/c++', '.h': 'c/c++',
  '.rs': 'rust', '.go': 'go', '.lua': 'lua', '.java': 'java', '.kt': 'kotlin', '.swift': 'swift',
  '.dart': 'dart', '.rpy': 'renpy', '.hx': 'haxe', '.gml': 'gml', '.zig': 'zig',
};
/** Source extensions that name their engine on their own. */
const EXT_ENGINES: Record<string, string | undefined> = { '.rpy': 'renpy', '.gml': 'gamemaker' };

/** package.json dependency → engine hint. */
const PACKAGE_ENGINES: Record<string, string> = {
  phaser: 'phaser', three: 'three', 'pixi.js': 'pixi', babylonjs: 'babylon', '@babylonjs/core': 'babylon', '@babylonjs/lite': 'babylon',
  kaboom: 'kaboom', kaplay: 'kaplay', excalibur: 'excalibur', vite: 'vite',
};
export const WEB_ENGINES = new Set(['phaser', 'three', 'pixi', 'babylon', 'kaboom', 'kaplay', 'excalibur', 'vite']);
const AGENT_DOCS = ['.claude/CLAUDE.md', 'AGENTS.md', 'CLAUDE.md'];

/** `truncated`: files were left out of the count (more than MAX_FILES context files, or `partial`); `partial`: part of the folder was never read (more than MAX_DIRS folders or MAX_FILES code files), so code may have gone unseen */
export type DetectSignals = { engines: string[], languages: string[], codeFileCount: number, manifestFiles: string[],
  contextFiles: string[], hasGit: boolean, agentDocs: string[], fileCount: number, truncated: boolean, partial: boolean };

export type DetectResult = { kind: 'blank' | 'context-only' | 'existing-project' | 'pixelriver-project'; reason: string; signals: DetectSignals };

/** First playtest of an existing web game. Never paste shell syntax from a filename into a suggested command.
 * An explicit file serves its folder alone. The server example is optional and never runs during detection. */
export function webPlaytest({ manifestFiles, languages }: DetectSignals) {
  const pages = manifestFiles.filter((f) => path.posix.basename(f) === 'index.html');
  const entry = pages.includes('index.html') ? 'index.html' : pages.length === 1 ? pages[0] : null;
  if (!entry) return null;
  const folder = path.posix.dirname(entry);
  const target = folder === '.' ? '.' : /^[\w./ -]+$/.test(entry) ? `"./${entry}"` : null;
  const server = languages.includes('python') && folder !== '.' && /^[\w./-]+$/.test(folder)
    ? `python -m http.server 5867 --bind 127.0.0.1 --directory ./${folder}`
    : 'python serve.py 5867';
  return {
    entry,
    command: target ? `pixelriver playtest ${target}` : null,
    serverExample: `pixelriver playtest . --cmd "${server}" --port 5867`,
    keyboardOnly: '--keys "a,d" --no-click --no-pad --no-touch',
  };
}

export function playtestLines(plan: ReturnType<typeof webPlaytest>) {
  if (!plan) return [];
  return [
    `Playtest · ${plan.entry.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')}`,
    ...(plan.command ? [`  ${plan.command}`] : []),
    'Custom server example · use your own command and matching port',
    `  ${plan.serverExample}`,
    `Keyboard only · add ${plan.keyboardOnly} with your keys`,
  ];
}

/**
 * `ignore`: files (posix paths from the folder) the classification leaves out as if they were not there: pixelriver
 * init passes the starter files pixelriver scaffold wrote that are still unchanged (scaffold.mts untouchedStarter).
 */
export function detect(dir: string, { ignore }: { ignore?: (rel: string) => boolean } = {}): DetectResult {
  const root = path.resolve(dir);
  let st;
  try {
    st = statSync(root);
  } catch {
    throw new Error(`Folder does not exist: ${root}`);
  }
  if (!st.isDirectory()) throw new Error(`Not a folder: ${root}`);

  const { files, truncated, partial } = walk(root, ignore);
  const engines = new Set<string>();
  const languages = new Set<string>();
  const manifests: string[] = [];
  const context: string[] = [];
  const requirements: string[] = [];
  let codeFileCount = 0;
  let pyScanned = 0;

  const codePaths: string[] = [];
  const deferred: Array<{ rel: string; hints: string[] }> = []; // index.html / package.json deeper than depth 1 (saved pages, vendored packages)

  for (const rel of files) {
    const name = path.posix.basename(rel);
    const lower = name.toLowerCase();
    const ext = path.posix.extname(lower);
    const abs = path.join(root, rel);
    const { kind: manifest, engines: hints } = classifyManifest(rel, name, ext, abs);
    if (manifest === 'requirements') {
      requirements.push(rel);
      continue;
    }
    if (manifest) {
      if (DEPTH_LIMITED.has(name) && rel.split('/').length > 2) {
        deferred.push({ rel, hints });
        continue;
      }
      manifests.push(rel);
      hints.forEach((e) => engines.add(e));
      if (CODE_LANG[ext]) {
        codeFileCount += 1;
        languages.add(CODE_LANG[ext]);
        codePaths.push(rel);
      }
      continue;
    }
    if (CODE_LANG[ext]) {
      codeFileCount += 1;
      languages.add(CODE_LANG[ext]);
      codePaths.push(rel);
      if (EXT_ENGINES[ext]) engines.add(EXT_ENGINES[ext]);
      if (ext === '.py' && pyScanned < 200) {
        pyScanned += 1;
        if (/^\s*(import|from)\s+pygame\b/m.test(readHead(abs))) engines.add('pygame');
      }
      continue;
    }
    if (JUNK_FILES.has(lower)) continue;
    context.push(rel);
  }

  // Deep index.html / package.json count only when there is code outside those nested folders.
  const nestedDirs = deferred.map((d) => `${path.posix.dirname(d.rel)}/`);
  const otherCode = codePaths.some((p) => !nestedDirs.some((dirPrefix) => p.startsWith(dirPrefix)));
  for (const d of deferred) {
    if (otherCode) {
      manifests.push(d.rel);
      d.hints.forEach((e) => engines.add(e));
    } else {
      context.push(d.rel);
    }
  }

  // requirements.txt only marks a project when there is code next to it.
  for (const rel of requirements) {
    if (codeFileCount > 0) manifests.push(rel);
    else context.push(rel);
  }
  if (requirements.some((r) => /\bpygame\b/i.test(readHead(path.join(root, r))))) engines.add('pygame');
  if ([...engines].some((e) => WEB_ENGINES.has(e))) engines.add('web');

  const signals: DetectSignals = {
    engines: [...engines].sort(),
    languages: [...languages].sort(),
    codeFileCount,
    manifestFiles: manifests.sort(),
    contextFiles: context.slice(0, MAX_CONTEXT_FILES),
    hasGit: existsSync(path.join(root, '.git')),
    agentDocs: AGENT_DOCS.filter((d) => existsSync(path.join(root, d))),
    fileCount: files.length,
    truncated,
    partial,
  };

  if (existsSync(path.join(root, 'pixelriver', 'project.json'))) {
    return { kind: 'pixelriver-project', reason: 'pixelriver/project.json exists: this folder is already a PixelRiver project', signals };
  }
  if (manifests.length > 0) {
    const hint = signals.engines.length ? ` (${signals.engines.join(', ')})` : '';
    return { kind: 'existing-project', reason: `project manifest found: ${manifests.slice(0, 5).join(', ')}${hint}`, signals };
  }
  if (codeFileCount >= MIN_CODE_FILES) {
    return {
      kind: 'existing-project',
      reason: `${codeFileCount} code files found (${signals.languages.join(', ')})`,
      signals,
    };
  }
  if (context.length > 0 || codeFileCount > 0) {
    const code = codeFileCount ? `; ${countOf(codeFileCount, 'stray code file')} and no project manifest` : '';
    // a scan that stopped early has not seen the whole folder: say so instead of calling it notes only
    const reason = partial
      ? `the scan stopped after ${MAX_DIRS} folders before it found a project manifest or ${MIN_CODE_FILES} code files ` +
        `(${context.length} context and ${countOf(codeFileCount, 'code file')} seen): the rest of the folder was not looked at, so it may still hold a game`
      : `only context files (docs/images/notes): ${truncated ? 'more than ' : ''}${countOf(context.length, 'file')}${code}`;
    return { kind: 'context-only', reason, signals };
  }
  return { kind: 'blank', reason: 'folder is empty (ignoring dot-files and dot-folders)', signals };
}

/**
 * Files below `root`, breadth-first in name order. Every folder is read (at most MAX_DIRS of them) so code beside or
 * below a large asset folder is still seen: context files stop being listed after MAX_FILES of them, code and manifest
 * files after MAX_FILES of their own. When part of the folder was not read, the project markers in PROBES that exist
 * are added. Files `ignore` names are left out.
 */
function walk(root: string, ignore: (rel: string) => boolean = () => false): { files: string[]; truncated: boolean; partial: boolean } {
  const files: string[] = [];
  const queue = [''];
  let contextCount = 0;
  let contextCut = false;
  let codeFull = false;
  let q = 0;
  for (; q < queue.length && q < MAX_DIRS && !codeFull; q++) {
    const relDir = queue[q];
    let entries;
    try {
      entries = readdirSync(path.join(root, relDir), { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const rel = relDir ? `${relDir}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) queue.push(rel);
      } else if (e.isFile()) {
        if (ignore(rel)) continue;
        if (isCodeOrMarker(e.name)) {
          if (files.length - contextCount >= MAX_FILES) {
            codeFull = true;
            break;
          }
          files.push(rel);
        } else if (contextCount < MAX_FILES) {
          contextCount += 1;
          files.push(rel);
        } else contextCut = true;
      }
    }
  }
  const partial = codeFull || q < queue.length;
  if (partial) {
    const seen = new Set(files);
    let rootNames: string[] = [];
    try {
      rootNames = readdirSync(root);
    } catch {
      /* the walk already read it */
    }
    const markers = [...PROBES, ...rootNames.filter((n) => PROBE_EXTS.has(path.extname(n).toLowerCase()))];
    for (const rel of markers) {
      if (seen.has(rel) || ignore(rel)) continue;
      try {
        if (statSync(path.join(root, rel)).isFile()) files.push(rel);
      } catch {
        /* not there */
      }
    }
  }
  return { files, truncated: contextCut || partial, partial };
}

/** File names that are a project manifest whatever folder they sit in (classifyManifest reads them). */
const MARKER_NAMES = new Set([
  'package.json', 'project.godot', 'Cargo.toml', 'go.mod', 'CMakeLists.txt', 'build.gradle', 'build.gradle.kts', 'pubspec.yaml',
  'game.project', 'Project.xml', 'build.hxml', 'pyproject.toml', 'requirements.txt', 'conf.lua', 'main.lua', 'index.html',
  'ProjectVersion.txt',
]);

/** Whether a file can count as code or a manifest (never cut by the context-file limit). */
function isCodeOrMarker(name: string) {
  const ext = path.extname(name).toLowerCase();
  return Boolean(CODE_LANG[ext]) || PROBE_EXTS.has(ext) || MARKER_NAMES.has(name);
}

/** Project markers checked directly when the walk did not read every folder. */
const PROBES = [
  'ProjectSettings/ProjectVersion.txt', 'project.godot', 'package.json', 'Cargo.toml', 'go.mod', 'CMakeLists.txt',
  'pyproject.toml', 'conf.lua', 'main.lua', 'pubspec.yaml', 'game.project', 'build.gradle', 'build.gradle.kts',
  'Project.xml', 'build.hxml', 'index.html',
];
const PROBE_EXTS = new Set(['.uproject', '.yyp', '.sln', '.csproj']);

/** Manifests that only count at depth <= 1 unless other code exists (saved web pages, vendored packages). */
const DEPTH_LIMITED = new Set(['index.html', 'package.json']);

/** @returns */
function classifyManifest(rel: string, name: string, ext: string, abs: string): { kind: boolean | 'requirements'; engines: string[] } {
  const yes = (...engines: string[]) => ({ kind: true, engines });
  const no = { kind: false, engines: [] };
  switch (name) {
    case 'package.json': {
      const pkg = readJson(abs);
      // a package.json that does not parse is still a project's manifest (a broken one), not a note
      if (pkg === undefined) return yes();
      if (!pkg || typeof pkg !== 'object') return no;
      const deps = { ...(field(pkg, 'dependencies') ?? {}), ...(field(pkg, 'devDependencies') ?? {}), ...(field(pkg, 'peerDependencies') ?? {}) };
      const hints = Object.keys(deps).filter((d) => PACKAGE_ENGINES[d]).map((d) => PACKAGE_ENGINES[d]);
      const hasDeps = Object.keys(deps).length > 0;
      const scripts = field(pkg, 'scripts');
      const hasScripts = scripts && typeof scripts === 'object' && Object.keys(scripts).length > 0;
      return hasDeps || hasScripts ? yes(...hints) : no;
    }
    case 'project.godot':
      return yes('godot');
    case 'Cargo.toml':
      return /\bbevy\b/.test(readHead(abs)) ? yes('bevy') : yes();
    case 'go.mod':
    case 'CMakeLists.txt':
    case 'build.gradle':
    case 'build.gradle.kts':
      return yes();
    case 'pubspec.yaml':
      return /^\s+flame\s*:/m.test(readHead(abs)) ? yes('flame') : yes();
    case 'game.project':
      return yes('defold');
    case 'Project.xml':
      return /<project\b/i.test(readHead(abs)) ? yes('openfl') : no;
    case 'build.hxml':
      return yes();
    case 'pyproject.toml':
      return /\bpygame\b/i.test(readHead(abs)) ? yes('pygame') : yes();
    case 'requirements.txt':
      return { kind: 'requirements', engines: [] };
    case 'conf.lua':
      return yes('love2d');
    case 'main.lua':
      return /\blove\./.test(readHead(abs)) ? yes('love2d') : yes();
    case 'index.html':
      return /<script\b/i.test(readHead(abs)) ? yes('web') : no;
    default:
      break;
  }
  if (rel === 'ProjectSettings/ProjectVersion.txt' || rel.endsWith('/ProjectSettings/ProjectVersion.txt')) return yes('unity');
  if (ext === '.uproject') return yes('unreal');
  if (ext === '.yyp') return yes('gamemaker');
  if (ext === '.sln' || ext === '.csproj') return yes();
  return no;
}

function readHead(abs: string, bytes = 65536) {
  let fd;
  try {
    fd = openSync(abs, 'r');
    const buf = Buffer.alloc(bytes);
    const n = readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n).toString('utf8');
  } catch {
    return '';
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** @returns the parsed file, null when it cannot be read, undefined when it is there but is not JSON */
function readJson(abs: string): unknown {
  let text;
  try {
    text = readFileSync(abs, 'utf8');
  } catch {
    return null;
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return undefined;
  }
}

/** Mode implied by a detect result (for init): new for blank/context-only, existing for code. */
export function impliedMode(result: DetectResult) {
  if (result.kind === 'existing-project') return 'existing';
  if (result.kind === 'pixelriver-project') {
    return result.signals.manifestFiles.length > 0 || result.signals.codeFileCount >= MIN_CODE_FILES ? 'existing' : 'new';
  }
  return 'new';
}

/** Most specific engine hint (prefers real engines over the generic web/vite markers). */
export function primaryEngine(signals: DetectSignals) {
  const generic = new Set(['web', 'vite']);
  return signals.engines.find((e) => !generic.has(e)) ?? (signals.engines.includes('vite') ? 'vite' : signals.engines[0] ?? null);
}
