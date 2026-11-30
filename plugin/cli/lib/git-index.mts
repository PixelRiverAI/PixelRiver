// What is staged, read from git's index file without running git (the status line runs no git): a signature over each
// entry's mode, blob id, stage and path, never its stat data, so a `git status` that only refreshes stat data (and
// rewrites the file) does not change it, while staging, unstaging or a new blob does. Index versions 2, 3 and 4
// (prefix-compressed paths); SHA-1 or SHA-256 ids (`hashLength`). Null for anything else (a split index, a file that
// does not parse): callers fall back to the file's modified time.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';

/** The largest index file read (a repository of a few hundred thousand files). */
const INDEX_MAX_BYTES = 64 * 1024 * 1024;

/**
 * The index's entries: [{ mode, sha, stage, path }], or null when the file is not an index this reader knows.
 * @param [o] 20 (SHA-1) or 32 (SHA-256)
 */
export function parseIndex(buf: Buffer, { hashLength = 20 }: { hashLength?: number } = {}) {
  if (!Buffer.isBuffer(buf) || buf.length < 12 || buf.toString('latin1', 0, 4) !== 'DIRC') return null;
  const version = buf.readUInt32BE(4);
  const count = buf.readUInt32BE(8);
  if (![2, 3, 4].includes(version)) return null;
  const entries = [];
  let at = 12;
  // version 4 drops a byte count of the previous path, so the previous path is kept as bytes
  let prev: Buffer = Buffer.alloc(0);
  for (let i = 0; i < count; i++) {
    const start = at;
    if (at + 40 + hashLength + 2 > buf.length) return null;
    const mode = buf.readUInt32BE(at + 24);
    const sha = buf.toString('hex', at + 40, at + 40 + hashLength);
    const flags = buf.readUInt16BE(at + 40 + hashLength);
    at += 40 + hashLength + 2;
    if (flags & 0x4000) {
      if (version < 3) return null;
      at += 2;
    }
    let bytes: Buffer;
    if (version === 4) {
      // varint: how many bytes of the previous path to drop, then the rest of the path up to a NUL
      let c = buf[at++];
      let drop = c & 127;
      while (c & 128) {
        if (at >= buf.length) return null;
        drop += 1;
        c = buf[at++];
        drop = (drop << 7) + (c & 127);
      }
      const end = buf.indexOf(0, at);
      if (end < 0 || drop > prev.length) return null;
      bytes = Buffer.concat([prev.subarray(0, prev.length - drop), buf.subarray(at, end)]);
      at = end + 1;
    } else {
      const end = buf.indexOf(0, at);
      if (end < 0) return null;
      bytes = buf.subarray(at, end);
      // padded with 1-8 NULs to a multiple of 8 from the entry's start
      at = start + ((end - start + 8) & ~7);
    }
    if (at > buf.length) return null;
    entries.push({ mode, sha, stage: (flags >> 12) & 3, path: bytes.toString('utf8') });
    prev = bytes;
  }
  // the extensions (a 4-byte signature and a 4-byte size each) up to the trailing checksum: a split index ("link")
  // keeps its entries elsewhere: unknown
  while (at + 8 <= buf.length - hashLength) {
    if (buf.toString('latin1', at, at + 4) === 'link') return null;
    at += 8 + buf.readUInt32BE(at + 4);
  }
  return entries;
}

/**
 * The staged state's signature (hex), or null when the index cannot be read here.
 * @param file the index file (git rev-parse --git-path index)
 */
export function indexSignature(file: string) {
  try {
    if (statSync(file).size > INDEX_MAX_BYTES) return null;
    const buf = readFileSync(file);
    for (const hashLength of [20, 32]) {
      const entries = parseIndex(buf, { hashLength });
      if (!entries) continue;
      const h = createHash('sha1');
      for (const e of entries) h.update(`${e.mode.toString(8)} ${e.sha} ${e.stage}\t${e.path}\n`);
      return h.digest('hex');
    }
    return null;
  } catch {
    return null;
  }
}
