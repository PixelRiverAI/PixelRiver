// What a picture's first bytes say (its format, whether its compression loses pixels, its size), with nothing to
// import but glb.mts's header reader: picture.mts (which reaches for Chromium and the project) re-exports it, and the
// receipt writer (recipes/facts.mts) imports it from here, so a command that writes a receipt does not load those.
import { closeSync, openSync, readSync } from 'node:fs';
import { imageInfo } from './glb.mts';

/** The picture formats read. */
export type PictureFormat = 'png' | 'jpeg' | 'webp' | 'gif';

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

/** pictureInfo of a file, from its first 64 KB; null for no picture. Throws where the file cannot be read. */
export function pictureFileInfo(file: string): PictureInfo | null {
  const fd = openSync(file, 'r');
  try {
    const head = Buffer.alloc(64 * 1024);
    return pictureInfo(head.subarray(0, readSync(fd, head, 0, head.length, 0)));
  } finally {
    closeSync(fd);
  }
}
