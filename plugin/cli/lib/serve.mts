// Minimal static file server for playtests (127.0.0.1, correct MIME types, SPA fallback), and the record of the dev
// servers the CLI starts (.pixelriver/locks/dev-server-<port>.json), so one a killed run left behind is stopped by the next.
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { errorCode, field, isFiniteNumber, isInt } from './guards.mts';
import { killTree, windowsSystemRoot } from './proc.mts';
import type { AddressInfo } from 'node:net';

type ProcessDeps = { platform?: string; env?: Record<string, string | undefined>; run?: typeof spawnSync };
type ReadDeps = ProcessDeps & { exists?: (p: string) => boolean };

export const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wasm': 'application/wasm',
  '.ktx2': 'image/ktx2',
  '.opus': 'audio/ogg',
  '.webmanifest': 'application/manifest+json',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

function statFile(p: string) {
  try {
    return statSync(p);
  } catch {
    return null;
  }
}

function send(res: http.ServerResponse, status: number, text: string) {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
  res.end(text);
}

/** Is `p` the folder `base` or inside it (a drive or filesystem root as `base` included)? */
function isInside(base: string, p: string) {
  const rel = path.relative(base, p);
  return rel === '' || (rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel));
}

/**
 * The real path of `p` through links and junctions, with long names: realpathSync.native, because the JavaScript
 * realpathSync keeps a Windows 8.3 short name (ENV~1 for .env) as it was given. Null when it cannot be read.
 */
function realPath(p: string) {
  try {
    return realpathSync.native(p);
  } catch {
    return null;
  }
}

const differsByCaseOnly = (asked: string, onDisk: string) => asked !== onDisk && asked.toLowerCase() === onDisk.toLowerCase();
const caseReason = (onDisk: string) => `the file on disk is ${onDisk.split(path.sep).join('/')}: letter case matters on most web hosts`;

/**
 * Why a request path that got a 404 from a server of `dir` names a file that is there: the file on disk differs from it
 * only by letter case (a case-insensitive disk finds it, the server refuses it). Null for any other path.
 * @param dir the served folder
 * @param pathname the request's path, decoded
 */
export function caseMismatchReason(dir: string, pathname: string): string | null {
  const root = path.resolve(dir);
  let file = path.resolve(root, String(pathname).replace(/^[/\\]+/, ''));
  if (!isInside(root, file)) return null;
  if (statFile(file)?.isDirectory()) file = path.join(file, 'index.html');
  const realRoot = realPath(root);
  const real = realRoot ? realPath(file) : null; // real is set only when realRoot is: realRoot! below
  if (!real || !isInside(realRoot!, real)) return null;
  const onDisk = path.relative(realRoot!, real);
  return differsByCaseOnly(path.relative(root, file), onDisk) ? caseReason(onDisk) : null;
}

/**
 * Serve one request. Only a request for this server's own loopback address is answered (a DNS-rebinding page names
 * another host); no path segment may start with a dot (.env, .git, .pixelriver when the project root is served), as
 * asked and on disk (a Windows short name such as ENV~1 names .env); the file's real path must stay inside the served
 * folder; and a path whose letter case differs from the file on disk is not found, as on a case-sensitive web host.
 * An extension-less path that names no file gets index.html only for a page navigation (Accept: text/html), so a
 * client-side route loads while a missing fetch still fails.
 */
function handle(root: string, realRoot: string | null, port: unknown, extraHosts: string[], req: http.IncomingMessage, res: http.ServerResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
  const host = String(req.headers.host ?? '').toLowerCase();
  if (![`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, ...extraHosts.map((h) => `${h}:${port}`)].includes(host)) return send(res, 421, 'Misdirected request');
  let pathname;
  let search;
  try {
    // leading slashes collapsed first: "//assets/a.js" is a path here, never a host
    const u = new URL(String(req.url ?? '/').replace(/^[/\\]+/, '/'), 'http://localhost');
    pathname = decodeURIComponent(u.pathname);
    search = u.search;
  } catch {
    return send(res, 400, 'Bad request');
  }
  if (pathname.includes('\0')) return send(res, 400, 'Bad request');
  if (pathname.split(/[/\\]+/).some((seg) => seg.startsWith('.'))) return send(res, 404, 'Not found');
  const resolved = path.resolve(root, pathname.replace(/^[/\\]+/, ''));
  if (!isInside(root, resolved)) return send(res, 403, 'Forbidden');

  let file = resolved;
  let st = statFile(file);
  if (st?.isDirectory()) {
    // a folder without its trailing slash: the page's relative URLs would resolve against the parent folder
    if (!/[/\\]$/.test(pathname)) {
      res.writeHead(301, { location: `${pathname.split('/').map(encodeURIComponent).join('/')}/${search}`, 'cache-control': 'no-store' });
      return res.end();
    }
    file = path.join(file, 'index.html');
    st = statFile(file);
  }
  if (!st?.isFile()) {
    if (path.extname(pathname) || !/\btext\/html\b/i.test(String(req.headers.accept ?? ''))) return send(res, 404, 'Not found');
    file = path.join(root, 'index.html'); // SPA fallback for extension-less page routes
    st = statFile(file);
    if (!st?.isFile()) return send(res, 404, 'Not found');
  }
  const real = realRoot ? realPath(file) : null; // real is set only when realRoot is: realRoot! below
  if (!real || !isInside(realRoot!, real)) return send(res, 403, 'Forbidden');
  const onDisk = path.relative(realRoot!, real);
  if (onDisk.split(path.sep).some((seg) => seg.startsWith('.'))) return send(res, 404, 'Not found');
  const asked = path.relative(root, file);
  if (differsByCaseOnly(asked, onDisk)) return send(res, 404, `Not found (${caseReason(onDisk)})`);
  res.writeHead(200, {
    'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
    'content-length': st.size,
    'cache-control': 'no-store',
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

/**
 * @param dir folder to serve
 * @param [opts] `allowHosts`: more host names a request may name
 *   (a test maps one to 127.0.0.1); the loopback names are always allowed
 */
export function startStaticServer(dir: string, { port = 0, host = '127.0.0.1', allowHosts = [] }: { port?: number; host?: string; allowHosts?: string[] } = {}): Promise<{ url: string; port: number; close(): Promise<void> }> {
  const root = path.resolve(dir);
  // null for a folder that does not exist yet: it serves nothing (every file check fails)
  const realRoot = realPath(root);
  const server = http.createServer((req, res) => handle(root, realRoot, field(server.address(), 'port'), allowHosts.map((h) => String(h).toLowerCase()), req, res));
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const actual = (server.address() as AddressInfo).port; // listening on a TCP port: address() is its AddressInfo
      resolve({
        url: `http://${host}:${actual}/`,
        port: actual,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
}

// --- dev servers the CLI starts ---------------------------------------------------------------------------
// A run that is killed outright (the host's Bash tool timing out, `timeout`, Task Manager) runs no exit or signal
// handler on Windows, and its dev server tree keeps the port (a killed `pixelriver playtest script`
// leaves `npm run dev` listening). Each started server is recorded with its own and its run's identity (pid + start
// time, never a bare pid: Windows reuses pids), and on Windows with its process tree once its port is open; the next
// run stops a server whose run is gone.

/** Where the dev-server records live (git-ignored scratch). */
export const LOCKS_DIR = path.join('.pixelriver', 'locks');
const RECORD_RE = /^dev-server-(\d{1,5})\.json$/;
/** How far a process's start time may be from the time recorded at its spawn and still be the same process. */
export const SAME_PROCESS_SLACK_MS = 5000;

const isLinkPath = (p: string) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

/** This process: its pid and when it started (ms). */
export function selfIdentity() {
  return { pid: process.pid, startedAt: Math.round(Date.now() - process.uptime() * 1000) };
}

function powershell(script: string, { env = process.env, run = spawnSync }: ProcessDeps = {}) {
  const exe = path.win32.join(windowsSystemRoot(env), 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'); // never the bare name
  const r = run(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', shell: false, windowsHide: true, timeout: 20_000 });
  return r && r.status === 0 ? String(r.stdout ?? '') : null;
}

/**
 * When a process started (ms since the epoch), 'gone' when there is no such process, or 'unknown' when its start
 * time cannot be read although it may run (powershell.exe failing; a `ps` without lstart, such as BusyBox's, where
 * Linux's /proc still tells a gone pid from a running one). Windows: its CIM CreationDate (powershell.exe by absolute
 * path); elsewhere `ps -o lstart=` (second precision), which exits non-zero with nothing on stderr for a missing pid.
 */
function readProcessStart(pid: number, { platform = process.platform, env = process.env, run = spawnSync, exists = existsSync }: { platform?: string; env?: Record<string, string | undefined>; run?: typeof spawnSync; exists?: (p: string) => boolean } = {}): number | 'gone' | 'unknown' {
  if (!Number.isInteger(pid) || pid <= 0) return 'gone';
  if (platform === 'win32') {
    const out = powershell(`$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction SilentlyContinue; if ($p -and $p.CreationDate) { $p.CreationDate.ToUniversalTime().ToString('o') }`, { env, run });
    if (out === null) return 'unknown';
    if (!out.trim()) return 'gone';
    const t = Date.parse(out.trim());
    return Number.isFinite(t) ? t : 'unknown';
  }
  const ps = exists('/bin/ps') ? '/bin/ps' : 'ps';
  const r = run(ps, ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', shell: false, env: { ...env, LC_ALL: 'C' }, timeout: 10_000 });
  const out = String(r?.stdout ?? '').trim();
  if (r && !r.error && r.status === 0 && out) {
    const t = Date.parse(out);
    if (Number.isFinite(t)) return t;
  } else if (r && !r.error && Number.isInteger(r.status) && !String(r.stderr ?? '').trim()) {
    return 'gone';
  }
  if (platform === 'linux' && exists('/proc/self')) return exists(`/proc/${pid}`) ? 'unknown' : 'gone';
  return 'unknown';
}

/**
 * When a process started (ms since the epoch), or null when it is gone or cannot be read (see readProcessStart).
 */
export function processStartMs(pid: number, deps: { platform?: string; env?: Record<string, string | undefined>; run?: typeof spawnSync; exists?: (p: string) => boolean }) {
  const t = readProcessStart(pid, deps);
  return typeof t === 'number' ? t : null;
}

/**
 * Is `pid` still the process that started at `startedAt` (ms)? 'same'; 'gone' (no such process, or a later one that
 * reused the pid); 'unknown' when its start time cannot be read (see readProcessStart): never killed, never taken for gone.
 */
export function processState(pid: number, startedAt: unknown, deps?: ReadDeps): 'same' | 'gone' | 'unknown' {
  const t = readProcessStart(pid, deps);
  if (t === 'gone' || t === 'unknown') return t;
  return isFiniteNumber(startedAt) && Math.abs(t - startedAt) <= SAME_PROCESS_SLACK_MS ? 'same' : 'gone';
}

/** Is `pid` still the process that started at `startedAt` (ms)? A reused pid has a later start time. */
export function isSameProcess(pid: number, startedAt: unknown, deps?: ReadDeps) {
  return processState(pid, startedAt, deps) === 'same';
}

/**
 * Stop processes, each only while its pid is still the process that started at its `startedAt`. On Windows one
 * PowerShell script opens each process (Get-Process), reads its start time through that handle and kills that same
 * process (no tree kill: taskkill /T would also take any process naming the pid as its parent, with no start-time
 * check), last in the list first, so a tree from processTree (root first) goes children before parents. Elsewhere each
 * start time is checked and its process group (the dev server is spawned detached) is killed. Returns the pids it
 * stopped. `seen`: a `startedAt` is a moment the process was seen running at, not its start: it started no later, and one
 * that has its pid since started after.
 */
export function killAllIfSame(list: Array<{ pid: number; startedAt: number }>, { platform = process.platform, env = process.env, run = spawnSync, exact = false, seen = false }: ProcessDeps & { exact?: boolean; seen?: boolean } = {}) {
  const want = (list ?? []).filter((p) => Number.isInteger(p?.pid) && p.pid > 0 && p.pid !== process.pid && Number.isFinite(p.startedAt)).map((p) => ({ pid: p.pid, t: Math.round(p.startedAt) }));
  if (!want.length) return [];
  if (platform === 'win32') {
    const script = [
      `$want = ConvertFrom-Json '${JSON.stringify([...want].reverse())}'`,
      'foreach ($w in $want) {',
      '  $p = Get-Process -Id ([int]$w.pid) -ErrorAction SilentlyContinue',
      '  if (-not $p) { continue }',
      // a process that exited meanwhile (a parent whose child was just killed) has no readable start time: skipped
      '  try { $null = $p.Handle; $t = [DateTimeOffset]::new($p.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds() } catch { continue }',
      `  if (${seen ? '$t -le [int64]$w.t' : `[Math]::Abs($t - [int64]$w.t) -le ${exact ? 0 : SAME_PROCESS_SLACK_MS}`}) { try { $p.Kill(); if ($p.WaitForExit(5000)) { Write-Output ([int]$w.pid) } } catch { } }`,
      '}',
      // a pid that is gone leaves $? false, which would end powershell.exe with exit code 1 and lose the list
      'exit 0',
    ].join('\n');
    const out = powershell(script, { env, run }) ?? '';
    return out.split(/\r?\n/).map((l) => Number(l.trim())).filter((n) => want.some((w) => w.pid === n));
  }
  const stopped = [];
  for (const w of want) {
    const started = seen ? processStartMs(w.pid, { platform, env, run }) : null;
    if (seen ? started === null || started > w.t : !isSameProcess(w.pid, w.t, { platform, env, run })) continue;
    killTree(w.pid, { platform, env });
    stopped.push(w.pid);
  }
  return stopped;
}

/**
 * What is left of a process tree, each process with its start time. Windows (one CIM query): each known identity (the
 * root, pid + `startedAt`, and the processes recorded with it in `known`, see recordDevServerTree) whose pid still
 * belongs to the process that started at that time, plus their descendants. A child counts only when its parent is one
 * of these and it started after it, so a reused pid never adopts strangers, and no process is taken for an orphan by
 * its parent pid alone. Elsewhere only the root: killing its process group reaches the rest.
 */
export function processTree(pid: number, startedAt: number, { known = [], platform = process.platform, env = process.env, run = spawnSync }: { known?: Array<{ pid: number; startedAt: number }>; platform?: string; env?: Record<string, string | undefined>; run?: typeof spawnSync } = {}): Array<{ pid: number; startedAt: number }> {
  if (platform !== 'win32') return isSameProcess(pid, startedAt, { platform, env, run }) ? [{ pid, startedAt }] : [];
  return treeIn(windowsProcesses({ env, run }) ?? [], pid, startedAt, known);
}

/** Every Windows process as `{ pid, ppid, startedAt }` (one CIM query), or null when the query failed. */
function windowsProcesses({ env, run }: Pick<ProcessDeps, 'env' | 'run'>): Array<{ pid: number; ppid: number; startedAt: number }> | null {
  // a double-quoted format string: PowerShell expands `t (a tab) only there
  const out = powershell('Get-CimInstance Win32_Process -ErrorAction Stop | ForEach-Object { $c = \'\'; if ($_.CreationDate) { $c = $_.CreationDate.ToUniversalTime().ToString(\'o\') }; "{0}`t{1}`t{2}" -f $_.ProcessId, $_.ParentProcessId, $c }', { env, run });
  if (out === null) return null;
  const rows = out.split(/\r?\n/).map((l) => l.split('\t')).map(([p, pp, c]) => ({ pid: Number(p), ppid: Number(pp), startedAt: Date.parse(c ?? '') })).filter((r) => r.pid > 0 && Number.isFinite(r.startedAt));
  return rows.length ? rows : null;
}

/** The known identities still in `rows` and their descendants (see processTree). */
function treeIn(rows: Array<{ pid: number; ppid: number; startedAt: number }>, pid: number, startedAt: unknown, known: unknown) {
  const tree: Array<{ pid: number; startedAt: number }> = [];
  for (const id of [{ pid, startedAt }, ...identities(known)]) {
    const r = rows.find((x) => x.pid === id.pid && isFiniteNumber(id.startedAt) && Math.abs(x.startedAt - id.startedAt) <= SAME_PROCESS_SLACK_MS);
    if (r && !tree.some((t) => t.pid === r.pid)) tree.push({ pid: r.pid, startedAt: r.startedAt });
  }
  for (let i = 0; i < tree.length && tree.length < 64; i++) {
    for (const r of rows) if (r.ppid === tree[i].pid && r.startedAt >= tree[i].startedAt && !tree.some((t) => t.pid === r.pid)) tree.push({ pid: r.pid, startedAt: r.startedAt });
  }
  return tree;
}

/**
 * Has a recorded dev server stopped for good? Its root is gone and, on Windows (where the root cmd.exe ends with the run
 * that started it while npm and the server live on), so is every process recorded with it and their descendants. False
 * while anything of it runs or its state cannot be read.
 */
export function devServerGone(record: { pid?: number; spawnedAt?: number; tree?: Array<{ pid: number; startedAt: number }> }, { platform = process.platform, env = process.env, run = spawnSync }: { platform?: string; env?: Record<string, string | undefined>; run?: typeof spawnSync } = {}) {
  if (!isInt(record?.pid)) return false;
  if (platform !== 'win32') return processState(record.pid, record.spawnedAt, { platform, env, run }) === 'gone';
  const rows = windowsProcesses({ env, run });
  return rows !== null && treeIn(rows, record.pid, record.spawnedAt, record.tree).length === 0;
}

/**
 * Does the process listening on `port` belong to the dev server whose root is `root`? Windows: it is one of what is left
 * of the root's tree; elsewhere its process group is the root's (the server is spawned detached, as a group leader).
 * False when the listener cannot be read.
 */
export function portHeldByTree(port: number, root: { pid: number | undefined; startedAt: number; known?: Array<{ pid: number; startedAt: number }> }, { platform = process.platform, env = process.env, run = spawnSync, exists = existsSync }: { platform?: string; env?: Record<string, string | undefined>; run?: typeof spawnSync; exists?: (p: string) => boolean } = {}) {
  const holder = portHolder(port, { platform, env, run });
  if (!holder || !isInt(root?.pid)) return false;
  if (platform === 'win32') return processTree(root.pid, root.startedAt, { known: root.known, platform, env, run }).some((p) => p.pid === holder.pid);
  if (holder.pid === root.pid) return true;
  const r = run(exists('/bin/ps') ? '/bin/ps' : 'ps', ['-o', 'pgid=', '-p', String(holder.pid)], { encoding: 'utf8', shell: false, env: { ...env, LC_ALL: 'C' }, timeout: 10_000 });
  return r?.status === 0 && Number(String(r.stdout ?? '').trim()) === root.pid;
}

/** The valid `{ pid, startedAt }` entries of a list (a record's `tree`), at most 64. */
const identities = (list: unknown): Array<{ pid: number; startedAt: number }> => (Array.isArray(list) ? list : []).filter((p) => Number.isInteger(p?.pid) && p.pid > 0 && Number.isFinite(p?.startedAt)).slice(0, 64).map((p) => ({ pid: p.pid, startedAt: p.startedAt }));

/**
 * Add a started dev server's process tree to its record once its port is open (Windows: one CIM query). A run killed
 * outright takes its root cmd.exe with it while npm and the server keep the port; the next run stops only these
 * recorded identities and their descendants, never a process guessed from a parent pid. Elsewhere nothing is added: the
 * server's process group is stopped through its root. Returns the record file, or null when nothing was added.
 */
export function recordDevServerTree(projectRoot: string, server: { pid: number; port: number; cmd: string; spawnedAt: number }, { platform = process.platform, env = process.env, run = spawnSync }: { platform?: string; env?: Record<string, string | undefined>; run?: typeof spawnSync } = {}) {
  if (platform !== 'win32') return null;
  const tree = processTree(server.pid, server.spawnedAt, { platform, env, run });
  return tree.length ? recordDevServer(projectRoot, { ...server, tree }) : null;
}

const recordFile = (projectRoot: string, port: number) => path.join(projectRoot, LOCKS_DIR, `dev-server-${port}.json`);

/** The log a recorded dev server writes its output to: beside its record (dev-server-<port>.log). */
export const devServerLog = (recordPath: string) => recordPath.replace(/\.json$/, '.log');

/** The locks folder of a project, created with .pixelriver/.gitignore; null when either folder is a link or unwritable. */
function locksDir(projectRoot: string | null | undefined) {
  if (!projectRoot || isLinkPath(path.join(projectRoot, '.pixelriver')) || isLinkPath(path.join(projectRoot, LOCKS_DIR))) return null;
  mkdirSync(path.join(projectRoot, LOCKS_DIR), { recursive: true });
  const scratch = path.join(projectRoot, '.pixelriver', '.gitignore');
  if (!existsSync(scratch)) writeFileSync(scratch, '*\n');
  return path.join(projectRoot, LOCKS_DIR);
}

/**
 * Record a dev server this run started (best effort: null when .pixelriver/ cannot be written or is a link). `tree` is its
 * process tree once its port is open (recordDevServerTree).
 * @returns the record file
 */
export function recordDevServer(projectRoot: string, { pid, port, cmd, spawnedAt, tree }: { pid: number; port: number; cmd: string; spawnedAt: number; tree?: Array<{ pid: number; startedAt: number }> }): string | null {
  try {
    if (!Number.isInteger(pid) || !locksDir(projectRoot)) return null;
    const file = recordFile(projectRoot, port);
    const ids = identities(tree);
    writeFileSync(file, `${JSON.stringify({ port, pid, spawnedAt, cmd: String(cmd).slice(0, 300), owner: selfIdentity(), at: new Date(spawnedAt).toISOString(), ...(ids.length ? { tree: ids } : {}) }, null, 2)}\n`);
    return file;
  } catch {
    return null;
  }
}

/**
 * Claim the dev-server record of `port` before starting a server there: the record file is created only when none
 * exists (reapDevServers has removed those of runs that are gone; a record that stays unreadable for UNREADABLE_STALE_MS,
 * left by a run killed mid-write, is removed here), so two runs never both start one. The claim names
 * this run as its owner and has no pid until recordDevServer fills it in. `{ file }` on success; `{ file: null, taken }`
 * when another run's record holds the port (`taken`: its file and what could be read of it); `{ file: null }` when
 * .pixelriver/ cannot be written or is a link (the server then runs unrecorded).
 */
export function claimDevServer(projectRoot: string, { port, cmd }: { port: number; cmd: string }, { now = Date.now } = {}): { file: string | null; taken?: Record<string, any> & { file: string | undefined; pid?: number } } {
  let file;
  for (let attempt = 0; ; attempt++) {
    try {
      if (!locksDir(projectRoot)) return { file: null };
      file = recordFile(projectRoot, port);
      writeFileSync(file, `${JSON.stringify({ port, starting: true, cmd: String(cmd).slice(0, 300), owner: selfIdentity(), at: new Date(now()).toISOString() }, null, 2)}\n`, { flag: 'wx' });
      return { file };
    } catch (err) {
      if (!file || errorCode(err) !== 'EEXIST') return { file: null };
      const r = readRecord(file);
      if (r) return { file: null, taken: { ...r, file } };
      // being written by its run (looked at again by the caller), or what a run killed mid-write left: removed once old
      if (attempt > 0 || !unreadableSince(file, now() - UNREADABLE_STALE_MS)) return { file: null, taken: { file } };
      rmSync(file, { force: true });
    }
  }
}

/** How long a record that does not parse may be "being written" before it counts as left by a run killed mid-write. */
export const UNREADABLE_STALE_MS = 5000;

/** A record file's JSON object, or null when it is missing, empty or damaged. */
function readRecord(file: string) {
  try {
    const r = JSON.parse(readFileSync(file, 'utf8'));
    return r && typeof r === 'object' ? r : null;
  } catch {
    return null;
  }
}

/** Is `file` still there, still unreadable, and last written before `before` (ms)? */
function unreadableSince(file: string, before: number) {
  try {
    return statSync(file).mtimeMs < before && !readRecord(file);
  } catch {
    return false;
  }
}

const USER_RE = /^dev-user-(\d{1,5})-(\d+)\.json$/;

/**
 * Record that this run uses a dev server another pixelriver run started on `port` (best effort: null when .pixelriver/
 * cannot be written or is a link). While the file is there and this run lives, the starting run leaves the server up.
 * Remove it with forgetDevServer when the run is done with the server.
 */
export function recordDevServerUser(projectRoot: string, port: number): string | null {
  try {
    if (!Number.isInteger(port) || !locksDir(projectRoot)) return null;
    const me = selfIdentity();
    const file = path.join(projectRoot, LOCKS_DIR, `dev-user-${port}-${me.pid}.json`);
    writeFileSync(file, `${JSON.stringify({ port, ...me })}\n`);
    return file;
  } catch {
    return null;
  }
}

/**
 * The other runs still using the dev server on `port` (recordDevServerUser), each `{ pid, startedAt }`; files of runs that
 * are gone are removed.
 */
export function liveDevServerUsers(projectRoot: string | null | undefined, port: number, deps?: ReadDeps) {
  const dir = path.join(projectRoot ?? '', LOCKS_DIR);
  if (!projectRoot || isLinkPath(path.join(projectRoot, '.pixelriver')) || isLinkPath(dir)) return [];
  let names;
  try {
    names = readdirSync(dir).filter((n) => USER_RE.test(n) && Number(USER_RE.exec(n)![1]) === port);
  } catch {
    return [];
  }
  const live = [];
  for (const n of names) {
    const file = path.join(dir, n);
    try {
      const r = JSON.parse(readFileSync(file, 'utf8'));
      if (r?.pid === process.pid) continue;
      // a run whose identity cannot be read counts as live: the server is left up rather than stopped under it
      if (Number.isInteger(r?.pid) && processState(r.pid, r.startedAt, deps) !== 'gone') live.push({ pid: r.pid, startedAt: r.startedAt });
      else rmSync(file, { force: true });
    } catch {
      // unreadable: left alone
    }
  }
  return live;
}

/** Make `owner` the run a dev-server record belongs to (the run that had it is ending while `owner` still uses it). */
export function handOverDevServer(recordPath: string, owner: ReturnType<typeof selfIdentity>) {
  try {
    const { closing: _, ...r } = JSON.parse(readFileSync(recordPath, 'utf8'));
    writeFileSync(recordPath, `${JSON.stringify({ ...r, owner: { pid: owner.pid, startedAt: owner.startedAt } }, null, 2)}\n`);
    return true;
  } catch {
    return false;
  }
}

/**
 * Say in its record that this run is about to stop the dev server `pid`. Written before the last look for its users
 * (liveDevServerUsers), as a run that comes records itself as one before it reads this: whichever came first, the server
 * is handed over, or the other run waits for its port and starts its own (devServerState).
 */
export function closeDevServerRecord(recordPath: string | null, pid: number | undefined) {
  if (!recordPath) return;
  const r = readRecord(recordPath);
  if (!r || r.pid !== pid) return;
  try {
    writeFileSync(recordPath, `${JSON.stringify({ ...r, closing: true }, null, 2)}\n`);
  } catch {
    // a run that takes the server now finds it gone, and starts its own
  }
}

/** What the record of the dev server on `port` says: its run is stopping it ('closing'), it is there ('up'), or null for no record. */
export function devServerState(projectRoot: string, port: number): 'closing' | 'up' | null {
  const r = readRecord(recordFile(projectRoot, port));
  return r && (r.closing === true ? 'closing' : 'up');
}

/**
 * Remove a record written by recordDevServer, claimDevServer or recordDevServerUser, and a server record's log (best
 * effort). With `mine`, a server record is removed only while it is still this run's: it names `mine.pid` as its
 * server, or it is this run's claim (no pid yet); a record another run has since written for the port is left alone.
 */
export function forgetDevServer(file: string | null | undefined, mine?: { pid?: number | null }) {
  if (!file) return;
  try {
    if (mine) {
      let r = null;
      try {
        r = JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        // gone already, or unreadable: removed below only when it is gone
      }
      if (!r) {
        if (existsSync(file)) return;
      } else if (Number.isInteger(r.pid) ? r.pid !== mine.pid : r.owner?.pid !== process.pid) {
        return;
      }
    }
    rmSync(file, { force: true });
    if (RECORD_RE.test(path.basename(file))) rmSync(devServerLog(file), { force: true });
  } catch {
    // a leftover record is reaped by the next run
  }
}

/** Claims (claimDevServer) whose pid is not filled in yet: `[{ file, port, owner }]`. */
function devServerClaims(projectRoot: string | null | undefined) {
  const dir = path.join(projectRoot ?? '', LOCKS_DIR);
  if (!projectRoot || isLinkPath(path.join(projectRoot, '.pixelriver')) || isLinkPath(dir)) return [];
  const out = [];
  try {
    for (const n of readdirSync(dir).filter((x) => RECORD_RE.test(x))) {
      try {
        const r = JSON.parse(readFileSync(path.join(dir, n), 'utf8'));
        if (r?.starting === true && !Number.isInteger(r.pid)) out.push({ file: path.join(dir, n), port: Number(RECORD_RE.exec(n)![1]), owner: r.owner ?? null });
      } catch {
        // being written, or unreadable
      }
    }
  } catch {
    // no locks folder
  }
  return out;
}

/** The dev-server records of a project: `[{ file, port, pid, spawnedAt, cmd, owner, tree }]` (unreadable ones and claims still starting left out). */
export function devServerRecords(projectRoot: string | null | undefined) {
  const dir = path.join(projectRoot ?? '', LOCKS_DIR);
  if (!projectRoot || isLinkPath(path.join(projectRoot, '.pixelriver')) || isLinkPath(dir)) return [];
  let names;
  try {
    names = readdirSync(dir).filter((n) => RECORD_RE.test(n));
  } catch {
    return [];
  }
  const out = [];
  for (const n of names) {
    const file = path.join(dir, n);
    try {
      const r = JSON.parse(readFileSync(file, 'utf8'));
      if (Number.isInteger(r?.pid) && Number.isFinite(r?.spawnedAt)) out.push({ file, port: Number(RECORD_RE.exec(n)![1]), pid: r.pid, spawnedAt: r.spawnedAt, cmd: String(r.cmd ?? ''), owner: r.owner ?? null, tree: identities(r.tree) });
      else if (r?.starting !== true) rmSync(file, { force: true });
    } catch {
      // unreadable: left for a person to look at
    }
  }
  return out;
}

/**
 * Stop the dev servers whose run is gone (its CLI process ended without stopping them) and remove their records; a
 * record whose server already stopped is removed. A server whose run is still alive (a parallel run) is left alone.
 * @returns what was cleaned up
 */
export function reapDevServers(projectRoot: string, deps: { platform?: string; env?: Record<string, string | undefined>; run?: typeof spawnSync } = {}): Array<{ port: number; pid: number; cmd: string; stopped: boolean }> {
  const done: Array<{ port: number; pid: number; cmd: string; stopped: boolean }> = [];
  const me = selfIdentity();
  const mine = (owner: Partial<ReturnType<typeof selfIdentity>> | null | undefined) => owner?.pid === me.pid && Math.abs((owner.startedAt ?? 0) - me.startedAt) <= SAME_PROCESS_SLACK_MS;
  // a run still going, or one whose identity cannot be read (its record is kept rather than taken for gone)
  const going = (owner: Partial<ReturnType<typeof selfIdentity>> | null | undefined) => isInt(owner?.pid) && processState(owner.pid, owner.startedAt, deps) !== 'gone';
  // a claim whose run ended before it started its server: nothing to stop
  for (const c of devServerClaims(projectRoot)) if (!mine(c.owner) && !going(c.owner)) forgetDevServer(c.file);
  for (const r of devServerRecords(projectRoot)) {
    if (mine(r.owner)) continue; // this run's own server
    if (going(r.owner)) continue;
    closeDevServerRecord(r.file, r.pid);
    // what is left of its tree: on Windows the root cmd.exe exits with its run while npm and the server keep the port,
    // so the identities recorded when its port opened are what is found and stopped
    const stopped = killAllIfSame(processTree(r.pid, r.spawnedAt, { ...deps, known: r.tree }), deps).length > 0;
    forgetDevServer(r.file);
    done.push({ port: r.port, pid: r.pid, cmd: r.cmd, stopped });
  }
  return done;
}

/** "stopped the dev server a killed run left on port 5487 (npm run dev)" lines for a reap's result. */
export function reapNotes(list: ReturnType<typeof reapDevServers> | null | undefined) {
  return (list ?? []).filter((r) => r.stopped).map((r) => `Stopped the dev server a killed earlier run left on port ${r.port} (pid ${r.pid}: ${r.cmd}).`);
}

/**
 * Which process listens on a local port: `{ pid, name, command }`, or null when none or it cannot be read (Windows:
 * Get-NetTCPConnection and CIM; elsewhere lsof).
 */
export function portHolder(port: number, { platform = process.platform, env = process.env, run = spawnSync }: ProcessDeps = {}) {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  if (platform === 'win32') {
    const out = powershell(
      [
        `$c = Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1`,
        'if ($c) { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)" -ErrorAction SilentlyContinue; "{0}`t{1}`t{2}" -f $c.OwningProcess, $p.Name, $p.CommandLine }',
      ].join('\n'),
      { env, run },
    );
    const [pid, name, command] = String(out ?? '').trim().split('\t');
    return Number(pid) > 0 ? { pid: Number(pid), name: name || null, command: command ? command.trim().slice(0, 200) : null } : null;
  }
  const r = run('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'], { encoding: 'utf8', shell: false, env, timeout: 10_000 });
  if (r?.status !== 0) return null;
  const pid = Number(/^p(\d+)/m.exec(r.stdout ?? '')?.[1]);
  const name = /^c(.+)$/m.exec(r.stdout ?? '')?.[1] ?? null;
  return pid > 0 ? { pid, name, command: null } : null;
}
