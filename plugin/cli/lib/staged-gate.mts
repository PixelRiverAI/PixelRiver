// The staged-snapshot gate (tracks; `pixelriver scenario run … --staged` or `--track <t>`): the scenarios run on the staged
// tree only, checked out under .pixelriver/snapshots/<tree16>/ and served from there on a free port, so another track's
// unstaged edits (a helper's half-done file, a syntax error) and its hot reloads never reach the gate, and a look
// commit never waits for an audio helper. Staged paths an open helper of another track edited are left out of the tree
// (they stay staged for that track); a track other than the lead's takes only its own helpers' paths (tracks.mts
// excludedPaths). The commit takes exactly the gated tree, through a private index on the HEAD there is at commit time
// (git-tree.mts commitTree): a commit that landed while the gate ran is kept, never undone. The wiki check of that
// commit reads the same tree (planStaged runs first; gate-commit.mts commitPrecheck `staged`).
// The snapshot is a real checkout: node_modules resolve from the project's own (Node and Vite walk up from
// .pixelriver/snapshots/<tree>/ to the project), the dev server gets its own port (the snapshot's pixelriver/project.json) and, for a
// Vite dev script, a wrapper config that adds the project folder to server.fs.allow (Vite's default allow list is the
// snapshot itself, so fonts and files a package loads by URL got 403), and its dev-server record goes to the project's
// .pixelriver/locks/ (a killed gate's server is reaped by the next run and seen by `pixelriver watch`). The run's report,
// screenshots and per-scenario records come back to the project. Its cost is a checkout of the tracked tree per new
// staged tree (about 100 MB for a large 3D game, mostly public/), reused by tree, KEEP_SNAPSHOTS kept. When the snapshot cannot
// be served (no dev server starts there, or its server refuses files outside it), the gate falls back to the working
// tree and says so; except for a dev script that is not Vite's (it gets no --port: it is offered the free
// port through PORT and the snapshot's project.json) while the working tree's tracked files differ from the staged tree
// (unstaged edits, other tracks' staged files): that run would gate edits the commit does not take, so the gate stays
// red and says how to make the script take PORT.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { CliError } from './output.mts';
import { findGit } from './git-exec.mts';
import { commitTree, emptyTreeOf, indexState, indexTree, buildTree, materialize, pruneSnapshots, treeChanges } from './git-tree.mts';
import { ensureLocalDir } from './build-cache.mts';
import { deadOwnersText, excludedPaths, excludedText, recordTrackGate } from './tracks.mts';
import type { DeadOwner, ExcludedPath } from './tracks.mts';
import { LEAD_TRACK } from './agent-ledger.mts';
import { RUNS_FILE, readRuns } from './scenario-runs.mts';
import { LOCK_DIR, withLock } from './wiki-learn.mts';
import { writeJsonAtomic } from './services/ledger.mts';
import { makeRunDir } from './playtest.mts';
import { updateLatestAlias } from './evidence.mts';
import { reapDevServers } from './serve.mts';
import { toPosix } from './paths.mts';

const LAST_GREEN = path.join('.pixelriver', 'scenarios', 'last-green.json');
/** The snapshot's Vite wrapper config (in the snapshot's own git-ignored .pixelriver/, so no input hash sees it). */
export const SNAPSHOT_VITE_CONFIG = '.pixelriver/vite.snapshot.config.mjs';
/** Vite's config file names, in the order it looks for them. */
const VITE_CONFIGS = ['vite.config.js', 'vite.config.mjs', 'vite.config.ts', 'vite.config.cjs', 'vite.config.mts', 'vite.config.cts'];
const mb = (bytes: number) => `${(bytes / 1048576).toFixed(1)} MB`;
const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (xs: string[], n = 3) => `${xs.slice(0, n).join(', ')}${xs.length > n ? ` and ${xs.length - n} more` : ''}`;

/** A free TCP port on localhost. */
export function freePort() {
  return new Promise<number>((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      // a TCP listen always has an AddressInfo; a pipe's string address would be no port to offer
      if (!addr || typeof addr === 'string') {
        s.close(() => reject(new Error('the listening socket has no TCP port')));
        return;
      }
      const { port } = addr;
      s.close(() => resolve(port));
    });
  });
}

/**
 * What the gate for `track` would take, without checking anything out: the real index as a tree, minus the staged
 * paths another track owns (tracks.mts excludedPaths, unless `include` names that track), with HEAD, what is taken and
 * left out, and the edits that are not in it (unstaged, untracked; project-relative). Cheap (git only): the commit's wiki
 * check reads this tree before the gate runs.
 */
export async function planStaged({ root, env = process.env, track = LEAD_TRACK, include = [], now = new Date() }: { root: string; env?: Record<string, string | undefined>; track?: string; include?: string[]; now?: Date }) {
  const bin = findGit(root, env);
  if (!bin) throw new CliError('--staged / --track needs git on PATH (none found outside the project); the gate was not run', 1);
  let st;
  try {
    st = await indexState({ bin, root, env });
  } catch (err) {
    throw new CliError(`--staged / --track: ${err instanceof Error ? err.message : String(err)}; the gate was not run`, 1);
  }
  const cwd = st.top;
  const mine = (p: string) => !st.prefix || p.startsWith(st.prefix);
  const rel = (p: string) => (st.prefix && p.startsWith(st.prefix) ? p.slice(st.prefix.length) : p);
  const projectPaths = st.staged.filter((c) => mine(c.path)).map((c) => rel(c.path));
  const excluded = excludedPaths(root, { track, paths: projectPaths, include, now });
  let tree = st.tree;
  if (excluded.length) {
    // each left-out path goes back to HEAD's version (or out of the tree when HEAD has none)
    const back = await treeChanges({ bin, cwd, env, from: st.tree, to: st.head ?? (await emptyTreeOf({ bin, cwd, env })), paths: excluded.map((x) => `${st.prefix}${x.path}`) });
    tree = await buildTree({ bin, root, cwd, env, base: st.tree, changes: back });
  }
  const taken = projectPaths.filter((p) => !excluded.some((x) => x.path === p));
  const unstaged = st.unstaged.filter(mine).map(rel);
  const untracked = (st.untracked ?? []).filter(mine).map(rel).filter((p) => !p.startsWith('.pixelriver/'));
  // each taken path's blob (null: deleted): a commit records them, so the readiness line knows what it holds (tracks.mts)
  const shaOf = new Map(st.staged.filter((c) => mine(c.path)).map((c) => [rel(c.path), /^0+$/.test(c.mode) ? null : c.sha]));
  const blobs = Object.fromEntries(taken.slice(0, 500).map((p) => [p, shaOf.get(p) ?? null]));
  return { bin, ...st, unstaged, untracked, tree, track, staged: taken, excluded, blobs };
}

/**
 * Take the staged tree for `track` (planStaged, or the `plan` given) and check it out as a snapshot.
 */
export async function prepareStaged({ root, env = process.env, track = LEAD_TRACK, include = [], now = new Date(), plan = null }: { root: string; env?: Record<string, string | undefined>; track?: string; include?: string[]; now?: Date; plan?: Awaited<ReturnType<typeof planStaged>> | null }) {
  const p = plan ?? (await planStaged({ root, env, track, include, now }));
  const snap = await materialize({ bin: p.bin, root, cwd: p.top, env, tree: p.tree, prefix: p.prefix, now });
  // a dev server a killed gate left serving from an old snapshot is stopped first (on Windows it keeps the folder in use)
  pruneSnapshots(root, { except: [snap.dir], beforeRemove: (dir) => reapDevServers(dir) });
  return { ...p, snap: { ...snap, rel: toPosix(path.relative(root, snap.dir)) } };
}

/**
 * The snapshot's Vite wrapper config: the game's own config (the one Vite would load there), with the project folder
 * added to server.fs.allow, written to SNAPSHOT_VITE_CONFIG; the dev arguments that load it. None for a dev script that
 * is not Vite's, or that names its own --config (a second one would break it: the 403 check then falls back instead).
 * @param projectDir the snapshot's project folder
 * @param root the real project
 */
export function snapshotViteConfig(projectDir: string, root: string): { args: string[]; note: string | null } {
  let pkg = null;
  try {
    pkg = JSON.parse(readFileSync(path.join(projectDir, 'package.json'), 'utf8'));
  } catch {
    return { args: [], note: null };
  }
  const dev = pkg?.scripts?.dev;
  if (typeof dev !== 'string' || !/\bvite\b/.test(dev)) return { args: [], note: null };
  if (/(?:^|\s)(?:--config|-c)(?:[\s=]|$)/.test(dev)) return { args: [], note: 'its dev script names its own --config, so the project folder is not added to its server.fs.allow' };
  const base = VITE_CONFIGS.find((n) => existsSync(path.join(projectDir, n))) ?? null;
  const allow = [...new Set([projectDir, root].map((p) => toPosix(path.resolve(p))))];
  const body = [
    "// PixelRiver staged snapshot (staged-gate.mts): the game's own Vite config, with the project folder in server.fs.allow.",
    "// The snapshot is <project>/.pixelriver/snapshots/<tree>/ and its packages resolve from the project's node_modules, which",
    "// Vite's default allow list (the snapshot itself) leaves out: fonts and files a package loads by URL got HTTP 403.",
    base ? `import base from '../${base}';` : 'const base = {};',
    `const allow = ${JSON.stringify(allow)};`,
    'export default async (env) => {',
    "  const c = (await (typeof base === 'function' ? base(env) : base)) ?? {};",
    '  const server = c.server ?? {};',
    '  const fs = server.fs ?? {};',
    '  return { ...c, server: { ...server, fs: { ...fs, allow: [...(Array.isArray(fs.allow) ? fs.allow : []), ...allow] } } };',
    '};',
    '',
  ].join('\n');
  const file = path.join(projectDir, SNAPSHOT_VITE_CONFIG);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, body);
  return { args: ['--config', SNAPSHOT_VITE_CONFIG], note: null };
}

/** A dev script, and whether it runs Vite itself. */
type DevScript = { script: string; vite: boolean };
/** A snapshot made ready to serve (readySnapshot): its port and dev script. */
type ReadySnapshot = { port: number; dev: DevScript | null };
/** The parts of a suite report these helpers read; the report comes from the run, so each field is checked where read. */
type GateReport = { ok?: unknown; target?: unknown; outDir?: unknown; results?: Array<{ status?: unknown; skipCategory?: unknown; failedRequests?: unknown; reason?: unknown }> } | null | undefined;

/** The snapshot's package.json dev script, and whether it runs Vite itself (it then takes --port). */
export function devScriptOf(projectDir: string): DevScript | null {
  try {
    const dev = JSON.parse(readFileSync(path.join(projectDir, 'package.json'), 'utf8'))?.scripts?.dev;
    return typeof dev === 'string' ? { script: dev, vite: /\bvite\b/.test(dev) } : null;
  } catch {
    return null;
  }
}

/**
 * Copy the project's run records into the snapshot (estimates, --changed), point the snapshot at a free port, and
 * write its Vite wrapper config. The dev arguments for its server, its port and its dev script.
 */
async function readySnapshot(root: string, projectDir: string) {
  for (const rel of [RUNS_FILE, LAST_GREEN]) {
    const from = path.join(root, rel);
    if (!existsSync(from)) continue;
    mkdirSync(path.dirname(path.join(projectDir, rel)), { recursive: true });
    try {
      copyFileSync(from, path.join(projectDir, rel));
    } catch {
      // a record is best effort
    }
  }
  ensureLocalDir(projectDir);
  // an empty node_modules: the dev server's check passes, its cache (.vite) stays in the snapshot, and packages
  // resolve from the project's own node_modules further up
  mkdirSync(path.join(projectDir, 'node_modules'), { recursive: true });
  const port = await freePort();
  const pj = path.join(projectDir, 'pixelriver', 'project.json');
  try {
    const p = JSON.parse(readFileSync(pj, 'utf8'));
    writeFileSync(pj, `${JSON.stringify({ ...p, port }, null, 2)}\n`);
  } catch {
    // no readable project file in the staged tree: the run says what is missing
  }
  return { port, dev: devScriptOf(projectDir), ...snapshotViteConfig(projectDir, root) };
}

/** The env of the snapshot's run: a dev script that is not Vite's gets no --port, so it is offered the port as PORT. */
export function snapshotEnv(env: Record<string, string | undefined>, ready: ReadySnapshot | null | undefined) {
  return ready?.dev && !ready.dev.vite ? { ...env, PORT: String(ready.port) } : env;
}

/**
 * When an unserved snapshot must not fall back to the working tree: a dev script that is not Vite's (so PixelRiver could
 * only offer it the port) while the working tree's tracked files hold what the commit would not take (unstaged edits,
 * another track's staged files: a helper's half-done save is the case tracks exist for). Untracked files alone still
 * fall back (the game imports none of them, or the staged tree would fail on its own). The refusal text, or null to
 * fall back to the working tree.
 */
export function unservedRefusal(staged: { unstaged?: string[]; excluded?: unknown[] }, ready: ReadySnapshot | null | undefined, opts: { cmd?: unknown; url?: unknown; dir?: unknown } = {}) {
  if (!ready?.dev || ready.dev.vite || opts.cmd || opts.url || opts.dir) return null;
  const what = [
    staged.unstaged?.length ? plural(staged.unstaged.length, 'unstaged edit') + ` (${list(staged.unstaged)})` : null,
    staged.excluded?.length ? `${plural(staged.excluded.length, 'staged file')} of other tracks` : null,
  ].filter(Boolean);
  if (!what.length) return null;
  return `its dev script ("${ready.dev.script.slice(0, 80)}") is not Vite's, so PixelRiver could only offer it port ${ready.port} (the PORT environment variable and the snapshot's pixelriver/project.json "port"), and it did not listen there. The working tree was not gated in its place: it holds ${what.join(' and ')} that this commit does not take. Make the dev server listen on PORT when it is set (Vite started from code: server.port: Number(process.env.PORT) || <its port> in vite.config), then run the same command again`;
}

/**
 * The snapshot run's per-scenario records (timings; on a green scenario its files and their hashes, which are the
 * staged tree's) and its green full-run hash, back into the project's own records: --changed then knows what the
 * staged gate proved. Only records the run wrote (at or after `since`).
 */
function recordsBack(root: string, projectDir: string, report: NonNullable<GateReport>, since: Date) {
  try {
    const snapRuns = readRuns(projectDir);
    const records: Record<string, unknown> = snapRuns.scenarios;
    const atOf = (r: unknown) => (r && typeof r === 'object' && 'at' in r && typeof r.at === 'string' ? Date.parse(r.at) : NaN);
    const fresh = Object.entries(records).filter(([, r]) => atOf(r) >= since.getTime() - 1000);
    if (fresh.length) {
      withLock(path.join(root, LOCK_DIR, 'scenario-runs.lock'), () => {
        const runs = readRuns(root);
        for (const [name, r] of fresh) runs.scenarios[name] = r;
        if (report.ok && snapRuns.inputs) runs.inputs = snapRuns.inputs;
        if (snapRuns.gpu) runs.gpu = { ...(runs.gpu ?? {}), ...snapRuns.gpu };
        writeJsonAtomic(path.join(root, RUNS_FILE), runs);
      }, { timeoutMs: 2000, orRun: true, what: RUNS_FILE });
    }
    const lg = path.join(projectDir, LAST_GREEN);
    const last = existsSync(lg) ? JSON.parse(readFileSync(lg, 'utf8')) : null;
    if (last && Date.parse(last.at ?? '') >= since.getTime() - 1000) {
      const out = { ...last, ...(typeof report.outDir === 'string' && report.outDir ? { report: toPosix(path.relative(root, path.join(report.outDir, 'report.json'))) } : {}), staged: true };
      mkdirSync(path.dirname(path.join(root, LAST_GREEN)), { recursive: true });
      writeFileSync(path.join(root, LAST_GREEN), `${JSON.stringify(out, null, 2)}\n`);
    }
  } catch {
    // remembering is best effort
  }
}

/** Did the run never get a page up (every result an environment skip before any page: the snapshot could not be served)? */
export function snapshotUnserved(report: GateReport) {
  const rs = report?.results ?? [];
  return !report?.target && rs.length > 0 && rs.every((x) => x.status === 'skipped' && x.skipCategory === 'environment');
}

/** Each failed request of a run's results, once by URL: [{ url, status, path }] (path: the URL's, without its leading /). */
function failedRequests(report: GateReport) {
  const seen = new Map<string, { url: string; status: unknown; path: string }>();
  for (const r of report?.results ?? []) {
    for (const f of Array.isArray(r.failedRequests) ? r.failedRequests : []) {
      if (typeof f?.url !== 'string' || seen.has(f.url)) continue;
      let p = '';
      try {
        p = decodeURIComponent(new URL(f.url).pathname).replace(/^\/+/, '');
      } catch {
        p = '';
      }
      seen.set(f.url, { url: f.url, status: f.status ?? null, path: p });
    }
  }
  return [...seen.values()];
}

/**
 * The files the snapshot's dev server refused because they sit outside it (HTTP 403 on /@fs/… or /node_modules/…: a
 * Vite allow list that leaves the project's node_modules out): such a run is not the game that gets committed.
 */
export function snapshotRefusals(report: GateReport) {
  return failedRequests(report).filter((f) => f.status === 403 && /(?:^|\/)(?:@fs|node_modules)\//.test(f.path)).map((f) => f.path.replace(/^@fs\//, ''));
}

/**
 * A path as one word of a suggested command: bare when it holds only plain characters, else in single quotes (nothing
 * expands inside them in bash or PowerShell); a path with a single quote in double quotes, its $ ` " \ escaped (bash).
 */
const shellWord = (p: string) => (/^[\w./@+,:=-]+$/.test(p) ? p : !p.includes("'") ? `'${p}'` : `"${p.replace(/[$`"\\]/g, '\\$&')}"`);

/**
 * After a snapshot run that is not green: the files the page asked for that the staged tree lacks but the checkout has
 * untracked (a 404), as the exact `git add`; else, when the page failed to load a module (a 404 or a 500: Vite answers
 * 500 for a module whose import it cannot resolve) or the game never came up, and untracked files are about, that the
 * staged tree has none of them. Lines to print after the run (in place of acting on "the playtest kit is absent").
 */
export function missingFileLines(report: GateReport, staged: { untracked?: string[] }) {
  if (report?.ok) return [];
  const untracked = new Set(staged.untracked ?? []);
  if (!untracked.size) return [];
  const failed = failedRequests(report);
  const asked = failed.filter((f) => f.status === 404 && untracked.has(f.path)).map((f) => f.path);
  if (asked.length) {
    const words = asked.slice(0, 6).map(shellWord).join(' ');
    return [`the staged tree lacks ${list(asked)}, which the game asked for (HTTP 404) and the checkout has untracked: git add ${words}, then run the same command again`];
  }
  const broke = failed.some((f) => f.status === 404 || f.status === 500) || (report?.results ?? []).some((r) => r.status === 'skipped' && r.skipCategory === 'game');
  if (!broke) return [];
  return [`the staged tree has none of the ${plural(untracked.size, 'untracked file')} (${list([...untracked])}): if the staged code imports one (a missing import stops the game before its kit loads, which reads as "the playtest kit is absent"), git add it and run the same command again`];
}

/**
 * Run the scenario suite on the staged snapshot. `suite` is scenarios.mts runScenarioSuite (passed in, so this module
 * loads no browser code itself); `opts` its options for the real project (cwd = the project). `plan`: planStaged's
 * answer when the caller already took the tree (the commit's wiki check read it), so the gate runs on that tree. A run a
 * quick check pre-empted (report.preempted, or `opts.preempted` already true when the snapshot could not be served) never
 * falls back to the working tree, and its track gate is recorded as not known (ok null), never red.
 */
export async function runStagedGate({ root, cwd, env = process.env, track = LEAD_TRACK, include = [], suite, opts, now = new Date(), plan = null }: {
    root: string; cwd: string; env?: Record<string, string | undefined>; track?: string; include?: string[];
    suite: (o: any) => Promise<any>; opts: Record<string, any>; now?: Date; plan?: any;
  }): Promise<{ report: any; staged: Awaited<ReturnType<typeof prepareStaged>>; fellBack: boolean; lines: string[]; after: string[] }> {
  const staged = await prepareStaged({ root, env, track, include, now, plan });
  const lines = [stagedLine(staged)];
  const after = [];
  const sub = path.relative(root, cwd);
  const runCwd = sub && !sub.startsWith('..') && !path.isAbsolute(sub) ? path.join(staged.snap.projectDir, sub) : staged.snap.projectDir;
  const ready = await readySnapshot(root, staged.snap.projectDir);
  if (ready.note) lines.push(`  note: ${ready.note}`);
  const out = opts.out ? path.resolve(cwd, opts.out) : makeRunDir({ cwd: root, now, kind: 'scenarios' });
  const started = new Date();
  // the dev server is recorded (and a killed gate's reaped) under the real project, not the snapshot; the wrapper config
  // is the project folder's (a game served from another --dir keeps its own config)
  let report = await suite({ ...opts, cwd: runCwd, out, env: snapshotEnv(env, ready), now: started, recordsRoot: root, devArgs: opts.dir ? [] : ready.args });
  let fellBack = false;
  let unservable = false;
  // a quick check asked this run to stop (opts.preempted, gate-run.mts): a run it pre-empted is recorded as not known,
  // never as a red tree
  let preempted = Boolean(report.preempted);
  const refused = snapshotUnserved(report) ? [] : snapshotRefusals(report);
  const stay = snapshotUnserved(report) ? unservedRefusal(staged, ready, opts) : null;
  // the first line of why (a dev server's own output follows it)
  const why = refused.length
    ? `its dev server refused ${plural(refused.length, 'file')} outside it with HTTP 403 (${list(refused, 2)}), so it ran a different-looking game`
    : String(report.results[0]?.reason ?? 'the dev server did not start there').split(/\r?\n/)[0].slice(0, 200);
  // a refusal comes only for a dev script (unservedRefusal), so ready.dev is there whenever stay is
  if (stay && ready.dev) {
    // the snapshot's report stays (every scenario an environment skip): not green, and not the working tree's
    unservable = true;
    report.ok = false;
    report.snapshotUnserved = { port: ready.port, devScript: ready.dev.script };
    lines.push(`the staged snapshot could not be served (${why}): ${stay}`);
  } else if ((snapshotUnserved(report) || refused.length) && (preempted || opts.preempted?.() === true)) {
    // asked to stop: no run on the working tree in its place (it would build and serve the game to start nothing); what
    // it did not reach stays owed (a snapshot that could not be served ran none of them)
    if (!report.preempted) {
      const names = [...new Set((report.results ?? []).map((r: { name?: unknown }) => r.name).filter((n: unknown): n is string => typeof n === 'string'))];
      report.preempted = { ran: 0, of: names.length, notRun: names };
    }
    preempted = true;
    report.ok = false;
    lines.push(`the staged snapshot could not be served (${why}): a quick check asked this run to stop, so it did not run on the working tree instead`);
  } else if (snapshotUnserved(report) || refused.length) {
    fellBack = true;
    lines.push(`the staged snapshot could not be served (${why}): the gate ran on the working tree instead: it includes unstaged edits and other tracks' work in progress`);
    // the estimate went out before the snapshot run: once is enough
    report = await suite({ ...opts, cwd, env, onEstimate: undefined });
  } else {
    recordsBack(root, staged.snap.projectDir, report, started);
    updateLatestAlias(root, report, { now: started });
    after.push(...missingFileLines(report, staged));
  }
  // a tree with nothing of this track staged is HEAD's: it says nothing about the track's work
  if (staged.staged.length) recordTrackGate(root, { track, tree: staged.tree, head: staged.head, ok: fellBack || unservable || preempted ? null : Boolean(report.ok), staged: staged.staged.length, files: staged.staged.slice(0, 30), excluded: staged.excluded.map((x) => x.path), indexFile: staged.indexFile, indexMtimeMs: staged.indexMtimeMs, indexSig: staged.indexSig, snapshot: !fellBack });
  return { report, staged, fellBack, lines, after };
}

/** The gate's first line: which tree it runs on and what is not in it. */
export function stagedLine(s: { head?: string | null; track: string; tree: string; staged: string[]; unstaged: string[]; untracked?: string[]; excluded: ExcludedPath[]; snap?: { rel: string; reused: boolean; files: number; bytes: number; ms: number } }) {
  const head = s.head ? `HEAD ${s.head.slice(0, 7)} + ` : '';
  const parts = [`track ${s.track}: gate on the staged tree ${s.tree.slice(0, 7)} (${head}${plural(s.staged.length, 'staged file')})`];
  const notIn = [];
  const others = s.excluded.filter((x) => (x.kind ?? 'out') === 'out');
  const notOurs = s.excluded.filter((x) => x.kind === 'lead' || x.kind === 'other');
  if (s.unstaged.length) notIn.push(`${plural(s.unstaged.length, 'unstaged edit')} (${list(s.unstaged)})`);
  if (others.length) notIn.push(`${plural(others.length, 'staged file')} other tracks are editing`);
  if (notOurs.length) notIn.push(`${plural(notOurs.length, 'staged file')} no ${s.track} helper edited`);
  if (s.untracked?.length) notIn.push(`${plural(s.untracked.length, 'untracked file')} (${list(s.untracked)}: git add what the staged files use)`);
  if (notIn.length) parts.push(`not in it: ${notIn.join(' and ')}`);
  const lines = [parts.join('; ')];
  for (const x of s.excluded) lines.push(`  left out: ${excludedText(x)}`);
  if (s.snap) lines.push(`  snapshot ${s.snap.rel}: ${s.snap.reused ? 'reused' : `${plural(s.snap.files, 'file')}, ${mb(s.snap.bytes)} checked out in ${sec(s.snap.ms)}`}`);
  return lines.join('\n');
}

/**
 * The refusal of a track commit when nothing staged is the track's (before the wiki check and the gate run). A dead
 * helper that holds the staged files is named with its exit: waiting for it would wait forever.
 */
export function nothingStagedText(plan: { track: string; excluded: ExcludedPath[] }, { auto = false }: { auto?: boolean } = {}) {
  const tracks = [...new Set(plan.excluded.map((x) => x.track))];
  const includeFlag = (t: string) => `${auto ? '--staged ' : ''}--include-track ${t}`;
  const why = plan.excluded.length ? ` (every staged file is another track's: ${tracks.join(', ')}; ${includeFlag(tracks[0])} takes ${tracks.length === 1 ? 'them' : 'that track\'s'})` : ' (nothing is staged)';
  const dead = new Map<string, { owner: DeadOwner; track: string }>();
  for (const x of plan.excluded) for (const d of x.dead ?? []) if (!dead.has(d.name)) dead.set(d.name, { owner: d, track: x.track });
  const deadText = [...dead.values()].slice(0, 2).map(({ owner, track }) => `${deadOwnersText([owner])}, or ${includeFlag(track)}. `).join('');
  return `NOT committed: nothing staged is the ${plan.track} track's${why}, so the gate was not run. ${deadText}git add the ${plan.track} track's files, then run the same command again.`;
}

/** What was staged when a working-tree gate started (git-tree.mts indexTree). */
export type StartIndex = Awaited<ReturnType<typeof indexTree>>;

/** The index as it is when a working-tree gate with --commit starts (not --all-tracked, not the staged gate). */
export async function startIndex({ bin, root, env = process.env }: { bin: string; root: string; env?: Record<string, string | undefined> }): Promise<StartIndex> {
  return indexTree({ bin, root, env });
}

/**
 * A working-tree gate's commit when files were staged while it ran: the scenarios ran before them, so the commit takes
 * the index as it was when the gate started (through a private index on the HEAD there is now: commitTree), and what
 * was staged later stays staged for the next gate. Null when the index is as it was at the start: the caller commits
 * the index as usual (git commit, the repository's hooks and all). `stagedLater`: the project-relative paths staged
 * (or changed in the index) during the run.
 */
export async function commitStartIndex({ bin, root, env = process.env, start, message }: { bin: string; root: string; env?: Record<string, string | undefined>; start: StartIndex; message: string }) {
  const now = await indexTree({ bin, root, env });
  if (now.tree === start.tree) return null;
  const changed = await treeChanges({ bin, cwd: now.top, env, from: start.tree, to: now.tree });
  const stagedLater = changed.map((c) => (start.prefix && c.path.startsWith(start.prefix) ? c.path.slice(start.prefix.length) : c.path));
  const c = await commitTree({ bin, root, env, tree: start.tree, baseHead: start.head, message });
  return { c, stagedLater };
}

/** The note a commit of the start index adds: what was staged during the run, and that it stays staged. */
export function stagedLaterLine(stagedLater: string[]) {
  return `note: ${list(stagedLater)} ${stagedLater.length === 1 ? 'was' : 'were'} staged during the run, after the scenarios had the code: the commit holds the index as it was when the gate started, and ${stagedLater.length === 1 ? 'it stays' : 'they stay'} staged for the next gate`;
}

/** The commit line of a staged gate. */
export function stagedCommitLine(c: { committed: boolean; error?: string; sha?: string; parent?: string | null; combinedWith?: Array<{ sha: string; subject: string }>; warning?: string | null }, message: unknown) {
  const subject = String(message ?? '').split(/\r?\n/)[0];
  if (!c.committed) return `NOT committed: ${c.error}. The staged files stay staged.`;
  const meanwhile = c.combinedWith?.length
    ? ` on top of ${String(c.parent).slice(0, 7)} (${plural(c.combinedWith.length, 'commit')} landed while the gate ran: ${c.combinedWith.slice(0, 2).map((x) => `${x.sha.slice(0, 7)} "${x.subject.slice(0, 50)}"`).join(', ')}; kept, not undone). The two were gated apart: the next gate on the whole tree checks them together`
    : '';
  return `committed ${c.sha}: ${subject}${meanwhile}${c.warning ? `\nwarning: ${c.warning}` : ''}`;
}
