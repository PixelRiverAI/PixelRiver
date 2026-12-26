// Tracks: which helpers are out per track, which staged paths an open track owns (the gate leaves them out of another
// track's commit; a track other than the lead's takes only its own helpers' paths), each track's last staged-tree gate
// (.pixelriver/tracks/gates.jsonl) and the readiness line `pixelriver status`, the status line, `pixelriver watch` and the task-notification
// hook show: which tracks are all in, the files to stage, and whether their staged work passed the gate (with one track,
// while its helpers are out, the --staged offer when one of them may edit the checkout, else "commit as usual").
// Reads small files only and runs no git (the status line's rule): the staged tree's freshness is the git index file's
// modified time against the one the gate recorded, and a file a gate commit took is settled while its content is still
// the blob that commit recorded.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { LEAD_TRACK, LEDGER_HORIZON_MINUTES, agentState, normAgentId, readAgents, trackOf } from './agent-ledger.mts';
import { helperFiles, lastTouches, touchedByAgent } from './agent-auto.mts';
import { indexSignature } from './git-index.mts';

export const GATES_FILE = path.join('.pixelriver', 'tracks', 'gates.jsonl');
/** A helper done this recently (minutes) still counts in its track's line. */
export const RECENT_DONE_MINUTES = 180;
/** A gate this old (minutes) no longer says whether a track's staged work passes. */
export const GATE_FRESH_MINUTES = 240;

const minutes = (a: number, b: number) => Math.max(0, Math.floor((b - a) / 60000));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * A glob (* within a folder, ** across folders, ? one character) as a RegExp on project-relative posix paths; it ignores
 * case where the default file system does (Windows and macOS).
 */
export function globRe(glob: string, { platform = process.platform }: { platform?: string } = {}) {
  let re = '';
  // a folder written with its trailing slash (src/audio/) is that folder
  const g = String(glob).replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') {
      re += g[i + 2] === '/' ? '(?:.*/)?' : '.*';
      i += g[i + 2] === '/' ? 2 : 1;
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  // a bare folder name covers what is under it
  return new RegExp(`^${re}(?:/.*)?$`, platform === 'win32' || platform === 'darwin' ? 'i' : '');
}

/**
 * The helpers of the ledger that count now: out (started within LEDGER_HORIZON_MINUTES) or done within
 * RECENT_DONE_MINUTES, each with its state and track.
 */
export function currentHelpers(root: string, now: Date = new Date()) {
  const t = now.getTime();
  return readAgents(root)
    .filter((a) => !a.supersededAt)
    .filter((a) => (a.doneAt ? t - Date.parse(a.doneAt) <= RECENT_DONE_MINUTES * 60000 : t - Date.parse(a.startedAt) <= LEDGER_HORIZON_MINUTES * 60000))
    .map((a) => ({ run: a, st: agentState(root, a, now), track: trackOf(a) }));
}

/** One current helper: its ledger run, its state now and its track. */
type Helper = ReturnType<typeof currentHelpers>[number];
/** One track's part of trackReadiness: its helpers out, how many are done, the files to stage, its state and its last gate. */
export type TrackState = {
  track: string;
  out: Array<{ name: string; ranMin: number; box: number | null; state: string }>;
  done: number;
  /** Its helpers out that may leave unstaged edits in the checkout (mayEdit): the case the --staged gate is for. */
  editing: number;
  files: string[];
  state: string;
  gate: { ok: boolean | null; at: string; tree: string | null; staged: number; committed: string | null; committedAt: string | null; changed: boolean | null } | null;
};
/** A helper that owns a path: its track, name, whether it is still out, its state and, past its box, how long ago that ended. */
export type PathOwner = { track: string; name: string; out: boolean; state: string | null; boxEndedMin: number | null };

/**
 * Which tracks own each path: Map project-relative path -> [{ track, name, out, state, boxEndedMin }], from each
 * current helper's --files globs and the files it edited (touched.jsonl, its transcript). `paths` limits the globs to
 * those paths. `transcriptsOf` names the track whose done helpers' transcripts are read too (an open helper's always
 * are). The state is kept so a refusal can name a dead helper (its box ended long ago and no done line came).
 */
export function pathOwners(root: string, { now = new Date(), paths = [], transcriptsOf = null }: { now?: Date; paths?: string[]; transcriptsOf?: string | null } = {}) {
  const current = currentHelpers(root, now);
  const stateOf = new Map(current.map((h) => [h.run.name, h.st]));
  const files = helperFiles(root, current.map((h) => h.run), { transcripts: transcriptsOf ? (r) => trackOf(r) === transcriptsOf : null });
  const out = new Map<string, PathOwner[]>();
  const add = (p: string, who: PathOwner) => {
    const list = out.get(p) ?? [];
    out.set(p, list);
    if (!list.some((x) => x.name === who.name)) list.push(who);
  };
  for (const [name, f] of files) {
    const st = stateOf.get(name);
    const ended = st && 'boxEndedMin' in st && typeof st.boxEndedMin === 'number' ? st.boxEndedMin : null;
    const who: PathOwner = { track: f.track, name, out: f.out, state: st?.state ?? null, boxEndedMin: ended };
    for (const p of f.paths) add(p, who);
    for (const g of f.globs) {
      const re = globRe(g);
      for (const p of paths) if (re.test(p)) add(p, who);
    }
  }
  return out;
}

/**
 * The staged paths a gate for `track` leaves out, unless `include` names their track. Every track: those an open
 * helper of another track owns (edited, or claimed with --files). A track other than the lead's (look) also takes only
 * its own helpers' paths: one no helper of it edited is the lead's own work (no owner: kind `lead`; --include-track look
 * takes it) or a finished helper's of another track (kind `other`), so `--track audio --commit` never commits the
 * lead's staged look change under the audio message. Each with why: kind `out` (another track still out), `lead`, `other`;
 * `dead`: the owners still out on the ledger whose box ended long ago with no done line.
 */
export function excludedPaths(root: string, { track, paths, include = [], now = new Date() }: { track: string; paths: string[]; include?: string[]; now?: Date }): ExcludedPath[] {
  const lead = track === LEAD_TRACK;
  const owners = pathOwners(root, { now, paths, transcriptsOf: lead ? null : track });
  const out: ExcludedPath[] = [];
  for (const p of paths) {
    const all = owners.get(p) ?? [];
    const who = all.filter((w) => w.out && w.track !== track && !include.includes(w.track));
    if (who.length) {
      const shared = all.some((w) => w.track === track);
      // a dead helper still holds its files (it may have finished with no done line): the refusal names it and its exit
      const dead = who.flatMap((w) => (w.state === 'dead' ? [{ name: w.name, boxEndedMin: w.boxEndedMin ?? 0 }] : []));
      out.push({ path: p, track: who[0].track, agents: [...new Set(who.map((w) => w.name))], dead, shared, kind: 'out', gated: track });
      continue;
    }
    if (lead || all.some((w) => w.track === track)) continue;
    const others = all.filter((w) => w.track !== track);
    const owner = others.length ? others[0].track : LEAD_TRACK;
    if (include.includes(owner)) continue;
    out.push({ path: p, track: owner, agents: [...new Set(others.map((w) => w.name))], dead: [], shared: false, kind: others.length ? 'other' : 'lead', gated: track });
  }
  return out;
}

/**
 * Of `paths` (uncommitted, project-relative), the ones a helper still out on a track outside `own` works on, with who:
 * what another track has not finished says nothing of the own tracks' work, and stays out of their commit
 * (excludedPaths), also when a finished helper had the same folder before. A path no helper claimed or edited is the
 * lead's own and never listed; nor is one a helper of an own track shares, or one only finished helpers edited: that
 * work goes into the next commit, so it is part of the game now.
 */
export function othersWork(root: string, paths: string[], { own, now = new Date() }: { own: readonly string[]; now?: Date }): Array<{ path: string; name: string; track: string }> {
  const owners = pathOwners(root, { now, paths });
  return paths.flatMap((p) => {
    const who = owners.get(p) ?? [];
    const out = who.find((w) => w.out);
    return out && who.every((w) => !own.includes(w.track)) ? [{ path: p, name: out.name, track: out.track }] : [];
  });
}

/** A staged path a track's gate leaves out, and why (excludedPaths). */
export type ExcludedPath = { path: string; track: string; agents: string[]; dead: DeadOwner[]; shared: boolean; kind: 'out' | 'lead' | 'other'; gated: string };
/** A helper still out on the ledger whose box ended `boxEndedMin` minutes ago with no done line. */
export type DeadOwner = { name: string; boxEndedMin: number };

/** "w1-audio is dead (box ended 570 min ago): pixelriver agent done w1-audio" for each dead owner (at most two). */
export function deadOwnersText(dead: DeadOwner[]) {
  return dead.slice(0, 2).map((d) => `${d.name} is dead (box ended ${d.boxEndedMin} min ago): pixelriver agent done ${d.name}`).join('; ');
}

/** The line that says why a staged path stays out of this track's commit. */
export function excludedText(x: ExcludedPath) {
  if (x.kind === 'lead') return `${x.path}: no ${x.gated} helper edited it (the lead's own work, or a file made outside Edit/Write): it stays staged for the ${x.track} commit; --include-track ${x.track} takes it`;
  if (x.kind === 'other') return `${x.path} (${x.track} track, ${x.agents.slice(0, 2).join(', ')} done): not the ${x.gated} track's: it stays staged for the ${x.track} commit; --include-track ${x.track} takes it`;
  const dead = x.dead ?? [];
  const alive = x.agents.filter((a) => !dead.some((d) => d.name === a));
  // only dead helpers hold it: "still out" would send the agent to wait for helpers that are gone
  const deadOnly = !alive.length && dead.length > 0;
  if (deadOnly && !x.shared) return `${x.path} (${x.track} track): ${deadOwnersText(dead)}, or --include-track ${x.track}`;
  const agents = deadOnly ? deadOwnersText(dead) : `${alive.slice(0, 2).join(', ')} still out${dead.length ? `; ${deadOwnersText(dead)}` : ''}`;
  return x.shared
    ? `${x.path} was also edited by the ${x.track} track (${agents}): it stays staged and goes in with whichever track commits last; --include-track ${x.track} takes it now`
    : `${x.path} (${x.track} track, ${agents}): it stays staged for that track; --include-track ${x.track} takes it`;
}

/**
 * Record a staged-tree gate: its track, tree, HEAD, outcome, staged paths, what it left out, the git index file and
 * its modified time then (so the readiness line can tell, without git, whether the staged work changed since), and
 * later its commit.
 */
export function recordTrackGate(root: string, entry: Record<string, unknown>) {
  try {
    const file = path.join(root, GATES_FILE);
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
  } catch {
    // best effort
  }
}

/** Each track's newest gate record (a commit line folded into the gate it commits). */
export function trackGates(root: string) {
  let text = '';
  try {
    text = readFileSync(path.join(root, GATES_FILE), 'utf8');
  } catch {
    return new Map();
  }
  const out = new Map();
  for (const line of text.split(/\r?\n/)) {
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }
    if (!r || typeof r.track !== 'string') continue;
    const prev = out.get(r.track);
    if (r.committed && prev && prev.tree === r.tree && !prev.committed) out.set(r.track, { ...prev, committed: r.committed, committedAt: r.at });
    else out.set(r.track, r);
  }
  return out;
}

/**
 * The blob each path had in a gate commit (recordTrackGate's `blobs`, written by a committing staged gate): Map
 * project-relative path -> { sha, at } (the newest commit's; sha null for a path the commit deleted).
 */
export function committedBlobs(root: string) {
  const out = new Map();
  let text = '';
  try {
    text = readFileSync(path.join(root, GATES_FILE), 'utf8');
  } catch {
    return out;
  }
  for (const line of text.split(/\r?\n/)) {
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }
    if (!r?.committed || !r.blobs || typeof r.blobs !== 'object') continue;
    const at = Date.parse(r.at ?? '') || 0;
    for (const [p, sha] of Object.entries(r.blobs)) {
      if (sha !== null && !(typeof sha === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha))) continue;
      const prev = out.get(p);
      if (!prev || at >= prev.at) out.set(p, { sha, at });
    }
  }
  return out;
}

/** The largest file hashed for the settled check (a source file; never a big asset). */
const SETTLED_MAX_BYTES = 8 * 1024 * 1024;

/** git's blob ids for a file's bytes: as they are, and with CRLF line ends made LF (core.autocrlf checkouts). */
function blobIds(buf: Buffer, hexLength: number) {
  const algo = hexLength === 64 ? 'sha256' : 'sha1';
  const id = (b: Buffer) => createHash(algo).update(`blob ${b.length}\0`).update(b).digest('hex');
  const out = [id(buf)];
  if (buf.includes(13) && !buf.includes(0)) out.push(id(Buffer.from(buf.toString('latin1').replace(/\r\n/g, '\n'), 'latin1')));
  return out;
}

/**
 * Is a file on disk exactly what the newest gate commit that took it recorded (so it no longer differs from that
 * commit: there is nothing of it to stage)? False when no gate commit took it, or it cannot be read.
 * @param rel project-relative
 * @param blobs committedBlobs
 */
export function settledFile(root: string, rel: string, blobs: Map<string, { sha: string | null }>) {
  const b = blobs.get(rel);
  if (!b?.sha) return false;
  try {
    const abs = path.join(root, rel);
    if (statSync(abs).size > SETTLED_MAX_BYTES) return false;
    return blobIds(readFileSync(abs), b.sha.length).includes(b.sha);
  } catch {
    return false;
  }
}

/**
 * Has what is staged changed since a gate took its tree? The index's entries (git-index.mts indexSignature: modes,
 * blob ids and paths, never stat data, so a `git status` refresh is no change); without a signature, the index file's
 * modified time. null when unknown.
 */
function indexChanged(gate: { indexFile?: unknown; indexSig?: unknown; indexMtimeMs?: unknown } | null) {
  if (!gate?.indexFile || typeof gate.indexFile !== 'string') return null;
  if (typeof gate.indexSig === 'string') {
    const now = indexSignature(gate.indexFile);
    if (now) return now !== gate.indexSig;
  }
  if (typeof gate.indexMtimeMs !== 'number' || !Number.isFinite(gate.indexMtimeMs)) return null;
  try {
    return statSync(gate.indexFile).mtimeMs > gate.indexMtimeMs + 1;
  } catch {
    return null;
  }
}

/**
 * Per track: its helpers out and done, its last staged gate and whether that still stands, and its state: `out`
 * (helpers still working), `ready` (all in, the staged tree gated green with files of it staged, and unchanged since),
 * `red` (gated red, staged tree unchanged), `committed` (a commit newer than its newest helper's end, or one with
 * nothing of its helpers' left to commit), `settled` (all in, and every file its helpers edited is in a gate commit as
 * it is on disk, or went on with another track's later edit: nothing to commit), or `in` (all in, staged work not gated
 * as it is now). `files`: what its finished helpers edited (touched.jsonl), still on disk, not an open helper's of
 * another track, not last edited by another track's helper (a file goes with its latest editor) and not settled, for
 * the `git add` of its line. The line: with two or more tracks while one is
 * still out, each track's state; with one track while its helpers are out, how to commit what is done without waiting
 * for them (`solo`: the status line and `pixelriver watch` leave that one out). Null when no helper is out.
 */
export function trackReadiness(root: string, { now = new Date() }: { now?: Date } = {}): { tracks: TrackState[]; line: string | null; solo: boolean } {
  const helpers = currentHelpers(root, now);
  const gates = trackGates(root);
  const names = [...new Set([...helpers.map((h) => h.track), ...(helpers.length ? [LEAD_TRACK] : [])])];
  const touched = helpers.length ? touchedByAgent(root) : new Map();
  const touchedOf = (h: Helper): string[] => [...(h.run.agentId ? touched.get(h.run.agentId) ?? [] : [])];
  // a file goes with the track of the helper that edited it last; a file a gate commit holds as it is on disk is settled
  const ids = helpers.map((h) => h.run.agentId).filter((id): id is string => typeof id === 'string' && id !== '');
  const latest = ids.length ? lastTouches(root, ids) : new Map();
  const trackOfId = new Map(helpers.filter((h) => h.run.agentId).map((h) => [normAgentId(h.run.agentId), h.track]));
  const blobs = helpers.length ? committedBlobs(root) : new Map();
  const tracks = names.map((track): TrackState => {
    const mine = helpers.filter((h) => h.track === track);
    const outHelpers = mine.filter((h) => h.st.state !== 'done');
    const out = outHelpers.map((h) => ({ name: h.run.name, ranMin: h.st.ranMin, box: h.st.box, state: h.st.state }));
    const editing = outHelpers.filter((h) => mayEdit(h, touchedOf(h))).length;
    const doneRuns = mine.filter((h) => h.st.state === 'done');
    const done = doneRuns.length;
    const lastDone = Math.max(0, ...doneRuns.map((h) => Date.parse(h.run.doneAt ?? '') || 0));
    let gate = gates.get(track) ?? null;
    if (gate && minutes(Date.parse(gate.at), now.getTime()) > GATE_FRESH_MINUTES) gate = null;
    const changed = gate ? indexChanged(gate) : null;
    const committedAt = gate?.committed ? Date.parse(gate.committedAt ?? gate.at) : NaN;
    // the files to stage: what its finished helpers edited, minus what an open helper of another track owns, what a
    // later edit of another track's helper took over, and what a gate commit already holds as it is on disk
    const others = helpers.filter((h) => h.st.state !== 'done' && h.track !== track);
    const foreign = new Set(others.flatMap(touchedOf));
    const foreignGlobs = others.flatMap((h) => h.run.files ?? []).map((g) => globRe(g));
    const edited = [...new Set(doneRuns.flatMap(touchedOf))].filter((p) => !foreign.has(p) && !foreignGlobs.some((re) => re.test(p)) && existsSync(path.join(root, p)));
    const files = edited.filter((p) => {
      const last = latest.get(p);
      const owner = last ? trackOfId.get(last.agentId) : undefined;
      return (owner === undefined || owner === track) && !settledFile(root, p, blobs);
    });
    // its helpers edited files, and none is left to commit
    const nothingLeft = edited.length > 0 && files.length === 0;
    let state = 'in';
    if (out.length) state = 'out';
    // a commit stays said (other tracks stage and commit after it; the index changes for them too), until a helper of
    // this track finishes after it with work the commit does not hold
    else if (gate?.committed && (!(lastDone > committedAt) || nothingLeft)) state = 'committed';
    else if (gate && !gate.committed && changed === false && typeof gate.ok === 'boolean' && (gate.ok ? (gate.staged ?? 0) > 0 : true)) state = gate.ok ? 'ready' : 'red';
    else if (nothingLeft && done) state = 'settled';
    return {
      track, out, done, editing, files, state,
      gate: gate ? { ok: typeof gate.ok === 'boolean' ? gate.ok : null, at: gate.at, tree: gate.tree ?? null, staged: gate.staged ?? 0, committed: gate.committed ?? null, committedAt: Number.isFinite(committedAt) ? new Date(committedAt).toISOString() : null, changed } : null,
    };
  });
  const anyOut = tracks.some((t) => t.state === 'out');
  const solo = tracks.length === 1;
  // only while a track is still out: with every helper in there is no commit left waiting on another track
  const line = !anyOut ? null : solo ? `tracks: ${soloText(tracks[0])}` : `tracks: ${tracks.map((t) => trackText(t, now)).join(' · ')}`;
  return { tracks, line, solo };
}

/**
 * A path as one shell word for a `git add` line an agent pastes into bash, zsh or PowerShell: as it is when plain, else
 * in single quotes (literal in all of them: no $(...), backtick or variable expansion); a leading "-" gets "./" so git
 * never reads it as an option. null for a path no single-quoting keeps literal everywhere (a quote mark, a line break or
 * another control character): that file is staged by hand.
 */
const shellWord = (p: string) => {
  const s = String(p);
  if (/['‘’‚‛\u0000-\u001f\u007f]/.test(s)) return null;
  const w = s.startsWith('-') ? `./${s}` : s;
  return /^[\w./-]+$/.test(w) ? w : `'${w}'`;
};

/**
 * "git add a.ts b.ts && " for a track's files (at most 6), or "". A file whose name cannot be quoted safely is left out
 * and counted ("1 to stage by hand"); when that leaves none, the text says to stage them by hand.
 */
export function gitAddText(files: string[] | null | undefined) {
  if (!files?.length) return '';
  const words = files.map(shellWord);
  const ok = words.filter(Boolean);
  const byHand = words.length - ok.length;
  const hand = byHand ? `${byHand} to stage by hand (a quote or control character in the name)` : '';
  if (!ok.length) return `stage the ${byHand} file${byHand === 1 ? '' : 's'} by hand (a quote or control character in the name), then `;
  const more = [ok.length > 6 ? `+${ok.length - 6} more` : '', hand].filter(Boolean).join('; ');
  return `git add ${ok.slice(0, 6).join(' ')}${more ? ` (${more})` : ''} && `;
}

const outText = (t: TrackState) => {
  const shown = t.out.slice(0, 3).map((a) => `${a.name} ${a.ranMin} of ${a.box ?? '?'} min${a.state === 'over-box' || a.state === 'dead' ? ` (${a.state})` : ''}`);
  return `${t.track} ${t.out.length} out (${shown.join(', ')}${t.out.length > 3 ? ', …' : ''})${t.done ? `, ${t.done} in` : ''}`;
};

/** Roles of helpers that read and report, and edit no game file (editing-helpers.mts reads them the same). */
const READ_ONLY_HELPER_RE = /review|critic|audit|scor|skeptic|recorder|judge|lens|explore/i;

/**
 * May a helper still out have unstaged edits in the checkout? Yes once the hooks recorded an edit of its or it was
 * given --files, whatever its name (a code helper may be called ui-scoreboard). Else not a read-only one (its role or
 * host type says review, critic, audit, scorer, skeptic, recorder, judge, lens or explore; its name is not read, as
 * editing-helpers.mts does not). A run the host tracks (an agent id: its edits go to touched.jsonl) has not edited
 * yet; a run started by hand, whose edits nothing records, may have.
 */
export function mayEdit(h: { run: { role?: string; agentType?: string; name: string; agentId?: string; files?: string[] } }, touched: string[]) {
  if (touched.length || h.run.files?.length) return true;
  if (READ_ONLY_HELPER_RE.test(`${h.run.role ?? ''} ${h.run.agentType ?? ''}`)) return false;
  return !h.run.agentId;
}

/**
 * The one-track line: its helpers are out, and what is done commits without waiting for them: through the staged gate
 * while one of them may have unstaged edits, else as usual (a read-only helper leaves nothing in the checkout).
 */
export function soloText(t: TrackState) {
  if (!t.editing) return `${outText(t)}: they edit no game file (read-only, or no edit yet), so commit as usual: the working tree holds nothing of theirs, no --staged needed`;
  return `${outText(t)}: commit what is done without waiting for them: stage it and pixelriver scenario run --changed --staged --commit -m "…" (their unstaged edits stay out of the gate)`;
}

/** One track's part of the readiness line. */
export function trackText(t: TrackState, now = new Date()) {
  const ago = (iso: string) => `${minutes(Date.parse(iso), now.getTime())} min ago`;
  const gate = `pixelriver scenario run --changed --track ${t.track} --commit -m "…"`;
  if (t.state === 'out') return outText(t);
  const helpersIn = t.done ? `${plural(t.done, 'helper')} in` : 'your own work';
  if (t.state === 'ready' && t.gate) return `${t.track} ready (${helpersIn}; its staged tree gated green ${ago(t.gate.at)}, ${plural(t.gate.staged, 'staged file')}): commit it now: ${gate}`;
  if (t.state === 'red' && t.gate) return `${t.track} ${helpersIn}; its staged tree gated red ${ago(t.gate.at)}: fix it, then ${gate}`;
  if (t.state === 'committed' && t.gate) return `${t.track} committed ${String(t.gate.committed).slice(0, 7)} ${ago(t.gate.committedAt ?? t.gate.at)} (${helpersIn})`;
  if (t.state === 'settled') return `${t.track} ${helpersIn}: nothing left to commit (what they edited is in a commit as it is on disk, or another track edited it later)`;
  if (!t.done) return `${t.track} your own work: stage it and commit it now, on its own (the other tracks commit on theirs): ${gate}`;
  const add = gitAddText(t.files);
  return `${t.track} ${helpersIn}: ${add ? 'commit it now' : 'stage its files and commit them now'}, on its own (the other tracks commit on theirs): ${add}${gate}`;
}

/** The short form for the status line: "look ready · audio 1 out" (nothing for one track). */
export function trackShort(r: ReturnType<typeof trackReadiness> | null | undefined) {
  if (!r?.line || r.solo) return '';
  return `tracks: ${r.tracks.map((t) => (t.state === 'out' ? `${t.track} ${t.out.length} out` : `${t.track} ${t.state === 'in' ? 'all in' : t.state === 'settled' ? 'nothing to commit' : t.state}`)).join(', ')}`;
}

/**
 * The readiness events `pixelriver watch` says once each: a track all in (or gated green) while another track is still out,
 * so its commit never waits for the slowest track. [{ key, line }]; none with fewer than two tracks.
 */
export function readinessEvents(r: ReturnType<typeof trackReadiness>) {
  if (!r?.line || r.solo) return [];
  const out = r.tracks.filter((t) => t.state === 'out');
  if (!out.length) return [];
  const still = out.map((t) => `${t.track} (${t.out.slice(0, 2).map((a) => `${a.name} ${a.ranMin} of ${a.box ?? '?'} min`).join(', ')})`).join(', ');
  const events = [];
  for (const t of r.tracks) {
    if (t.state !== 'in' && t.state !== 'ready') continue;
    if (t.state === 'in' && !t.done) continue; // a track with no helpers is the lead's own work: nothing came in
    const gate = `pixelriver scenario run --changed --track ${t.track} --commit -m "…"`;
    const add = gitAddText(t.files);
    const line = t.state === 'ready'
      ? `PixelRiver tracks: ${t.track}'s staged tree gated green and all its helpers are in, while ${still} still out: commit it now: ${gate}`
      : `PixelRiver tracks: ${t.track} is all in (${plural(t.done, 'helper')} done) while ${still} still out: ${add ? 'commit it on its own now' : 'stage its files and commit it on its own now'}: ${add}${gate}`;
    events.push({ key: `${t.track}:${t.state}:${t.done}:${t.gate?.at ?? ''}`, line });
  }
  return events;
}

/** A key for what the readiness line says (its states and counts, not its minutes): said again only when it changes. */
export function readinessKey(r: ReturnType<typeof trackReadiness> | null | undefined) {
  if (!r?.line) return null;
  // with one track, whether its helpers edit (the --staged offer or "commit as usual") is part of what the line says
  return r.tracks.map((t) => `${t.track}:${t.state}:${t.out.map((a) => `${a.name}/${a.state}`).join('+')}:${t.done}:${t.gate?.at ?? ''}${r.solo && t.editing ? ':editing' : ''}`).join('|');
}

/**
 * The helpers still out whose files (touched, transcript, --files) have unstaged edits: their half-done work is in the
 * checkout, so a working-tree gate would test it. [{ name, track, files }]; `unstaged`: project-relative paths.
 */
export function outHelpersEditing(root: string, unstaged: string[], { now = new Date() }: { now?: Date } = {}) {
  if (!unstaged?.length) return [];
  const open = currentHelpers(root, now).filter((h) => h.st.state !== 'done');
  if (!open.length) return [];
  const files = helperFiles(root, open.map((h) => h.run));
  const out = [];
  for (const h of open) {
    const f = files.get(h.run.name);
    if (!f) continue;
    const res = f.globs.map((g: string) => globRe(g));
    const mine = unstaged.filter((p) => f.paths.has(p) || res.some((re: RegExp) => re.test(p)));
    if (mine.length) out.push({ name: h.run.name, track: h.track, files: mine });
  }
  return out;
}

/** Is any helper of the ledger still out? (No git: a commit with none out never looks further.) */
export const anyHelperOut = (root: string, now = new Date()) => currentHelpers(root, now).some((h) => h.st.state !== 'done');

/** "w1-audio (audio track, still out): src-audio.js" for outHelpersEditing's answer. */
export function editingText(list: Array<{ name: string; track: string; files: string[] }>) {
  const shown = list.slice(0, 3).map((h) => `${h.name} (${h.track} track, still out): ${h.files.slice(0, 3).join(', ')}${h.files.length > 3 ? ` +${h.files.length - 3}` : ''}`);
  return `${shown.join('; ')}${list.length > 3 ? `; +${list.length - 3} more` : ''}`;
}
