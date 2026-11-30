// pixel-kit-node.mts - Node-only PNG helpers for pixel-kit. Zero npm dependencies.
//   savePng(path, img)                       writes an 8-bit RGBA PNG of an RGBA image or a PixelBuffer
//   loadPng(path) -> { width, height, data } reads any non-interlaced PNG (to sample a reference's colours)
//   encodePng({ width, height, data })      the PNG file's bytes
// Encoding and decoding are PixelRiver's zero-dependency PNG code (./png.mts), copied beside this file.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { decodePng, encodePng as encodeRgba } from './png.mts';
import { PixelBuffer, toRGBA } from './pixel-kit.mts';

/** RGBA pixels, 8 bits per channel (pixel-kit's Image; a Uint8Array is taken too). */
export type RgbaImage = { width: number; height: number; data: Uint8ClampedArray | Uint8Array };

/**
 * RGBA image -> PNG file bytes (8-bit RGBA, filter 0 per row: flat pixel art deflates well without filtering; zlib
 * level 9, the smallest file). Anything else (a PixelBuffer: K.toRGBA(buffer) first, or savePng, which converts it)
 * throws a message that says so.
 */
export function encodePng(img: RgbaImage): Buffer {
  const { width, height, data } = img;
  if (!(data instanceof Uint8ClampedArray || data instanceof Uint8Array)) throw new Error(`pixel-kit-node: encodePng needs an RGBA image ({ width, height, data: Uint8ClampedArray }); a PixelBuffer goes through K.toRGBA(buffer) first`);
  if (!(width > 0 && height > 0) || data.length !== width * height * 4) throw new Error(`pixel-kit-node: bad image ${width}x${height} with ${data.length} bytes`);
  return encodeRgba({ width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.length) }, { level: 9 });
}

/**
 * Write an RGBA image ({ width, height, data }) or a PixelBuffer (converted with toRGBA: 1-bit alpha) as a PNG;
 * creates the folder. Returns the path.
 */
export function savePng(path: string, img: RgbaImage | PixelBuffer): string {
  const png = encodePng(img instanceof PixelBuffer ? toRGBA(img) : img);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, new Uint8Array(png.buffer, png.byteOffset, png.length));
  return path;
}

/** Read a PNG into { width, height, data: Uint8ClampedArray RGBA } (every non-interlaced PNG): pixel-kit's Image. */
export async function loadPng(path: string): Promise<{ width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> }> {
  const f = decodePng(readFileSync(path));
  if (!(Number.isInteger(f.width) && f.width > 0 && Number.isInteger(f.height) && f.height > 0) || !(f.data instanceof Uint8Array) || f.data.length !== f.width * f.height * 4) {
    throw new Error(`pixel-kit-node: ${path} did not decode to ${f.width}x${f.height} RGBA pixels`);
  }
  return { width: f.width, height: f.height, data: new Uint8ClampedArray(f.data.buffer, f.data.byteOffset, f.data.length) };
}
