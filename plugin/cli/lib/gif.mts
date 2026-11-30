// Zero-dependency GIF decoding (GIF87a and GIF89a: global and local colour tables, interlacing, transparency and the
// four disposal methods) into full RGBA frames, and the layout of those frames as one sprite-sheet image. Used by
// `pixelriver sprite frames`, which turns an animated GIF (such as `pixelriver image --out walk.gif`) into a PNG sheet a
// game engine can play.

/** Larger canvases are refused before any pixel buffer is allocated. */
const MAX_PIXELS = 50_000_000;
/** More frames than this is not a game sprite (the Images API makes at most 16). */
export const MAX_FRAMES = 512;
/** All decoded frames together (each is a full RGBA canvas): a small crafted file must not ask for gigabytes. */
export const MAX_TOTAL_BYTES = 512 * 1024 * 1024;

/**
 * Decode an animated (or still) GIF into composited RGBA frames, each the size of the logical screen.
 * Disposal 2 clears the frame's rectangle to transparent (as browsers do), 3 restores what was there before it.
 *   `loop`: the NETSCAPE2.0 repeat count (0 = forever), null when the file has none (plays once)
 */
export function decodeGif(buf: Buffer): { width: number; height: number; loop: number | null; frames: Array<{ data: Uint8Array; delayMs: number }> } {
  if (!Buffer.isBuffer(buf) || buf.length < 13) throw new Error('Not a GIF');
  const sig = buf.toString('latin1', 0, 6);
  if (sig !== 'GIF87a' && sig !== 'GIF89a') throw new Error('Not a GIF');
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  if (!width || !height) throw new Error('GIF has an empty logical screen');
  if (width * height > MAX_PIXELS) throw new Error(`GIF is ${width}x${height}, too large to decode`);
  const packed = buf[10];
  let p = 13;
  const need = (n: number) => {
    if (p + n > buf.length) throw new Error('GIF is truncated');
  };
  let globalTable = null;
  if (packed & 0x80) {
    const size = 3 * (1 << ((packed & 7) + 1));
    need(size);
    globalTable = buf.subarray(p, p + size);
    p += size;
  }
  /** The data sub-blocks starting at p, joined (p moves past the terminator). */
  const subBlocks = () => {
    const parts = [];
    for (;;) {
      need(1);
      const n = buf[p++];
      if (n === 0) break;
      need(n);
      parts.push(buf.subarray(p, p + n));
      p += n;
    }
    return Buffer.concat(parts);
  };

  const canvas = new Uint8Array(width * height * 4);
  const frames = [];
  let loop = null;
  let control = { disposal: 0, delayMs: 0, transparent: -1 };
  let pending = null; // the previous frame's disposal, applied before the next frame is drawn
  while (p < buf.length) {
    const block = buf[p++];
    if (block === 0x3b) break; // trailer
    if (block === 0x21) {
      need(1);
      const label = buf[p++];
      const data = subBlocks();
      if (label === 0xf9 && data.length >= 4) {
        control = { disposal: (data[0] >> 2) & 7, delayMs: data.readUInt16LE(1) * 10, transparent: data[0] & 1 ? data[3] : -1 };
      } else if (label === 0xff && data.length >= 14 && data.toString('latin1', 0, 11) === 'NETSCAPE2.0' && data[11] === 1) {
        loop = data.readUInt16LE(12);
      }
      continue;
    }
    if (block !== 0x2c) throw new Error(`GIF has an unknown block 0x${block.toString(16)}`);
    need(9);
    const left = buf.readUInt16LE(p);
    const top = buf.readUInt16LE(p + 2);
    const w = buf.readUInt16LE(p + 4);
    const h = buf.readUInt16LE(p + 6);
    const flags = buf[p + 8];
    p += 9;
    let table = globalTable;
    if (flags & 0x80) {
      const size = 3 * (1 << ((flags & 7) + 1));
      need(size);
      table = buf.subarray(p, p + size);
      p += size;
    }
    if (!table) throw new Error('GIF frame has no colour table');
    // the frame's own size comes from the file: never decode more than the screen can show
    if (w * h > MAX_PIXELS || w > width * 4 || h > height * 4) throw new Error(`GIF frame is ${w}x${h} on a ${width}x${height} screen: too large to decode`);
    if ((frames.length + 1) * width * height * 4 > MAX_TOTAL_BYTES) throw new Error(`GIF needs more than ${MAX_TOTAL_BYTES / 1024 / 1024} MB for its frames (${width}x${height}, ${frames.length + 1}+ frames)`);
    need(1);
    const minCode = buf[p++];
    if (minCode < 2 || minCode > 11) throw new Error('GIF has a bad LZW code size');
    const indices = lzwDecode(minCode, subBlocks(), w * h);

    if (pending) {
      const { disposal, rect, saved } = pending;
      if (disposal === 2) fillRect(canvas, width, height, rect);
      else if (disposal === 3 && saved) canvas.set(saved);
    }
    const saved = control.disposal === 3 ? canvas.slice() : null;
    const rows = rowOrder(h, Boolean(flags & 0x40));
    for (let row = 0; row < h; row++) {
      const y = top + rows[row];
      if (y >= height) continue;
      for (let x = 0; x < w; x++) {
        const cx = left + x;
        if (cx >= width) continue;
        const idx = indices[row * w + x];
        if (idx === control.transparent || idx * 3 + 2 >= table.length) continue;
        const o = (y * width + cx) * 4;
        canvas[o] = table[idx * 3];
        canvas[o + 1] = table[idx * 3 + 1];
        canvas[o + 2] = table[idx * 3 + 2];
        canvas[o + 3] = 255;
      }
    }
    if (frames.length >= MAX_FRAMES) throw new Error(`GIF has more than ${MAX_FRAMES} frames`);
    frames.push({ data: canvas.slice(), delayMs: control.delayMs });
    pending = { disposal: control.disposal, rect: { left, top, w, h }, saved };
    control = { disposal: 0, delayMs: 0, transparent: -1 };
  }
  if (!frames.length) throw new Error('GIF has no frames');
  return { width, height, loop, frames };
}

/** The canvas row of each stored row: interlaced GIFs store rows 0,8,16…, then 4,12…, then 2,6…, then 1,3…. */
function rowOrder(h: number, interlaced: boolean) {
  const rows = new Array(h);
  if (!interlaced) {
    for (let i = 0; i < h; i++) rows[i] = i;
    return rows;
  }
  let i = 0;
  for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let y = start; y < h; y += step) rows[i++] = y;
  return rows;
}

function fillRect(canvas: Uint8Array, width: number, height: number, { left, top, w, h }: { left: number; top: number; w: number; h: number }) {
  for (let y = top; y < Math.min(height, top + h); y++) canvas.fill(0, (y * width + left) * 4, (y * width + Math.min(width, left + w)) * 4);
}

/** GIF's variable-width LZW: `count` colour indices (a short stream leaves the rest at 0). */
function lzwDecode(minCode: number, data: Uint8Array, count: number) {
  const out = new Uint8Array(count);
  const clear = 1 << minCode;
  const end = clear + 1;
  const prefix = new Int16Array(4096);
  const suffix = new Uint8Array(4096);
  const stack = new Uint8Array(4097);
  for (let i = 0; i < clear; i++) {
    prefix[i] = -1;
    suffix[i] = i;
  }
  let size = minCode + 1;
  let mask = (1 << size) - 1;
  let next = end + 1;
  let prev = -1;
  let first = 0;
  let acc = 0;
  let bits = 0;
  let pos = 0;
  let op = 0;
  while (op < count) {
    while (bits < size) {
      if (pos >= data.length) return out;
      acc |= data[pos++] << bits;
      bits += 8;
    }
    let code = acc & mask;
    acc >>>= size;
    bits -= size;
    if (code === clear) {
      size = minCode + 1;
      mask = (1 << size) - 1;
      next = end + 1;
      prev = -1;
      continue;
    }
    if (code === end) break;
    if (prev === -1) {
      if (code >= clear) throw new Error('GIF has a bad LZW stream');
      out[op++] = code;
      prev = code;
      first = code;
      continue;
    }
    const inCode = code;
    let top = 0;
    if (code >= next) {
      if (code > next) throw new Error('GIF has a bad LZW stream');
      stack[top++] = first;
      code = prev;
    }
    while (code > end) {
      stack[top++] = suffix[code];
      code = prefix[code];
    }
    first = suffix[code];
    stack[top++] = first;
    while (top && op < count) out[op++] = stack[--top];
    if (next < 4096) {
      prefix[next] = prev;
      suffix[next] = first;
      next++;
      if (next === 1 << size && size < 12) {
        size++;
        mask = (1 << size) - 1;
      }
    }
    prev = inCode;
  }
  return out;
}

/**
 * Lay frames out as one sheet: `cols` per row (default: all in one row), left to right, top to bottom.
 * @param frames each `width` x `height` RGBA
 */
export function sheetFromFrames(frames: Array<{ data: Uint8Array }>, width: number, height: number, { cols }: { cols?: number } = {}): { width: number; height: number; data: Uint8Array; cols: number; rows: number } {
  const c = Math.max(1, Math.min(frames.length, cols ?? frames.length));
  const rows = Math.ceil(frames.length / c);
  const W = width * c;
  const H = height * rows;
  if (W * H > MAX_PIXELS) throw new Error(`a ${W}x${H} sheet is too large: pass a --cols that makes it squarer, or use fewer frames`);
  const data = new Uint8Array(W * H * 4);
  frames.forEach((f, i) => {
    const ox = (i % c) * width;
    const oy = Math.floor(i / c) * height;
    for (let y = 0; y < height; y++) data.set(f.data.subarray(y * width * 4, (y + 1) * width * 4), ((oy + y) * W + ox) * 4);
  });
  return { width: W, height: H, data, cols: c, rows };
}
