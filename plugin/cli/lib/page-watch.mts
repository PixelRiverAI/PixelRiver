// What a browser run records about a page besides its pixels: console and page errors (with the URL a console
// error points at), failed requests (status >= 400, or no answer), audio (which files were fetched, decoded and
// started, music apart from sound effects, before or after the first input, and whether music came back after a
// pause), the game's named code-made sounds (window.__gameSounds / window.__gameSfx), the WebGL renderer, audio
// coverage against the audio files the game ships, legibility (the smallest text and tap target on screen), the UI
// system counts (distinct font sizes, families, button looks, panel radii and animation times of the DOM UI), the stub
// gamepad for pad steps, pixel scale (how crisply a pixel-art canvas is shown), and the GL probe (draws, textures,
// render targets, the program log and texture uploads) with the capture diagnostics and time split built on it.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { toPosix } from './paths.mts';
import { isPhoneSize } from './viewports.mts';
import { shaderInfo } from './gl-programs.mts';
import { count as countOf } from './output.mts';
import { mergeMixReadings, mixLevels, mixLine } from './audio-mix.mts';
import { installMixProbe } from './mix-probe.mjs';
import { errorMessage, field } from './guards.mts';
// the probes whose text ships into the page, typed by page-watch.page.d.mts (which also declares the window globals
// they create)
import { audioProbe, audioStatsProbe, captureProbe, glProbe, legibilityProbe, padInfo, padStub, rendererProbe, targetProbe, uiSystemProbe } from './page-watch.page.mjs';
import type { Browser, Page } from 'playwright';
import type { AudioProbeStats, GlSnapshot, UiSystemReading } from './page-watch.page.mjs';

export type { AudioProbeStats, GlCounts, GlProgramLog, GlSnapshot, LegibilityReading, PadChange, UiSystemReading } from './page-watch.page.mjs';

export const AUDIO_EXT = /\.(mp3|ogg|oga|wav|m4a|aac|flac|opus|weba)$/i;
const MAX_FAILED = 50;

/**
 * The audio probe as an init script (see audioProbe), with the mix probe beside it (mix-probe.mjs installMixProbe: the
 * mix at the speakers and when each named sound started).
 */
export const AUDIO_PROBE_SCRIPT = `(${audioProbe.toString()})();(${installMixProbe.toString()})(window);`;

/** Console warnings that are Chromium's own driver noise, never the game's ("[.WebGL-0x…]GL Driver Message (OpenGL, Performance, …): GPU stall due to ReadPixels"). */
export const WARNING_NOISE = [/GL Driver Message/i, /GPU stall due to ReadPixels/i];
/** Unique console warnings kept per page (each with its count). */
const MAX_WARNINGS = 100;

/**
 * Engine warnings that mean a broken or missing asset or animation: Phaser's "Texture has no frame", "Missing texture",
 * a loader's "Failed to process file", and audio that would not decode. The done gate blocks on these only; every other
 * warning is reported and never blocks.
 */
export const ASSET_WARNING_PATTERNS = Object.freeze([/has no frame/i, /missing texture/i, /failed to process file/i, /unable to decode audio/i, /decodeAudioData/i, /audio (?:file )?(?:decode|decoding) (?:failed|error)/i, /EncodingError/]);

/**
 * WebGL calls the browser refused (a draw, texture or framebuffer that did nothing): Chromium's "[.WebGL-0x…]
 * GL_INVALID_VALUE: glTexStorage2D: …", "WebGL: INVALID_OPERATION: useProgram: program not valid", an incomplete
 * framebuffer, and the "too many errors" cut-off. Reported and marked, never blocking (their rate across engines is not
 * measured yet). CONTEXT_LOST is left out: three.js logs it on dispose (forceContextLoss).
 */
export const GL_ERROR_PATTERNS = Object.freeze([/\bGL_INVALID_[A-Z_]+/, /WebGL: INVALID_[A-Z_]+/, /Framebuffer is incomplete/i, /WebGL: too many errors/i]);
/** Chromium's per-context prefix ("[.WebGL-0x15dc0042bc00]"): one error from several contexts, sizes or pages is one text. */
const WEBGL_PREFIX = /^\[\.WebGL-0x[0-9a-f]+\]\s*/i;

/** A console warning with how many times it was logged (watchPage's consoleWarnings, mergeWarnings's entries). */
export type ConsoleWarning = { text: string; count: number };
/** One warning list as the merges read it (a run's consoleWarnings, or a saved report's). */
export type WarningList = ReadonlyArray<{ text?: unknown; count?: number } | null | undefined> | null | undefined;

/** Add a console warning to a deduplicated list ({ text, count }), dropping driver noise. */
function addWarning(list: ConsoleWarning[], raw: string, max = MAX_WARNINGS) {
  if (WARNING_NOISE.some((re) => re.test(raw))) return;
  const text = raw.replace(WEBGL_PREFIX, '[.WebGL] ');
  const same = list.find((w) => w.text === text);
  if (same) same.count += 1;
  else if (list.length < max) list.push({ text, count: 1 });
}

/** What watchPage collects (a failed request seen again counts up in `count`). */
export type PageWatch = { consoleErrors: string[]; consoleWarnings: ConsoleWarning[]; pageErrors: string[]; failedRequests: Array<{ url: string; status?: number; error?: string; count?: number }>; audioRequests: Array<{ url: string; status: number }> };

/**
 * Collect errors, warnings and failed requests from a page as it runs. `consoleWarnings` are unique texts with counts
 * (Chromium's GL driver messages left out).
 */
export function watchPage(page: Page, { maxErrors = 100, textLength = 500 } = {}): PageWatch {
  const w: PageWatch = { consoleErrors: [], consoleWarnings: [], pageErrors: [], failedRequests: [], audioRequests: [] };
  page.on('console', (m) => {
    const type = m.type();
    if (type === 'warning') {
      addWarning(w.consoleWarnings, String(m.text()).slice(0, textLength));
      return;
    }
    if (type !== 'error' || w.consoleErrors.length >= maxErrors) return;
    let text = m.text();
    try {
      const at = m.location?.()?.url;
      if (at && !text.includes(at)) text = `${text} (${at})`;
    } catch {
      // no location
    }
    w.consoleErrors.push(text.slice(0, textLength));
  });
  page.on('pageerror', (e) => {
    if (w.pageErrors.length < maxErrors) w.pageErrors.push(String(e?.message ?? e).slice(0, textLength));
  });
  // The same failure again (a reload, a second size) counts up instead of adding a line.
  const fail = (entry: PageWatch['failedRequests'][number]) => {
    const same = w.failedRequests.find((f) => f.url === entry.url && f.status === entry.status && f.error === entry.error);
    if (same) same.count = (same.count ?? 1) + 1;
    else if (w.failedRequests.length < MAX_FAILED) w.failedRequests.push(entry);
  };
  page.on('response', (r) => {
    try {
      const url = r.url();
      const status = r.status();
      if (status >= 400) fail({ url, status });
      let pathname = '';
      try {
        pathname = new URL(url).pathname;
      } catch {
        // not a URL
      }
      const type = r.headers()['content-type'] ?? '';
      if ((AUDIO_EXT.test(pathname) || /^audio\//i.test(type)) && w.audioRequests.length < 500) w.audioRequests.push({ url, status });
    } catch {
      // the page closed
    }
  });
  page.on('requestfailed', (req) => {
    try {
      const url = req.url();
      if (/^data:|^blob:/i.test(url)) return;
      const error = req.failure()?.errorText ?? 'failed';
      if (/ERR_ABORTED/i.test(error)) return; // navigation or a cancelled media range request: not a broken file
      fail({ url, error });
      if (AUDIO_EXT.test(new URL(url).pathname) && w.audioRequests.length < 500) w.audioRequests.push({ url, status: 0 });
    } catch {
      // the page closed
    }
  });
  return w;
}

/** Several warning lists (one per size, scenario or run) as one: counts add up per text, most frequent first. */
export function mergeWarnings(lists: ReadonlyArray<WarningList> | null | undefined) {
  const out: ConsoleWarning[] = [];
  for (const list of lists ?? []) {
    for (const w of list ?? []) {
      if (!w || typeof w.text !== 'string') continue;
      const same = out.find((x) => x.text === w.text);
      if (same) same.count += w.count ?? 1;
      else out.push({ text: w.text, count: w.count ?? 1 });
    }
  }
  return out.sort((a, b) => b.count - a.count);
}

/** The asset and animation warnings of a list (ASSET_WARNING_PATTERNS): what the done gate blocks on. */
export function assetWarnings(list: readonly ConsoleWarning[] | null | undefined) {
  return (list ?? []).filter((w) => ASSET_WARNING_PATTERNS.some((re) => re.test(w.text)));
}

/** The GL errors of a warning list (GL_ERROR_PATTERNS): reported and marked, never blocking. */
export function glErrors<W extends { text: string } | null | undefined>(list: readonly W[] | null | undefined) {
  return (list ?? []).filter((w) => typeof w?.text === 'string' && GL_ERROR_PATTERNS.some((re) => re.test(w.text)));
}

const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * "console warnings: 3 unique (top 3: "Texture has no frame kid-witch -3" x94; …)", or null without any. An asset or
 * animation warning is marked: it blocks the done gate. GL errors are marked too, and never block.
 */
export function warningsLine(list: WarningList) {
  const all = mergeWarnings([list]);
  if (!all.length) return null;
  const assets = assetWarnings(all);
  const gl = glErrors(all);
  const top = all.slice(0, 3).map((w) => `"${clip(w.text.replace(/\s+/g, ' ').trim())}" x${w.count}`).join('; ');
  return (
    `console warnings: ${all.length} unique (top ${Math.min(3, all.length)}: ${top})` +
    `${assets.length ? `; ${assets.length} asset/animation warning${assets.length === 1 ? '' : 's'} (blocks done: fix the missing frame, texture or file)` : ''}` +
    `${gl.length ? `; ${gl.length} GL error${gl.length === 1 ? '' : 's'} (WebGL calls the browser refused: a draw, texture or framebuffer did nothing, so the frame is missing something; fix them)` : ''}`
  );
}

/** The stub gamepad as an init script (see padStub). */
export const PAD_INIT_SCRIPT = `(${padStub.toString()})();`;

/** The page's gamepad facts (padInfo), or null when the page cannot answer (closed, navigating). */
export async function readPadInfo(page: Page) {
  try {
    return await page.evaluate(padInfo);
  } catch {
    return null;
  }
}

/**
 * The gamepad line of a report: "gamepad: emulated standard pad (1 connected, mapping standard), page focus yes; real
 * controller: not tested". A stub pad is never a real controller: only `device:` evidence (a real pad pressed in the
 * play window, or the owner's report) proves one. null without facts.
 */
export function padInfoLine(info: { pageFocus: boolean | null; visibility?: string; pads: number; mappings: string[]; emulated: boolean } | null) {
  if (!info) return null;
  const what = info.emulated ? 'emulated standard pad' : info.pads ? 'a connected pad' : 'no pad connected';
  const mapping = info.mappings?.length ? `, mapping ${[...new Set(info.mappings)].join('/')}` : '';
  const focus = info.pageFocus === null ? 'unknown' : info.pageFocus ? 'yes' : 'no';
  const hidden = info.visibility && info.visibility !== 'visible' ? `, tab ${info.visibility}` : '';
  return `gamepad: ${what} (${info.pads} connected${mapping}), page focus ${focus}${hidden}; real controller: not tested (only device: evidence proves one)`;
}

// --- pixel scale ----------------------------------------------------------------------------------------

/** How far from a whole number a pixel scale may be and still count as whole (sub-pixel layout rounding). */
const SCALE_SLACK = 0.02;

/**
 * The pixel scale of a canvas on screen: CSS size x device pixel ratio / backing size, per axis. A pixel-art game is
 * crisp only when both are the same whole number (each art pixel is k x k device pixels); 1.6 draws pixels 1 and 2
 * device pixels wide in turn. null without a sized canvas.
 * @param canvas CSS box + backing size
 */
export function pixelScale(canvas: { width: number; height: number; pixelWidth: number; pixelHeight: number } | null, dpr: number = 1): { x: number; y: number; crisp: boolean; cssWidth: number; cssHeight: number; pixelWidth: number; pixelHeight: number; dpr: number } | null {
  if (!canvas || !(canvas.pixelWidth > 0) || !(canvas.pixelHeight > 0) || !(canvas.width > 0) || !(canvas.height > 0)) return null;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const x = r2((canvas.width * dpr) / canvas.pixelWidth);
  const y = r2((canvas.height * dpr) / canvas.pixelHeight);
  const whole = (s: number) => s >= 1 - SCALE_SLACK && Math.abs(s - Math.round(s)) <= SCALE_SLACK;
  return { x, y, crisp: whole(x) && whole(y) && Math.round(x) === Math.round(y), cssWidth: r2(canvas.width), cssHeight: r2(canvas.height), pixelWidth: canvas.pixelWidth, pixelHeight: canvas.pixelHeight, dpr };
}

/** "pixel scale 1.6 (CSS 1280 px x DPR 1 / backing 800 px)"; both axes when they differ. */
export function pixelScaleText(s: NonNullable<ReturnType<typeof pixelScale>>) {
  const axis = (scale: number, css: number, px: number) => `${scale} (CSS ${css} px x DPR ${s.dpr} / backing ${px} px)`;
  return s.x === s.y ? `pixel scale ${axis(s.x, s.cssWidth, s.pixelWidth)}` : `pixel scale ${axis(s.x, s.cssWidth, s.pixelWidth)} wide, ${axis(s.y, s.cssHeight, s.pixelHeight)} high`;
}

/**
 * The pixel-crispness check of the pixel-art trait over readings `[{ size, scale }]` (one or more per size): an error
 * per size whose scale is not one whole number on both axes.
 */
export function crispnessErrors(readings: ReadonlyArray<{ size?: unknown; scale?: ReturnType<typeof pixelScale> } | null | undefined> | null | undefined): string[] {
  const out = [];
  const seen = new Set();
  for (const r of readings ?? []) {
    if (!r?.scale || r.scale.crisp) continue;
    const key = `${r.size}:${r.scale.x}:${r.scale.y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(`${r.size}: ${pixelScaleText(r.scale)} is not a whole number, so art pixels render at uneven sizes (the pixel-art trait needs a whole-number scale: size the canvas backing at CSS size x DPR / k for a whole k, pixel-art.md section 3)`);
  }
  return out;
}

/**
 * Read the in-page audio probe plus the game's named code-made sounds (null when there is neither). The PixelRiver starters
 * publish those in production too (no kit needed): `window.__gameSounds` = the declared names, `window.__gameSfx` =
 * { name: times started }; `named` is { sounds: string[] | null, counts }.
 */
export function readAudioStats(page: Page) {
  return page
    .evaluate(audioStatsProbe)
    .catch(() => null);
}

/**
 * The audio state right now (after a visibility step): each AudioContext's state, the music edges the probe saw
 * (`paused` = paused and not started again yet) and the game's `<html data-music>` signal.
 */
export function readAudioState(page: Page) {
  return page
    .evaluate(async () => {
      const a = window.__pixelriverAudio;
      // The step's existing read deadline also bounds the browser's audio acknowledgement.
      await a?.tabAudioReady?.();
      const el = document.documentElement;
      const signal = el ? el.getAttribute('data-music') : null;
      if (!a) return { probe: false, signal };
      const m = a.music || {};
      return { probe: true, contexts: Array.isArray(a.contextStates) ? [...a.contextStates] : [], musicStarts: m.starts || 0, pauses: m.pauses || 0, resumes: m.resumes || 0, paused: Boolean(m.pending), signal };
    })
    .catch(() => null);
}

/** Add up named-sound readings: counts add, the declared lists join in order (null when no reading had a list). */
function mergeNamed(list: ReadonlyArray<{ sounds?: unknown; counts?: unknown } | null | undefined>) {
  const parts = list.filter(Boolean) as Array<{ sounds?: unknown; counts?: unknown }>;
  if (!parts.length) return null;
  const counts: Record<string, number> = {};
  let sounds: string[] | null = null;
  for (const p of parts) {
    for (const [k, v] of Object.entries(p.counts ?? {})) counts[k] = (counts[k] ?? 0) + v;
    if (Array.isArray(p.sounds)) {
      sounds ??= [];
      // the names are strings: the probe keeps only strings (page-watch.page.mjs:430) and namedBlock copies them
      // (page-watch.mts:466) into the reports namedSoundCoverage reads; not checked here
      for (const s of p.sounds as string[]) if (!sounds.includes(s)) sounds.push(s);
    }
  }
  return { sounds, counts };
}

/** One document's reading as readAudioStats gives it: the probe's counters, the game's named sounds, the mix and the sound log. */
export type AudioRaw = Partial<AudioProbeStats> & { named?: { sounds: string[] | null; counts: Record<string, number> }; mix?: unknown; soundLog?: unknown };
/** Several documents' readings added up (mergeAudioRaw): the counters it saw, and the per-file maps and music always. */
export type MergedAudioRaw = AudioRaw & Pick<AudioProbeStats, 'decoded' | 'byUrl' | 'music' | 'firstGestureMs'>;
/** The audio probe's counters: the fields of its reading that are numbers (firstGestureMs, a time or null, is none). */
type AudioCounter = { [K in keyof AudioProbeStats]: AudioProbeStats[K] extends number ? K : never }[keyof AudioProbeStats];

/**
 * Add up the probe readings of several documents of one run (a reload or goto starts a new one): counters add,
 * per-file maps merge, the first input time is the first one seen.
 */
export function mergeAudioRaw(list: ReadonlyArray<AudioRaw | null | undefined>) {
  const parts = list.filter(Boolean) as AudioRaw[];
  if (!parts.length) return null;
  if (parts.length === 1) return parts[0];
  // the mix readings join (blocks, peaks, each sound's levels); a document's start times stay with it
  const mix = mergeMixReadings(parts.map((p: { mix?: unknown }) => p.mix));
  const out: MergedAudioRaw = { decoded: {}, byUrl: {}, music: { starts: 0, firstMs: null, firstAfterGestureMs: null, mediaBefore: 0, mediaAfter: 0, bufferBefore: 0, bufferAfter: 0, signalBefore: 0, signalAfter: 0, pauses: 0, resumes: 0, pending: false }, firstGestureMs: null, ...(mix ? { mix } : {}) };
  const named = mergeNamed(parts.map((p) => p.named));
  if (named) out.named = named;
  for (const p of parts) {
    // a number field of a reading other than firstGestureMs is one of the probe's counters (audioProbe's stats,
    // page-watch.page.mjs:23, copied by audioStatsProbe); the check does not prove k is one
    for (const [k, v] of Object.entries(p)) if (typeof v === 'number' && k !== 'firstGestureMs') out[k as AudioCounter] = (out[k as AudioCounter] ?? 0) + v;
    if (out.firstGestureMs === null && p.firstGestureMs !== null && p.firstGestureMs !== undefined) out.firstGestureMs = p.firstGestureMs;
    for (const [url, d] of Object.entries(p.decoded ?? {})) {
      const cur = (out.decoded[url] ??= { ok: 0, failed: 0 });
      cur.ok += d.ok;
      cur.failed += d.failed;
    }
    for (const [url, s] of Object.entries(p.byUrl ?? {})) {
      const cur = (out.byUrl[url] ??= { starts: 0, music: false, via: s.via, firstMs: s.firstMs, beforeGesture: 0, afterGesture: 0 });
      cur.starts += s.starts;
      cur.music ||= s.music;
      cur.beforeGesture += s.beforeGesture;
      cur.afterGesture += s.afterGesture;
    }
    const m: Partial<AudioProbeStats['music']> = p.music ?? {};
    for (const k of ['starts', 'mediaBefore', 'mediaAfter', 'bufferBefore', 'bufferAfter', 'signalBefore', 'signalAfter', 'pauses', 'resumes'] as const) out.music[k] += m[k] ?? 0;
    if (out.music.firstMs === null) out.music.firstMs = m.firstMs ?? null;
    if (out.music.firstAfterGestureMs === null) out.music.firstAfterGestureMs = m.firstAfterGestureMs ?? null;
    out.music.pending = Boolean(m.pending);
  }
  return out;
}

/** A same-origin URL as its decoded path ("/assets/jump.mp3"); other URLs as they are. */
export function urlPath(url: string, pageUrl: string) {
  try {
    const u = new URL(url);
    const base = pageUrl ? new URL(pageUrl) : null;
    if (!base || u.origin === base.origin) return decodeURIComponent(u.pathname);
    return url;
  } catch {
    return String(url);
  }
}

/**
 * The audio probe's reading as summarizeAudio reads it: audioProbe's stats (readAudioStats, which adds the game's named
 * sounds), or several documents' readings added up (mergeAudioRaw, which keeps only the counters it saw).
 */
export type AudioReading = {
  contexts?: number; contextsBeforeGesture?: number; resumeCalls?: number; soundStarts?: number; mediaPlays?: number; bufferStarts?: number;
  synthStarts?: number; untrackedBufferStarts?: number; sfxStarts?: number; firstGestureMs?: number | null;
  decoded?: Record<string, { ok: number; failed: number }>;
  byUrl?: Record<string, { starts: number; music: boolean; afterGesture: number }>;
  music?: {
    starts?: number; firstMs?: number | null; firstAfterGestureMs?: number | null; mediaBefore?: number; mediaAfter?: number; bufferBefore?: number;
    bufferAfter?: number; signalBefore?: number; signalAfter?: number; pauses?: number; resumes?: number;
  };
  named?: { sounds: string[] | null; counts: Record<string, number> };
  /** The mix probe's reading (mix-probe.mjs; audio-mix.mts mixLevels reads it). */
  mix?: unknown;
};

/** One audio file of an audio block: fetched, its lowest HTTP status (0: no answer), decoded, started, music or sfx. */
export type AudioFile = { url: string; requested: boolean; status: number | null; decoded: number; decodeFailed: number; starts: number; kind: 'music' | 'sfx' | null; afterGesture: number };
/** The report's audio block (summarizeAudio): without a probe reading, only contextCreated, soundStarts, files and warnings. */
export type AudioBlock = {
  contextCreated: boolean; soundStarts: number; files: AudioFile[]; warnings: string[];
  mediaPlays?: number; bufferStarts?: number; synthStarts?: number; untrackedBufferStarts?: number; sfxStarts?: number;
  music?: { starts: number; firstMs: number | null; startedAfterFirstInput: boolean | null; pauses: number; resumedAfterPause: boolean | null };
  firstInputMs?: number | null;
  named?: ReturnType<typeof namedBlock>;
  mix?: NonNullable<ReturnType<typeof mixLevels>>;
};

/**
 * The report's audio block from the probe and the audio requests. `contextCreated` and `soundStarts` keep their
 * meaning; the rest says which files were fetched, decoded and started, and what a real browser would do differently
 * (this browser lets audio play without a gesture).
 */
export function summarizeAudio(raw: AudioReading | null, audioRequests: Array<{ url: string; status: number }> = [], pageUrl: string): AudioBlock {
  if (!raw) return { contextCreated: false, soundStarts: 0, files: [], warnings: [] };
  const files = new Map<string, AudioFile>();
  const file = (url: string) => {
    const key = urlPath(url, pageUrl);
    if (!files.has(key)) files.set(key, { url: key, requested: false, status: null, decoded: 0, decodeFailed: 0, starts: 0, kind: null, afterGesture: 0 });
    return files.get(key)!;
  };
  for (const r of audioRequests) {
    const f = file(r.url);
    f.requested = true;
    if (f.status === null || f.status === 0 || (r.status && r.status < f.status)) f.status = r.status;
  }
  for (const [url, d] of Object.entries(raw.decoded ?? {})) {
    if (url === '(untracked)') continue;
    const f = file(url);
    f.decoded += d.ok;
    f.decodeFailed += d.failed;
  }
  for (const [url, s] of Object.entries(raw.byUrl ?? {})) {
    const f = file(url);
    f.starts += s.starts;
    f.afterGesture += s.afterGesture;
    f.kind = s.music ? 'music' : 'sfx';
  }
  const list = [...files.values()].sort((a, b) => a.url.localeCompare(b.url));
  const m: NonNullable<AudioReading['music']> = raw.music ?? {};
  const gesture = raw.firstGestureMs ?? null;
  const music = {
    starts: m.starts ?? 0,
    firstMs: m.firstMs ?? null,
    startedAfterFirstInput: !((m.starts ?? 0) > 0) || gesture === null ? null : (m.firstAfterGestureMs ?? null) !== null,
    pauses: m.pauses ?? 0,
    resumedAfterPause: (m.pauses ?? 0) > 0 ? (m.resumes ?? 0) > 0 : null,
  };
  const warnings = [];
  if ((raw.contexts ?? 0) > 0 && raw.contextsBeforeGesture === raw.contexts && (raw.resumeCalls ?? 0) === 0 && gesture !== null && (raw.bufferStarts ?? 0) + (raw.synthStarts ?? 0) > 0) {
    warnings.push('every AudioContext was made before the first input and resume() was never called: a real browser keeps it suspended, so Web Audio stays silent (call resume() on the first input)');
  }
  if ((m.mediaBefore ?? 0) > 0 && !(m.mediaAfter ?? 0) && !(m.bufferAfter ?? 0) && !(m.bufferBefore ?? 0) && !(m.signalAfter ?? 0) && gesture !== null) {
    warnings.push('music started with HTMLMediaElement.play() only before the first input: a real browser blocks that play() (autoplay policy), so the music never starts; start it on an input');
  }
  if (music.resumedAfterPause === false) warnings.push('music was paused or stopped and never started again');
  const failedDecode = list.filter((f) => f.decodeFailed > 0 && f.decoded === 0);
  if (failedDecode.length) warnings.push(`${countOf(failedDecode.length, 'audio file')} failed to decode: ${failedDecode.slice(0, 5).map((f) => f.url).join(', ')}`);
  const missing = list.filter((f) => f.status !== null && (f.status >= 400 || f.status === 0));
  if (missing.length) warnings.push(`${countOf(missing.length, 'audio file')} could not be loaded: ${missing.slice(0, 5).map((f) => `${f.url} (${f.status || 'failed'})`).join(', ')}`);
  return {
    contextCreated: (raw.contexts ?? 0) > 0,
    soundStarts: raw.soundStarts ?? 0,
    mediaPlays: raw.mediaPlays ?? 0,
    bufferStarts: raw.bufferStarts ?? 0,
    synthStarts: raw.synthStarts ?? 0,
    untrackedBufferStarts: raw.untrackedBufferStarts ?? 0,
    sfxStarts: raw.sfxStarts ?? 0,
    music,
    firstInputMs: gesture,
    files: list,
    warnings,
    ...(raw.named ? { named: namedBlock(raw.named) } : {}),
    // the mix at the speakers (sound made in code has no file to level), when the tap read anything
    ...withMix(raw.mix, raw.mediaPlays ?? 0),
  };
}

/**
 * `{ mix }` for summarizeAudio when the mix probe read the output at least once, else nothing. `mediaPlays`: the
 * run's media element plays, which the tap hears only when the game routes them through Web Audio.
 */
function withMix(raw: unknown, mediaPlays: number) {
  const mix = mixLevels(raw, { mediaPlays });
  return mix ? { mix } : {};
}

/** A named-sound reading as the report's `audio.named`: declared names (null without a list), counts, never played. */
function namedBlock(n: { sounds: unknown; counts?: Record<string, number> }) {
  const counts = { ...(n.counts ?? {}) };
  const played = Object.keys(counts).filter((k) => counts[k] > 0);
  const declared = Array.isArray(n.sounds) ? [...new Set(n.sounds)] : null;
  return {
    declared,
    counts,
    started: declared ? declared.filter((s) => counts[s] > 0).length : played.length,
    neverPlayed: declared ? declared.filter((s) => !(counts[s] > 0)) : [],
    undeclared: declared ? played.filter((s) => !declared.includes(s)) : [],
  };
}

/**
 * Named-sound coverage merged over several audio blocks (one per size): `declared` is how many names the game
 * declared (null when it publishes no window.__gameSounds list), `started` how many of them played. null when no block
 * has named sounds. `declared` given (the newest run's list): only those names count; the others any block declared
 * are `retired`.
 */
export function namedSoundCoverage(blocks: ReadonlyArray<unknown> | null | undefined, { declared = undefined }: { declared?: string[] | null } = {}) {
  const named = (blocks ?? []).map(namedOf).filter((n): n is { declared?: unknown; counts?: unknown } => n !== null);
  if (!named.length) return null;
  const merged = mergeNamed(named.map((n) => ({ sounds: n.declared, counts: n.counts })));
  if (!merged) return null;
  // `declared`: the list the newest build publishes; a name only older runs declared (renamed or removed since) is
  // `retired`, neither counted nor missing
  const every: string[] | null = merged.sounds;
  if (declared !== undefined && declared !== null && every) merged.sounds = [...declared];
  const b = namedBlock(merged);
  const retired = declared && every ? every.filter((s) => !declared.includes(s)) : [];
  return { declared: b.declared ? b.declared.length : null, started: b.started, neverPlayed: b.neverPlayed, undeclared: b.undeclared.filter((s) => !retired.includes(s)), ...(declared !== undefined ? { retired } : {}), counts: b.counts };
}

/** An audio block's named-sound reading (`named`), or null. */
function namedOf(b: unknown): { declared?: unknown; counts?: unknown } | null {
  return b !== null && typeof b === 'object' && 'named' in b && b.named !== null && typeof b.named === 'object' ? b.named : null;
}

/**
 * The `audioCoverage` block of a report: the shipped audio files against what played (or `error` when there is no local
 * game folder to list them from), plus `named` (the game's named sounds, merged across sizes) when it publishes them.
 */
export function coverageReport({ shipped, blocks = [], error }: { shipped: ReturnType<typeof shippedAudio>; blocks?: Parameters<typeof mergeAudioFiles>[0]; error?: string }) {
  const named = namedSoundCoverage(blocks);
  const base = shipped ? audioCoverage(shipped, mergeAudioFiles(blocks)) : { error: error ?? 'no local game folder to list shipped audio from' };
  return named ? { ...base, named } : base;
}

/** The "audio coverage:" text lines of a coverage block (see coverageReport). */
type CoverageSummary = (ReturnType<typeof audioCoverage> | { error: string }) & { named?: ReturnType<typeof namedSoundCoverage> };
export function coverageLines(c: CoverageSummary | null | undefined) {
  if (!c) return [];
  const list = (a: readonly unknown[]) => `${a.slice(0, 8).join(', ')}${a.length > 8 ? ` (+${a.length - 8} more)` : ''}`;
  const n = c.named;
  const lines = [];
  if ('error' in c) lines.push(`audio coverage: ${c.error}`);
  else if (c.shipped === 0) {
    lines.push(`audio coverage: no shipped audio files (${c.source})${n ? '' : '; the game publishes no named sound list (window.__gameSounds), so sounds made in code are not covered'}`);
  } else {
    const fb = c.fallbacks ?? [];
    const what = fb.length ? `shipped sounds started (${c.source}; ${c.shippedFiles ?? c.shipped + fb.length} files, a sound in several formats counted once)` : `shipped audio files started (${c.source})`;
    lines.push(`audio coverage: ${c.started}/${c.shipped} ${what}${c.neverStarted.length ? `; never started: ${list(c.neverStarted)}` : ''}`);
    const unrequested = c.neverRequested.filter((f) => c.neverStarted.includes(f));
    if (unrequested.length && unrequested.length < c.neverStarted.length) lines.push(`audio coverage: never even fetched: ${list(unrequested)}`);
    if (fb.length) lines.push(`audio coverage: ${countOf(fb.length, 'format fallback')} not played, untested here (this browser plays the first format it supports): ${list(fb.map((f) => f.file))}`);
  }
  if (n) {
    if (n.declared !== null) lines.push(`audio coverage: ${n.started} of ${n.declared} named sounds started${n.neverPlayed.length ? `; never played: ${list(n.neverPlayed)}` : ''}`);
    else lines.push(`audio coverage: ${countOf(n.started, 'named sound')} started (window.__gameSfx): ${list(Object.keys(n.counts).filter((k) => n.counts[k] > 0))}; no window.__gameSounds list to compare with`);
    if (n.undeclared.length) lines.push(`audio coverage: played but not in window.__gameSounds: ${list(n.undeclared)}`);
  }
  return lines;
}

/** Merge several audio blocks (one per size or run) into one file list for coverage. */
export function mergeAudioFiles(blocks: ReadonlyArray<{ files?: readonly AudioFile[] } | null | undefined>) {
  const files = new Map<string, AudioFile>();
  for (const b of blocks) {
    for (const f of b?.files ?? []) {
      const cur: AudioFile = files.get(f.url) ?? { url: f.url, requested: false, status: null, decoded: 0, decodeFailed: 0, starts: 0, kind: null, afterGesture: 0 };
      cur.requested ||= f.requested;
      // the lowest HTTP status that answered; 0 (no answer) only while nothing answered (summarizeAudio's rule)
      if (f.status !== null && (cur.status === null || cur.status === 0 || (f.status && f.status < cur.status))) cur.status = f.status;
      cur.decoded += f.decoded;
      cur.decodeFailed += f.decodeFailed;
      cur.starts += f.starts;
      cur.afterGesture += f.afterGesture ?? 0;
      cur.kind ??= f.kind;
      files.set(f.url, cur);
    }
  }
  return [...files.values()];
}

function walk(root: string, rel: string, out: string[]) {
  let entries;
  try {
    entries = readdirSync(path.join(root, rel), { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(root, r, out);
    } else if (e.isFile() && AUDIO_EXT.test(e.name)) out.push(r);
  }
}

/**
 * The audio files the game ships, each with the URL path it is served at: every audio file in the served build
 * folder; or, for a dev server, public/ (served at /) and src/ (served at /src/). `sources`: the files are the game's
 * own source files (no bundler named them, so no name carries a bundler hash). In a build folder a file that is also
 * in the game's public/ at the same path was copied there under its own name, so it is marked `source: true`.
 * @returns null when there is nothing local to read
 */
export function shippedAudio({ servedDir, projectDir }: { servedDir?: string | null; projectDir?: string | null }): { source: string; files: Array<{ file: string; urlPath: string; source?: true }>; sources?: true } | null {
  if (servedDir && existsSync(servedDir) && servedDir !== projectDir) {
    const out: string[] = [];
    walk(servedDir, '', out);
    const copied = (f: string) => Boolean(projectDir) && existsSync(path.join(projectDir!, 'public', f));
    return { source: toPosix(path.relative(projectDir ?? servedDir, servedDir)) || '.', files: out.map((f) => ({ file: f, urlPath: f, ...(copied(f) ? { source: true } : {}) })) };
  }
  if (!projectDir) return null;
  const pub: string[] = [];
  walk(path.join(projectDir, 'public'), '', pub);
  const src: string[] = [];
  walk(path.join(projectDir, 'src'), '', src);
  const loose: string[] = [];
  if (servedDir === projectDir) walk(projectDir, '', loose);
  const files = [
    ...pub.map((f) => ({ file: `public/${f}`, urlPath: f })),
    ...src.map((f) => ({ file: `src/${f}`, urlPath: `src/${f}` })),
    ...loose.filter((f) => !f.startsWith('public/') && !f.startsWith('src/')).map((f) => ({ file: f, urlPath: f })),
  ];
  return { source: 'public/ and src/', files, sources: true };
}

/**
 * A bundler hash at the end of a file stem: Rollup/Vite "-" + 8 base64url characters, or webpack/Parcel "." or "-" + 8 to
 * 32 hex characters. It must hold a digit or a capital letter, so a plain word ("music-gameplay") is never taken for one.
 */
const HASH_SUFFIX = /[-.]([A-Za-z0-9_-]{8}|[0-9a-f]{8,32})$/;

/**
 * "jump-4f3a2b1c.mp3" → { stem: "jump", ext: ".mp3", hashed: true }; "music-gameplay.mp3" → { stem: "music-gameplay", … }.
 * `hashes: false`: the name is a source file's, never stripped.
 */
function splitName(name: string, { hashes = true }: { hashes?: boolean } = {}) {
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot).toLowerCase() : '';
  const m = hashes ? HASH_SUFFIX.exec(base) : null;
  if (m && m.index > 0 && /[0-9A-Z]/.test(m[1])) return { base, stem: base.slice(0, m.index), ext, hashed: true };
  return { base, stem: base, ext, hashed: false };
}

// split always returns at least one part, so pop() always gives a string
const baseName = (p: string) => p.split('/').pop()!;

/** Strip a bundler hash from a file name (the same rule soundKeys uses): "jump-4f3a2b1c.mp3" → "jump.mp3". */
export const unhashed = (name: string) => {
  const n = splitName(name);
  return n.hashed ? `${n.stem}${n.ext}` : name;
};

/**
 * The sound each shipped file belongs to: files in one folder with the same stem and different audio extensions
 * (jump.ogg and jump.mp3, or the hashed build copies jump-4f3a2b1c.ogg and jump-9d8e7f6a.mp3) are one sound. A stem
 * matches only between files that both carry a bundler hash or both carry none, and two files with the same extension
 * are never one sound: when a stripped "hash" would join them it was part of the name, so those files keep it.
 * Source files (`sources`, and any file under public/ or src/) carry no bundler hash: only the names a bundler gave
 * in a build folder are stripped, so two source sounds that share a prefix ("sfx-explode1.ogg", "sfx-powerup2.mp3")
 * stay two, in the game's folder and as the copies of public/ files in its build.
 * The one same-stem format-fallback rule: a run's coverage (audioCoverage here) and the union over runs
 * (audio-coverage.mts unionCoverage) both group files with it.
 * @param [opts] `sources`: true when every file is a source file (shippedAudio's
 *   `sources`), or the set of the files that are (a build folder's `source: true` files)
 * @returns one key per file
 */
export function soundKeys(files: string[], { sources = false }: { sources?: boolean | Set<string> } = {}): string[] {
  const named = files.map((file) => {
    const dir = file.slice(0, file.lastIndexOf('/') + 1);
    const source = sources === true || (sources instanceof Set && sources.has(file)) || /^(?:public|src)\//.test(file);
    const n = splitName(baseName(file), { hashes: !source });
    return { ext: n.ext, key: `${dir}${n.stem}${n.hashed ? '#' : ''}`.toLowerCase(), whole: `${dir}${n.base}`.toLowerCase() };
  });
  const seen = new Set();
  const clash = new Set();
  for (const n of named) {
    const k = `${n.key}\n${n.ext}`;
    if (seen.has(k)) clash.add(n.key);
    seen.add(k);
  }
  return named.map((n) => (clash.has(n.key) ? n.whole : n.key));
}

/**
 * Coverage of the shipped audio files by what a run played. A shipped file matches a played URL by its served path, by
 * its file name (a page served under a base path), or as the source of a hashed build copy ("jump.mp3" for
 * "/assets/jump-4f3a2b1c.mp3", when that copy is not itself a shipped file). Files that are one sound in several formats
 * (see soundKeys) count once: started when any of them played, and the others are listed in `fallbacks` (a format this
 * browser never needed, so untested here: Chromium plays the first format it supports). `shipped`, `started` and
 * `neverStarted` count sounds; `files` keeps one row per file.
 */
export function audioCoverage(shipped: { source: string; files: Array<{ file: string; urlPath: string; source?: true }>; sources?: true }, played: ReturnType<typeof mergeAudioFiles>) {
  const byPath = new Map(played.map((f) => [f.url.replace(/^\/+/, ''), f]));
  const shippedNames = new Set(shipped.files.map((s) => baseName(s.urlPath)));
  const byName = new Map<string, AudioFile>();
  const bySource = new Map<string, AudioFile>();
  for (const f of played) {
    const name = baseName(f.url);
    if (!byName.has(name)) byName.set(name, f);
    const n = splitName(name);
    if (n.hashed && !shippedNames.has(name) && !bySource.has(n.stem + n.ext)) bySource.set(n.stem + n.ext, f);
  }
  const rows = shipped.files.map((s) => {
    const name = baseName(s.urlPath);
    const hit = byPath.get(s.urlPath) ?? byName.get(name) ?? bySource.get(name) ?? null;
    return { file: s.file, requested: Boolean(hit?.requested || hit?.decoded || hit?.starts), decoded: hit?.decoded ?? 0, started: hit?.starts ?? 0, kind: hit?.kind ?? null };
  });
  const keys = soundKeys(rows.map((r) => r.file), { sources: shipped.sources === true || new Set(shipped.files.filter((s) => s.source).map((s) => s.file)) });
  const sounds = new Map<string, typeof rows>();
  rows.forEach((r, i) => {
    if (!sounds.has(keys[i])) sounds.set(keys[i], []);
    sounds.get(keys[i])!.push(r);
  });
  const fallbacks = [];
  const neverStarted = [];
  const neverRequested = [];
  let started = 0;
  for (const group of sounds.values()) {
    const played = group.find((r) => r.started > 0);
    if (played) {
      started += 1;
      for (const r of group) if (r !== played && r.started === 0) fallbacks.push({ file: r.file, for: played.file });
      continue;
    }
    neverStarted.push(group[0].file);
    if (group.every((r) => !r.requested)) neverRequested.push(group[0].file);
    for (const r of group.slice(1)) fallbacks.push({ file: r.file, for: group[0].file });
  }
  return {
    source: shipped.source,
    shipped: sounds.size,
    started,
    neverStarted,
    neverRequested,
    ...(fallbacks.length ? { fallbacks, shippedFiles: rows.length } : {}),
    files: rows,
  };
}

/** One text line for an audio block. */
export function audioLine(a: AudioBlock | null | undefined) {
  if (!a) return 'audio: not measured';
  const parts = [`context ${a.contextCreated ? 'created' : 'NOT created'}`, `${countOf(a.soundStarts, 'sound start')}`];
  if (a.files?.length) parts.push(`${a.files.filter((f) => f.starts > 0).length}/${countOf(a.files.length, 'file')} fetched ${a.files.length === 1 ? 'was' : 'were'} started`);
  if (a.music) parts.push(a.music.starts ? `music: ${countOf(a.music.starts, 'start')}${a.music.startedAfterFirstInput === false ? ' (none after the first input)' : ''}${a.music.resumedAfterPause === false ? ', NOT resumed after a pause' : a.music.resumedAfterPause ? ', resumed after a pause' : ''}` : 'music: none started');
  if (a.synthStarts) parts.push(`${countOf(a.synthStarts, 'synth start')}`);
  if (a.named) parts.push(a.named.declared ? `named sounds: ${a.named.started} of ${a.named.declared.length} started` : `${countOf(a.named.started, 'named sound')} started`);
  if (a.mix) parts.push(`mix at the speakers: ${mixLine(a.mix)}`);
  return `audio: ${parts.join(', ')}`;
}

// --- legibility -----------------------------------------------------------------------------------------

/** Text smaller than this (CSS px on screen) at a phone size gets a warning. */
export const MIN_TEXT_PX = 12;
/** A tap target with a side shorter than this (CSS px) at a phone size gets a warning. */
export const MIN_TARGET_PX = 44;

/** The target probe as an init script (see targetProbe). */
export const TARGET_PROBE_SCRIPT = `(${targetProbe.toString()})();`;

/**
 * One legibility reading of the page as it is now, tagged `at` (a screenshot name, "title", "end"); null on failure.
 * The reading also carries `ui`, the UI-system values of the same screen (uiSystemProbe), when the page gave them.
 */
export async function readLegibility(page: Page, at: string) {
  const r = await page.evaluate(legibilityProbe, { minText: MIN_TEXT_PX, minTarget: MIN_TARGET_PX }).catch(() => null);
  if (!r) return null;
  const ui = await page.evaluate(uiSystemProbe, { maxElements: UI_SYSTEM_MAX_ELEMENTS }).catch(() => null);
  return { at, ...r, ...(ui ? { ui } : {}) };
}

const pxText = (n: number) => String(Math.round(n * 10) / 10);

/** One reading of readLegibility: the legibility reading tagged `at`, with the UI-system reading of the same screen. */
export type LegibilityRead = NonNullable<Awaited<ReturnType<typeof readLegibility>>>;

/**
 * A run's legibility block from its readings: the smallest text and target over all of them (with where), `canvas`
 * when a canvas covered part of the screen (its text is not measured), and warnings for text under MIN_TEXT_PX or a
 * target under MIN_TARGET_PX in readings taken at a phone size. null without a reading.
 */
export function mergeLegibility(readings: ReadonlyArray<LegibilityRead | null | undefined> | null | undefined) {
  const list = (readings ?? []).filter((r) => r && r.text && r.targets) as LegibilityRead[];
  if (!list.length) return null;
  const smallest = <K extends 'text' | 'targets'>(rs: readonly LegibilityRead[], key: K) => {
    let best: (NonNullable<LegibilityRead[K]['min']> & { at: string; size: string }) | null = null;
    for (const r of rs) {
      const m = r[key].min;
      if (m && (!best || m.px < best.px)) best = { ...m, at: r.at, size: `${r.width}x${r.height}` };
    }
    return best;
  };
  const under = (key: 'text' | 'targets') => Math.max(0, ...list.map((r) => r[key].under ?? 0));
  const text = smallest(list, 'text');
  const targets = smallest(list, 'targets');
  const phone = list.filter((r) => isPhoneSize(r.width, r.height));
  const warnings = [];
  const pt = smallest(phone, 'text');
  if (pt && pt.px < MIN_TEXT_PX) warnings.push(`text under ${MIN_TEXT_PX} px at a phone size: ${pxText(pt.px)} px ("${pt.text}", ${pt.el}, at ${pt.at}, ${pt.size})`);
  const pg = smallest(phone, 'targets');
  if (pg && pg.px < MIN_TARGET_PX) warnings.push(`tap target under ${MIN_TARGET_PX} px at a phone size: ${pg.width}x${pg.height} px (${pg.el}${pg.text ? ` "${pg.text}"` : ''}, at ${pg.at}, ${pg.size})`);
  return {
    phone: phone.length > 0,
    text: text ? { ...text, under: under('text') } : null,
    targets: targets ? { ...targets, under: under('targets') } : null,
    canvas: list.some((r) => r.canvas),
    readings: list.length,
    warnings,
  };
}

/** The "legibility:" line of a block, then one line per warning; `label` names the size. */
export function legibilityLines(b: ReturnType<typeof mergeLegibility> | undefined, label = '') {
  if (!b) return [];
  const t = b.text ? `smallest text ${pxText(b.text.px)} px ("${b.text.text}", ${b.text.el})` : 'no DOM text';
  const g = b.targets ? `smallest target ${b.targets.width}x${b.targets.height} px (${b.targets.el}${b.targets.text ? ` "${b.targets.text}"` : ''})` : 'no DOM buttons or links';
  const parts = [t, g];
  if (b.canvas) parts.push('text drawn on a canvas is not measured');
  return [`legibility${label ? ` ${label}` : ''}: ${parts.join(' | ')}`, ...(b.warnings ?? []).map((w) => `legibility warning${label ? ` [${label}]` : ''}: ${w}`)];
}

// --- UI system ------------------------------------------------------------------------------------------
// How many different font sizes, font families, button looks, panel radii and animation times the game's own DOM UI
// shows over a run. Information for the UI pass: a count over a limit is a warning in the report, never a failure.
// Idea adapted from tasteskill (MIT) by Leonxlnx.

/** The most distinct values of each kind a run's DOM UI holds before the report warns. */
export const UI_SYSTEM_LIMITS = Object.freeze({ sizes: 6, families: 2, buttons: 2, panels: 2, durations: 6 });
/** The probe reads at most this many text nodes and this many elements of a screen (`truncated` says it stopped). */
export const UI_SYSTEM_MAX_ELEMENTS = 5000;

/** A transition or animation on one of these lays the page out again on every frame it runs. */
const LAYOUT_PROPERTY = /^(width|height|top|left|right|bottom|inset|margin(-.+)?|padding(-.+)?)$/;
const UI_KINDS: ReadonlyArray<'sizes' | 'families' | 'buttons' | 'panels' | 'motion'> = ['sizes', 'families', 'buttons', 'panels', 'motion'];
const MAX_NAMED = 10;

/** "a, b, c" of at most MAX_NAMED entries, then how many more. */
const named = (items: readonly string[]) => `${items.slice(0, MAX_NAMED).join(', ')}${items.length > MAX_NAMED ? `, and ${items.length - MAX_NAMED} more` : ''}`;

/**
 * A run's UI-system block from its readings (readLegibility's `ui`): how many distinct font sizes, font families,
 * button looks, panel radii and transition or animation times its DOM screens showed, each value with the first
 * element and reading (`at`) that showed it, and `warnings` for a count over UI_SYSTEM_LIMITS or motion on a layout
 * property. Sizes, button looks and panel radii are lengths, which may follow the page size (clamp(), vmin): they
 * are counted per page size, and a run that resized mid-way reports the size with the most (`viewport`). Families
 * and times are counted over the whole run; a looping animation's time is listed apart (`looping`), not counted.
 * A button showing a state adds a look only when no button with its class list was read without one at that page
 * size (its value then carries `state: true`).
 * `canvas` when a canvas covered part of a screen (what it draws is not counted). null without a reading.
 */
export function mergeUiSystem(readings: ReadonlyArray<LegibilityRead | null | undefined> | null | undefined) {
  const list = (readings ?? []).filter((r) => r && r.ui && typeof r.ui === 'object' && UI_KINDS.every((k) => Array.isArray(r.ui![k]))) as Array<LegibilityRead & { ui: UiSystemReading }>;
  if (!list.length) return null;
  const union = <K extends keyof UiSystemReading & typeof UI_KINDS[number]>(rs: typeof list, kind: K, idOf: (e: UiSystemReading[K][number] & { v?: unknown }) => unknown = (e) => e.v) => {
    const seen = new Map<unknown, UiSystemReading[K][number] & { at: string }>();
    for (const r of rs) {
      for (const e of r.ui[kind]) {
        const id = idOf(e);
        if (!seen.has(id)) seen.set(id, { ...e, at: r.at });
      }
    }
    return [...seen.values()];
  };
  const bySize = new Map<string, typeof list>();
  for (const r of list) {
    const k = `${r.width}x${r.height}`;
    bySize.set(k, [...(bySize.get(k) ?? []), r]);
  }
  const most = <K extends 'sizes' | 'panels'>(kind: K) => {
    let best = null;
    for (const [viewport, rs] of bySize) {
      const values = union(rs, kind);
      if (!best || values.length > best.values.length) best = { viewport, values };
    }
    return best;
  };
  const measure = <E extends { v: unknown; el: string; at: string }, F extends object>(m: { viewport: string; values: readonly E[] }, fields: (e: E) => F) => ({ count: m.values.length, ...(bySize.size > 1 ? { viewport: m.viewport } : {}), values: m.values.map((e) => ({ value: e.v, ...fields(e), el: e.el, at: e.at })) });
  // list is not empty (the return at page-watch.mts:829), so bySize has a size and most finds a best
  const sizes = most('sizes')!;
  sizes.values.sort((a, b) => a.v - b.v);
  // The looks of one page size. A button read without a state gives its look. One read only in a state (the
  // focused primary button of a menu, a toggle that is on) gives one look for its class list, the first read; where
  // a button with the same class list was read without a state, its states add nothing.
  const looksOf = (rs: typeof list) => {
    const looks = new Map<string, UiSystemReading['buttons'][number] & { at: string }>();
    const plain = new Set();
    const states = [];
    for (const r of rs) {
      for (const e of r.ui.buttons) {
        if (e.state) {
          states.push({ ...e, at: r.at });
          continue;
        }
        plain.add(e.cls ?? '');
        if (!looks.has(e.v)) looks.set(e.v, { ...e, at: r.at });
      }
    }
    const once = new Set();
    for (const e of states) {
      const cls = e.cls ?? '';
      if (plain.has(cls) || once.has(cls)) continue;
      once.add(cls);
      if (!looks.has(e.v)) looks.set(e.v, e);
    }
    return [...looks.values()];
  };
  let buttons = null;
  for (const [viewport, rs] of bySize) {
    const values = looksOf(rs);
    if (!buttons || values.length > buttons.values.length) buttons = { viewport, values };
  }
  // list is not empty (the return at page-watch.mts:829), so bySize has a size and most finds a best
  const panels = most('panels')!;
  const families = union(list, 'families', (e) => String(e.v).toLowerCase());
  const motion = union(list, 'motion', (e) => `${e.kind}|${e.what}|${e.ms}|${e.loop}`);
  const timed = new Map<number, (typeof motion)[number]>();
  for (const m of motion) if (!m.loop && !timed.has(m.ms)) timed.set(m.ms, m);
  const times = [...timed.values()].sort((a, b) => a.ms - b.ms);
  const looping = [...new Set(motion.filter((m) => m.loop).map((m) => m.ms))].sort((a, b) => a - b);
  const layoutMotion = [];
  for (const m of motion) {
    // a transition names the property as the page wrote it; keyframes list a shorthand's sides, named once
    const props = [...new Set((m.props ?? []).filter((p) => LAYOUT_PROPERTY.test(p)).map((p) => (m.kind === 'animation' ? p.replace(/^(margin|padding)-.+$/, '$1') : p)))];
    for (const property of props) layoutMotion.push({ kind: m.kind, property, ...(m.kind === 'animation' ? { name: m.what } : {}), ms: m.ms, ...(m.loop ? { loop: true } : {}), el: m.el, at: m.at });
  }
  const block = {
    sizes: measure(sizes, (e) => ({ text: e.text })),
    families: { count: families.length, values: families.map((e) => ({ value: e.v, text: e.text, el: e.el, at: e.at })) },
    // list is not empty (the return at page-watch.mts:829), so bySize has a size and the loop above sets buttons
    buttons: measure(buttons!, (e) => ({ text: e.text, ...(e.state ? { state: true } : {}) })),
    panels: measure(panels, () => ({})),
    durations: { count: times.length, values: times.map((m) => ({ value: m.ms, on: `${m.kind} ${m.what}`, el: m.el, at: m.at })), looping },
    layoutMotion,
    canvas: list.some((r) => r.canvas),
    readings: list.length,
    ...(list.some((r) => r.ui.truncated) ? { truncated: true } : {}),
    warnings: [] as Array<{ rule: string; level: string; message: string }>,
  };
  const L = UI_SYSTEM_LIMITS;
  const warn = (rule: string, message: string) => block.warnings.push({ rule, level: 'warning', message });
  if (block.sizes.count > L.sizes) {
    warn('ui-system-sizes', `${block.sizes.count} font sizes on screen, more than ${L.sizes}: ${named(block.sizes.values.map((v) => `${v.value} px (${v.el})`))}. Give each kind of text (title, heading, HUD value, body, label) one size, declared once as a variable, and make every font-size read one of them.`);
  }
  if (block.families.count > L.families) {
    warn('ui-system-families', `${block.families.count} font families on screen, more than ${L.families}: ${named(block.families.values.map((v) => `${v.value} (${v.el})`))}. Keep one display and one body family; a button or form field that shows the browser's own font needs font: inherit.`);
  }
  if (block.buttons.count > L.buttons) {
    warn('ui-system-button-looks', `${block.buttons.count} button looks on screen, more than ${L.buttons}: ${named(block.buttons.values.map((v) => `${v.el} (${v.value})`))}. Keep one button recipe with a primary and a quiet look. A state of a look that is also on screen is left out: the button is disabled, hovered, focused, or carries aria-pressed, aria-selected, aria-checked, aria-current, data-state or an is-selected / is-active class. Buttons that are the game itself (a board, letter keys) are left out when their container has the attribute data-playfield.`);
  }
  if (block.panels.count > L.panels) {
    warn('ui-system-panel-radii', `${block.panels.count} panel radii on screen, more than ${L.panels}: ${named(block.panels.values.map((v) => `${v.value} (${v.el})`))}. Give every panel the one panel radius, read from one variable.`);
  }
  if (block.durations.count > L.durations) {
    warn('ui-system-durations', `${block.durations.count} transition and animation times in use, more than ${L.durations}: ${named(block.durations.values.map((v) => `${v.value} ms (${v.on}, ${v.el})`))}. Reuse a few named times (press, hover, panel, screen), each declared once as a variable; looping animations are not counted.`);
  }
  if (layoutMotion.length) {
    warn('ui-system-layout-motion', `${layoutMotion.length === 1 ? 'a layout property is animated' : `${layoutMotion.length} layout properties are animated`}: ${named(layoutMotion.map((m) => `${m.property} over ${m.ms} ms on ${m.el} (${m.kind === 'animation' ? `animation ${m.name}` : 'transition'})`))}. Animate transform or opacity instead (a bar fills with transform: scaleX() and transform-origin: left): width, height, top, left, right, bottom, margin and padding lay the page out again on every frame.`);
  }
  return block;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The "ui-system:" line of a block (the counts, or "no DOM UI"); `label` names the size. */
function uiSystemHead(b: NonNullable<ReturnType<typeof mergeUiSystem>>, label: string) {
  const empty = !b.sizes.count && !b.families.count && !b.buttons.count && !b.panels.count && !b.durations.count && !b.layoutMotion.length;
  const parts = [empty
    ? 'no DOM UI'
    : [plural(b.sizes.count, 'size', 'sizes'), plural(b.families.count, 'family', 'families'), plural(b.buttons.count, 'button look', 'button looks'), plural(b.panels.count, 'panel radius', 'panel radii'), plural(b.durations.count, 'duration', 'durations')].join(', ')];
  if (b.canvas) parts.push('UI drawn on a canvas is not counted');
  if (b.truncated) parts.push(`a screen has more than ${UI_SYSTEM_MAX_ELEMENTS} elements: the rest were not read`);
  return `ui-system${label ? ` ${label}` : ''}: ${parts.join(' | ')}`;
}

/** The "ui-system:" line of a block, then one line per warning; `label` names the size. */
export function uiSystemLines(b: ReturnType<typeof mergeUiSystem> | undefined, label = '') {
  if (!b) return [];
  return [uiSystemHead(b, label), ...(b.warnings ?? []).map((w) => `ui-system warning${label ? ` [${label}]` : ''}: ${w.message}`)];
}

/**
 * The ui-system lines of a run at several sizes (`sizes`: [{ size: { id }, uiSystem }]): the line of each size, then
 * each warning once, with the sizes it holds at.
 */
export function uiSystemLinesBySize(sizes: ReadonlyArray<{ size: { id: string }; uiSystem?: ReturnType<typeof mergeUiSystem> } | null | undefined> | null | undefined) {
  const heads = [];
  const warned = new Map<string, string[]>();
  for (const s of sizes ?? []) {
    if (!s?.uiSystem) continue;
    heads.push(uiSystemHead(s.uiSystem, s.size.id));
    for (const w of s.uiSystem.warnings ?? []) warned.set(w.message, [...(warned.get(w.message) ?? []), s.size.id]);
  }
  return [...heads, ...[...warned].map(([message, ids]) => `ui-system warning [${ids.join(', ')}]: ${message}`)];
}

// --- renderer -------------------------------------------------------------------------------------------

/** What probeRenderer found: the WebGL renderer string (null without WebGL), its vendor, whether it is software, the error. */
export type RendererInfo = { webgl: string | null; vendor?: string; error?: string; software: boolean | null };

/** The WebGL renderer string of this browser (from a blank page, never the game's), and whether it is software. */
export async function probeRenderer(browser: Browser): Promise<RendererInfo> {
  let ctx = null;
  try {
    ctx = await browser.newContext();
    const page = await ctx.newPage();
    const r = await page.evaluate(rendererProbe);
    return { ...r, software: r.webgl ? /swiftshader|llvmpipe|softpipe|software|basic render/i.test(r.webgl) : null };
  } catch (err) {
    return { webgl: null, software: null, error: String(errorMessage(err) ?? err).split('\n')[0] };
  } finally {
    await ctx?.close().catch(() => {});
  }
}

/** The note critics and agents need when captures come from a software renderer. */
export const SOFTWARE_RENDER_NOTE =
  'Rendered on SwiftShader (software WebGL): missing triangles, tearing, half-drawn sprites or a low frame rate can be the renderer, not the game; confirm a render glitch on a production capture before scoring or debugging it.';

/** One text line for a renderer record. */
export function rendererLine(r: RendererInfo | null | undefined, capture?: string) {
  if (!r) return null;
  const what = r.webgl ? `${r.webgl.length > 90 ? `${r.webgl.slice(0, 90)}…` : r.webgl}${r.software ? ' (software)' : ''}` : 'no WebGL';
  return `renderer: ${what}${capture ? ` | capture: ${capture}` : ''}`;
}

// --- capture diagnostics --------------------------------------------------------------------------------
// Why a capture is slow, in one run: the canvas's CSS size, its backbuffer, the WebGL drawing buffer and DPR, the
// render targets the game draws into (a post-processing composer at a higher pixel ratio than the renderer shows up
// here as targets bigger than the canvas), and the draw, triangle, texture and shader counts. Engine-neutral: the GL
// probe wraps the WebGL methods every engine calls. A game may add what only it knows through one optional hook,
// window.__pixelriverRender (an object, or a function returning one) or the kit state's game.render:
//   { engine?, pixelRatio?, composer?: { width, height, pixelRatio }, renderTargets?: [{ name, width, height }],
//     shadows?: { casters, mapSize }, drawCalls?, triangles?, textures?, … } (any other keys are kept as given).

/** The name of the optional render-info hook a game may expose (see above). */
export const RENDER_INFO_HOOK = '__pixelriverRender';

/** The GL probe as an init script (see glProbe), with gl-programs shaderInfo for the program log. */
export const GL_PROBE_SCRIPT = `(${glProbe.toString()})(${shaderInfo.toString()});`;

/**
 * Read the capture diagnostics of the page as it is now: DPR, the largest canvas (CSS size and backbuffer), the GL
 * probe's snapshot and the game's render-info hook (RENDER_INFO_HOOK, else the kit state's game.render). null when the
 * page cannot be read.
 */
export async function readCaptureDiagnostics(page: Page, { hook = RENDER_INFO_HOOK } = {}): Promise<null | { dpr: number; canvas: { cssWidth: number; cssHeight: number; width: number; height: number } | null; gl: GlSnapshot | null; game: Record<string, unknown> | null }> {
  return page
    .evaluate(captureProbe, hook)
    .catch(() => null);
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const px = (w: number, h: number) => `${Math.round(w)}x${Math.round(h)}`;

/**
 * The render targets that look like a full-screen pass bigger than the canvas backbuffer (a composer or pass at a higher
 * pixel ratio than the renderer): more than 1.2x its pixels, at least 256 px a side, and not a square power-of-two target
 * on a non-square canvas (that is a shadow map). [] without a sized canvas.
 * @param canvas the canvas backbuffer
 */
export function oversizedTargets<T extends { width: number; height: number }>(targets: readonly T[] | null | undefined, canvas: { width: number; height: number } | null | undefined): T[] {
  if (!canvas || !(canvas.width > 0) || !(canvas.height > 0)) return [];
  const back = canvas.width * canvas.height;
  const shadowLike = (t: T) => t.width === t.height && (t.width & (t.width - 1)) === 0 && canvas.width !== canvas.height;
  return (targets ?? []).filter((t) => t.width * t.height > back * 1.2 && t.width >= 256 && t.height >= 256 && !shadowLike(t));
}

/** The warning for a canvas backbuffer bigger than its CSS size x DPR (readCaptureDiagnostics's answer), or null. */
export function oversizedBackbuffer(d: { dpr?: unknown; canvas?: { cssWidth: number; cssHeight: number; width: number; height: number } | null } | null | undefined) {
  const c = d?.canvas;
  if (!c || !(c.width > 0) || !(c.height > 0) || !(c.cssWidth > 0) || !(c.cssHeight > 0)) return null;
  const dpr = num(d.dpr) ?? 1;
  const ew = c.cssWidth * dpr;
  const eh = c.cssHeight * dpr;
  if (!(c.width > ew * 1.05 && c.height > eh * 1.05)) return null;
  return `the canvas backbuffer ${px(c.width, c.height)} is bigger than its CSS size x DPR (${px(c.cssWidth, c.cssHeight)} x ${dpr} = ${px(ew, eh)}): every frame renders and every capture reads back more pixels than are shown; size it at CSS size x DPR (cap the pixel ratio)`;
}

/**
 * Warnings that name a rendering cost a capture pays: a backbuffer bigger than its CSS size x DPR, render targets
 * bigger than the canvas backbuffer (a composer or pass at a higher pixel ratio than the renderer), and a game-reported
 * composer whose size or pixel ratio differs from the renderer's.
 * @param d readCaptureDiagnostics's answer
 */
export function captureWarnings(d: { dpr?: number; canvas?: { cssWidth: number; cssHeight: number; width: number; height: number } | null; gl?: { renderTargets?: ReadonlyArray<{ width: number; height: number; kind: string; count: number }> } | null; game?: Record<string, unknown> | null } | null): string[] {
  if (!d) return [];
  const out = [];
  const c = d.canvas;
  const sized = c && c.width > 0 && c.height > 0;
  const backWarn = oversizedBackbuffer(d);
  if (backWarn) out.push(backWarn);
  if (sized) {
    const big = oversizedTargets(d.gl?.renderTargets, c);
    if (big.length) {
      const list = big.slice(0, 3).map((t) => `${px(t.width, t.height)}${t.count > 1 ? ` x${t.count}` : ''} (${t.kind})`).join(', ');
      out.push(`render target${big.length === 1 ? '' : 's'} ${list} bigger than the canvas backbuffer ${px(c.width, c.height)}: a post-processing composer or pass sized at a higher pixel ratio than the renderer (set the composer's pixel ratio and size with the renderer's on every resize; run glow passes at half size)`);
    }
  }
  const comp = d.game?.composer;
  if (comp && typeof comp === 'object') {
    const ratio = num(field(comp, 'pixelRatio'));
    // comp is d.game.composer, so d.game is there
    const rr = num(d.game!.pixelRatio);
    if (ratio !== null && rr !== null && Math.abs(ratio - rr) > 0.01) out.push(`the game reports a composer pixel ratio of ${ratio} but a renderer pixel ratio of ${rr}: set both from one value on every resize`);
    const cw = num(field(comp, 'width'));
    const ch = num(field(comp, 'height'));
    if (sized && cw !== null && ch !== null && cw * ch > c.width * c.height * 1.2) out.push(`the game reports a composer of ${px(cw, ch)}, bigger than the canvas backbuffer ${px(c.width, c.height)}: size the composer with the renderer`);
  }
  return out;
}

/** The kinds of step whose wall time is simulation (frames stepped, or input fed over frames). */
const SIM_STEPS = new Set(['tick', 'watch', 'keys', 'click', 'tap', 'drag', 'pad', 'pointer', 'viewport', 'visibility', 'act', 'inject', 'snapshot', 'restore', 'stage', 'editor']);

/** timingSplit's answer: the parts of a run's wall time, `otherMs` only with a total. */
type TimingSplit = { loadMs: number; firstFrameMs: number | null; compileMs: number | null; simMs: number; simFrames: number; readbackMs: number; shots: number; otherMs?: number };
/** A capture block's time split: timingSplit's answer, or the parts a run without steps knows; the readback always. */
type CaptureTiming = Pick<TimingSplit, 'readbackMs' | 'shots'> & Partial<TimingSplit>;

/**
 * Where a run's wall time went: `load` (the page until the kit was ready, plus reload and goto steps), `firstFrame`
 * (navigation start to the first WebGL draw call, null without WebGL; `compile` the shader compile and link waits),
 * `sim` (steps that step frames or feed input, and the frames they stepped), `readback` (the screenshot calls
 * themselves) and, with `totalMs`, `other` (the rest: state reads, expects, settle waits, legibility).
 */
export function timingSplit({ loadMs = null, steps = [], gl = null, totalMs = null }: { loadMs?: number | null; steps?: Array<{ kind: string; ms?: number; frames?: number; readbackMs?: number }>; gl?: { firstDrawMs?: number | null; compileMs?: number } | null; totalMs?: number | null } = {}) {
  let load = num(loadMs) ?? 0;
  let sim = 0;
  let frames = 0;
  let readback = 0;
  let shots = 0;
  for (const s of steps) {
    const ms = num(s.ms) ?? 0;
    if (s.kind === 'reload' || s.kind === 'goto') load += ms;
    else if (SIM_STEPS.has(s.kind)) {
      sim += ms;
      frames += num(s.frames) ?? 0;
    }
    if (s.kind === 'screenshot' && num(s.readbackMs) !== null) {
      readback += s.readbackMs!;
      shots += 1;
    }
  }
  const out: TimingSplit = { loadMs: Math.round(load), firstFrameMs: num(gl?.firstDrawMs), compileMs: num(gl?.compileMs), simMs: Math.round(sim), simFrames: frames, readbackMs: Math.round(readback), shots };
  if (num(totalMs) !== null) out.otherMs = Math.max(0, Math.round(totalMs! - load - sim - readback));
  return out;
}

const secs = (ms: number) => `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)} s`;

/** "load 1.2 s, first frame 0.8 s (shaders 0.3 s), sim 4.1 s (600 frames, 146/s), capture 2.7 s (1 shot, avg 2.7 s)". */
export function timingText(t: CaptureTiming | null | undefined) {
  if (!t) return null;
  const parts = [`load ${secs(t.loadMs ?? 0)}`];
  // num() at the head of each line proves the time a number before secs() reads it
  if (num(t.firstFrameMs) !== null) parts.push(`first frame ${secs(t.firstFrameMs!)}${t.compileMs ? ` (shaders ${secs(t.compileMs)})` : ''}`);
  if (num(t.simMs) !== null) parts.push(`sim ${secs(t.simMs!)}${t.simFrames ? ` (${t.simFrames} frames${t.simMs! > 0 ? `, ${Math.round((t.simFrames * 1000) / t.simMs!)}/s` : ''})` : ''}`);
  parts.push(`capture ${secs(t.readbackMs ?? 0)}${t.shots ? ` (${t.shots} shot${t.shots === 1 ? '' : 's'}, avg ${secs(t.readbackMs / t.shots)})` : ''}`);
  if (t.otherMs) parts.push(`other ${secs(t.otherMs)}`);
  return parts.join(', ');
}

/** The capture block of a report: what readCaptureDiagnostics read, trimmed, with its warnings and the timing split. */
export function captureBlock(d: Awaited<ReturnType<typeof readCaptureDiagnostics>>, timing: CaptureTiming | null = null) {
  if (!d && !timing) return null;
  const gl = d?.gl ?? null;
  const ctx = gl?.contexts?.find((c) => !c.offscreen) ?? gl?.contexts?.[0] ?? null;
  return {
    dpr: num(d?.dpr),
    canvas: d?.canvas ?? null,
    ...(ctx ? { drawingBuffer: ctx.drawingBuffer, contextType: ctx.type } : {}),
    ...(gl ? { renderTargets: gl.renderTargets, draws: gl.draws, triangles: gl.triangles, programs: gl.programs, textures: gl.textures, textureMB: Math.round((gl.textureBytes / 1048576) * 10) / 10 } : {}),
    ...(d?.game ? { game: d.game } : {}),
    ...(timing ? { timing } : {}),
    warnings: captureWarnings(d),
  };
}

/** The "capture:" line of a block (sizes, DPR, render targets, the time split) and one line per warning; `label` names the size. */
export function captureLines(b: ReturnType<typeof captureBlock> | undefined, label = '') {
  if (!b) return [];
  const parts = [];
  if (b.canvas) parts.push(`canvas ${px(b.canvas.cssWidth, b.canvas.cssHeight)} CSS, backbuffer ${px(b.canvas.width, b.canvas.height)}`);
  if (num(b.dpr) !== null) parts.push(`DPR ${b.dpr}`);
  if (b.drawingBuffer) parts.push(`${b.contextType ?? 'webgl'} drawing buffer ${px(b.drawingBuffer.width, b.drawingBuffer.height)}`);
  const comp = b.game?.composer;
  // the game's hook data, unchecked: num() proves width and height numbers before px() reads them
  if (comp && num(field(comp, 'width')) !== null && num(field(comp, 'height')) !== null) parts.push(`composer ${px(field(comp, 'width') as number, field(comp, 'height') as number)}${num(field(comp, 'pixelRatio')) !== null ? ` at pixel ratio ${field(comp, 'pixelRatio')}` : ''}`);
  if (b.renderTargets?.length) parts.push(`${countOf(b.renderTargets.reduce((n, t) => n + t.count, 0), 'render target')}, biggest ${px(b.renderTargets[0].width, b.renderTargets[0].height)}`);
  const head = `capture${label ? ` ${label}` : ''}: ${parts.join(', ') || 'no canvas'}`;
  const t = timingText(b.timing);
  return [t ? `${head} | time: ${t}` : head, ...(b.warnings ?? []).map((w) => `capture warning${label ? ` [${label}]` : ''}: ${w}`)];
}
