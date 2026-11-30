// The shared screen sizes for every PixelRiver browser run (playtest, playtest script, scenario run, critic packet),
// ported from PixelRiver's standard capture set. A size narrower than 768 CSS px, or
// lower than 500 (a phone held sideways), is a phone: it gets a mobile context (isMobile, hasTouch, device scale
// factor 2, a mobile user agent), so taps are real touch events and the page lays out as on a phone.

import { field } from './guards.mts';

/** Fixed mobile user agent (Android Chrome; the browser is Chromium). */
export const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';

/** A size narrower than this is a phone (touch, isMobile, DPR 2)… */
export const PHONE_MAX_WIDTH = 768;
/** …and so is one lower than this (a phone in landscape). */
export const PHONE_MAX_HEIGHT = 500;
const MIN_SIDE = 200;
const MAX_SIDE = 4096;

export class SizeError extends Error {}

/** Is a width x height laid out as a phone (narrower than PHONE_MAX_WIDTH or lower than PHONE_MAX_HEIGHT)? */
export function isPhoneSize(width: number, height: number) {
  return width < PHONE_MAX_WIDTH || height < PHONE_MAX_HEIGHT;
}

/** A viewport record for a width x height: a phone when narrower than PHONE_MAX_WIDTH or lower than PHONE_MAX_HEIGHT. */
export function viewportFor(width: number, height: number, { id, label }: { id?: string; label?: string } = {}) {
  const phone = isPhoneSize(width, height);
  return Object.freeze({
    id: id ?? `${width}x${height}`,
    label: label ?? `${width}x${height}`,
    width,
    height,
    orientation: width >= height ? 'landscape' : 'portrait',
    input: phone ? 'touch' : 'mouse',
    isMobile: phone,
    hasTouch: phone,
    deviceScaleFactor: phone ? 2 : 1,
  });
}

/** A viewport record, as viewportFor makes it. */
export type Viewport = ReturnType<typeof viewportFor>;

/** The standard sizes, in sheet order. `all` is these four. */
export const VIEWPORTS = Object.freeze([
  viewportFor(1280, 720, { id: 'desktop', label: 'Desktop' }),
  viewportFor(390, 844, { id: 'phone-portrait', label: 'Phone portrait' }),
  viewportFor(844, 390, { id: 'phone-landscape', label: 'Phone landscape' }),
  viewportFor(360, 640, { id: 'small', label: 'Small phone' }),
]);

/** What every run used before sizes existed (and still uses without --sizes / "sizes"). */
export const DEFAULT_VIEWPORT = VIEWPORTS[0];

/**
 * Presets outside `all`: `desktop-browser` is a maximised 1080p browser window (1920x969 CSS px at DPR 1). The
 * 1280x720 desktop is an exact 2x of a 640x360 pixel-art view, so it hides a view that shrinks or stretches on a real
 * window (a 960x484 view, a 1.6x canvas); the critic packet and the done audit's look captures use this one.
 */
export const EXTRA_VIEWPORTS = Object.freeze([viewportFor(1920, 969, { id: 'desktop-browser', label: 'Desktop browser' })]);
const PRESETS = Object.freeze([...VIEWPORTS, ...EXTRA_VIEWPORTS]);

const ALIASES: Readonly<Record<string, string>> = Object.freeze({
  portrait: 'phone-portrait',
  landscape: 'phone-landscape',
  phone: 'phone-portrait',
  mobile: 'phone-portrait',
  'small-phone': 'small',
  'phone-small': 'small',
  browser: 'desktop-browser',
});

/** The orientations pixelriver/project.json `orientation` may record; a missing or unknown one is `any`. */
export const ORIENTATIONS = Object.freeze(['any', 'landscape', 'portrait']);

/** The recorded orientation of a project.json (`any` when missing or unknown). */
export function orientationOf(project: unknown) {
  const raw = field(project, 'orientation');
  const o = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return ORIENTATIONS.includes(o) ? o : 'any';
}

const preset = (id: string) => PRESETS.find((v) => v.id === id);

/** The phone sizes a game is played at: phone-landscape for a landscape game, phone-portrait for portrait, both for any. */
export function phoneSizesFor(project: unknown) {
  const o = orientationOf(project);
  // each id named here is one VIEWPORTS above lists, so preset finds it
  if (o === 'landscape') return Object.freeze([preset('phone-landscape')!]);
  if (o === 'portrait') return Object.freeze([preset('phone-portrait')!]);
  return Object.freeze([preset('phone-portrait')!, preset('phone-landscape')!]);
}

/**
 * The sizes a run uses when none are named (`--sizes auto`, `"sizes": "auto"`), from the recorded orientation, so no
 * portrait size runs behind a landscape game's rotate card. `check`: desktop plus the phone sizes; `look`:
 * desktop-browser plus the phone sizes, and the small portrait phone unless the game is landscape-only.
 * @param project pixelriver/project.json (or null: orientation any)
 */
export function defaultSizes(project: unknown, purpose: 'check' | 'look' = 'check'): ReadonlyArray<Viewport> {
  const phones = phoneSizesFor(project);
  // desktop-browser and small are ids EXTRA_VIEWPORTS and VIEWPORTS above list, so preset finds them
  if (purpose === 'look') return Object.freeze([preset('desktop-browser')!, ...phones, ...(orientationOf(project) === 'landscape' ? [] : [preset('small')!])]);
  return Object.freeze([DEFAULT_VIEWPORT, ...phones]);
}

/**
 * Notes for sizes that fight the recorded orientation: a portrait size in a landscape-only game (or the reverse) shows
 * the game's rotate card, not the game. Empty for `any`.
 */
export function orientationNotes(project: unknown, viewports: ReadonlyArray<Viewport> | null | undefined) {
  const o = orientationOf(project);
  if (o === 'any') return [];
  const against = (viewports ?? []).filter((v) => v.hasTouch && v.orientation !== o);
  if (!against.length) return [];
  const names = against.map((v) => v.id).join(', ');
  const other = o === 'landscape' ? 'portrait' : 'landscape';
  const what = against.length === 1 ? `a ${other} phone size` : `${other} phone sizes`;
  return [`${names}: ${what}, but pixelriver/project.json orientation is ${o}: the game's rotate card covers the page there, so input steps fail behind it. Use --sizes auto (${phoneSizesFor(project).map((v) => v.id).join(', ')}) and keep ${names} only to check that the rotate card shows`];
}

/** The names `parseSizes` accepts, for help and error text. */
export const SIZE_NAMES = Object.freeze(['all', 'auto', ...PRESETS.map((v) => v.id), ...Object.keys(ALIASES), '<W>x<H>']);

/**
 * Parse a size list: `all` (the four standard sizes), `auto` (defaultSizes for the project's recorded orientation and
 * `purpose`; orientation any without a project), preset ids (desktop, phone-portrait, phone-landscape, small,
 * desktop-browser; aliases portrait, landscape, phone, small-phone, browser) or `WxH` (200-4096 each; a WxH equal to a
 * preset is that preset). Comma-separated text or an array; duplicates are dropped, order is kept.
 */
export function parseSizes(spec: string | string[], { project = null, purpose = 'check' }: { project?: unknown; purpose?: 'check' | 'look' } = {}): ReadonlyArray<Viewport> {
  const items = Array.isArray(spec) ? spec : String(spec ?? '').split(',');
  const out: Viewport[] = [];
  const seen = new Set<string>();
  const add = (v: Viewport) => {
    if (!seen.has(v.id)) {
      seen.add(v.id);
      out.push(v);
    }
  };
  for (const raw of items) {
    if (typeof raw !== 'string') throw new SizeError(`a size must be a string (got ${JSON.stringify(raw)})`);
    const name = raw.trim().toLowerCase();
    if (!name) continue;
    if (name === 'all') {
      VIEWPORTS.forEach(add);
      continue;
    }
    if (name === 'auto') {
      defaultSizes(project, purpose).forEach(add);
      continue;
    }
    const known = preset(ALIASES[name] ?? name);
    if (known) {
      add(known);
      continue;
    }
    const m = /^(\d{2,4})x(\d{2,4})$/.exec(name);
    if (!m) throw new SizeError(`unknown size "${raw.trim()}": use all, ${PRESETS.map((v) => v.id).join(', ')} (or portrait, landscape), auto (from pixelriver/project.json orientation), or WxH such as 1024x768`);
    const [w, h] = [Number(m[1]), Number(m[2])];
    if (w < MIN_SIDE || h < MIN_SIDE || w > MAX_SIDE || h > MAX_SIDE) throw new SizeError(`size ${w}x${h} is out of range: each side from ${MIN_SIDE} to ${MAX_SIDE} CSS px`);
    add(PRESETS.find((v) => v.width === w && v.height === h) ?? viewportFor(w, h));
  }
  if (!out.length) throw new SizeError('the size list is empty: use all, auto, or name sizes such as desktop,phone-portrait');
  return Object.freeze(out);
}

/** The standard size with these dimensions, else a WxH record. */
export function sizeForDims(width: number, height: number) {
  return PRESETS.find((v) => v.width === width && v.height === height) ?? viewportFor(width, height);
}

/**
 * A live page resized to width x height (the viewport step): the new dimensions, named like a size, on the device the
 * page was opened with. A browser context cannot change touch, mobile or the pixel ratio after it opens, so a desktop
 * page made phone-sized keeps mouse input; `deviceKept` says the size alone would have asked for another device.
 */
export function resizedViewport(base: Viewport | null | undefined, width: number, height: number) {
  const named = sizeForDims(width, height);
  const from = base ?? DEFAULT_VIEWPORT;
  return Object.freeze({
    ...named,
    input: from.input,
    isMobile: from.isMobile,
    hasTouch: from.hasTouch,
    deviceScaleFactor: from.deviceScaleFactor,
    deviceKept: named.hasTouch !== from.hasTouch || named.isMobile !== from.isMobile || named.deviceScaleFactor !== from.deviceScaleFactor,
  });
}

/** Playwright `browser.newContext` options for a viewport. */
export function contextOptions(vp: Viewport = DEFAULT_VIEWPORT) {
  return {
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: vp.deviceScaleFactor,
    isMobile: vp.isMobile,
    hasTouch: vp.hasTouch,
    ...(vp.isMobile ? { userAgent: MOBILE_UA } : {}),
  };
}

/** "phone-portrait 390x844 touch" */
export function sizeText(vp: { id: string; width: number; height: number; hasTouch?: boolean }) {
  const dims = `${vp.width}x${vp.height}`;
  return `${vp.id === dims ? dims : `${vp.id} ${dims}`}${vp.hasTouch ? ' touch' : ''}`;
}

/** A plain JSON record of a viewport (for report.json). */
export function sizeRecord(vp: Viewport) {
  return { id: vp.id, width: vp.width, height: vp.height, isMobile: vp.isMobile, hasTouch: vp.hasTouch, deviceScaleFactor: vp.deviceScaleFactor };
}
