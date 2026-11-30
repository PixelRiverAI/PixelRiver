// A picture file as RGBA pixels, for the commands that read a creator's picture or a target frame (pixel stats,
// compare, zoom, styles guess). A PNG is decoded here with png.mts: no dependency, no browser. A JPEG, WebP or GIF is
// decoded by Playwright's Chromium (an <img> drawn to a canvas; an animation gives its first frame), found as
// resolve-playwright.mts finds it; without it the picture is refused, saying how to get Chromium or a PNG. The format
// is told from the file's first bytes, never from its name. Nothing is written: no PNG copy.
// A JPEG and a lossy WebP are marked `lossy`: compression changes single pixels, so a command that counts them
// (pixel stats' dither and colour count, compare's dither axis) says so instead of judging them.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { imageInfo } from './glb.mts';
import { CliError } from './output.mts';
import { decodePng } from './png.mts';
import { nearestProjectRoot } from './project.mts';
import { GLOBAL_PLAYWRIGHT_STEPS, isGameFolder, PLAYWRIGHT_INSTALL_STEPS, resolvePlaywright } from './resolve-playwright.mts';
import type { ResolvedPlaywright } from './resolve-playwright.mts';

/** The picture formats read. */
export type PictureFormat = 'png' | 'jpeg' | 'webp' | 'gif';
/** A format's name in a sentence. */
export const FORMAT_NAMES: Record<PictureFormat, string> = { png: 'PNG', jpeg: 'JPEG', webp: 'WebP', gif: 'GIF' };
/** A format's MIME type (a data URI of the file's own bytes). */
export const PICTURE_MIME: Readonly<Record<PictureFormat, string>> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

/** The most pixels a picture may hold to be decoded (64 MP: 256 MB of RGBA). */
export const MAX_PICTURE_PIXELS = 64_000_000;
/** Why a picture of this size is refused (above MAX_PICTURE_PIXELS), or null when it may be decoded. */
export function tooLarge(size: { width: number; height: number }): string | null {
  const px = size.width * size.height;
  return px > MAX_PICTURE_PIXELS ? `the picture is ${size.width}x${size.height} (${Math.round(px / 1e6)} MP), more than the ${MAX_PICTURE_PIXELS / 1e6} MP read here: resize it first (a screenshot or a target frame is far smaller)` : null;
}

/** What a picture's first bytes say: its format, whether its compression loses pixels, and its size (0x0 when the header does not hold it). */
export type PictureInfo = { format: PictureFormat; lossy: boolean; width: number; height: number };

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The format the bytes start as, or null. */
function formatOf(bytes: Buffer): PictureFormat | null {
  if (bytes.length >= 8 && PNG_SIG.every((b, i) => bytes[i] === b)) return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6))) return 'gif';
  return null;
}

/**
 * A picture's format, loss and size from its first bytes; null for bytes that are no PNG, JPEG, WebP or GIF. A JPEG is
 * lossy; a WebP is lossy unless its image data is a VP8L chunk (an animated WebP, or one cut short, counts as lossy).
 */
export function pictureInfo(bytes: Buffer): PictureInfo | null {
  const format = formatOf(bytes);
  if (format === null) return null;
  if (format === 'gif') return { format, lossy: false, width: bytes.length >= 10 ? bytes.readUInt16LE(6) : 0, height: bytes.length >= 10 ? bytes.readUInt16LE(8) : 0 };
  const head = imageInfo(bytes, '');
  return { format, lossy: format === 'jpeg' || (format === 'webp' && head.format !== 'webp-lossless'), width: head.width, height: head.height };
}

/** A decoded picture: RGBA, 8 bits a channel, with the format it was read from and what decoded it. */
export type Picture = { width: number; height: number; data: Uint8Array<ArrayBuffer>; format: PictureFormat; lossy: boolean; by: 'node' | 'chromium' };

/** A picture's kind in a sentence: `a PNG`, `a lossy WebP`, `a lossless WebP`, `a JPEG (lossy)`, `a GIF (its first frame)`. */
export function pictureWords(p: { format: PictureFormat; lossy: boolean }): string {
  if (p.format === 'webp') return p.lossy ? 'a lossy WebP' : 'a lossless WebP';
  if (p.format === 'jpeg') return 'a JPEG (lossy)';
  return p.format === 'gif' ? 'a GIF (its first frame)' : 'a PNG';
}

/** The one page call the decoder makes. */
export type DecodePage = { evaluate: <A, R>(fn: (arg: A) => R | Promise<R>, arg: A) => Promise<R> };
/** A Chromium page as the picture commands drive it: the decoder's call, and what styles guess draws its sheets with. */
export type ChromiumPage = DecodePage & {
  setContent: (html: string) => Promise<void>;
  waitForFunction: (fn: () => boolean, arg?: unknown, options?: { timeout?: number }) => Promise<unknown>;
  screenshot: (o: { path: string; fullPage: boolean }) => Promise<unknown>;
  setViewportSize: (s: { width: number; height: number }) => Promise<void>;
};
/** Chromium with a page, or why there is none. */
export type ChromiumSession<P extends DecodePage = ChromiumPage> = { page: P; close: () => Promise<void> } | { page: null; why: string; fix?: string };
/** Starts Chromium (a test gives its own in place of it). */
export type OpenChromium<P extends DecodePage = ChromiumPage> = () => Promise<ChromiumSession<P>>;
/** What a test gives a command in place of Chromium. */
export type PictureDeps = { browser?: OpenChromium<DecodePage> };

/**
 * In the page: a picture's data URI decoded to RGBA, as base64; a picture of more than `max` pixels is refused with its
 * size before its pixels are read. Its text is shipped: its types stay outside it.
 */
type DecodeProbe = (arg: { src: string; max: number }) => Promise<{ w: number; h: number; b64: string } | { error: string } | { large: [number, number] }>;
const decodeInPage: DecodeProbe = async ({ src, max }) => {
  const img = new Image();
  img.src = src;
  try {
    await img.decode();
  } catch (e) {
    return { error: String(e) };
  }
  if (img.naturalWidth * img.naturalHeight > max) return { large: [img.naturalWidth, img.naturalHeight] };
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext('2d');
  if (!g) return { error: 'the page has no 2D canvas' };
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let s = '';
  for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode(...d.subarray(i, i + 0x8000));
  return { w: c.width, h: c.height, b64: btoa(s) };
};

/** Why no Playwright was found for `fromDir`, and how to get one (none before the game is scaffolded). */
function noPlaywright(fromDir: string, game: boolean): string {
  if (nearestProjectRoot(fromDir) !== null && !isGameFolder(fromDir)) return 'Playwright is not installed, and there is no game here yet (no package.json): install none before the game is scaffolded';
  if (game) return `Playwright is not installed for this game (in the game folder: ${PLAYWRIGHT_INSTALL_STEPS})`;
  if (nearestProjectRoot(fromDir) !== null) return `Playwright is not installed (in the game folder: ${PLAYWRIGHT_INSTALL_STEPS})`;
  return `no Playwright next to the CLI or installed globally, and outside a PixelRiver game the current folder's is not used (run the command from the game's folder, or: ${GLOBAL_PLAYWRIGHT_STEPS})`;
}

/** What openChromium reads of a Playwright: its chromium's launch, and where it was found (launchError); tests pass stand-ins. */
type PwLaunch = Omit<ResolvedPlaywright, 'chromium'> & { chromium: Pick<ResolvedPlaywright['chromium'], 'launch'> };

/**
 * Chromium from Playwright, or why there is none (and, in a project with no game yet, the fix: convert the picture,
 * install nothing before the scaffold). `fromDir` is the game (`game: true`: styles guess) or the current folder
 * (looked in only inside a PixelRiver game: resolve-playwright.mts). `resolve` is a seam for tests.
 */
export async function openChromium(fromDir: string, { env = process.env, game = false, resolve = resolvePlaywright }: { env?: Record<string, string | undefined>; game?: boolean; resolve?: (...args: Parameters<typeof resolvePlaywright>) => PwLaunch | null } = {}): Promise<ChromiumSession> {
  const fix = nearestProjectRoot(fromDir) !== null && !isGameFolder(fromDir) ? NO_GAME_CHROMIUM_FIX : undefined;
  const pw = resolve(fromDir, { env, game });
  if (!pw) return { page: null, why: noPlaywright(fromDir, game), ...(fix ? { fix } : {}) };
  const { launchChromium, launchError } = await import('./playtest.mts');
  let browser;
  try {
    browser = await launchChromium(pw.chromium, 'webgl', { gpu: false });
  } catch (err) {
    return { page: null, why: launchError(err, { pw, dir: fromDir }).message, ...(fix ? { fix } : {}) };
  }
  try {
    const page: ChromiumPage = await browser.newPage();
    return { page, close: () => browser.close() };
  } catch (err) {
    await browser.close().catch(() => undefined);
    return { page: null, why: `Chromium started but gave no page: ${err instanceof Error ? err.message : String(err)}` };
  }
}

/** Chromium started on first need and kept for the pictures and sheets of one command: `close` ends it, when it started. */
export function heldChromium<P extends DecodePage>(start: OpenChromium<P>): { open: OpenChromium<P>; close: () => Promise<void> } {
  let pending: Promise<ChromiumSession<P>> | null = null;
  return {
    open: () => (pending ??= start()),
    close: async () => {
      const p = pending;
      pending = null;
      if (p === null) return;
      const s = await p;
      if (!('why' in s)) await s.close();
    },
  };
}

/** What to do about a picture that needs Chromium when there is none: in a project with no game yet, NO_GAME_CHROMIUM_FIX. */
export const NO_CHROMIUM_FIX = `convert it to PNG first (open it in any image editor or viewer and save or export it as .png, e.g. Paint's Save as PNG or macOS Preview's Export) and give the .png; or install Playwright in the game (${PLAYWRIGHT_INSTALL_STEPS}) and run it again`;
/** The fix before a game is scaffolded (the interview): convert the picture; install no Playwright or browser in the empty folder. */
export const NO_GAME_CHROMIUM_FIX = "convert it to PNG first (open it in any image editor or viewer and save or export it as .png, e.g. Paint's Save as PNG or macOS Preview's Export) and give the .png; install no Playwright or browser before the game is scaffolded";

/**
 * Read a picture file as RGBA. A PNG never asks for Chromium; another format asks `open` for it. `shown` names the file
 * in messages (default: its base name); `code` is the error code of every refusal (exit 1): no such file, a folder,
 * bytes that are no picture, more than MAX_PICTURE_PIXELS, a PNG png.mts does not read, no Chromium for another
 * format, or a picture Chromium does not decode.
 */
export async function readPicture<P extends DecodePage>(file: string, open: OpenChromium<P>, { shown = path.basename(file), code = 'picture-not-read' }: { shown?: string; code?: string } = {}): Promise<Picture> {
  const refuse = (message: string, fix?: string): never => {
    throw new CliError(message, 1, { error: fix === undefined ? { code } : { code, fix } });
  };
  let bytes: Buffer;
  try {
    bytes = readFileSync(file);
  } catch (err) {
    const errno = err instanceof Error && 'code' in err ? err.code : null;
    if (errno === 'EISDIR') return refuse(`${shown} is a folder, not a picture`, 'give the path of a picture file');
    return refuse(errno === 'ENOENT' ? `no such file: ${shown}` : `${shown} cannot be read: ${err instanceof Error ? err.message : String(err)}`);
  }
  const info = pictureInfo(bytes);
  if (info === null) return refuse(`${shown} is no PNG, JPEG, WebP or GIF picture`, 'give a .png, .jpg, .webp or .gif picture');
  const big = info.width > 0 && info.height > 0 ? tooLarge(info) : null;
  if (big !== null) return refuse(`${shown}: ${big}`);
  if (info.format === 'png') {
    try {
      return { ...decodePng(bytes), format: 'png', lossy: false, by: 'node' };
    } catch (err) {
      return refuse(`${shown} is not a PNG this decoder reads (${err instanceof Error ? err.message : String(err)})`);
    }
  }
  const b = await open();
  if ('why' in b) return refuse(`${shown} is not a PNG, and Chromium, which reads the other formats, is not at hand: ${b.why}`, b.fix ?? NO_CHROMIUM_FIX);
  const got = await b.page.evaluate(decodeInPage, { src: `data:${PICTURE_MIME[info.format]};base64,${bytes.toString('base64')}`, max: MAX_PICTURE_PIXELS });
  if ('error' in got) return refuse(`${shown} does not decode: ${got.error}`);
  if ('large' in got) return refuse(`${shown}: ${tooLarge({ width: got.large[0], height: got.large[1] })}`);
  return { width: got.w, height: got.h, data: new Uint8Array(Buffer.from(got.b64, 'base64')), format: info.format, lossy: info.lossy, by: 'chromium' };
}
