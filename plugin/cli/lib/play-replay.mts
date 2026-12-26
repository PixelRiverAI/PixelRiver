// `pixelriver play replay <n>` and `pixelriver play export-replay <n> --name <name>` (./commands/play.mts): a playtest
// note's input recording (./play-recording.mts) replayed in a fresh browser context on the frozen build the note was
// played on (or, --current, on the game as it is now: a change investigation), every checkpoint compared
// (./replay-drive.mts), with a receipt and pictures under the note's replays/<run>/; and the recording exported as a
// scenario candidate whose {"inputs": …} step replays it through the game's own input adapter.
// Original-build outcomes: verified (the build ran to the note's moment and every declared observation matched),
// diverged (the first checkpoint that differed), incomplete, unsupported, source-missing (the build is gone or its
// files changed: never replaced by a newer build). --current reports matched or changed, never verified.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isoDateTime } from './dates.mts';
import { CliError } from './output.mts';
import { toPosix } from './paths.mts';
import { readNote, sessionDir } from './play.mts';
import { buildDigest, buildFolder, noteRecording, RECORDING_FILE } from './play-recording.mts';
import { driveReplay, readTrace } from './replay-drive.mts';
import { KitUnavailable, launchBrowser, servePreviewBuild, startLimit, waitForKit } from './kit-driver.mts';
import { PLAYWRIGHT_INSTALL_HINT, resolvePlaywright } from './resolve-playwright.mts';
import { startStaticServer } from './serve.mts';
import { SCENARIOS_DIR } from './kit.mts';
import type { Mismatch } from './replay-drive.mts';
import type { Trace } from './play-recording.mts';
import type { Page } from 'playwright';

export type ReplayOutcome = 'verified' | 'diverged' | 'incomplete' | 'unsupported' | 'source-missing' | 'matched' | 'changed';
/** A replay's receipt (receipt.json): what ran, on which build and trace, where, what it compared and found. */
export type ReplayReceipt = {
  schemaVersion: 1;
  session: string;
  note: number;
  mode: 'original' | 'current';
  run: string;
  at: string;
  outcome?: ReplayOutcome;
  reason?: string;
  elapsedMs?: number;
  trace?: { file: string; sha256: string; savedSha256: string | null; changedSinceNote: boolean | null; inputs: number; frames: number; checkpoints: number };
  build?: { n: number; dir: string; recordedHash: string; hash?: string } | { current: true; dir: string; source: string; reused: boolean };
  environment?: { browser: string; viewport: { w: number; h: number; dpr: number }; seed: number; platform: string; node: string };
  checkpoints?: { compared: number; recorded: number };
  firstMismatch?: Mismatch;
  notes?: string[];
  limitations?: string[];
  artifacts?: Record<string, string>;
};
/** What a test may put in place of the preview build or Playwright, or look at the replay's page once it ran. */
export type ReplayDeps = {
  servePreview?: typeof servePreviewBuild;
  resolvePlaywright?: typeof resolvePlaywright;
  inspect?: (page: Page) => Promise<unknown>;
};

const plain = (v: unknown, max = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const message = (err: unknown) => plain(err instanceof Error ? err.message : err, 300);
const show = (v: unknown) => (v === undefined ? '(missing)' : JSON.stringify(v));

/** The words for one mismatch: where, and what differed. */
function mismatchWords(m: Mismatch) {
  const where = m.at === 'final' ? `the note's moment (frame ${m.frame})` : `the checkpoint after frame ${m.frame}`;
  const seq = m.seq.recorded !== m.seq.replayed ? `; ${m.seq.recorded} inputs were recorded before it, ${m.seq.replayed} replayed` : '';
  const fields = m.fields.slice(0, 6).map((f) => `${f.field} recorded ${show(f.expected)}, replayed ${show(f.actual)}${f.tolerance ? ` (tolerance ${f.tolerance})` : ''}`).join('; ');
  return `${where}: ${fields || 'the same observations'}${m.fields.length > 6 ? `; and ${m.fields.length - 6} more fields` : ''}${seq}`;
}

/**
 * Replay note `n` of session `id`. Writes notes/<n>/replays/<run>/receipt.json (and final.png, and mismatch.png with
 * mismatch-state.json at the first mismatch). The original build's replay exits 0 only when verified; --current exits 0
 * when it ran to the end (matched or changed).
 */
export async function replayNote(root: string, id: string, n: number, { current = false, env = process.env, deps = {} }: { current?: boolean; env?: Record<string, string | undefined>; deps?: ReplayDeps } = {}) {
  const note = readNote(root, id, n);
  if (!note || note.deleted) throw new CliError(`there is no note ${n} in playtest session ${id}${note?.deleted ? ' (the player deleted it)' : ''}`, 1, { error: { code: 'play-note-missing', fix: 'pixelriver play notes lists them' } });
  const t0 = Date.now();
  const sdir = sessionDir(root, id);
  const noteDir = path.join(sdir, 'notes', String(n));
  const run = `${isoDateTime().replace(/[-:]/g, '').replace(/\.\d+/, '')}-${randomBytes(2).toString('hex')}`;
  const outDir = path.join(noteDir, 'replays', run);
  mkdirSync(outDir, { recursive: true });
  const rel = (p: string) => toPosix(path.relative(root, p));
  const mode = current ? 'current' : 'original';
  const receipt: ReplayReceipt = { schemaVersion: 1, session: id, note: n, mode, run, at: isoDateTime() };
  const artifacts: Record<string, string> = {};
  const done = (outcome: ReplayOutcome, reason: string | null, words: string) => {
    Object.assign(receipt, { outcome, ...(reason ? { reason } : {}), elapsedMs: Date.now() - t0, artifacts });
    const file = path.join(outDir, 'receipt.json');
    writeFileSync(file, `${JSON.stringify(receipt, null, 2)}\n`);
    const ok = current ? outcome === 'matched' || outcome === 'changed' : outcome === 'verified';
    const at = [artifacts.mismatch, artifacts.state].filter(Boolean).join(' and ');
    const text = `${words}\nReceipt: ${rel(file)}${artifacts.final ? `; final frame: ${artifacts.final}` : ''}${at ? `; at the first mismatch: ${at}` : ''}.`;
    return { data: { ...receipt, outcome, receipt: rel(file) }, text, ...(ok ? {} : { exitCode: 1 }) };
  };
  const head = `Replay of note ${n} (session ${id}) ${current ? 'on the game as it is now (mode current, a change investigation: never original-build verification)' : 'on the build it was played on'}`;
  const rec = noteRecording(note.recording);
  if (!rec) return done('unsupported', 'this note has no input recording (sent before recording existed, or not about a moment of the game)', `${head}: UNSUPPORTED: this note has no input recording.`);
  if (rec.status !== 'available') {
    const outcome: ReplayOutcome = rec.status === 'source-unavailable' ? 'source-missing' : rec.status === 'unsupported' ? 'unsupported' : 'incomplete';
    return done(outcome, rec.reason ?? rec.status, `${head}: ${outcome.toUpperCase()}: the note's recording is ${rec.status} (${plain(rec.reason)}).`);
  }
  let read;
  try {
    read = readTrace(path.join(noteDir, RECORDING_FILE));
  } catch (err) {
    return done('incomplete', `the recording file cannot be replayed: ${message(err)}`, `${head}: INCOMPLETE: the recording file cannot be replayed (${message(err)}).`);
  }
  const trace: Trace = read.trace;
  const changedSinceNote = rec.trace ? rec.trace.sha256 !== read.sha256 : null;
  receipt.trace = { file: rel(path.join(noteDir, RECORDING_FILE)), sha256: read.sha256, savedSha256: rec.trace?.sha256 ?? null, changedSinceNote, inputs: trace.events.length, frames: trace.final.f, checkpoints: trace.checkpoints.length + 1 };
  let url: string;
  let stop: () => Promise<void>;
  if (!current) {
    const b = rec.build;
    if (!b) return done('source-missing', 'the note names no kept build', `${head}: SOURCE-MISSING: the note names no kept build.`);
    const dir = buildFolder(sdir, b.n);
    receipt.build = { n: b.n, dir: b.dir, recordedHash: b.hash };
    if (!dir || !existsSync(path.join(dir, 'index.html'))) return done('source-missing', `build ${b.n} is no longer in the session's folder`, `${head}: SOURCE-MISSING: build ${b.n} is gone, and a replay never runs a newer build in its place.`);
    let hash;
    try {
      hash = buildDigest(dir).hash;
    } catch (err) {
      return done('source-missing', `build ${b.n} cannot be read: ${message(err)}`, `${head}: SOURCE-MISSING: build ${b.n} cannot be read (${message(err)}).`);
    }
    receipt.build = { n: b.n, dir: b.dir, recordedHash: b.hash, hash };
    if (hash !== b.hash || (trace.manifest.build && trace.manifest.build.hash !== b.hash)) return done('source-missing', `build ${b.n} changed since the note was saved (its files hash to ${hash}, the note recorded ${b.hash})`, `${head}: SOURCE-MISSING: build ${b.n}'s files changed since the note was saved, so it is not the build the note was played on.`);
    const srv = await startStaticServer(dir);
    url = srv.url;
    stop = () => srv.close();
  } else {
    const prev = await (deps.servePreview ?? servePreviewBuild)({ root, env });
    url = prev.url;
    stop = prev.stop;
    receipt.build = { current: true, dir: rel(prev.servedDir), source: prev.build.key, reused: prev.build.reused };
  }
  try {
    const pw = (deps.resolvePlaywright ?? resolvePlaywright)(root, { env, game: true });
    if (!pw) throw new CliError(PLAYWRIGHT_INSTALL_HINT, 1, { error: { code: 'playwright-missing' } });
    const vp = trace.manifest.viewport;
    const browser = await launchBrowser(pw, root);
    try {
      receipt.environment = { browser: browser.version(), viewport: vp, seed: trace.manifest.seed, platform: process.platform, node: process.version };
      // a fresh context: nothing of the player's browser (storage, cookies) reaches the replay; the game gets only the
      // settings its adapter declared, from the recording
      const context = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: vp.dpr });
      const page = await context.newPage();
      const at = new URL('/', url);
      at.search = `playtest=1&playtest-seed=${trace.manifest.seed}&playtest-paused=1`;
      await page.goto(at.href);
      try {
        await waitForKit(page, startLimit(root));
      } catch (err) {
        if (err instanceof KitUnavailable) return done('unsupported', message(err), `${head}: UNSUPPORTED: ${message(err)}`);
        throw err;
      }
      const r = await driveReplay(page, trace, {
        allowControls: current,
        onMismatch: async () => {
          await page.screenshot({ path: path.join(outDir, 'mismatch.png') });
          artifacts.mismatch = rel(path.join(outDir, 'mismatch.png'));
        },
      });
      // A refused recording never started. Capturing the loading screen as its final frame
      // would mislabel the picture and a capture failure would hide the refusal.
      if (r.status !== 'unsupported') {
        await page.screenshot({ path: path.join(outDir, 'final.png') });
        artifacts.final = rel(path.join(outDir, 'final.png'));
        if (deps.inspect) await deps.inspect(page);
      }
      receipt.checkpoints = { compared: r.compared, recorded: trace.checkpoints.length + 1 };
      if (r.notes.length) receipt.notes = r.notes;
      if (trace.limitations?.length) receipt.limitations = trace.limitations;
      const changed = changedSinceNote ? ' (the recording file differs from the one saved with the note)' : '';
      if (r.status === 'incomplete' || r.status === 'unsupported') return done(r.status, r.reason, `${head}: ${r.status.toUpperCase()}: ${r.reason}.`);
      if (r.status === 'mismatch') {
        writeFileSync(path.join(outDir, 'mismatch-state.json'), `${JSON.stringify({ mismatch: r.mismatch, state: r.state }, null, 2)}\n`);
        artifacts.state = rel(path.join(outDir, 'mismatch-state.json'));
        receipt.firstMismatch = r.mismatch;
        if (current) return done('changed', null, `${head}: CHANGED: the game's observations first differ from the recording at ${mismatchWords(r.mismatch)}${changed}. After a fix this may be expected: check that it is the change the note asked for.`);
        return done('diverged', null, `${head}: DIVERGED at ${mismatchWords(r.mismatch)}${changed}. The build the note was played on did not reproduce its own recording: look for input it does not record, Math.random or wall-clock time in the game's steps (the receipt lists the inputs nearby).`);
      }
      const all = `all ${r.compared} checkpoints matched (${trace.events.length} inputs over ${trace.final.f} frames, ${Math.round((Date.now() - t0) / 100) / 10} s)${changed}`;
      if (current) return done('matched', null, `${head}: MATCHED: ${all}. The game as it is now still does what the note recorded (or the fix leaves these observations alone).`);
      return done('verified', null, `${head}: VERIFIED: ${all}. This verifies the observations the game declares (its fingerprint), not every hidden state or pixel.${r.notes.length ? ` Note: ${r.notes.join('; ')}.` : ''}`);
    } finally {
      await browser.close().catch(() => {});
    }
  } finally {
    await stop().catch(() => {});
  }
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * Export note `n`'s recording as a scenario candidate: the input fixture pixelriver/scenarios/inputs/<name>.json (the
 * trace, as the note kept it) and pixelriver/scenarios/candidates/<name>.json, a script that replays it through the
 * game's input adapter ({"inputs": { file, sha256 }}) and takes a picture. It asserts nothing, and the gate reads only
 * the files directly in pixelriver/scenarios/, so it proves nothing until an agent gives it an expect and moves it there.
 * Never overwrites.
 */
export function exportReplay(root: string, id: string, n: number, name: string) {
  if (!NAME_RE.test(name)) throw new CliError(`--name "${plain(name, 60)}" is not a scenario file name (lowercase letters, digits and dashes, up to 64)`, 1, { error: { code: 'usage' } });
  const note = readNote(root, id, n);
  if (!note || note.deleted) throw new CliError(`there is no note ${n} in playtest session ${id}`, 1, { error: { code: 'play-note-missing', fix: 'pixelriver play notes lists them' } });
  const rec = noteRecording(note.recording);
  if (!rec || rec.status !== 'available') throw new CliError(`note ${n} has no replayable input recording${rec ? ` (${rec.status}: ${plain(rec.reason)})` : ''}`, 1, { error: { code: 'play-no-recording' } });
  const source = path.join(sessionDir(root, id), 'notes', String(n), RECORDING_FILE);
  let read;
  try {
    read = readTrace(source);
  } catch (err) {
    throw new CliError(`note ${n}'s recording cannot be exported: ${message(err)}`, 1, { error: { code: 'play-no-recording' } });
  }
  const scen = toPosix(SCENARIOS_DIR);
  const inputsRel = `${scen}/inputs/${name}.json`;
  const candidateRel = `${scen}/candidates/${name}.json`;
  const taken = [inputsRel, candidateRel, `${scen}/${name}.json`].filter((p) => existsSync(path.join(root, ...p.split('/'))));
  if (taken.length) throw new CliError(`${taken.join(' and ')} already exist${taken.length === 1 ? 's' : ''}: an export never overwrites`, 1, { error: { code: 'export-exists', fix: 'pick another --name' } });
  const text = `${JSON.stringify(read.trace)}\n`;
  const fixture = path.join(root, ...inputsRel.split('/'));
  mkdirSync(path.dirname(fixture), { recursive: true });
  writeFileSync(fixture, text, { flag: 'wx' });
  const sha256 = readTrace(fixture).sha256;
  const vp = read.trace.manifest.viewport;
  const candidate = {
    name,
    seed: read.trace.manifest.seed,
    steps: [{ viewport: { size: `${vp.w}x${vp.h}`, frames: 0 } }, { inputs: { file: inputsRel, sha256 } }, { screenshot: `${name}-end` }],
  };
  const file = path.join(root, ...candidateRel.split('/'));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(candidate, null, 2)}\n`, { flag: 'wx' });
  const text2 = [
    `Exported note ${n}'s recording (${read.trace.events.length} inputs over ${read.trace.final.f} frames) as a scenario candidate: ${candidateRel}, with its input fixture ${inputsRel} (sha256 ${sha256}).`,
    'It asserts nothing yet, and no gate runs it: a gate reads only the files directly in pixelriver/scenarios/, never its candidates/ folder.',
    `Run it: pixelriver playtest script ${candidateRel} --preview (the inputs step replays the recording through the game's input adapter from the run's start).`,
    `To promote it: add an "expect" that fails on the bug (and a "proves"), show it failing before your fix and passing after, then move it to ${scen}/${name}.json and run pixelriver scenario run ${name}.`,
  ].join('\n');
  return { data: { session: id, note: n, candidate: candidateRel, inputs: inputsRel, sha256 }, text: text2 };
}
