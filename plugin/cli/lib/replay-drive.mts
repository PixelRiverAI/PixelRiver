// Driving an input recording's replay in a game page through the playtest kit (window.__playtest.recording), shared by
// `pixelriver play replay` (./play-replay.mts) and a script's or scenario's {"inputs": …} step (./kit-driver.mts). The
// page is a fresh one opened paused (it stops the moment the game is ready: the fresh run's boundary) with the
// recording's seed and view size; the kit hands each recorded input to the game's input adapter at its frame boundary as
// the clock steps, so the steps here are batched freely: one checkpoint interval at a time, which lets a mismatch be
// caught (and photographed) at the checkpoint where it shows. What the page answers is checked before it is used.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from './guards.mts';
import { checkTrace, compareFingerprints, fingerprintOf, RECORDING_LIMITS } from './play-recording.mts';
import { capabilityInPage, replayBeginInPage, replayFinishInPage, replayObservedInPage, replayStateInPage, replayStopInPage, replayTickInPage } from './replay-drive.page.mjs';
import type { FieldDiff, Fingerprint, Trace, TraceEvent } from './play-recording.mts';
import type { Page } from 'playwright';

/** How long one page call may take (a tick of one checkpoint interval, a read). */
const CALL_MS = 60_000;
/** The largest input fixture an {"inputs": …} step reads (a trace's limit, and room for its session and build). */
const MAX_FIXTURE_BYTES = RECORDING_LIMITS.maxBytes + 256 * 1024;

/** Where a replay first differed from the recording: the checkpoint, its input sequence on both sides, the fields. */
export type Mismatch = { frame: number; at: 'checkpoint' | 'final'; seq: { recorded: number; replayed: number }; fields: FieldDiff[]; nearby: TraceEvent[] };
export type DriveResult =
  | { status: 'match'; compared: number; frames: number; notes: string[]; mathRandom?: number }
  | { status: 'mismatch'; compared: number; frames: number; notes: string[]; mismatch: Mismatch; state: unknown }
  | { status: 'incomplete' | 'unsupported'; compared: number; frames: number; notes: string[]; reason: string };

function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`the page did not answer ${what} within ${Math.round(ms / 1000)} s`)), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err)).split('\n')[0].slice(0, 300);
const text = (v: unknown, fallback: string) => (typeof v === 'string' && v ? v.slice(0, 400) : fallback);
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);
/** A page's answer that is not the kit's: the run cannot go on. */
class PageAnswer extends Error {}
const bad = (what: string): never => {
  throw new PageAnswer(`the page answered ${what} with something that is not the playtest kit's reply`);
};

/** The recorded inputs around frame `f` (the last ten up to it): what a mismatch report shows beside the fields. */
const nearby = (trace: Trace, f: number) => trace.events.filter((e) => e[1] >= f - RECORDING_LIMITS.checkpointEvery && e[1] <= f).slice(-10);

/** One checkpoint the page read: its frame, input sequence, and fingerprint or why there is none. */
type Observed = { f: number; s: number; fp: Fingerprint | null; error: string | null };
function observedOf(v: unknown): { list: Observed[]; next: number; fault: string | null } {
  if (!isRecord(v) || v.ok !== true || !Array.isArray(v.list)) return bad('observed()');
  const next = count(v.next) ?? bad('observed()');
  const list = v.list.map((o: unknown): Observed => {
    if (!isRecord(o)) return bad('observed()');
    const f = count(o.f) ?? bad('observed()');
    const s = count(o.s) ?? bad('observed()');
    if (typeof o.error === 'string') return { f, s, fp: null, error: o.error.slice(0, 400) };
    return { f, s, fp: fingerprintOf(o.fp) ?? bad('a fingerprint'), error: null };
  });
  return { list, next, fault: typeof v.fault === 'string' ? v.fault.slice(0, 400) : null };
}

/**
 * Replay `trace` on `page` (opened paused, at the fresh run's boundary) to its end and compare each checkpoint with the
 * recording, in order: the first whose input sequence or fingerprint differs is the `mismatch` (with the game's state
 * there; `onMismatch` runs while the page still shows that frame), and the replay goes on to the end; a game that stops,
 * a missing checkpoint, an input never delivered or `deadline` (ms since the epoch) passing is `incomplete`; what the
 * build cannot replay (no adapter, another one, other controls unless `allowControls`) is `unsupported`. A replay that
 * stops before its end leaves the page's replay mode (the kit's stop()), so a script's later steps act on the game.
 */
export async function driveReplay(page: Page, trace: Trace, opts: DriveOptions = {}): Promise<DriveResult> {
  const run = { replaying: false };
  const r = await drive(page, trace, opts, run);
  if (!run.replaying) return r;
  const stuck = await within(page.evaluate(replayStopInPage), CALL_MS, 'stop()').then(
    (v: unknown) => (isRecord(v) && v.ok === true ? null : text(isRecord(v) ? v.error : undefined, 'stop() was answered with something that is not the playtest kit\'s reply')),
    (err: unknown) => message(err),
  );
  if (stuck === null) return r;
  const why = `the page could not leave replay mode, so it ignores live input: ${stuck}`;
  return { status: 'incomplete', compared: r.compared, frames: r.frames, notes: r.notes, reason: 'reason' in r ? `${r.reason}; ${why}` : why };
}

type DriveOptions = { allowControls?: boolean; onMismatch?: ((frame: number) => Promise<unknown>) | null; deadline?: number | null };

/** driveReplay's run; `run.replaying` while the page is in replay mode (from replay() until finish() answers). */
async function drive(page: Page, trace: Trace, { allowControls = false, onMismatch = null, deadline = null }: DriveOptions, run: { replaying: boolean }): Promise<DriveResult> {
  const notes: string[] = [];
  let compared = 0;
  let frames = 0;
  const stop = (status: 'incomplete' | 'unsupported', reason: string): DriveResult => ({ status, compared, frames, notes, reason });
  try {
    const cap: unknown = await within(page.evaluate(capabilityInPage), CALL_MS, 'the kit check');
    if (!isRecord(cap)) return bad('the kit check');
    if (cap.ok !== true) return stop('unsupported', text(cap.error, 'the page has no input recording'));
    const begun: unknown = await within(page.evaluate(replayBeginInPage, { trace, allowControls }), CALL_MS, 'replay()');
    if (!isRecord(begun)) return bad('replay()');
    if (begun.ok !== true) return stop(begun.status === 'incomplete' ? 'incomplete' : 'unsupported', text(begun.error, 'the kit refused the replay'));
    run.replaying = true;
    if (Array.isArray(begun.notes)) notes.push(...begun.notes.filter((n): n is string => typeof n === 'string').map((n) => n.slice(0, 300)));
    const tolerance = trace.manifest.tolerance;
    const expected = new Map(trace.checkpoints.map((c) => [c.f, c]));
    const end = trace.final.f;
    let next = 0;
    const seen: { first: { mismatch: Mismatch; state: unknown } | null } = { first: null };
    const mismatch = async (m: Mismatch) => {
      if (seen.first) return;
      const state: unknown = await within(page.evaluate(replayStateInPage), CALL_MS, 'state()').catch((err: unknown) => ({ error: message(err) }));
      seen.first = { mismatch: m, state };
      if (onMismatch) await onMismatch(m.frame);
    };
    while (frames < end) {
      if (deadline !== null && Date.now() > deadline) return stop('incomplete', `the run's time ran out at frame ${frames} of ${end}`);
      const n = Math.min(RECORDING_LIMITS.checkpointEvery - (frames % RECORDING_LIMITS.checkpointEvery), end - frames);
      const t: unknown = await within(page.evaluate(replayTickInPage, n), CALL_MS, `tick(${n})`);
      if (!isRecord(t)) return bad(`tick(${n})`);
      if (t.ok !== true) return stop('incomplete', `the game stopped near frame ${frames}: ${text(t.error, 'tick() refused')}`);
      // tick() answers the page's own clock: the replay counts its frames from the boundary, as the trace does
      if (count(t.frames) !== n) return bad(`tick(${n})`);
      frames += n;
      const read = observedOf(await within(page.evaluate(replayObservedInPage, next), CALL_MS, 'observed()'));
      next = read.next;
      if (read.fault) return stop('incomplete', read.fault);
      for (const o of read.list) {
        if (o.error !== null || !o.fp) return stop('incomplete', `the fingerprint at frame ${o.f} could not be read: ${o.error ?? 'none came back'}`);
        const want = expected.get(o.f);
        if (!want) return stop('incomplete', `the recording has no checkpoint at frame ${o.f}, which every run of it reads`);
        compared += 1;
        const fields = compareFingerprints(want.fp, o.fp, tolerance);
        if (fields.length || o.s !== want.s) await mismatch({ frame: o.f, at: 'checkpoint', seq: { recorded: want.s, replayed: o.s }, fields, nearby: nearby(trace, o.f) });
      }
    }
    const fin: unknown = await within(page.evaluate(replayFinishInPage), CALL_MS, 'finish()');
    if (!isRecord(fin)) return bad('finish()');
    if (fin.ok !== true) return stop('incomplete', text(fin.error, 'finish() refused'));
    run.replaying = false;
    if (typeof fin.fault === 'string') return stop('incomplete', fin.fault.slice(0, 400));
    const left = count(fin.left) ?? bad('finish()');
    if (left) return stop('incomplete', `${left} recorded inputs were never delivered`);
    const fp = fingerprintOf(fin.fp);
    if (typeof fin.error === 'string' || !fp) return stop('incomplete', `the final fingerprint could not be read: ${text(fin.error, 'none came back')}`);
    if (compared !== expected.size) return stop('incomplete', `the replay read ${compared} of the recording's ${expected.size} checkpoints`);
    const mathRandom = count(fin.mathRandom);
    if (mathRandom) notes.push(`the game called Math.random ${mathRandom} times during its steps (not the kit's seeded random)`);
    compared += 1;
    const finalFrame = count(fin.frame) ?? bad('finish()');
    const finalSeq = count(fin.seq) ?? bad('finish()');
    const fields = compareFingerprints(trace.final.fp, fp, tolerance);
    if (fields.length || finalSeq !== trace.final.s) await mismatch({ frame: finalFrame, at: 'final', seq: { recorded: trace.final.s, replayed: finalSeq }, fields, nearby: nearby(trace, finalFrame) });
    if (seen.first) return { status: 'mismatch', compared, frames, notes, mismatch: seen.first.mismatch, state: seen.first.state };
    return { status: 'match', compared, frames, notes, ...(mathRandom ? { mathRandom } : {}) };
  } catch (err) {
    return stop('incomplete', err instanceof PageAnswer ? err.message : `the replay was interrupted: ${message(err)}`);
  }
}

/** A trace file read back and checked (a note's recording.json, a scenario's input fixture), with its sha256. */
export function readTrace(file: string): { trace: Trace; sha256: string; bytes: number } {
  const st = statSync(file);
  if (!st.isFile()) throw new Error(`${path.basename(file)} is not a file`);
  if (st.size > MAX_FIXTURE_BYTES) throw new Error(`${path.basename(file)} is ${Math.round(st.size / 1024)} KB, over the ${Math.round(MAX_FIXTURE_BYTES / 1024)} KB a trace may be`);
  const data = readFileSync(file);
  let raw: unknown;
  try {
    raw = JSON.parse(data.toString('utf8'));
  } catch {
    throw new Error(`${path.basename(file)} is not JSON`);
  }
  return { trace: checkTrace(raw), sha256: createHash('sha256').update(data).digest('hex'), bytes: data.length };
}

/**
 * A script's or scenario's {"inputs": { "file", "sha256" }} step: the input fixture (project-relative, the content hash
 * it was exported with) replayed through the game's own input adapter from the run's start, within the run's time left
 * (`timeLeftMs`). The fingerprints are compared and reported, never graded: what the run proves is its own `expect`.
 */
export async function inputsStep(page: Page, step: { file: string; sha256: string }, root: string, timeLeftMs: number | null = null): Promise<{ ok: false; error: string } | { ok: true; frames: number; inputs: number; compared: string; notes?: string[] }> {
  const abs = path.resolve(root, ...step.file.split('/'));
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return { ok: false, error: `inputs: ${step.file} is outside the game folder` };
  let read;
  try {
    read = readTrace(abs);
  } catch (err) {
    return { ok: false, error: `inputs: ${step.file} cannot be replayed: ${message(err)}` };
  }
  if (read.sha256 !== step.sha256) return { ok: false, error: `inputs: ${step.file} is not the file this step was made with (its sha256 is ${read.sha256}, the step names ${step.sha256})` };
  const r = await driveReplay(page, read.trace, { allowControls: true, deadline: timeLeftMs === null ? null : Date.now() + timeLeftMs });
  if ('reason' in r) return { ok: false, error: `inputs: ${r.status}: ${r.reason}` };
  const compared = r.status === 'match' ? `the game's observations matched the recording at all ${r.compared} checkpoints` : `the game's observations first differ from the recording at frame ${r.mismatch.frame} (${r.mismatch.fields.map((f) => f.field).join(', ') || 'input sequence'})`;
  return { ok: true, frames: r.frames, inputs: read.trace.events.length, compared, ...(r.notes.length ? { notes: r.notes } : {}) };
}
