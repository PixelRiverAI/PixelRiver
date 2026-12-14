// The content hash of receipts and provenance records: `sha256:<64 hex>` over a file's bytes, with CRLF read as LF in a
// text file (eol.mts eolNormalized: binary by extension, or a NUL in the first 8000 bytes). Scaffolded games set
// `eol=lf` without marking SVG or JSON binary, so a raw hash of a text asset would change after a checkout and a
// shipped file would no longer match its receipt on a clone. A file over LARGE_FILE_BYTES is hashed as it is, in
// chunks (no text asset is that large, and a mesh must not be read as one string). `bytes` beside a hash is always the
// file's raw size. A receipt's own files are JSON, which never holds a raw CR, so their hashes read line ends away
// (lineHash, lfHash): a receipt committed as values and checked out with CRLF still matches its chain and its digest.
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { eolNormalized } from '../eol.mts';

/** Files larger than this are hashed as they are, read in chunks. */
export const LARGE_FILE_BYTES = 16 * 1024 * 1024;
const CHUNK_BYTES = 1024 * 1024;

/** `sha256:<hex>` of bytes exactly as given. */
export function rawHash(raw: string | Uint8Array): string {
  return `sha256:${createHash('sha256').update(raw).digest('hex')}`;
}

/** The hash of one log line: its bytes without any trailing CR or LF. */
export function lineHash(line: Buffer): string {
  let end = line.length;
  while (end > 0 && (line[end - 1] === 0x0d || line[end - 1] === 0x0a)) end--;
  return rawHash(line.subarray(0, end));
}

/** The hash of a receipt file's bytes (or a run of its lines) with CRLF read as LF. */
export function lfHash(bytes: Buffer): string {
  return rawHash(bytes.indexOf(0x0d) === -1 ? bytes : Buffer.from(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1'));
}

/**
 * The content hash of bytes read from a file named `name` (its extension decides binary): CRLF as LF in text, by the
 * rule hashFile keeps, so a file and its bytes always hash the same: more than LARGE_FILE_BYTES are hashed as they are
 * (never turned into text).
 * @param name the file's name or path, for its extension
 */
export function hashBytes(bytes: Buffer, name: string = ''): string {
  return rawHash(bytes.length > LARGE_FILE_BYTES ? bytes : eolNormalized(bytes, name));
}

/**
 * A file's content hash and raw size, read through one handle (the size is the handle's, so the two agree). Throws
 * the file system's error for a file that cannot be read.
 * @param name the name whose extension decides binary (a kept take named without its extension passes its output's)
 */
export function hashFile(file: string, name: string = file): { hash: string; bytes: number } {
  const fd = openSync(file, 'r');
  try {
    const size = fstatSync(fd).size;
    if (size <= LARGE_FILE_BYTES) {
      const buf = Buffer.alloc(size);
      let got = 0;
      while (got < size) {
        const n = readSync(fd, buf, got, size - got, got);
        if (n === 0) break;
        got += n;
      }
      return { hash: hashBytes(buf.subarray(0, got), name), bytes: got };
    }
    const h = createHash('sha256');
    const buf = Buffer.alloc(CHUNK_BYTES);
    let at = 0;
    for (;;) {
      const n = readSync(fd, buf, 0, CHUNK_BYTES, at);
      if (n === 0) break;
      h.update(buf.subarray(0, n));
      at += n;
    }
    return { hash: `sha256:${h.digest('hex')}`, bytes: at };
  } finally {
    closeSync(fd);
  }
}
