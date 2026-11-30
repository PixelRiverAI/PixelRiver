// What size of change the quick check is looking at: the game folder's working tree (staged, unstaged and untracked),
// or the staged tree a gate on it runs (`staged`), against HEAD is a value tweak (`tune`: shown to the owner first,
// checked in the background), new logic (`change`: the quick check first) or `wide` (a root config, a module added, deleted or renamed under src/, the playtest kit, or
// more than WIDE_FILES files: the full gate). Conservatism is the rule: what cannot be shown to be values only is a
// change, and without a usable HEAD nothing is a tune ("no git baseline").
//
// Values only, per changed file: a JavaScript or TypeScript file whose token stream with each literal as one
// placeholder is the same (fn-scan literalTokens), whose functions and values are keyed the same (scanSource: a quoted
// key renamed collapses in the stream but not there), and whose every changed literal is a number, a boolean or a
// colour string on both sides (a string anywhere else is a state name, a key or a comparison: logic); or a JSON file
// whose structure is the same (scanJson rest, and inside arrays the same lengths and keys), any scalar leaf value
// changed. The project's own pixelriver/ and .pixelriver/
// folders (wiki, scenarios, run state) are not the game and are left out. A git-ignored file is invisible here (git
// names none): a build input git ignores changes no kind (the scenarios' own records still see it).
//
// git runs as git-exec.mts runs it: findGit (never a git the project planted), no shell, the guard options, and the
// repository's content filters switched off for `status`, which reads work tree files.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isSourceFile, literalTokens, literalValues, scanJson, scanSource } from './fn-scan.mts';
import type { SourceShape } from './fn-scan.mts';
import { findGit, gitSync, repositoryFiltersOf } from './git-exec.mts';
import { DEFAULT_KIT_DIR } from './kit.mts';
import { toPosix } from './paths.mts';

export type ChangeKind = 'tune' | 'change' | 'wide';
/**
 * kind and the first reason for it (why); files: the changed paths, game-folder-relative posix, sorted (a rename names
 * both); values: for a tune, each changed value key per file (a scanSource or scanJson tops key), or key null for a
 * literal changed inside code no value key holds. Empty for a change or wide.
 */
export type ChangeClass = { kind: ChangeKind; why: string; files: string[]; values: Array<{ file: string; key: string | null }> };

/** More changed files than this is wide. */
export const WIDE_FILES = 12;

const LOCKFILES = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb']);
/** A config at the game folder's root: package.json, a lockfile, vite.config.*, tsconfig*.json, index.html. */
function isRootConfig(rel: string): boolean {
  if (rel.includes('/')) return false;
  const n = rel.toLowerCase();
  return n === 'package.json' || n === 'index.html' || LOCKFILES.has(n) || n.startsWith('vite.config.') || /^tsconfig.*\.json$/.test(n);
}

const COLOUR = /^#(?:[\da-f]{3}|[\da-f]{6}|[\da-f]{8})$/i;
/** The kind of a literal's text that may change in a tune (a 0x… colour is a number), or null for any other. */
function valueKind(lit: string): 'number' | 'bigint' | 'boolean' | 'colour' | null {
  if (lit === 'true' || lit === 'false') return 'boolean';
  if (/^[\d.]/.test(lit)) return lit.endsWith('n') ? 'bigint' : 'number';
  const q = lit[0];
  if ((q === "'" || q === '"' || q === '`') && lit.length >= 2 && lit.at(-1) === q && COLOUR.test(lit.slice(1, -1))) return 'colour';
  return null;
}

const clip = (s: string) => {
  const one = s.replace(/\s+/g, ' ');
  return one.length > 40 ? `${one.slice(0, 39)}…` : one;
};
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const sameKeys = (a: Record<string, string>, b: Record<string, string>) => sameList(Object.keys(a).sort(), Object.keys(b).sort());
/**
 * Whether two parsed JSON values have the same structure, arrays included (scanJson keys an array as one leaf, so its
 * rest does not see an element or a key inside one added): objects with the same keys in the same order, arrays of the
 * same length, each child the same structure, and every leaf a scalar (number, string, boolean, null) on both sides.
 */
function sameJsonShape(a: unknown, b: unknown): boolean {
  const scalar = (v: unknown) => v === null || typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean';
  if (scalar(a) || scalar(b)) return scalar(a) && scalar(b);
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    const xs: unknown[] = a;
    const ys: unknown[] = b;
    return xs.length === ys.length && xs.every((x, i) => sameJsonShape(x, ys[i]));
  }
  if (!isRecord(a) || !isRecord(b)) return false;
  const ka = Object.keys(a);
  return sameList(ka, Object.keys(b)) && ka.every((k) => sameJsonShape(a[k], b[k]));
}
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The tops keys whose value hash differs (both shapes key the same tops), sorted. */
const changedTops = (a: SourceShape, b: SourceShape) => Object.keys(a.tops).filter((k) => a.tops[k] !== b.tops[k]).sort();

/**
 * Whether one file changed in values only, HEAD's text against the working tree's: the value keys it changed (null:
 * a literal no value key holds), or why it is a change.
 */
function compareFile(file: string, before: string, after: string): { keys: Array<string | null> } | { why: string } {
  if (before === after) return { keys: [] };
  if (path.extname(file).toLowerCase() === '.json') {
    const a = scanJson(before);
    const b = scanJson(after);
    if (!a || !b) return { why: `${file} is not valid JSON ${a ? 'now' : 'in HEAD'}` };
    // both parse (scanJson did): the structure is compared inside arrays too, which scanJson keys as leaves
    if (a.rest !== b.rest || !sameJsonShape(JSON.parse(before), JSON.parse(after))) return { why: `${file}: its keys or structure changed, not only leaf values` };
    return { keys: changedTops(a, b) };
  }
  if (!isSourceFile(file)) return { why: `${file} is not code or JSON` };
  const ta = literalTokens(before, file);
  const tb = literalTokens(after, file);
  const sa = scanSource(before, file);
  const sb = scanSource(after, file);
  const va = literalValues(before, file);
  const vb = literalValues(after, file);
  if (!ta || !tb || !sa || !sb || !va || !vb) return { why: `${file} could not be scanned ${ta ? 'now' : 'in HEAD'} (its brackets do not balance)` };
  if (!sameList(ta, tb) || va.length !== vb.length) return { why: `${file}: code changed, not only values` };
  if (!sameKeys(sa.fns, sb.fns) || !sameKeys(sa.tops, sb.tops)) return { why: `${file}: a key or name changed (its functions or values are keyed differently)` };
  let literal = false;
  for (let i = 0; i < va.length; i++) {
    if (va[i] === vb[i]) continue;
    const kind = valueKind(va[i]);
    if (kind === null || kind !== valueKind(vb[i])) return { why: `${file}: ${clip(va[i])} → ${clip(vb[i])} is not a number, boolean or colour change` };
    literal = true;
  }
  // with no literal changed, only comments or layout did: no value
  if (!literal) return { keys: [] };
  const keys: Array<string | null> = changedTops(sa, sb);
  if (sa.rest !== sb.rest || Object.keys(sa.fns).some((k) => sa.fns[k] !== sb.fns[k])) keys.push(null);
  return { keys };
}

/** One path's change against HEAD (renamed: the other side of a rename git status reported). */
type Change = { file: string; how: 'added' | 'deleted' | 'modified'; renamed: string | null };

/**
 * Classify the pending change of the game folder `gameDir` against HEAD (ChangeClass). `root`: the project folder (git
 * is found outside it; its pixelriver/ and .pixelriver/ folders are left out). `git`: the git binary to use (tests);
 * null for none (no git baseline); left out, findGit(root). `staged`: the staged tree's id (a tree written from the
 * index: the staged gate's, which leaves out the staged paths of tracks still out) to classify instead of the working
 * tree, so a gate on the staged tree classifies the tree it gates; its files are read from that tree, never from disk.
 */
export function classifyChange({ root, gameDir, git, staged }: { root: string; gameDir: string; git?: string | null; staged?: string }): ChangeClass {
  const result = (kind: ChangeKind, why: string, files: string[] = [], values: ChangeClass['values'] = []): ChangeClass => ({ kind, why, files, values });
  const noBaseline = (detail: string) => result('change', `no git baseline: ${detail}`);
  const bin = git === undefined ? findGit(root) : git;
  if (!bin) return noBaseline('git was not found on PATH');
  if (staged !== undefined && !/^[\da-f]{4,64}$/i.test(staged)) return result('change', `the staged tree "${clip(staged)}" is no tree id`);
  const run = (args: string[], opts: Parameters<typeof gitSync>[3] = {}) => gitSync(bin, gameDir, args, opts);
  const said = (r: ReturnType<typeof gitSync>) => clip(String(r.stderr || r.error?.message || `exit ${r.status}`).split(/\r?\n/)[0]);

  const where = run(['rev-parse', '--show-prefix']);
  if (where.error || where.status !== 0) return noBaseline('the game folder is not in a git repository');
  // the game folder's path from the repository's top ('' at the top, else ending in /): git status and HEAD:<path> name paths from there
  const prefix = String(where.stdout).replace(/\r?\n$/, '');
  const head = run(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  if (head.error || head.status !== 0) return noBaseline('the repository has no commit yet');
  const tree = run(['ls-tree', '-r', '-z', '--full-name', '--name-only', 'HEAD', '--', '.'], { timeout: 15000, maxBuffer: 64 * 1024 * 1024 });
  if (tree.error || tree.status !== 0) return noBaseline(`git could not list HEAD's files (${said(tree)})`);
  const inHead = new Set(String(tree.stdout).split('\0').filter(Boolean));
  if (!inHead.size) return noBaseline("HEAD holds none of the game folder's files");
  // what changed, as git status names it (porcelain v1: XY, a space, the path, and a rename's old path next) against
  // the working tree, or as git diff names it (the status, then the path or a rename's old and new path) against the
  // staged tree: neither reads a work tree file there, so no content filter runs
  let listing: string;
  if (staged === undefined) {
    const filters = repositoryFiltersOf(gameDir, bin);
    if (filters === null) return noBaseline("the repository's content filters could not be listed, so its working tree was not compared");
    const st = run(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.'], { filters, timeout: 30000, maxBuffer: 64 * 1024 * 1024 });
    if (st.error || st.status !== 0) return result('change', `git status failed (${said(st)})`);
    listing = String(st.stdout);
  } else {
    const diff = run(['diff', '--name-status', '-z', '-M', '--no-relative', 'HEAD', staged, '--', '.'], { timeout: 30000, maxBuffer: 64 * 1024 * 1024 });
    if (diff.error || diff.status !== 0) return result('change', `git could not compare the staged tree with HEAD (${said(diff)})`);
    listing = String(diff.stdout);
  }

  // the project's own folders inside the game folder, as game-relative prefixes
  const own = ['pixelriver', '.pixelriver']
    .map((d) => toPosix(path.relative(gameDir, path.join(root, d))))
    .filter((r) => r && !r.startsWith('..') && !path.isAbsolute(r))
    .map((r) => `${r}/`);
  const game = (p: string | undefined): string | null => {
    if (!p || !p.startsWith(prefix)) return null;
    const rel = p.slice(prefix.length).replace(/\/+$/, '');
    return rel && !own.some((o) => rel.startsWith(o)) ? rel : null;
  };

  // each path named, and the renames (old → new) reported; against the staged tree, the paths it holds now
  const paths = new Set<string>();
  const renames = new Map<string, string>();
  const inStaged = new Set<string>();
  const rename = (from: string | null, to: string | null) => {
    if (!from) return;
    paths.add(from);
    if (to) {
      renames.set(from, to);
      renames.set(to, from);
    }
  };
  const parts = listing.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (staged === undefined) {
      if (e.length < 4) continue;
      const xy = e.slice(0, 2);
      const to = game(e.slice(3));
      // a rename or copy, in the index or the work tree, carries its old path next (a copy leaves it as it was)
      const from = /[RC]/.test(xy) ? game(parts[++i]) : null;
      if (to) paths.add(to);
      if (xy.includes('R')) rename(from, to);
      continue;
    }
    if (!e) continue;
    // a rename or copy names its old path, then its new one (R100, C075); any other status one path
    const two = e[0] === 'R' || e[0] === 'C';
    const from = two ? game(parts[++i]) : null;
    const to = game(parts[++i]);
    if (to) {
      paths.add(to);
      if (e[0] !== 'D') inStaged.add(to);
    }
    if (e[0] === 'R') rename(from, to);
  }
  // what changed against HEAD, whatever the index holds between (a file added to it and deleted again is no change)
  const changes: Change[] = [];
  for (const file of [...paths].sort()) {
    const was = inHead.has(prefix + file);
    const is = staged === undefined ? existsSync(path.join(gameDir, ...file.split('/'))) : inStaged.has(file);
    if (!was && !is) continue;
    changes.push({ file, how: was && is ? 'modified' : is ? 'added' : 'deleted', renamed: renames.get(file) ?? null });
  }
  const files = changes.map((c) => c.file);
  if (!files.length) return result('change', 'nothing changed since HEAD');

  const config = files.find(isRootConfig);
  if (config) return result('wide', `${config} changed (a root config)`, files);
  const moved = changes.find((c) => c.file.startsWith('src/') && c.how !== 'modified');
  if (moved) {
    const rename = moved.renamed && changes.some((c) => c.file === moved.renamed) ? moved.renamed : null;
    const why = rename ? (moved.how === 'deleted' ? `renamed ${moved.file} to ${rename}` : `renamed ${rename} to ${moved.file}`) : `${moved.how} ${moved.file}`;
    return result('wide', why, files);
  }
  const kit = files.find((f) => f.startsWith(`${DEFAULT_KIT_DIR}/`));
  if (kit) return result('wide', `${kit} changed (the playtest kit)`, files);
  if (files.length > WIDE_FILES) return result('wide', `${files.length} files changed (more than ${WIDE_FILES})`, files);

  const values: ChangeClass['values'] = [];
  for (const c of changes) {
    if (c.how !== 'modified') return result('change', `${c.how} ${c.file}`, files);
    const shown = run(['show', `HEAD:${prefix}${c.file}`], { timeout: 15000, maxBuffer: 64 * 1024 * 1024 });
    if (shown.error || shown.status !== 0) return result('change', `${c.file}: git could not read HEAD's version (${said(shown)})`, files);
    let now: string;
    if (staged !== undefined) {
      const blob = run(['show', `${staged}:${prefix}${c.file}`], { timeout: 15000, maxBuffer: 64 * 1024 * 1024 });
      if (blob.error || blob.status !== 0) return result('change', `${c.file}: git could not read the staged version (${said(blob)})`, files);
      now = String(blob.stdout);
    } else {
      try {
        now = readFileSync(path.join(gameDir, ...c.file.split('/')), 'utf8');
      } catch (err) {
        return result('change', `${c.file} could not be read (${err instanceof Error ? clip(err.message) : 'unreadable'})`, files);
      }
    }
    const cmp = compareFile(c.file, String(shown.stdout), now);
    if ('why' in cmp) return result('change', cmp.why, files);
    for (const key of cmp.keys) values.push({ file: c.file, key });
  }
  const valued = [...new Set(values.map((v) => v.file))];
  const named = valued.length ? valued : files;
  return result('tune', `only values changed in ${named.slice(0, 3).join(', ')}${named.length > 3 ? ` and ${named.length - 3} more` : ''}`, files, values);
}
