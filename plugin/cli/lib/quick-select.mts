// What the quick check (`pixelriver scenario run --quick`) runs: of the scenarios `--changed` would run (file level:
// an exercised file changed since the scenario's last green run, scenario-runs.mts affectedScenarios), only those the
// change can reach, by the function data their last green run recorded (runs.json `shapes`, touchedShapes): a function
// it ran changed or vanished, the file's code outside every function and value (`rest`) changed, the names of the file's
// functions changed (one renamed, added or removed: a module binds them when it loads, and the scanner cuts each
// function out of `rest` with its name; a shape recorded before the names were kept compares as before, except a
// loaded module's, which is then file level), or a function it ran,
// in any of its files, mentions a word that carries a value that changed, appeared or vanished: the value's last
// segment (`JUMP_V`, `player.gravity` → `gravity`), an import or export alias of it (`JUMP_V as JV`), or a top-level
// value derived from it (`GRAVITY = knobs.player.gravity`, `JUMP_V = BASE * 1.5` when BASE changed), followed to the
// end (reach) through every game file that may load the changed file, directly or through others (whether the scenario
// ran a function of it or not), and through the scenario's own files. Plus the smoke set, within a time budget, each
// scenario at one size. A module the scenario only loaded (runs.json `loaded`: its top level ran, none of its own
// functions) is one of its files too: a value, top-level code or a function name changed there is followed the same
// way, and a change inside its functions, none of which ran, reaches nothing.
//
// Conservatism is the rule: a scenario leaves the quick run only when its recorded data proves the change cannot reach
// it. Anything unclear keeps it at file level, with the reason (fileLevel): a record from before the function data, a
// changed file it has no shape for (a PNG, a .vue file, one saved during its run), a file that cannot be scanned now,
// another scanner version, a changed value that top-level code outside every value reads (code that ran at load), one
// whose key no name can match (`air-drag`, an index), one whose holder a ran function or top-level code reads
// (`HANDLERS` of `HANDLERS.jump`, a namespace import of its module or of any module whose imports may reach it,
// directly or through others, and a default import of a changed JSON file: a computed key may reach it; a module that
// cannot be told or scanned may reach it; only a game module whose imports cannot reach it, a data file or an installed
// package holds none), one whose reader may sit in a file with no shape (a code file, a page with an inline script),
// one that no function the scanner can see reads by name at all (its reader is out of sight: a scenario is left out
// only when the value has readers and none of them ran), or a reason that is not a changed file at all (no green run,
// a failure, its scenario file changed).
// Everything `--changed` would run that the quick run leaves out is owed (the full gate pays it later).
//
// The words come from the files as they are now: the game's source files (gameSources) that may load the changed file,
// and the scenario's own shaped files.
//
// Order: the affected scenarios whose name or `proves` shares a word with the changed keys, then the other affected,
// then those known to be relevant without the function data (it failed or ran out of time last time, its scenario file
// changed), then
// the smoke set, then the rest at file level (no green run on record, an owed GPU check, unclear data); fastest first
// within each tier. The first scenario and the smoke set always run; the rest join while the estimate (estimateRun,
// at one size) stays within the budget, and one with no timing yet never joins on a guess.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { FN_SCAN_VERSION, isSourceFile } from './fn-scan.mts';
import type { SourceShape } from './fn-scan.mts';
import type { ChangeClass } from './change-kind.mts';
import { affectedScenarios, asShape, CODE_EXT, estimateRun, fnNamesHash, OUT_OF_TIME, readRuns, scanFile, smokeSet } from './scenario-runs.mts';
import type { GpuLook } from './scenario-runs.mts';
import type { ScenarioShape } from './scenario-runs.mts';

type Runs = ReturnType<typeof readRuns>;
type Choice = { name: string; why: string };
/** What one scenario's changed files say: the change reaches it (hit, with the keys that did), it is unclear, or nothing. */
type Verdict = { hit: string; keys: string[] } | { fileLevel: string } | null;

const isFields = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
/** A runs record's files: those it ran a function of (`touched`), then the modules it only loaded (`loaded`). */
const exercisedOf = (rec: Record<string, unknown>): unknown[] => [...(Array.isArray(rec.touched) ? rec.touched : []), ...(isFields(rec.loaded) ? Object.keys(rec.loaded) : [])];
/** affectedScenarios' reasons that make a scenario relevant to any change: they rank before the smoke set. */
const KNOWN_RELEVANT = new Set(['it failed last time', OUT_OF_TIME, 'its scenario file changed']);
/**
 * A word fn-scan's mentions can hold (an identifier, `#private` too): a value key's last segment that is not one
 * (`air-drag`, an index `1`) is read by a string or a number, which no mention matches.
 */
const NAME = /^#?[\p{ID_Start}_$][\p{ID_Continue}$]*$/u;

/** The words of a name or key, for the ranking: camelCase and SNAKE_CASE split, lower case, three letters or more. */
export function wordsOf(text: string): string[] {
  return text.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z\d]+/).filter((w) => w.length >= 3);
}

/** The first item one of whose words is in the set, with that word; null when none. */
function firstIn<T>(list: T[], words: (item: T) => string[], set: Set<string>): { at: T; word: string } | null {
  for (const at of list) {
    const word = words(at).find((w) => set.has(w));
    if (word !== undefined) return { at, word };
  }
  return null;
}

/** The value keys whose hash differs between two scans' tops, appeared or vanished, sorted. */
function changedTops(was: Record<string, string>, now: Record<string, string>): string[] {
  const keys = new Set([...Object.keys(was), ...Object.keys(now)]);
  return [...keys].filter((k) => !Object.hasOwn(was, k) || !Object.hasOwn(now, k) || was[k] !== now[k]).sort();
}

/**
 * Files that hold no code (data, styles, text, shaders, images, sound, video, fonts, models): a module they are cannot
 * reach a game file's value, unless it is the changed file itself. Every other file the scanner cannot read (a .vue,
 * .svelte, .mdx or .html file, a .wasm module) may.
 */
const DATA_EXT = /\.(?:json5?|css|scss|sass|less|styl|pcss|txt|md|csv|tsv|xml|svg|glsl|vert|frag|wgsl|png|jpe?g|gif|webp|avif|ico|bmp|tiff?|ktx2?|basis|dds|hdr|exr|glb|gltf|obj|fbx|mp3|ogg|oga|wav|flac|m4a|aac|opus|webm|mp4|mov|ttf|otf|woff2?|eot)$/i;
/** Folders at the game folder's top the source walk leaves out: build output, files served as they are, PixelRiver's own. */
const SKIP_TOP = new Set(['dist', 'build', 'out', 'coverage', 'public', 'pixelriver']);
/** More source files than this in the game folder, and a changed value's readers cannot all be seen (file level). */
export const SOURCE_CAP = 5000;

/**
 * The game's source files the scanner reads (project-relative posix, sorted): every JavaScript or TypeScript file under
 * the game folder (`prefix`, relative to root), less installed packages, dot folders and the top folders of SKIP_TOP.
 * null past SOURCE_CAP.
 */
export function gameSources(root: string, prefix = ''): string[] | null {
  const out: string[] = [];
  const walk = (dir: string, top: boolean): boolean => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return true;
    }
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || (top && SKIP_TOP.has(e.name))) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!walk(abs, false)) return false;
      } else if (e.isFile() && isSourceFile(e.name)) {
        out.push(path.relative(root, abs).split(path.sep).join('/'));
        if (out.length > SOURCE_CAP) return false;
      }
    }
    return true;
  };
  return walk(path.join(root, prefix), true) ? out.sort() : null;
}

/**
 * Whether a page holds a script of its own (an inline `<script>` of JavaScript with a body): code the scanner cannot
 * read, which may read any value. True when the page cannot be read.
 */
function inlineScript(abs: string): boolean {
  let text;
  try {
    text = readFileSync(abs, 'utf8');
  } catch {
    return true;
  }
  for (const m of text.matchAll(/<script\b([^>]*)>([\s\S]*?)(?:<\/script\s*>|$)/gi)) {
    const attrs = m[1];
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1];
    if (type && !/^(?:module|(?:text|application)\/(?:java|ecma)script)$/i.test(type)) continue;
    if (m[2].trim()) return true;
  }
  return false;
}

/** The extensions and index files a specifier without one may name, as Vite and TypeScript resolve them. */
const RESOLVE_EXT = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.cjs', '.cts', '.json'];
const isFile = (abs: string) => {
  try {
    return statSync(abs).isFile();
  } catch {
    return false;
  }
};

/**
 * The game files a module specifier in game file `from` may name (game-relative posix): a relative one or one from the
 * game folder's root (`/src/x.ts`, Vite's: `prefix`, the game folder relative to root, as quickSelect takes it), its
 * query left off, as written, with each extension or as a folder's index (TypeScript's `./x.js` for x.ts too); [] for
 * an installed package (a bare name with a node_modules folder in the importing file's folder or above, as Node finds
 * it: a game folder's own too, which imports no game file); null when it cannot be told (outside the project, an alias
 * such as `@/x`, a virtual module, no such file).
 */
export function moduleFiles(root: string, from: string, specifier: string, prefix = ''): string[] | null {
  const clean = specifier.replace(/[?#].*$/s, '');
  if (!clean.startsWith('.') && !clean.startsWith('/')) {
    const parts = clean.split('/');
    const pkg = clean.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
    if (!/^(?:@[\w.-]+\/)?[\w.-]+$/.test(pkg)) return null;
    for (let dir = path.resolve(root, path.posix.dirname(from)); ; dir = path.dirname(dir)) {
      if (existsSync(path.join(dir, 'node_modules', ...pkg.split('/')))) return [];
      if (path.dirname(dir) === dir) return null;
    }
  }
  const base = path.posix.normalize(clean.startsWith('/') ? path.posix.join(prefix, clean.slice(1)) : path.posix.join(path.posix.dirname(from), clean));
  if (base === '..' || base.startsWith('../') || base === '.') return null;
  const ts = /\.(?:m|c)?jsx?$/.test(base) ? RESOLVE_EXT.map((e) => base.replace(/\.(?:m|c)?jsx?$/, e)) : [];
  const candidates = [base, ...RESOLVE_EXT.map((e) => base + e), ...ts, ...RESOLVE_EXT.map((e) => `${base}/index${e}`)];
  const found = [...new Set(candidates)].filter((rel) => isFile(path.join(root, ...rel.split('/'))));
  return found.length ? found : null;
}

/**
 * The words a changed value key reaches through a scenario's files as they are now. names: the words that read it:
 * its last segment, an alias an import or export clause gives a name (`JUMP_V as JV`), and the name of each top-level
 * value whose text mentions a name (`GRAVITY = knobs.player.gravity`, `JUMP_V = BASE * 1.5`). holders: the words
 * that hold it whole, which code may index by a computed key: its earlier segments (`HANDLERS` of `HANDLERS.jump`),
 * those of a value derived from it, a namespace (`* as NS`) that `mayHold` says may hold the changed module's values
 * (given the file that binds it and its specifier: whether that module's imports reach it is fixed by the files, not
 * by these words, so it is decided once), a module default bound to a name that `defaultMayHold` says may hold them
 * (a changed JSON file's whole object: `HP` of `import HP from './hp.json'`, read as `HP[type]`), and values and
 * aliases made from a holder.
 */
export function reach(key: string, files: Array<{ rel: string; now: SourceShape }>, mayHold: (from: string, specifier: string) => boolean, defaultMayHold: (from: string, specifier: string) => boolean = () => false): { names: Set<string>; holders: Set<string> } {
  const segs = key.split('.');
  const names = new Set([segs.at(-1) ?? key]);
  const holders = new Set(segs.slice(0, -1));
  for (const { rel, now } of files) {
    for (const [ns, specifier] of now.namespaces) if (mayHold(rel, specifier)) holders.add(ns);
    for (const [name, specifier] of now.defaults) if (defaultMayHold(rel, specifier)) holders.add(name);
  }
  let grew = true;
  const add = (set: Set<string>, word: string) => {
    if (set.has(word)) return;
    set.add(word);
    grew = true;
  };
  while (grew) {
    grew = false;
    for (const { now: f } of files) {
      for (const [from, to] of f.aliases) {
        if (names.has(from)) add(names, to);
        if (holders.has(from)) add(holders, to);
      }
      for (const [top, words] of Object.entries(f.topMentions)) {
        const parts = top.split('.');
        const own = parts.at(-1) ?? top;
        if (words.some((w) => names.has(w))) {
          add(names, own);
          for (const p of parts.slice(0, -1)) add(holders, p);
        } else if (words.some((w) => holders.has(w))) add(holders, own);
      }
    }
  }
  return { names, holders };
}

/**
 * Pick the quick check's scenarios (see the file comment). `change`: classifyChange's result (its value keys rank the
 * scenarios); `budgetMs` and `jobs` as the run will use them; `prefix` and `gpu` as affectedScenarios takes them.
 * @returns run: the scenarios to run, in order, each with why; owed: those `--changed` would run that are left out;
 *   fileLevel: those selected at file level, with why (run or owed); estimateMs: the run's estimate, null with no timing
 */
export function quickSelect({ root, specs, runs, inputs, project, budgetMs, jobs, change, prefix = '', gpu = false }: {
    root: string; specs: Array<{ file: string; spec: { name: string; proves?: unknown } }>; runs: Runs; inputs: Record<string, string | null>;
    project: object | null; budgetMs: number; jobs: number; change: ChangeClass; prefix?: string; gpu?: GpuLook;
  }): { run: Choice[]; owed: string[]; fileLevel: Choice[]; estimateMs: number | null } {
  const fileSet = affectedScenarios({ root, specs, runs, inputs, project, prefix, gpu });
  const names = specs.map((s) => s.spec.name);
  const smoke = new Set(smokeSet(names, project, runs));
  const scans = new Map<string, SourceShape | null>();
  const scanOf = (rel: string) => {
    if (!scans.has(rel)) scans.set(rel, scanFile(root, rel));
    return scans.get(rel) ?? null;
  };
  const changeWords = new Set(change.values.flatMap((v) => (v.key ? wordsOf(v.key) : [])));
  const resolved = new Map<string, string[] | null>();
  const filesOf = (from: string, specifier: string) => {
    const k = `${from}\0${specifier}`;
    if (!resolved.has(k)) resolved.set(k, moduleFiles(root, from, specifier, prefix));
    return resolved.get(k) ?? null;
  };
  const mayHoldMemo = new Map<string, boolean>();
  /**
   * Whether a namespace bound in game file `from` by `specifier` may hold a value of the changed file `changed`: the
   * module it names is that file, or loads it directly or through other modules (a barrel that re-binds it, a module
   * that derives a value from it), or the way there cannot be told: a specifier moduleFiles cannot resolve, a file the
   * scanner cannot read (a .vue or .mdx file, unbalanced code) that is no data file. Only data files and installed
   * packages end the search.
   */
  const namespaceMayHold = (from: string, specifier: string, changed: string) => {
    const memo = `${from}\0${specifier}\0${changed}`;
    const known = mayHoldMemo.get(memo);
    if (known !== undefined) return known;
    const seen = new Set<string>();
    const queue: Array<[string, string]> = [[from, specifier]];
    let holds = false;
    search: for (let i = 0; i < queue.length; i++) {
      const [at, spec] = queue[i];
      const targets = filesOf(at, spec);
      if (targets === null) {
        holds = true;
        break;
      }
      for (const t of targets) {
        if (t === changed) {
          holds = true;
          break search;
        }
        if (seen.has(t) || DATA_EXT.test(t)) continue;
        seen.add(t);
        const s = scanOf(t);
        if (!s) {
          holds = true;
          break search;
        }
        for (const next of s.imports) queue.push([t, next]);
      }
    }
    mayHoldMemo.set(memo, holds);
    return holds;
  };

  // the game's source files (and every file a record exercised the scanner reads), with what each may load: the
  // files its imports name, and whether one cannot be told (a specifier that does not resolve, a module the scanner
  // cannot read that is no data file: it may load anything)
  let loads: Map<string, { targets: string[]; unknown: boolean }> | null | undefined;
  const loadsOf = () => {
    if (loads !== undefined) return loads;
    const walked = gameSources(root, prefix);
    if (!walked) return (loads = null);
    const recorded = Object.values(runs.scenarios).flatMap((r): unknown[] => (isFields(r) ? exercisedOf(r) : []));
    const all = [...new Set([...walked, ...recorded.filter((rel): rel is string => typeof rel === 'string' && isSourceFile(rel))])];
    loads = new Map();
    for (const rel of all) {
      const s = scanOf(rel);
      if (!s) continue;
      const targets: string[] = [];
      let unknown = false;
      for (const spec of s.imports) {
        const found = filesOf(rel, spec);
        if (found === null) unknown = true;
        else for (const t of found) {
          targets.push(t);
          if (!DATA_EXT.test(t) && !scanOf(t)) unknown = true;
        }
      }
      loads.set(rel, { targets, unknown });
    }
    return loads;
  };
  const reachFilesMemo = new Map<string, Array<{ rel: string; now: SourceShape }> | null>();
  /**
   * The scanned game files that may load the changed file `changed`, directly or through others, with that file
   * itself: a file whose loads cannot be told counts. null when the game has more source files than SOURCE_CAP.
   */
  const reachFilesOf = (changed: string) => {
    const known = reachFilesMemo.get(changed);
    if (known !== undefined) return known;
    const graph = loadsOf();
    let out: Array<{ rel: string; now: SourceShape }> | null = null;
    if (graph) {
      const by = new Map<string, string[]>();
      for (const [rel, l] of graph) {
        for (const t of l.targets) {
          const list = by.get(t);
          if (list) list.push(rel);
          else by.set(t, [rel]);
        }
      }
      const found = new Set([changed, ...[...graph].filter(([, l]) => l.unknown).map(([rel]) => rel)]);
      const queue = [...found];
      for (let i = 0; i < queue.length; i++) {
        for (const from of by.get(queue[i]) ?? []) {
          if (found.has(from)) continue;
          found.add(from);
          queue.push(from);
        }
      }
      out = [];
      for (const rel of [...found].sort()) {
        const now = scanOf(rel);
        if (now) out.push({ rel, now });
      }
    }
    reachFilesMemo.set(changed, out);
    return out;
  };
  /** Whether any function of these files mentions one of the words. */
  const fnReads = (files: Array<{ now: SourceShape }>, words: Set<string>) => files.some((f) => Object.values(f.now.mentions).some((ws) => ws.some((w) => words.has(w))));
  const reachMemo = new Map<string, { names: Set<string>; holders: Set<string> }>();
  const pages = new Map<string, boolean>();
  const pageScript = (rel: string) => {
    if (!pages.has(rel)) pages.set(rel, inlineScript(path.join(root, rel)));
    return pages.get(rel) === true;
  };

  /** One scenario's verdict from its record and its changed files. */
  const judge = (rec: Record<string, unknown>, changed: string[]): Verdict => {
    const shapes = isFields(rec.shapes) ? rec.shapes : null;
    if (!shapes) return { fileLevel: 'its last green run recorded no functions (a record from before PixelRiver kept them)' };
    const shapeOf = (rel: string): ScenarioShape | null => (Object.hasOwn(shapes, rel) ? asShape(shapes[rel]) : null);
    // a changed value's readers: the functions it ran in each of its files, by their current text; those files' scans
    // now, with the modules it only loaded (their values, top-level code and aliases carry a value on: reach); and the
    // code files with no usable shape (their functions, or a loaded module's top level, may read it too)
    const readers: Array<{ rel: string; key: string; words: string[] }> = [];
    const files: Array<{ rel: string; now: SourceShape }> = [];
    let blind: string | null = null;
    for (const rel of exercisedOf(rec)) {
      if (typeof rel !== 'string') continue;
      const was = shapeOf(rel);
      const now = was && was.v === FN_SCAN_VERSION ? scanOf(rel) : null;
      if (!was || !now) {
        if (CODE_EXT.test(rel) || (/\.html?$/i.test(rel) && pageScript(rel))) blind ??= rel;
        continue;
      }
      files.push({ rel, now });
      for (const key of Object.keys(was.ran)) readers.push({ rel, key, words: Object.hasOwn(now.mentions, key) ? now.mentions[key] : [] });
    }
    let hit: string | null = null;
    let unclear: string | null = null;
    const keys: string[] = [];
    for (const rel of changed) {
      const was = shapeOf(rel);
      if (!was) {
        unclear ??= `${rel} has no recorded shape (a file the scanner does not read, or saved during its run)`;
        continue;
      }
      if (was.v !== FN_SCAN_VERSION) {
        unclear ??= `${rel} was recorded by another version of the source scanner`;
        continue;
      }
      const now = scanOf(rel);
      if (!now) {
        unclear ??= `${rel} cannot be scanned now (gone, unreadable or unbalanced)`;
        continue;
      }
      for (const [key, h] of Object.entries(was.ran)) {
        if (Object.hasOwn(now.fns, key) && now.fns[key] === h) continue;
        hit ??= `ran ${key} in ${rel}, which changed`;
        keys.push(key);
      }
      if (now.rest !== was.rest) hit ??= `${rel}: code outside its functions and values changed`;
      // the names its functions are bound by at load (cut out of rest with them): a rename may break an importer or
      // top-level code, whether any function of it ran or not; a loaded module's shape that does not name them (one
      // recorded before they were kept) cannot tell a rename from a change inside a function that never ran
      if (was.fnNames !== undefined && fnNamesHash(now) !== was.fnNames) hit ??= `${rel}: the names of its functions changed (one renamed, added or removed: they are bound when the module loads)`;
      else if (was.fnNames === undefined && isFields(rec.loaded) && Object.hasOwn(rec.loaded, rel)) unclear ??= `${rel}: its recorded shape does not name its functions (recorded before PixelRiver kept them), so a rename cannot be told`;
      const loaders = changedTops(was.tops, now.tops).length ? reachFilesOf(rel) : [];
      // the files a changed value is followed through: those that may load its file, and the scenario's own
      const own = loaders ? files.filter((f) => !loaders.some((l) => l.rel === f.rel)) : files;
      const through = [...(loaders ?? []), ...own];
      const json = /\.json$/i.test(rel);
      for (const top of changedTops(was.tops, now.tops)) {
        const last = top.split('.').at(-1) ?? top;
        const memoKey = `${rel}\0${top}\0${own.map((f) => f.rel).join('\0')}`;
        let reached = reachMemo.get(memoKey);
        if (!reached) {
          const mayHold = (from: string, specifier: string) => namespaceMayHold(from, specifier, rel);
          reached = reach(top, through, mayHold, json ? mayHold : () => false);
          reachMemo.set(memoKey, reached);
        }
        const { names, holders } = reached;
        const reader = firstIn(readers, (r) => r.words, names);
        if (reader) {
          hit ??= `ran ${reader.at.key} in ${reader.at.rel}, which reads ${top}${reader.word === last ? '' : ` (as ${reader.word})`}`;
          keys.push(top);
          continue;
        }
        const restReader = firstIn(files, (f) => f.now.restMentions, names) ?? firstIn(through, (f) => f.now.restMentions, names);
        if (restReader) {
          unclear ??= `${top} changed in ${rel}, and code outside the functions of ${restReader.at.rel} reads it${restReader.word === last ? '' : ` (as ${restReader.word})`}`;
          continue;
        }
        if (!NAME.test(last)) {
          unclear ??= `${top} changed in ${rel}, and ${last} is no name a function mentions (code reads it by a string or an index)`;
          continue;
        }
        const holder = firstIn(readers, (r) => r.words, holders);
        const restHolder = holder ? null : firstIn(files, (f) => f.now.restMentions, holders) ?? firstIn(through, (f) => f.now.restMentions, holders);
        if (holder) unclear ??= `${top} changed in ${rel}, and ran ${holder.at.key} in ${holder.at.rel} reads ${holder.word}, which holds it (by a computed key, maybe)`;
        else if (restHolder) unclear ??= `${top} changed in ${rel}, and code outside the functions of ${restHolder.at.rel} reads ${restHolder.word}, which holds it`;
        else if (blind) unclear ??= `${top} changed in ${rel}, and ${blind} has no recorded shape to tell whether it reads it`;
        else if (!loaders) unclear ??= `${top} changed in ${rel}, and the game has more than ${SOURCE_CAP} source files to look for its readers in`;
        // left out only when the value has readers the scanner sees, none of which this scenario ran
        else if (!fnReads(through, names)) unclear ??= `${top} changed in ${rel}, and no function the scanner can see reads it by name`;
      }
    }
    if (hit) return { hit, keys };
    return unclear ? { fileLevel: unclear } : null;
  };

  // each scenario --changed would run, into its tier
  const named: Choice[] = [];
  const affected: Choice[] = [];
  const known: Choice[] = [];
  const smokeTier: Choice[] = [];
  const fileTier: Choice[] = [];
  const fileLevel: Choice[] = [];
  for (const s of specs) {
    const name = s.spec.name;
    const reason = fileSet.reasons[name];
    if (!reason) continue;
    const raw = runs.scenarios[name];
    const rec = isFields(raw) ? raw : {};
    const changed = Object.hasOwn(fileSet.changed, name) ? fileSet.changed[name] : null;
    const verdict: Verdict = fileSet.all && fileSet.why ? { fileLevel: fileSet.why } : changed ? judge(rec, changed) : reason === 'smoke set' ? null : { fileLevel: reason };
    if (verdict && 'hit' in verdict) {
      const proves = s.spec.proves;
      const own = [name, ...(typeof proves === 'string' ? [proves] : [])].flatMap(wordsOf);
      const keyWords = new Set([...changeWords, ...verdict.keys.flatMap(wordsOf)]);
      (own.some((w) => keyWords.has(w)) ? named : affected).push({ name, why: verdict.hit });
      continue;
    }
    if (verdict) fileLevel.push({ name, why: verdict.fileLevel });
    if (verdict && KNOWN_RELEVANT.has(verdict.fileLevel)) known.push({ name, why: verdict.fileLevel });
    else if (smoke.has(name)) smokeTier.push({ name, why: verdict ? verdict.fileLevel : 'smoke set' });
    else if (verdict) fileTier.push({ name, why: verdict.fileLevel });
  }

  // a record's size count (recordRuns `sizes`; 1 for a record from before it, whose time then counts whole)
  const sizesOf = (name: string) => {
    const rec = runs.scenarios[name];
    const n = isFields(rec) ? rec.sizes : undefined;
    return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 1;
  };
  const tasks = (list: Choice[]) => list.map((p) => ({ name: p.name, sizes: sizesOf(p.name) }));
  /** One scenario's time at one size, or null without a timing. */
  const msOf = (p: Choice) => estimateRun(tasks([p]), runs, 1)?.ms ?? null;
  const fastest = (list: Choice[]) => list.map((p, i) => ({ p, i, ms: msOf(p) ?? Infinity })).sort((a, b) => a.ms - b.ms || a.i - b.i).map((x) => x.p);
  const order = [...fastest(named), ...fastest(affected), ...fastest(known), ...fastest(smokeTier), ...fastest(fileTier)];

  // the first and the smoke set are held; the rest join while the estimate stays within the budget
  const chosen = new Set(order.filter((p, i) => i === 0 || smoke.has(p.name)).map((p) => p.name));
  for (const p of order) {
    if (chosen.has(p.name) || msOf(p) === null) continue;
    const est = estimateRun(tasks(order.filter((q) => chosen.has(q.name) || q.name === p.name)), runs, jobs);
    if (est && est.ms <= budgetMs) chosen.add(p.name);
  }
  const run = order.filter((p) => chosen.has(p.name));
  const owed = names.filter((n) => fileSet.reasons[n] && fileSet.reasons[n] !== 'smoke set' && !chosen.has(n));
  return { run, owed, fileLevel, estimateMs: run.length ? estimateRun(tasks(run), runs, jobs)?.ms ?? null : null };
}
