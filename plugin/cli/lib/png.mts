// Zero-dependency PNG decoding (every non-interlaced PNG: 1-16-bit, grey, RGB, indexed, with tRNS transparency) and
// encoding (8-bit RGBA) + frame metrics.
import zlib from 'node:zlib';

const SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Channels per color type. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** Bit depths the PNG spec allows per color type. */
const DEPTHS: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
/** Larger images are refused before any pixel buffer is allocated (a 10000x10000 frame is 400 MB of RGBA). */
const MAX_PIXELS = 100_000_000;
/** Bytes a file may hold after its last row and still decode. */
const SURPLUS_BYTES = 64 * 1024;

/** RGBA pixels, 8 bits per channel, as the frame metrics read them. */
export type RgbaFrame = { width: number; height: number; data: ArrayLike<number> };
/** A rectangle in device px. */
export type FrameRegion = { x: number; y: number; width: number; height: number };

/** The bytes of a Buffer (or any byte array) as a plain Uint8Array over the same memory. */
const bytesOf = (b: { buffer: ArrayBufferLike; byteOffset: number; length: number }) => new Uint8Array(b.buffer, b.byteOffset, b.length);
/** The parts joined into one new array. */
function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/**
 * @returns RGBA pixels, 8 bits per channel
 */
export function decodePng(buf: Buffer): { width: number; height: number; data: Uint8Array<ArrayBuffer> } {
  if (!Buffer.isBuffer(buf) || buf.length < 8 || SIGNATURE.some((b, i) => buf[i] !== b)) throw new Error('Not a PNG');
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  const idat: Uint8Array[] = [];
  let header = false;
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    // the header comes first, whole (13 bytes)
    if (!header && (type !== 'IHDR' || data.length !== 13)) throw new Error(type === 'IHDR' ? `Bad PNG header (IHDR is ${data.length} bytes, not 13)` : 'Bad PNG: the first chunk is not IHDR');
    pos += 12 + len;
    if (type === 'IHDR' && !header) {
      header = true;
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(bytesOf(data));
    else if (type === 'IEND') break;
  }
  if (!header) throw new Error('Bad PNG: no IHDR chunk');
  const channels = CHANNELS[colorType];
  if (interlace !== 0 || channels === undefined || !DEPTHS[colorType].includes(bitDepth)) {
    throw new Error(`Unsupported PNG (bit depth ${bitDepth}, color type ${colorType}, interlace ${interlace}${interlace ? ': save it without interlacing' : ''})`);
  }
  if (width < 1 || height < 1) throw new Error(`Bad PNG size (${width}x${height})`);
  if (width * height > MAX_PIXELS) throw new Error(`PNG too large (${width}x${height})`);
  // filters work on bytes: bpp is the byte distance to the same channel of the previous pixel (at least 1)
  const bpp = Math.max(1, (channels * bitDepth) >> 3);
  const stride = Math.ceil((width * channels * bitDepth) / 8);
  // never inflated far past what the header says the rows hold (a small file can declare 1x1 and inflate to
  // gigabytes); a few surplus bytes after the last row are ignored, as other decoders do
  const expected = height * (stride + 1);
  let raw: Buffer;
  try {
    raw = zlib.inflateSync(concatBytes(idat), { maxOutputLength: expected + SURPLUS_BYTES });
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ERR_BUFFER_TOO_LARGE') throw new Error(`Bad PNG: its pixel data is larger than ${width}x${height} needs`);
    throw new Error(`Corrupt PNG data (${err instanceof Error ? err.message : String(err)})`);
  }
  if (raw.length < expected) throw new Error('Truncated PNG data');
  const out = new Uint8Array(width * height * 4);
  // sample i of a row: its full value (for tRNS keys) and its 8-bit value
  const full = (row: Uint8Array, i: number): number => {
    if (bitDepth === 8) return row[i];
    if (bitDepth === 16) return (row[i * 2] << 8) | row[i * 2 + 1];
    const bit = i * bitDepth;
    return (row[bit >> 3] >> (8 - bitDepth - (bit & 7))) & ((1 << bitDepth) - 1);
  };
  const to8 = (v: number): number => (bitDepth === 16 ? v >> 8 : bitDepth === 8 ? v : (v * 255) / ((1 << bitDepth) - 1));
  const t = trns;
  const key = t && (colorType === 0 || colorType === 2) && t.length >= channels * 2 ? Array.from({ length: channels }, (_, c) => t.readUInt16BE(c * 2)) : null;
  let prev = new Uint8Array(stride);
  let cur = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    for (let i = 0; i < stride; i++) {
      const x = raw[rowStart + 1 + i];
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v: number;
      switch (filter) {
        case 0: v = x; break;
        case 1: v = x + a; break;
        case 2: v = x + b; break;
        case 3: v = x + ((a + b) >> 1); break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default: throw new Error(`Bad PNG filter ${filter}`);
      }
      cur[i] = v & 0xff;
    }
    for (let xPix = 0; xPix < width; xPix++) {
      const o = (y * width + xPix) * 4;
      const s = xPix * channels;
      if (colorType === 3) {
        const idx = full(cur, s);
        const p = idx * 3;
        out[o] = palette?.[p] ?? 0; out[o + 1] = palette?.[p + 1] ?? 0; out[o + 2] = palette?.[p + 2] ?? 0;
        out[o + 3] = trns && idx < trns.length ? trns[idx] : 255;
        continue;
      }
      const v0 = full(cur, s);
      if (colorType === 0 || colorType === 4) {
        out[o] = out[o + 1] = out[o + 2] = to8(v0);
        out[o + 3] = colorType === 4 ? to8(full(cur, s + 1)) : key && v0 === key[0] ? 0 : 255;
      } else {
        const v1 = full(cur, s + 1);
        const v2 = full(cur, s + 2);
        out[o] = to8(v0); out[o + 1] = to8(v1); out[o + 2] = to8(v2);
        out[o + 3] = colorType === 6 ? to8(full(cur, s + 3)) : key && v0 === key[0] && v1 === key[1] && v2 === key[2] ? 0 : 255;
      }
    }
    [prev, cur] = [cur, prev];
  }
  return { width, height, data: out };
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** One PNG chunk: length, 4-letter ASCII type, data, CRC of type and data. */
function chunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * 8-bit RGBA PNG (no filtering: flat pixel art deflates well without it).
 * @param frame RGBA pixels
 * @param [o] level: zlib's compression level (default zlib's own, 6; 9 is the smallest file and the slowest); text:
 * Latin-1 tEXt entries (keyword to value) written before the pixels
 */
export function encodePng({ width, height, data }: { width: number; height: number; data: Uint8Array }, o: { level?: number; text?: Record<string, string> } = {}): Buffer {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = bytesOf(zlib.deflateSync(raw, o.level === undefined ? {} : { level: o.level }));
  const text = Object.entries(o.text ?? {}).map(([k, v]) => chunk('tEXt', bytesOf(Buffer.from(`${k}\0${v}`, 'latin1'))));
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), ...text, chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))]);
}

/**
 * A PNG's tEXt entries (keyword to value) that come before its pixels, read from its first bytes (`head`: the start
 * of the file is enough). Empty for bytes that are not a PNG.
 */
export function pngText(head: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  if (head.length < 8 || SIGNATURE.some((b, i) => head[i] !== b)) return out;
  let pos = 8;
  while (pos + 8 <= head.length) {
    const len = head.readUInt32BE(pos);
    const type = head.toString('ascii', pos + 4, pos + 8);
    if (type === 'IDAT' || type === 'IEND' || pos + 8 + len > head.length) break;
    if (type === 'tEXt') {
      const data = head.subarray(pos + 8, pos + 8 + len);
      const nul = data.indexOf(0);
      if (nul > 0) out[data.toString('latin1', 0, nul)] = data.toString('latin1', nul + 1);
    }
    pos += 12 + len;
  }
  return out;
}

function clampRegion(frame: { width: number; height: number }, region: FrameRegion | null | undefined) {
  const r = region ?? { x: 0, y: 0, width: frame.width, height: frame.height };
  const x0 = Math.max(0, Math.floor(r.x));
  const y0 = Math.max(0, Math.floor(r.y));
  const x1 = Math.min(frame.width, Math.ceil(r.x + r.width));
  const y1 = Math.min(frame.height, Math.ceil(r.y + r.height));
  return { x0, y0, x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
}

/**
 * Non-blank = more than 1% of sampled pixels differ from the most common (quantized) color.
 */
export function analyzeFrame(frame: RgbaFrame, region?: FrameRegion | null): { nonBlank: boolean; differingFraction: number; samples: number } {
  const { x0, y0, x1, y1 } = clampRegion(frame, region);
  const area = (x1 - x0) * (y1 - y0);
  if (area === 0) return { nonBlank: false, differingFraction: 0, samples: 0 };
  const step = Math.max(1, Math.floor(Math.sqrt(area / 40000)));
  const hist = new Map<number, number>();
  let samples = 0;
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const o = (y * frame.width + x) * 4;
      const key = ((frame.data[o] >> 4) << 8) | ((frame.data[o + 1] >> 4) << 4) | (frame.data[o + 2] >> 4);
      hist.set(key, (hist.get(key) ?? 0) + 1);
      samples += 1;
    }
  }
  let mode = 0;
  for (const n of hist.values()) if (n > mode) mode = n;
  const differingFraction = (samples - mode) / samples;
  return { nonBlank: differingFraction > 0.01, differingFraction, samples };
}

/**
 * How much a frame shows, on analyzeFrame's sampling grid: `detail` is the share of neighbouring samples (right and
 * down) that differ by more than 8 in some channel, `luma` the mean brightness (0.2126 R + 0.7152 G + 0.0722 B, 0-255).
 * A frame drawn flat under a DOM HUD still passes analyzeFrame's nonBlank: a blank GPU frame can have
 * 19.5% of its samples off the commonest colour (a dark grey split across a bin edge by a vignette, plus the HUD), yet
 * a detail of 0.0086 against 0.226 for the same state on SwiftShader.
 * @param frame RGBA pixels
 * @param [region] device px
 */
export function frameDetail(frame: RgbaFrame, region: FrameRegion | null): { detail: number; luma: number; samples: number } {
  const { x0, y0, x1, y1 } = clampRegion(frame, region);
  const area = (x1 - x0) * (y1 - y0);
  if (area === 0) return { detail: 0, luma: 0, samples: 0 };
  const step = Math.max(1, Math.floor(Math.sqrt(area / 40000)));
  const d = frame.data;
  const differs = (p: number, q: number) => Math.abs(d[p] - d[q]) > 8 || Math.abs(d[p + 1] - d[q + 1]) > 8 || Math.abs(d[p + 2] - d[q + 2]) > 8;
  const right = step * 4;
  const down = step * frame.width * 4;
  let samples = 0;
  let pairs = 0;
  let edges = 0;
  let lum = 0;
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const o = (y * frame.width + x) * 4;
      lum += 0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2];
      samples += 1;
      if (x + step < x1) {
        pairs += 1;
        if (differs(o, o + right)) edges += 1;
      }
      if (y + step < y1) {
        pairs += 1;
        if (differs(o, o + down)) edges += 1;
      }
    }
  }
  return { detail: pairs ? Math.round((edges / pairs) * 10000) / 10000 : 0, luma: Math.round((lum / samples) * 10) / 10, samples };
}

/**
 * frameDetail of two frames of the same size per tile (the region split `grid` x `grid`, on frameDetail's sampling
 * grid), with how many samples differ between the two frames (more than 8 in some channel): the GPU check leaves out the
 * tiles both renderers draw the same (a DOM HUD over the canvas), so a big text panel cannot hide a flat canvas. Each
 * side is `{ edges, pairs, lum, n }` (frameDetail's counts; a pair belongs to the tile of its left or top sample). null
 * when the sizes differ.
 * @param [region] device px
 */
export function detailTiles(a: RgbaFrame, b: RgbaFrame, region: FrameRegion | null | undefined, grid = 8): Array<{ a: { edges: number; pairs: number; lum: number; n: number }; b: { edges: number; pairs: number; lum: number; n: number }; diff: number }> | null {
  if (a.width !== b.width || a.height !== b.height) return null;
  const { x0, y0, x1, y1 } = clampRegion(a, region);
  const area = (x1 - x0) * (y1 - y0);
  if (area === 0) return [];
  const step = Math.max(1, Math.floor(Math.sqrt(area / 40000)));
  const cols = Math.ceil((x1 - x0) / step);
  const rows = Math.ceil((y1 - y0) / step);
  const side = () => ({ edges: 0, pairs: 0, lum: 0, n: 0 });
  const tiles = Array.from({ length: grid * grid }, () => ({ a: side(), b: side(), diff: 0 }));
  const da = a.data;
  const db = b.data;
  const far = (d: ArrayLike<number>, p: number, q: number) => Math.abs(d[p] - d[q]) > 8 || Math.abs(d[p + 1] - d[q + 1]) > 8 || Math.abs(d[p + 2] - d[q + 2]) > 8;
  const apart = (o: number) => Math.abs(da[o] - db[o]) > 8 || Math.abs(da[o + 1] - db[o + 1]) > 8 || Math.abs(da[o + 2] - db[o + 2]) > 8;
  const right = step * 4;
  const down = step * a.width * 4;
  for (let j = 0, y = y0; y < y1; j++, y += step) {
    const row = Math.min(grid - 1, Math.floor((j * grid) / rows)) * grid;
    for (let i = 0, x = x0; x < x1; i++, x += step) {
      const t = tiles[row + Math.min(grid - 1, Math.floor((i * grid) / cols))];
      const o = (y * a.width + x) * 4;
      t.a.lum += 0.2126 * da[o] + 0.7152 * da[o + 1] + 0.0722 * da[o + 2];
      t.b.lum += 0.2126 * db[o] + 0.7152 * db[o + 1] + 0.0722 * db[o + 2];
      t.a.n += 1;
      t.b.n += 1;
      if (apart(o)) t.diff += 1;
      if (x + step < x1) {
        t.a.pairs += 1;
        t.b.pairs += 1;
        if (far(da, o, o + right)) t.a.edges += 1;
        if (far(db, o, o + right)) t.b.edges += 1;
      }
      if (y + step < y1) {
        t.a.pairs += 1;
        t.b.pairs += 1;
        if (far(da, o, o + down)) t.a.edges += 1;
        if (far(db, o, o + down)) t.b.edges += 1;
      }
    }
  }
  return tiles;
}

/**
 * Count pixels whose RGB differs by more than `threshold` in any channel.
 */
export function diffFrames(a: RgbaFrame, b: RgbaFrame, { threshold = 24 }: { threshold?: number } = {}): { changed: number; total: number } {
  const total = a.width * a.height;
  if (a.width !== b.width || a.height !== b.height) return { changed: total, total };
  let changed = 0;
  const da = a.data;
  const db = b.data;
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    if (Math.abs(da[o] - db[o]) > threshold || Math.abs(da[o + 1] - db[o + 1]) > threshold || Math.abs(da[o + 2] - db[o + 2]) > threshold) {
      changed += 1;
    }
  }
  return { changed, total };
}
