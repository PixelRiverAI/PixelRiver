// What a resumed session needs to know before trusting anything it remembers, in three parts:
// the saved state (the stage, the last green gate, the remembered dev port), the current source (files changed since
// that gate, the commit checked out against the last gate commit) and the historical evidence (records older than
// those changes: re-run before citing them), and a HEAD that holds commits gated apart (a staged gate's commit that
// landed on top of another track's: no scenario ran the two together). Files only: no git process, no network (the
// session-start hook may not spawn or probe). `pixelriver status` adds the live dev-server probe (devServerStatus): a
// port remembered from an earlier session may serve nothing now, or another game.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { buildInputFiles } from './build-cache.mts';
import { devServerRecords } from './serve.mts';
import { gameLaunch, portOpen } from './wiki-records.mts';
import { count } from './output.mts';
import { fileHash, loadedChanged, readRuns, scanFile } from './scenario-runs.mts';
import type { SourceShape } from './fn-scan.mts';

const LAST_GREEN = path.join('.pixelriver', 'scenarios', 'last-green.json');
const CHECKS_LOG = path.join('.pixelriver', 'gate', 'checks.jsonl');
const SCENARIOS = path.join('pixelriver', 'scenarios');

/** A parsed JSON object, or null (not an object: unreadable, an array, a value). */
const asObj = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const readJson = (file: string): Record<string, unknown> | null => {
  try {
    return asObj(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
};
const mtime = (file: string): number | null => {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return null;
  }
};
/** "2026-10-26 09:12 UTC" for a time (the zone is named: the rest of pixelriver status prints local time). */
const minute = (ms: number) => `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/**
 * The commit checked out, read from the files of the repository holding `root` (a worktree's .git file and
 * packed-refs too), looked for in `root` and up to `levels` folders above it (a game in a repository's subfolder):
 * `{ sha, branch }`, or null outside a repository.
 */
export function readHead(root: string, { levels = 3 }: { levels?: number } = {}): { sha: string | null; branch: string | null } | null {
  let dir = path.resolve(root);
  for (let i = 0; i <= levels; i++) {
    const dotGit = path.join(dir, '.git');
    if (existsSync(dotGit)) {
      let gitDir = dotGit;
      try {
        if (statSync(dotGit).isFile()) {
          const m = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'));
          if (!m) return null;
          gitDir = path.resolve(dir, m[1].trim());
        }
        const head = readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
        if (/^[0-9a-f]{40}$/i.test(head)) return { sha: head.slice(0, 7), branch: null };
        const ref = /^ref:\s*(\S+)$/.exec(head)?.[1];
        if (!ref) return null;
        const common = existsSync(path.join(gitDir, 'commondir')) ? path.resolve(gitDir, readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim()) : gitDir;
        for (const base of [gitDir, common]) {
          const f = path.join(base, ...ref.split('/'));
          if (existsSync(f)) return { sha: readFileSync(f, 'utf8').trim().slice(0, 7), branch: ref.replace(/^refs\/heads\//, '') };
        }
        const packed = existsSync(path.join(common, 'packed-refs')) ? readFileSync(path.join(common, 'packed-refs'), 'utf8') : '';
        const line = packed.split(/\r?\n/).find((l) => l.endsWith(` ${ref}`));
        return line ? { sha: line.slice(0, 7), branch: ref.replace(/^refs\/heads\//, '') } : { sha: null, branch: ref.replace(/^refs\/heads\//, '') };
      } catch {
        return null;
      }
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

/**
 * The newest gate commit .pixelriver/gate/checks.jsonl records: `{ sha, at }`, with `combinedWith` (the commits it
 * was combined with, short shas) when a staged gate's commit landed on top of commits made while it ran; or null.
 */
function lastGateCommit(root: string): { sha: string; at: string; combinedWith?: string[] } | null {
  let text = '';
  try {
    text = readFileSync(path.join(root, CHECKS_LOG), 'utf8');
  } catch {
    return null;
  }
  const lines = text.split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const e = asObj(JSON.parse(lines[i]));
      if (e?.outcome !== 'committed' || typeof e.sha !== 'string' || !e.sha) continue;
      const combined = Array.isArray(e.combinedWith) ? e.combinedWith.filter((x): x is string => typeof x === 'string' && x !== '').map((x) => x.slice(0, 7)) : [];
      return { sha: e.sha.slice(0, 7), at: typeof e.at === 'string' ? e.at : '', ...(combined.length ? { combinedWith: combined } : {}) };
    } catch {
      // a torn line
    }
  }
  return null;
}

/**
 * Whether a green run covered the tree there is now since `sinceMs` (a gate commit that combined commits gated apart):
 * a full green run after it (last-green.json), or every scenario's runs record green and either run after it or
 * exercising files and a scenario file that still have the hashes it recorded, with no change that may reach it in a
 * module it only loaded (the --changed test: content, not time). A scenario with no green record, or one whose files it
 * cannot check, does not cover it.
 */
export function greenSince(root: string, sinceMs: number): boolean {
  const last = readJson(path.join(root, LAST_GREEN));
  if (last?.ok === true && typeof last.at === 'string' && Date.parse(last.at) > sinceMs) return true;
  let files: string[];
  try {
    files = readdirSync(path.join(root, SCENARIOS)).filter((f) => f.toLowerCase().endsWith('.json'));
  } catch {
    return false;
  }
  if (!files.length) return false;
  const records: unknown[] = Object.values(readRuns(root).scenarios);
  // most scenarios exercise most of the same files: each is hashed once per check, not once per scenario
  const hashes = new Map<string, string | null>();
  const hashOf = (rel: string) => {
    if (!hashes.has(rel)) hashes.set(rel, fileHash(path.join(root, rel)));
    return hashes.get(rel) ?? null;
  };
  const scans = new Map<string, SourceShape | null>();
  const scanOf = (rel: string) => {
    if (!scans.has(rel)) scans.set(rel, scanFile(root, rel));
    return scans.get(rel) ?? null;
  };
  return files.every((f) => {
    const rel = `${SCENARIOS.split(path.sep).join('/')}/${f}`;
    const rec = records.map(asObj).find((r) => r?.file === rel);
    if (!rec || rec.ok !== true || typeof rec.passedAt !== 'string') return false;
    if (Date.parse(rec.passedAt) > sinceMs) return true;
    const touched = rec.touched;
    const recorded = asObj(rec.hashes) ?? {};
    if (!Array.isArray(touched) || !touched.length || rec.fileHash !== hashOf(rel)) return false;
    // the modules it only loaded, by the rule --changed uses: a change that may reach the run (loadedChanged)
    return touched.every((t) => typeof t === 'string' && hashOf(t) === (recorded[t] ?? null)) && !loadedChanged(rec, hashOf, scanOf).length;
  });
}

/** The newest run folder of .pixelriver/<kind>/ with a report.json: its time, or null. */
export function newestRun(root: string, kind: string, file: string = 'report.json'): number | null {
  let best: number | null = null;
  try {
    for (const e of readdirSync(path.join(root, '.pixelriver', kind), { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const t = mtime(path.join(root, '.pixelriver', kind, e.name, file));
      if (t !== null && (best === null || t > best)) best = t;
    }
  } catch {
    return null;
  }
  return best;
}

/** The newest critic round: `{ round, at }` from .pixelriver/critic/r<n>/ (its newest file), or null. */
function newestCritic(root: string): { round: number; at: number } | null {
  let best: { round: number; at: number } | null = null;
  try {
    for (const e of readdirSync(path.join(root, '.pixelriver', 'critic'), { withFileTypes: true })) {
      const m = /^r(\d{1,3})$/.exec(e.name);
      if (!e.isDirectory() || !m) continue;
      let at = null;
      for (const f of readdirSync(path.join(root, '.pixelriver', 'critic', e.name))) {
        const t = mtime(path.join(root, '.pixelriver', 'critic', e.name, f));
        if (t !== null && (at === null || t > at)) at = t;
      }
      if (at !== null && (!best || Number(m[1]) > best.round)) best = { round: Number(m[1]), at };
    }
  } catch {
    return null;
  }
  return best;
}

/**
 * The resume summary of a project: what was saved, what the source is now, which evidence is historical.
 * @param [o] `levels`: how far above `root` the repository may be (readHead)
 */
export function resumeSummary(root: string, project: Record<string, unknown> | null, { gameDir = root, levels }: { gameDir?: string; levels?: number } = {}): {
  saved: { stage: string | null; gate: { ok: boolean; at: string; passed?: number } | null; port: number | null };
  source: { changed: string[]; newestAt: number | null; head: { sha: string | null; branch: string | null } | null; gateCommit: { sha: string; at: string; combinedWith?: string[] } | null };
  historical: string[]; gatedApart: { head: string; shas: string[] } | null; line: string | null;
} {
  const last = readJson(path.join(root, LAST_GREEN));
  const gate = last && typeof last.at === 'string' ? { ok: last.ok === true, at: last.at, ...(typeof last.passed === 'number' && Number.isFinite(last.passed) ? { passed: last.passed } : {}) } : null;
  const projectPort = project?.port;
  const port = typeof projectPort === 'number' && Number.isInteger(projectPort) ? projectPort : null;
  const stage = project?.stage;
  const saved = { stage: typeof stage === 'string' ? stage : null, gate, port };
  // the source now: build inputs written after the last gate (by mtime), newest first
  const since = gate ? Date.parse(gate.at) : null;
  const files: Array<{ rel: string; t: number }> = [];
  let newestAt: number | null = null;
  try {
    for (const rel of buildInputFiles(gameDir)) {
      const t = mtime(path.join(gameDir, rel));
      if (t === null) continue;
      if (newestAt === null || t > newestAt) newestAt = t;
      if (since !== null && t > since + 1000) files.push({ rel: rel.split(path.sep).join('/'), t });
    }
  } catch {
    // no readable game folder
  }
  files.sort((a, b) => b.t - a.t);
  const head = readHead(root, levels === undefined ? {} : { levels });
  const gateCommit = lastGateCommit(root);
  const source = { changed: files.map((f) => f.rel), newestAt, head, gateCommit };
  // evidence older than the newest source change is historical
  const historical: string[] = [];
  if (newestAt !== null) {
    if (gate && Date.parse(gate.at) + 1000 < newestAt) historical.push(`the last ${gate.ok ? 'green' : 'red'} gate (${minute(Date.parse(gate.at))})`);
    const pt = newestRun(root, 'playtest');
    if (pt !== null && pt + 1000 < newestAt) historical.push(`the newest playtest (${minute(pt)})`);
    const perf = newestRun(root, 'perf');
    if (perf !== null && perf + 1000 < newestAt) historical.push(`the newest perf probe (${minute(perf)})`);
    const critic = newestCritic(root);
    if (critic && critic.at + 1000 < newestAt) historical.push(`critic round ${critic.round} (${minute(critic.at)})`);
  }
  const parts: string[] = [];
  const s: string[] = [];
  if (saved.stage) s.push(`stage ${saved.stage}`);
  if (gate) s.push(`last gate ${gate.ok ? 'green' : 'red'} at ${minute(Date.parse(gate.at))}${gate.passed !== undefined ? ` (${gate.passed} passed)` : ''}`);
  if (port) s.push(`dev port ${port} remembered (not checked here: pixelriver status probes it; never reuse a URL from an earlier session unchecked)`);
  if (s.length) parts.push(`saved state: ${s.join(', ')}`);
  const c: string[] = [];
  if (gate) c.push(files.length ? `${count(files.length, 'file')} changed since that gate (${files.slice(0, 3).map((f) => f.rel).join(', ')}${files.length > 3 ? ', …' : ''})` : 'no game file changed since that gate');
  if (head?.sha) c.push(`HEAD ${head.sha}${head.branch ? ` on ${head.branch}` : ''}${gateCommit && gateCommit.sha !== head.sha ? ` (the last gate commit was ${gateCommit.sha}: commits or a checkout since)` : gateCommit ? ' (the last gate commit)' : ''}`);
  if (c.length) parts.push(`current source: ${c.join(', ')}`);
  if (historical.length) parts.push(`historical (older than the newest source change; re-run before citing): ${historical.join(', ')}`);
  // the last gate commit landed on commits made while its gate ran: the combination is a tree no scenario ran
  const combined = gateCommit?.combinedWith ?? [];
  const gatedApart = gateCommit && combined.length && !greenSince(root, Date.parse(gateCommit.at) || 0) ? { head: head?.sha ?? gateCommit.sha, shas: [gateCommit.sha, ...combined] } : null;
  if (gatedApart) parts.push(`HEAD ${gatedApart.head} holds commits gated apart (${gatedApart.shas.join(', ')}): pixelriver scenario run --changed checks them together`);
  return { saved, source, historical, gatedApart, line: parts.length ? `resume: ${parts.join(' | ')}` : null };
}

/**
 * The dev server, probed live: the port (pixelriver/project.json, else .claude/launch.json), whether it answers now, the
 * dev servers PixelRiver runs started (their records), and how to start it when it does not answer.
 */
export async function devServerStatus(root: string, { probe = (port: number) => portOpen(port).then((open) => open === true) }: { probe?: (port: number) => Promise<boolean> } = {}): Promise<{ port: number | null; url: string | null; running: boolean; how: string | null; records: Array<{ port: number; pid: number; cmd: string }> } | null> {
  let launch;
  try {
    launch = await gameLaunch(root, { probe });
  } catch {
    return null;
  }
  const records = devServerRecords(root).map((r) => ({ port: r.port, pid: r.pid, cmd: r.cmd }));
  return { port: launch.port, url: launch.url, running: launch.running, how: launch.how, records };
}

/** The "dev server:" line of `pixelriver status`. */
export function devServerLine(d: Awaited<ReturnType<typeof devServerStatus>>): string | null {
  if (!d) return null;
  if (!d.port) return 'dev server: no port recorded (pixelriver/project.json port): pixelriver scenario run and pixelriver playtest script need one, or --url';
  const ours = d.records.find((r) => r.port === d.port);
  if (d.running) return `dev server: port ${d.port} answers now (${d.url})${ours ? `, started by a PixelRiver run (pid ${ours.pid})` : ''}; checked live, so a URL from an earlier session is safe only at this port`;
  return `dev server: port ${d.port} is NOT answering (checked live): a URL or server remembered from an earlier session is stale; pixelriver scenario run starts it by itself, or ${d.how ?? 'start the dev server'}`;
}
