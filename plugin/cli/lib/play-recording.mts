// The input recording a playtest note carries (the playtest kit's inputRecording capability, read back by the CLI): the
// trace's check (every field bounded, whatever the page sent), the note's `recording` field and recording.json beside
// it, the frozen build a replayable note pins, and how two fingerprints compare. The Play window freezes the trace at
// the note's moment and sends it with the note (./play-page.mts); `pixelriver play replay` runs it (./play-replay.mts).
// A note's build is pinned only by the note itself (note.json's recording.build): pruning (./play.mts) reads the live
// notes again under the builds lock, so a note being written and a build being pruned never cross, and a note that
// was never written pins nothing. A session pins at most RETENTION.maxBuilds builds and RETENTION.maxBytes bytes; a note
// past that saves with `source-unavailable` and the reason.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from './guards.mts';
import { withFileLock } from './services/fsutil.mts';
import { toPosix } from './paths.mts';

/** The kit's limits of a trace (playtest-core.js RECORDING_LIMITS: the same numbers), checked again here. */
export const RECORDING_LIMITS = Object.freeze({
  maxFrames: 36000,
  maxEvents: 50000,
  maxBytes: 2 * 1024 * 1024,
  maxWallMs: 30 * 60 * 1000,
  checkpointEvery: 60,
  fingerprintFields: 64,
  stringLength: 200,
  payloadKeys: 16,
  listLength: 32,
  kinds: 32,
  settings: 32,
});
/** The form field may be a little larger than the trace (its own JSON around it), never more. */
const MAX_FIELD_BYTES = RECORDING_LIMITS.maxBytes + 64 * 1024;
/** What a session may keep of the builds its replayable notes need. */
export const RETENTION = Object.freeze({ maxBuilds: 5, maxBytes: 2 * 1024 * 1024 * 1024 });
export const RECORDING_FILE = 'recording.json';
export const RECORDING_SCHEMA = 1;
/** A note's recording status: a replay is possible only for `available`. */
export type RecordingStatus = 'available' | 'incomplete' | 'unsupported' | 'source-unavailable' | 'failed';
/** The lock pins and prunes take (in .pixelriver/play/): held for a note's write or one prune, never longer. */
const LOCK_FILE = 'builds.lock';
const LOCK_STALE_MS = 60_000;
const LOCK_WAIT_MS = 20_000;

const KIND_RE = /^[a-z][a-z0-9-]{0,15}$/;
const KEY_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const HEX16 = /^[0-9a-f]{16}$/;
const plain = (v: unknown, max = 300) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export type Primitive = string | number | boolean | null;
export type Fingerprint = Record<string, Primitive>;
export type TraceEvent = [number, number, 0 | 1, string, Record<string, Primitive | Primitive[]>];
export type Checkpoint = { f: number; s: number; fp: Fingerprint };
/** A checked trace (the kit's freeze(), as recording.json keeps it with the session and build it came from). */
export type Trace = {
  version: 1;
  status: 'available';
  frame: number;
  seq: number;
  manifest: {
    version: 1;
    adapter: { name: string; version: number; kinds: string[]; sampled: string[]; map: string };
    seed: number;
    fixedDtMs: number;
    viewport: { w: number; h: number; dpr: number };
    settings: Record<string, Primitive>;
    tolerance: Record<string, number>;
    limits: { maxFrames: number; maxEvents: number; maxBytes: number; maxWallMs: number; checkpointEvery: number };
    /** The recording page's frame of the boundary (its game became ready on it): the trace's frames count from it. */
    start?: number;
    session?: string;
    build?: { n: number; hash: string; source: string | null };
  };
  events: TraceEvent[];
  checkpoints: Checkpoint[];
  final: Checkpoint;
  limitations?: string[];
};

/** The note's `recording` field (note.json); a note without one predates recording. */
export type NoteRecording = {
  schemaVersion: 1;
  status: RecordingStatus;
  reason?: string;
  file?: string;
  eventCount: number;
  firstFrame: number;
  lastFrame: number | null;
  sourceBuild: number | null;
  build?: { n: number; dir: string; hash: string; bytes: number };
  trace?: { sha256: string; bytes: number };
  limitations?: string[];
};

const isPrimitive = (v: unknown): v is Primitive => v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= RECORDING_LIMITS.stringLength);
const isCount = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;

function onlyKeys(o: Record<string, unknown>, keys: readonly string[], what: string) {
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  if (extra.length) throw new Error(`${what} has unknown fields: ${extra.slice(0, 5).map((k) => plain(k, 30)).join(', ')}`);
}

/** A fingerprint (a page's answer, a file's field) when it is one, else null. */
export function fingerprintOf(v: unknown): Fingerprint | null {
  try {
    return checkFingerprint(v, 'the fingerprint');
  } catch {
    return null;
  }
}

function checkFingerprint(v: unknown, what: string, { nonEmpty = false } = {}): Fingerprint {
  if (!isRecord(v)) throw new Error(`${what} is not an object`);
  const keys = Object.keys(v);
  if (keys.length > RECORDING_LIMITS.fingerprintFields) throw new Error(`${what} has more than ${RECORDING_LIMITS.fingerprintFields} fields`);
  if (nonEmpty && !keys.length) throw new Error(`${what} is empty: there is nothing to compare`);
  const out: Fingerprint = {};
  for (const k of keys) {
    const x = v[k];
    if (!KEY_RE.test(k)) throw new Error(`${what} has a field that is not a plain name`);
    if (!isPrimitive(x)) throw new Error(`${what}.${k} is not a finite number, a short string, a boolean or null`);
    out[k] = x;
  }
  return out;
}

function checkPayload(v: unknown, what: string): TraceEvent[4] {
  if (!isRecord(v)) throw new Error(`${what} is not an object`);
  const keys = Object.keys(v);
  if (keys.length > RECORDING_LIMITS.payloadKeys) throw new Error(`${what} has too many fields`);
  const out: TraceEvent[4] = {};
  for (const k of keys) {
    if (!KEY_RE.test(k)) throw new Error(`${what} has a field that is not a plain name`);
    const x = v[k];
    if (Array.isArray(x)) {
      if (x.length > RECORDING_LIMITS.listLength || !x.every(isPrimitive)) throw new Error(`${what}.${k} is not a short list of plain values`);
      out[k] = x;
    } else if (isPrimitive(x)) out[k] = x;
    else throw new Error(`${what}.${k} is not a plain value`);
  }
  return out;
}

/**
 * Check a trace (the kit's freeze() as the page sent it, or recording.json read back): every field is the shape and
 * size the kit writes, inputs in sequence order with their frames and phases in order, checkpoints after whole
 * multiples of the checkpoint interval, and a final fingerprint that is not empty. Throws the first problem.
 */
export function checkTrace(raw: unknown): Trace {
  if (!isRecord(raw)) throw new Error('the trace is not an object');
  onlyKeys(raw, ['ok', 'version', 'status', 'reason', 'frame', 'seq', 'manifest', 'events', 'checkpoints', 'final', 'limitations'], 'the trace');
  if (raw.version !== 1) throw new Error('the trace is not version 1');
  if (raw.status !== 'available') throw new Error('the trace is not an available recording');
  const m = raw.manifest;
  if (!isRecord(m)) throw new Error('the trace has no manifest');
  onlyKeys(m, ['version', 'adapter', 'seed', 'fixedDtMs', 'viewport', 'settings', 'tolerance', 'limits', 'start', 'session', 'build'], 'the manifest');
  if (m.version !== 1) throw new Error('the manifest is not version 1');
  const a = m.adapter;
  if (!isRecord(a) || typeof a.name !== 'string' || !/^[\w.-]{1,40}$/.test(a.name) || a.version !== 1) throw new Error('the manifest names no input adapter');
  const kinds = a.kinds;
  if (!Array.isArray(kinds) || !kinds.length || kinds.length > RECORDING_LIMITS.kinds || !kinds.every((k): k is string => typeof k === 'string' && KIND_RE.test(k))) throw new Error('the adapter\'s input kinds are not short names');
  const sampled = a.sampled;
  if (!Array.isArray(sampled) || !sampled.every((k): k is string => typeof k === 'string' && kinds.includes(k))) throw new Error('the adapter\'s sampled kinds are not among its kinds');
  if (typeof a.map !== 'string' || !HEX16.test(a.map)) throw new Error('the adapter\'s control map hash is missing');
  if (!isCount(m.seed, 0xffffffff)) throw new Error('the seed is not a 32-bit whole number');
  if (typeof m.fixedDtMs !== 'number' || !(m.fixedDtMs > 0 && m.fixedDtMs <= 1000)) throw new Error('the step length is not a number of ms');
  const vp = m.viewport;
  if (!isRecord(vp) || !isCount(vp.w, 20000) || !isCount(vp.h, 20000) || vp.w < 1 || vp.h < 1 || typeof vp.dpr !== 'number' || !(vp.dpr >= 0.1 && vp.dpr <= 16)) throw new Error('the viewport is not a size');
  const settings: Record<string, Primitive> = {};
  if (!isRecord(m.settings) || Object.keys(m.settings).length > RECORDING_LIMITS.settings) throw new Error('the settings are not a short list of plain values');
  for (const [k, v] of Object.entries(m.settings)) {
    if (!KEY_RE.test(k) || !isPrimitive(v)) throw new Error('the settings are not a short list of plain values');
    settings[k] = v;
  }
  const tolerance: Record<string, number> = {};
  if (!isRecord(m.tolerance) || Object.keys(m.tolerance).length > RECORDING_LIMITS.fingerprintFields) throw new Error('the tolerances are not numbers >= 0');
  for (const [k, v] of Object.entries(m.tolerance)) {
    if (!KEY_RE.test(k) || typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1e9) throw new Error('the tolerances are not numbers >= 0');
    tolerance[k] = v;
  }
  const lim = m.limits;
  if (!isRecord(lim) || !isCount(lim.maxFrames, RECORDING_LIMITS.maxFrames) || !isCount(lim.maxEvents, RECORDING_LIMITS.maxEvents) || !isCount(lim.maxBytes, RECORDING_LIMITS.maxBytes) || !isCount(lim.maxWallMs, RECORDING_LIMITS.maxWallMs) || lim.checkpointEvery !== RECORDING_LIMITS.checkpointEvery) throw new Error('the limits are not the kit\'s');
  if (m.start !== undefined && !isCount(m.start, 1e9)) throw new Error('the start frame is not a frame');
  if (m.session !== undefined && (typeof m.session !== 'string' || m.session.length > 40)) throw new Error('the session is not an id');
  const b = m.build;
  if (b !== undefined && (!isRecord(b) || !isCount(b.n, 999999) || typeof b.hash !== 'string' || b.hash.length > 80 || (b.source !== null && (typeof b.source !== 'string' || b.source.length > 120)))) throw new Error('the build is not a build');
  const final = raw.final;
  if (!isRecord(final) || !isCount(final.f, lim.maxFrames) || !isCount(final.s, lim.maxEvents)) throw new Error('the trace has no final checkpoint');
  const endF = final.f;
  const endS = final.s;
  const finalFp = checkFingerprint(final.fp, 'the final fingerprint', { nonEmpty: true });
  if (raw.frame !== endF || raw.seq !== endS) throw new Error('the trace ends at another frame or input than its final checkpoint');
  const rawEvents = raw.events;
  if (!Array.isArray(rawEvents) || rawEvents.length > lim.maxEvents) throw new Error('the inputs are not a list within the limit');
  const events: TraceEvent[] = [];
  let prev: TraceEvent | null = null;
  rawEvents.forEach((e: unknown, i: number) => {
    const at = `input ${i + 1}`;
    if (!Array.isArray(e) || e.length !== 5) throw new Error(`${at} is not [seq, frame, phase, kind, payload]`);
    const [seq, frame, phase, kind, payload] = e;
    if (!isCount(seq, endS) || seq < 1) throw new Error(`${at} has no sequence number up to the final one`);
    if (!isCount(frame, endF)) throw new Error(`${at} is not at a frame of the run`);
    if (phase !== 0 && phase !== 1) throw new Error(`${at} has no phase`);
    if (typeof kind !== 'string' || !kinds.includes(kind)) throw new Error(`${at} is of a kind the adapter does not declare`);
    if (phase === 1 && !sampled.includes(kind)) throw new Error(`${at} is a ${kind} input inside a step, which the adapter does not sample`);
    if (phase === 1 && frame >= endF) throw new Error(`${at} is inside a step the run never took`);
    const p = checkPayload(payload, at);
    if (prev) {
      if (seq <= prev[0]) throw new Error(`${at} is out of sequence order`);
      if (frame < prev[1] || (frame === prev[1] && phase < prev[2])) throw new Error(`${at} is out of frame or phase order`);
    }
    prev = [seq, frame, phase, kind, p];
    events.push(prev);
  });
  const maxCheckpoints = Math.floor(lim.maxFrames / RECORDING_LIMITS.checkpointEvery) + 1;
  const rawCheckpoints = raw.checkpoints;
  if (!Array.isArray(rawCheckpoints) || rawCheckpoints.length > maxCheckpoints) throw new Error('the checkpoints are not a list within the limit');
  let lastF = 0;
  let lastS = 0;
  const checkpoints = rawCheckpoints.map((c: unknown, i: number): Checkpoint => {
    const at = `checkpoint ${i + 1}`;
    if (!isRecord(c) || !isCount(c.f, endF) || !isCount(c.s, endS)) throw new Error(`${at} is not { f, s, fp } within the run`);
    if (c.f % RECORDING_LIMITS.checkpointEvery !== 0 || c.f <= lastF || c.s < lastS) throw new Error(`${at} is out of order`);
    lastF = c.f;
    lastS = c.s;
    return { f: c.f, s: c.s, fp: checkFingerprint(c.fp, at) };
  });
  const lims = raw.limitations;
  if (lims !== undefined && (!Array.isArray(lims) || lims.length > 8 || !lims.every((l): l is string => typeof l === 'string' && l.length <= 300))) throw new Error('the limitations are not a few lines');
  return {
    version: 1,
    status: 'available',
    frame: endF,
    seq: endS,
    manifest: {
      version: 1,
      adapter: { name: a.name, version: 1, kinds, sampled, map: a.map },
      seed: m.seed,
      fixedDtMs: m.fixedDtMs,
      viewport: { w: vp.w, h: vp.h, dpr: vp.dpr },
      settings,
      tolerance,
      limits: { maxFrames: lim.maxFrames, maxEvents: lim.maxEvents, maxBytes: lim.maxBytes, maxWallMs: lim.maxWallMs, checkpointEvery: RECORDING_LIMITS.checkpointEvery },
      ...(isCount(m.start, 1e9) ? { start: m.start } : {}),
      ...(typeof m.session === 'string' ? { session: m.session } : {}),
      ...(isRecord(b) && isCount(b.n, 999999) && typeof b.hash === 'string' ? { build: { n: b.n, hash: b.hash, source: typeof b.source === 'string' ? b.source : null } } : {}),
    },
    events,
    checkpoints,
    final: { f: endF, s: endS, fp: finalFp },
    ...(lims?.length ? { limitations: lims } : {}),
  };
}

/**
 * The window's `recording` form field: none (an older window, or a note that is not about the game's moment), the
 * reason there is no trace (`incomplete` or `unsupported`, as the kit said), a checked trace, or `failed` with why the
 * field could not be read. Checked apart from the note's context and its size limit.
 */
export function parseRecordingField(value: FormDataEntryValue | null): { kind: 'none' } | { kind: 'status'; status: RecordingStatus; reason: string; frame: number | null } | { kind: 'trace'; trace: Trace } {
  if (value === null || value === '') return { kind: 'none' };
  const text = String(value);
  if (Buffer.byteLength(text) > MAX_FIELD_BYTES) return { kind: 'status', status: 'failed', reason: `the recording is over its ${Math.round(RECORDING_LIMITS.maxBytes / 1024)} KB limit`, frame: null };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { kind: 'status', status: 'failed', reason: 'the recording the window sent could not be read', frame: null };
  }
  if (!isRecord(raw)) return { kind: 'status', status: 'failed', reason: 'the recording the window sent could not be read', frame: null };
  const frame = isCount(raw.frame, 1e9) ? raw.frame : null;
  if (raw.status === 'incomplete' || raw.status === 'unsupported') return { kind: 'status', status: raw.status, reason: plain(raw.reason) || 'no reason given', frame };
  try {
    return { kind: 'trace', trace: checkTrace(raw) };
  } catch (err) {
    return { kind: 'status', status: 'failed', reason: `the recording could not be kept: ${plain(err instanceof Error ? err.message : err, 200)}`, frame };
  }
}

// ------------------------------------------------------------------------------------------------- builds and pins

/**
 * The content hash and size of a build folder: sha256 over each regular file's path and bytes, in path order. A link,
 * or anything that is neither a file nor a folder, is refused: a pinned build is only what is inside its folder.
 */
export function buildDigest(dir: string): { hash: string; bytes: number; files: number } {
  const files: string[] = [];
  const walk = (abs: string, rel: string, depth: number) => {
    if (depth > 32) throw new Error('the build folder nests too deep');
    for (const name of readdirSync(abs).sort()) {
      const p = path.join(abs, name);
      const r = rel ? `${rel}/${name}` : name;
      const st = lstatSync(p);
      if (st.isSymbolicLink()) throw new Error(`the build holds a link (${r})`);
      if (st.isDirectory()) walk(p, r, depth + 1);
      else if (st.isFile()) files.push(r);
      else throw new Error(`the build holds something that is not a file (${r})`);
    }
  };
  walk(dir, '', 0);
  const h = createHash('sha256');
  let bytes = 0;
  for (const rel of files) {
    const data = readFileSync(path.join(dir, ...rel.split('/')));
    bytes += data.length;
    h.update(`${rel}\0${data.length}\0`);
    h.update(data);
  }
  return { hash: `sha256:${h.digest('hex')}`, bytes, files: files.length };
}

/** A session's build `n` (builds/<n>), when it is a real folder inside the session's own folder; else null. */
export function buildFolder(sessionDir: string, n: number): string | null {
  if (!Number.isSafeInteger(n) || n < 1) return null;
  const dir = path.join(sessionDir, 'builds', String(n));
  try {
    if (lstatSync(dir).isSymbolicLink() || !lstatSync(dir).isDirectory()) return null;
    const real = realpathSync.native(dir);
    const base = realpathSync.native(sessionDir);
    const rel = path.relative(base, real);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? dir : null;
  } catch {
    return null;
  }
}

/**
 * The builds a session's live notes keep for their replays, read from each note.json: build number to bytes. A deleted
 * note, or one whose recording is not available, keeps none.
 */
export function pinnedBuilds(sessionDir: string): Map<number, number> {
  const out = new Map<number, number>();
  let names: string[];
  try {
    names = readdirSync(path.join(sessionDir, 'notes'));
  } catch {
    return out;
  }
  for (const name of names) {
    if (!/^\d{1,3}$/.test(name)) continue;
    let note: unknown;
    try {
      note = JSON.parse(readFileSync(path.join(sessionDir, 'notes', name, 'note.json'), 'utf8'));
    } catch {
      continue;
    }
    if (!isRecord(note) || note.deleted || !isRecord(note.recording) || note.recording.status !== 'available') continue;
    const b = note.recording.build;
    if (!isRecord(b) || !Number.isSafeInteger(b.n) || (b.n as number) < 1) continue;
    out.set(b.n as number, isCount(b.bytes, Number.MAX_SAFE_INTEGER) ? b.bytes : 0);
  }
  return out;
}

const BUSY = Symbol('builds lock busy');

/**
 * Run `fn` holding the builds lock of a project's play folder (pins and prunes take it), or `busy` when another process
 * holds it past the wait: a prune then keeps every build, a note saves without a pin.
 */
export function withBuildsLock<T>(playDir: string, fn: () => T, busy: () => T): T {
  try {
    mkdirSync(playDir, { recursive: true });
    return withFileLock(path.join(playDir, LOCK_FILE), fn, {
      staleMs: LOCK_STALE_MS,
      waitMs: LOCK_WAIT_MS,
      unlocked: () => {
        throw BUSY;
      },
    });
  } catch (err) {
    if (err === BUSY) return busy();
    throw err;
  }
}

/**
 * Keep the frozen build `n` for a note (call it holding the builds lock, with the note's write after it): the build is
 * hashed and counted against the session's retention. `{ build }` when kept (already kept by another note: no new
 * count), or `{ status: 'source-unavailable', reason }`.
 */
export function pinBuild(root: string, sessionDir: string, n: number | null): { build: NonNullable<NoteRecording['build']> } | { status: 'source-unavailable'; reason: string } {
  if (n === null) return { status: 'source-unavailable', reason: 'the window did not say which build it was playing' };
  const dir = buildFolder(sessionDir, n);
  if (!dir || !existsSync(path.join(dir, 'index.html'))) return { status: 'source-unavailable', reason: `build ${n} is no longer in this session's folder` };
  let digest;
  try {
    digest = buildDigest(dir);
  } catch (err) {
    return { status: 'source-unavailable', reason: `build ${n} cannot be kept: ${plain(err instanceof Error ? err.message : err, 160)}` };
  }
  const pins = pinnedBuilds(sessionDir);
  const kept = { n, dir: toPosix(path.relative(root, dir)), hash: digest.hash, bytes: digest.bytes };
  if (pins.has(n)) return { build: kept };
  const total = [...pins.values()].reduce((s, b) => s + b, 0);
  if (pins.size + 1 > RETENTION.maxBuilds) return { status: 'source-unavailable', reason: `this session already keeps ${RETENTION.maxBuilds} builds for replays (its limit): this note's build ${n} is not kept` };
  if (total + digest.bytes > RETENTION.maxBytes) return { status: 'source-unavailable', reason: `keeping build ${n} would pass this session's ${Math.round(RETENTION.maxBytes / 1024 ** 3)} GB limit for builds kept for replays` };
  return { build: kept };
}

/**
 * The note's recording, decided and written beside the note (`noteDir` exists): with a checked trace and a pinned
 * build, recording.json (the trace with the session and build it came from) and status `available`; otherwise the status
 * and reason alone. Call it holding the builds lock, and write note.json right after.
 */
export function attachRecording(root: string, sessionDir: string, sessionId: string, noteDir: string, field: ReturnType<typeof parseRecordingField>, buildN: number | null, source: string | null = null): NoteRecording | null {
  if (field.kind === 'none') return null;
  const base = { schemaVersion: RECORDING_SCHEMA, sourceBuild: buildN } as const;
  if (field.kind === 'status') return { ...base, status: field.status, reason: field.reason, eventCount: 0, firstFrame: 0, lastFrame: field.frame };
  const t = field.trace;
  const counts = { eventCount: t.events.length, firstFrame: 0, lastFrame: t.final.f };
  const pin = pinBuild(root, sessionDir, buildN);
  if ('status' in pin) return { ...base, ...counts, status: pin.status, reason: pin.reason };
  const kept: Trace = { ...t, manifest: { ...t.manifest, session: sessionId, build: { n: pin.build.n, hash: pin.build.hash, source } } };
  const text = `${JSON.stringify(kept)}\n`;
  try {
    writeFileSync(path.join(noteDir, RECORDING_FILE), text);
  } catch (err) {
    return { ...base, ...counts, status: 'failed', reason: `recording.json could not be written: ${plain(err instanceof Error ? err.message : err, 160)}` };
  }
  return {
    ...base,
    ...counts,
    status: 'available',
    file: RECORDING_FILE,
    build: pin.build,
    trace: { sha256: createHash('sha256').update(text).digest('hex'), bytes: Buffer.byteLength(text) },
    ...(t.limitations?.length ? { limitations: t.limitations } : {}),
  };
}

const STATUSES: readonly RecordingStatus[] = ['available', 'incomplete', 'unsupported', 'source-unavailable', 'failed'];

/** A note's `recording` field as note.json holds it, each field checked; null for a note without one (or a damaged one). */
export function noteRecording(v: unknown): NoteRecording | null {
  if (!isRecord(v) || v.schemaVersion !== RECORDING_SCHEMA) return null;
  const status = STATUSES.find((x) => x === v.status);
  if (!status) return null;
  const count = (x: unknown) => (isCount(x, Number.MAX_SAFE_INTEGER) ? x : null);
  const b = v.build;
  const t = v.trace;
  const bn = isRecord(b) ? count(b.n) : null;
  const bb = isRecord(b) ? count(b.bytes) : null;
  const tb = isRecord(t) ? count(t.bytes) : null;
  return {
    schemaVersion: RECORDING_SCHEMA,
    status,
    ...(typeof v.reason === 'string' ? { reason: plain(v.reason) } : {}),
    ...(v.file === RECORDING_FILE ? { file: RECORDING_FILE } : {}),
    eventCount: count(v.eventCount) ?? 0,
    firstFrame: count(v.firstFrame) ?? 0,
    lastFrame: count(v.lastFrame),
    sourceBuild: count(v.sourceBuild),
    ...(isRecord(b) && bn !== null && bb !== null && typeof b.dir === 'string' && typeof b.hash === 'string' ? { build: { n: bn, dir: b.dir, hash: b.hash, bytes: bb } } : {}),
    ...(isRecord(t) && tb !== null && typeof t.sha256 === 'string' ? { trace: { sha256: t.sha256, bytes: tb } } : {}),
    ...(Array.isArray(v.limitations) ? { limitations: v.limitations.filter((l): l is string => typeof l === 'string').slice(0, 8).map((l) => plain(l)) } : {}),
  };
}

/** One line about a note's recording for the agent (`pixelriver play wait`, `notes --full`). */
export function recordingLine(rec: NoteRecording | null, session: string, n: number): string | null {
  if (!rec) return null;
  if (rec.status === 'available') {
    const lim = rec.limitations?.length ? ` Limitations: ${rec.limitations.join('; ')}.` : '';
    return `Input recording: available (${rec.eventCount} inputs, frames ${rec.firstFrame}-${rec.lastFrame}, build ${rec.sourceBuild} kept). Not yet replayed: pixelriver play replay ${n} --session ${session} runs it on that build and says whether the game's observations match; --current tries it on the game as it is now.${lim}`;
  }
  return `Input recording: ${rec.status} (${plain(rec.reason, 300)}). This note has no replay: reproduce it from the moment above.`;
}

// ------------------------------------------------------------------------------------------------- comparing

/** A field a checkpoint differs in: the recorded and the observed value, and the tolerance a number had. */
export type FieldDiff = { field: string; expected: Primitive | undefined; actual: Primitive | undefined; tolerance?: number };

/**
 * How `actual` differs from `expected`: numbers within the field's absolute tolerance (0 when none is declared) match;
 * strings, booleans and null match exactly; a field one side lacks differs.
 */
export function compareFingerprints(expected: Fingerprint, actual: Fingerprint, tolerance: Record<string, number> = {}): FieldDiff[] {
  const out: FieldDiff[] = [];
  for (const field of [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort()) {
    const e = Object.hasOwn(expected, field) ? expected[field] : undefined;
    const a = Object.hasOwn(actual, field) ? actual[field] : undefined;
    const tol = Object.hasOwn(tolerance, field) ? tolerance[field] : 0;
    if (typeof e === 'number' && typeof a === 'number') {
      if (Math.abs(a - e) > tol) out.push({ field, expected: e, actual: a, ...(tol ? { tolerance: tol } : {}) });
    } else if (e !== a) out.push({ field, expected: e, actual: a });
  }
  return out;
}
