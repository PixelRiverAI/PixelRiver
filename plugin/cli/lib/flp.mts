// FL Studio project and preset files (.flp, .fst) as FL 24 and older write them: read into events and written back.
// A file is a head chunk ("FLhd": its length 6, the format, the channel count, pulses per quarter note) and a data chunk
// ("FLdt": its length, then events). An event is an id byte and a value: an id below 64 holds one byte, below 128 a
// 16-bit word, below 192 a 32-bit word, and from 192 a length (7 bits per byte, low bits first) and that many bytes.
// FL 25 and newer files add extended events (a 32-bit event 172 whose top byte is 0xC0) whose layout this reader does
// not know: such a file is refused with code `fl-format-newer`, never misread.

/** Bytes in memory of their own (not shared), as files read and Buffer.from make them. */
export type Bytes = Buffer<ArrayBuffer>;
/** One event: a number for the byte, word and dword ids, the bytes for the data ids. */
export type FlEvent = { id: number; value: number | Bytes };
export type FlFile = { format: number; channels: number; ppq: number; events: FlEvent[] };

/** A file this module cannot read or write, with a code the commands turn into their error. */
export class FlpError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

/** The event ids the writer reads or writes, as FL 24 projects and presets use them (verified by rendering). */
export const EV = Object.freeze({
  /** byte: 1 = the playlist plays (song mode); 0 = only the current pattern plays and renders */
  songMode: 9,
  /** byte: beats per bar, and the beat's note value */
  beatsPerBar: 17,
  beatUnit: 18,
  /** byte in a channel preset: it holds a whole channel (levels, envelopes), not only the plugin */
  fullChannel: 21,
  /** word: the pattern selected in the project */
  currentPattern: 67,
  /** word: a channel starts here (its index) */
  channel: 64,
  /** word: a pattern's events follow (its id) */
  pattern: 65,
  /** word: a mixer slot's events end with this (the slot index) */
  slot: 98,
  /** word: the arrangement starts here; everything after the channels */
  arrangement: 99,
  /** word: the mixer insert a channel plays into (0 = master) */
  channelInsert: 104,
  /** dword: a channel's colour, or an effect slot's (0xBBGGRR) */
  color: 128,
  /** dword: a pattern's colour (0xBBGGRR) */
  patternColor: 150,
  /** dword: tempo in thousandths of a BPM */
  tempo: 156,
  /** dword 172 with 0xC0 in its top byte: an FL 25+ extended event */
  extended: 172,
  /** text (UTF-16): a pattern's name */
  patternName: 193,
  /** text: song title, comments, insert name, genre, artist, FL version */
  title: 194,
  comments: 195,
  version: 199,
  pluginName: 201,
  channelName: 203,
  insertName: 204,
  genre: 206,
  artist: 207,
  /** data: a plugin's wrapper (its window, and for an effect u32 insert and u32 slot first) */
  wrapper: 212,
  /** data: the plugin's own state */
  pluginState: 213,
  /** data: envelope and LFO settings, one event per target */
  envelope: 218,
  /** data: channel levels (pan, volume 0-12800, pitch, mod x, mod y, filter type) */
  levels: 219,
  /** data: an FL < 12 preset's mod x, mod y and filter type */
  oldFilter: 220,
  /** data: a pattern's notes, 24 bytes each */
  notes: 224,
  /** data: playlist items, 80 bytes each (FL 24) */
  playlist: 233,
  /** data: a mixer insert's flags; one per insert, in insert order */
  insertFlags: 236,
  /** data: a playlist track's settings (colour at offset 4); one per track */
  trackData: 238,
  /** text: a playlist track's name */
  trackName: 239,
});

const HEAD = 'FLhd';
const DATA = 'FLdt';
/** The largest file read (bytes): FL projects with audio inside stay far below it. */
export const MAX_FILE_BYTES = 256 * 1024 * 1024;

/** The bytes of a data event, or null. */
export const dataOf = (e: FlEvent | undefined): Bytes | null => (e !== undefined && Buffer.isBuffer(e.value) ? e.value : null);

/** UTF-16LE text with its terminating NUL, as FL 11+ writes text events. */
export const flText = (s: string): Bytes => Buffer.from(`${s}\0`, 'utf16le');

/**
 * The text of a text event: FL 11+ writes UTF-16LE; presets saved before FL 11 hold single-byte text with one NUL at the
 * end (`ascii: true`).
 */
export function readFlText(b: Bytes): { text: string; ascii: boolean } {
  const ascii = b.length > 0 && b.indexOf(0) === b.length - 1;
  if (ascii) return { text: b.toString('latin1', 0, b.length - 1), ascii };
  return { text: b.toString('utf16le').replace(/\0+$/, ''), ascii };
}

/** Parse a .flp or .fst file. Throws FlpError: `flp-invalid` (not an FL file, cut short) or `fl-format-newer`. */
export function parseFl(buf: Bytes): FlFile {
  if (buf.length > MAX_FILE_BYTES) throw new FlpError(`the file is ${buf.length} bytes, more than an FL project or preset this reads (${MAX_FILE_BYTES})`, 'flp-invalid');
  if (buf.length < 22 || buf.toString('latin1', 0, 4) !== HEAD) throw new FlpError('not an FL Studio file (no FLhd head)', 'flp-invalid');
  const headLen = buf.readUInt32LE(4);
  if (headLen < 6 || 8 + headLen + 8 > buf.length) throw new FlpError('not an FL Studio file (its head chunk is cut short)', 'flp-invalid');
  const format = buf.readInt16LE(8);
  const channels = buf.readUInt16LE(10);
  const ppq = buf.readUInt16LE(12);
  let p = 8 + headLen;
  if (buf.toString('latin1', p, p + 4) !== DATA) throw new FlpError('not an FL Studio file (no FLdt data chunk)', 'flp-invalid');
  const dataLen = buf.readUInt32LE(p + 4);
  p += 8;
  const end = p + dataLen;
  if (end > buf.length) throw new FlpError('the FL file is cut short (its data chunk runs past the end)', 'flp-invalid');
  const events: FlEvent[] = [];
  const short = () => new FlpError('the FL file is cut short (an event runs past the data chunk)', 'flp-invalid');
  while (p < end) {
    const id = buf[p++];
    if (id < 64) {
      if (p + 1 > end) throw short();
      events.push({ id, value: buf[p] });
      p += 1;
    } else if (id < 128) {
      if (p + 2 > end) throw short();
      events.push({ id, value: buf.readUInt16LE(p) });
      p += 2;
    } else if (id < 192) {
      if (p + 4 > end) throw short();
      const value = buf.readUInt32LE(p);
      if (id === EV.extended && value >>> 24 === 0xc0) {
        const version = events.find((e) => e.id === EV.version);
        const v = dataOf(version);
        throw new FlpError(`saved by FL Studio ${v ? readFlText(v).text : '25 or newer'}, whose extended events this writer cannot read (it reads files FL 24 and older wrote)`, 'fl-format-newer');
      }
      events.push({ id, value });
      p += 4;
    } else {
      let len = 0;
      let shift = 0;
      for (;;) {
        if (p >= end || shift > 28) throw short();
        const b = buf[p++];
        len += (b & 0x7f) * 2 ** shift;
        shift += 7;
        if (!(b & 0x80)) break;
      }
      if (p + len > end) throw short();
      events.push({ id, value: buf.subarray(p, p + len) });
      p += len;
    }
  }
  return { format, channels, ppq, events };
}

function varint(n: number): Bytes {
  const out: number[] = [];
  let left = n;
  do {
    let b = left & 0x7f;
    left = Math.floor(left / 128);
    if (left) b |= 0x80;
    out.push(b);
  } while (left);
  return Buffer.from(out);
}

/** One event's bytes. A data id needs a Buffer value; a number id a whole number that fits its size. */
export function encodeEvent(e: FlEvent): Bytes {
  const { id, value } = e;
  if (!Number.isInteger(id) || id < 0 || id > 255) throw new FlpError(`event id ${id} is not a byte`, 'flp-invalid');
  if (id >= 192) {
    if (!Buffer.isBuffer(value)) throw new FlpError(`event ${id} holds data, not a number`, 'flp-invalid');
    return Buffer.concat([Buffer.from([id]), varint(value.length), value]);
  }
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new FlpError(`event ${id} holds a whole number`, 'flp-invalid');
  if (id < 64) return Buffer.from([id, value & 0xff]);
  if (id < 128) {
    const b = Buffer.alloc(3);
    b[0] = id;
    b.writeUInt16LE(value & 0xffff, 1);
    return b;
  }
  const b = Buffer.alloc(5);
  b[0] = id;
  b.writeUInt32LE(value >>> 0, 1);
  return b;
}

/** A whole file: the head (format 0, the channel count, `ppq`) and the events. */
export function encodeFl(events: FlEvent[], { channels, ppq }: { channels: number; ppq: number }): Bytes {
  const body = Buffer.concat(events.map(encodeEvent));
  const head = Buffer.alloc(22);
  head.write(HEAD, 0, 'latin1');
  head.writeUInt32LE(6, 4);
  head.writeInt16LE(0, 8);
  head.writeUInt16LE(channels, 10);
  head.writeUInt16LE(ppq, 12);
  head.write(DATA, 14, 'latin1');
  head.writeUInt32LE(body.length, 18);
  return Buffer.concat([head, body]);
}
