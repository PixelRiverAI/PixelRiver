// The leak scan (`pixelriver scan`, and the playtest gate): look for the EXACT stored key values, in the encodings the
// redactor knows, in what would ship (a build folder and its source maps) or in what is about to be committed
// (the git index). A key must never end up in a game bundle or in git.
//
// The report names `file:offset -> credential`. It never holds a value, a form of one, or any surrounding bytes.
//
// Files are read as BYTES and compared against each form's UTF-8 bytes. Symbolic links and junctions are not
// followed (a link is listed as skipped), and neither are `.git` and `node_modules` inside a scanned folder
// (listed as `excluded`: they are not part of what ships). A file is classified with lstat, not with
// directory-entry flags: on Windows a Dirent calls every reparse point a link, including OneDrive "Files On
// Demand" placeholders, which would silently skip real game files. A file that cannot be read (an offline
// placeholder, a permission problem) is listed as skipped, never ignored. Files over 20 MB are skipped and listed.
//
// Compressed files: a file is taken for compressed by its extension OR its magic bytes. gzip (`1f 8b`, .gz .tgz)
// and brotli (.br; it has no magic) are decompressed once, with the output capped at the size limit, and the
// decompressed bytes are searched too (hits are named "<file> (decompressed)"). zip (`PK\x03\x04`), zstd
// (`28 b5 2f fd`), bzip2, xz and 7z cannot be read here: such a file is listed as skipped, never counted as
// scanned (its raw bytes are still searched, which finds a key in a stored entry). A corrupt archive, one that
// expands past the limit, or one holding another compressed stream is listed as skipped with the reason.
// A scan with anything skipped, or with a credential it could not read, is INCOMPLETE and says so.
//
// What this scan does NOT detect: a key split by string concatenation in the code ('sk-' + 'abc…'), a key written
// as UTF-16 text, a hex-encoded key, base64 inside base64, and anything inside an archive format listed above.
//
// `--staged` asks git for the staged paths (`git diff --cached --name-only -z`) and reads their blobs from the index
// with ONE `git cat-file --batch` process (`:0:<path>` lines in, framed blobs out; a blob over the limit is skipped
// without being buffered). Staged hits name the path relative to the REPOSITORY ROOT, as git reports it. git is
// always an absolute path found on PATH with project directories excluded (a cloned repo cannot plant
// `node_modules/.bin/git`), spawned with shell:false, the reduced environment and guarded argv every PixelRiver git
// call gets (../git-exec.mts), a timeout and a kill through the child handle; any git failure stops all work at once.
import { spawn } from 'node:child_process';
import type { ChildProcessByStdio } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import type { Stats } from 'node:fs';
import type { Readable, Writable } from 'node:stream';
import path from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { findGit as findGitOnPath, gitArgv, gitEnv } from '../git-exec.mts';
import { errorCode } from '../guards.mts';
import { CliError } from '../output.mts';
import { toPosix } from '../paths.mts';
import { loadCards } from './cards.mts';
import { allSecretsDetailed } from './credentials.mts';
import { untrustedRoots } from './detect.mts';
import { pixelriverHome } from './home.mts';
import { commandBackend, envBackend, osBackend } from './keystore.mts';
import { MIN_SECRET_LEN, encodings } from './redact.mts';
import { programFor } from './run.mts';

/** Files bigger than this are skipped and listed (20 MiB). */
export const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;
/** What `pixelriver scan` looks at when it is given no path. */
export const DEFAULT_SCAN_PATHS = Object.freeze(['dist']);
/** Folders left out of a scan of a larger tree (named only when met inside it, never when asked for). */
const EXCLUDED_DIRS = new Set(['.git', 'node_modules']);
/** Largest `git diff --cached --name-only` output read. */
const MAX_LIST_BYTES = 16 * 1024 * 1024;
/** Longest `git cat-file --batch` header line (a "missing" line repeats the requested name). */
const MAX_HEADER_BYTES = 64 * 1024;
/**
 * git gets this long to answer (an idle timeout for the batch: any output restarts it, so a huge staged blob that
 * streams steadily is read whole; there is no overall deadline).
 */
const GIT_TIMEOUT_MS = 60_000;
const MAX_SKIPPED_LISTED = 200;

/** One byte sequence to look for and the credential that claims it. */
type Needle = { credential: string; bytes: Buffer };
/** What a scan collects: the result scanForSecrets returns. */
type ScanResult = Awaited<ReturnType<typeof scanForSecrets>>;
/** The file operations a scan uses (`fs` of scanForSecrets replaces any of them). */
type ScanFs = Required<NonNullable<NonNullable<Parameters<typeof scanForSecrets>[0]>['fs']>>;
type GitProgram = ReturnType<typeof programFor>;
type GitEnv = Record<string, string | undefined>;
/** One answer of `git cat-file --batch`, as frameParser reports it. */
type FrameItem = { status: 'ok'; data: Buffer } | { status: 'large' | 'type'; size: number } | { status: 'missing' };

function cliErr(message: string, code: string, fix: string, exit = 1) {
  return new CliError(message, exit, { error: { code, ...(fix ? { fix } : {}) } });
}

const errCode = (err: unknown) => (err && typeof errorCode(err) === 'string' ? errorCode(err) : 'error');
/** An error code or name as one safe word for a message. */
const codeWord = (err: unknown) => String(errCode(err)).replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 40) || 'error';

// ----------------------------------------------------------------------------------------------- needles

/**
 * The base64 and base64url text a value leaves INSIDE a longer base64 text (an inline source map, a data: URL):
 * there it starts at any of the three alignments of a 3-byte group, so the plain form of the value alone is not
 * enough. For each alignment the characters that also depend on the bytes next to the value are cut off, which
 * leaves the part that is the same wherever the value sits.
 * @param bytes the value's UTF-8 bytes
 */
export function embeddedBase64Forms(bytes: Buffer): string[] {
  const forms = [];
  for (const encoding of ['base64', 'base64url'] as const) {
    for (let shift = 0; shift < 3; shift++) {
      const text = Buffer.concat([Buffer.alloc(shift), bytes]).toString(encoding).replace(/=+$/, '');
      const lead = [0, 2, 3][shift]; // characters that hold the bytes before the value
      const tail = (shift + bytes.length) % 3 === 0 ? 0 : 1; // the last character holds bits of the byte after it
      forms.push(text.slice(lead, text.length - tail));
    }
  }
  return forms;
}

/**
 * Every byte sequence to look for: each secret's forms (see `encodings`) as UTF-8 bytes, plus its base64 forms as
 * they appear inside a longer base64 text (see `embeddedBase64Forms`). A secret shorter than `MIN_SECRET_LEN` is
 * never searched (too many false hits). Identical byte strings are kept once, under the first credential that
 * claims them.
 */
export function buildNeedles(secrets: Array<{ name: string; value: string }>): { needles: Array<{ credential: string; bytes: Buffer }>; known: number } {
  const seen = new Set<string>();
  const needles: Needle[] = [];
  let known = 0;
  for (const secret of secrets ?? []) {
    if (!secret || typeof secret.value !== 'string' || secret.value.length < MIN_SECRET_LEN || typeof secret.name !== 'string') continue;
    known += 1;
    for (const form of [...encodings(secret.value), ...embeddedBase64Forms(Buffer.from(secret.value, 'utf8'))]) {
      if (form.length < MIN_SECRET_LEN) continue;
      const bytes = Buffer.from(form, 'utf8');
      const key = bytes.toString('latin1');
      if (seen.has(key)) continue;
      seen.add(key);
      needles.push({ credential: secret.name, bytes });
    }
  }
  return { needles, known };
}

/** credential -> lowest byte offset at which any of its forms occurs in `buf`. */
function search(buf: Buffer, needles: Needle[]) {
  const found = new Map<string, number>();
  for (const { credential, bytes } of needles) {
    if (bytes.length > buf.length) continue;
    const at = buf.indexOf(bytes);
    if (at !== -1 && (!found.has(credential) || at < found.get(credential)!)) found.set(credential, at);
  }
  return found;
}

// ------------------------------------------------------------------------------------------- compression

const startsWith = (buf: Buffer, bytes: readonly number[]) => buf.length >= bytes.length && bytes.every((b, i) => buf[i] === b);

/**
 * The compressed formats that are recognised, by extension and/or magic bytes. `decode` reads the format with
 * node:zlib; without it the format is only listed as not searched.
 */
const COMPRESSED = Object.freeze([
  { kind: 'gzip', exts: ['.gz', '.gzip', '.tgz'], magic: [0x1f, 0x8b], decode: gunzipSync },
  { kind: 'brotli', exts: ['.br'], magic: null, decode: brotliDecompressSync },
  { kind: 'zip', exts: ['.zip'], magic: [0x50, 0x4b, 0x03, 0x04], decode: null },
  { kind: 'zstd', exts: ['.zst', '.zstd'], magic: [0x28, 0xb5, 0x2f, 0xfd], decode: null },
  { kind: 'bzip2', exts: ['.bz2'], magic: [0x42, 0x5a, 0x68], magicAfter: { at: 4, bytes: [0x31, 0x41, 0x59, 0x26, 0x53, 0x59] }, decode: null },
  { kind: 'xz', exts: ['.xz'], magic: [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00], decode: null },
  { kind: '7z', exts: ['.7z'], magic: [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], decode: null },
]);

/** The compressed format a file is, by its extension (when `name` is given) or by its first bytes. */
function compressionOf(buf: Buffer, name: string) {
  const ext = name ? path.extname(name).toLowerCase() : '';
  return COMPRESSED.find((c) => {
    if (ext && c.exts.includes(ext)) return true;
    if (!c.magic || !startsWith(buf, c.magic)) return false;
    return !c.magicAfter || (buf.length >= c.magicAfter.at + c.magicAfter.bytes.length && startsWith(buf.subarray(c.magicAfter.at), c.magicAfter.bytes));
  });
}

/**
 * Search the bytes of one file (or index blob) and, for gzip and brotli, the bytes they hold. A file that could not
 * be searched in full goes to `skipped` and is not counted in `scanned`.
 */
function searchContent({ buf, file, name, needles, maxBytes, staged, result }: { buf: Buffer; file: string; name: string; needles: Needle[]; maxBytes: number; staged: boolean; result: ScanResult }) {
  const hit = (found: Map<string, number>, label: string, decompressed: boolean) => {
    for (const [credential, offset] of found) result.hits.push({ file: label, offset, credential, ...(decompressed ? { decompressed: true } : {}), ...(staged ? { staged: true } : {}) });
  };
  hit(search(buf, needles), file, false);
  const format = compressionOf(buf, name);
  if (!format) {
    result.scanned += 1;
    return;
  }
  if (!format.decode) {
    result.skipped.push(`${file} (compressed, not searched)`);
    return;
  }
  let inner: Buffer;
  try {
    inner = format.decode(buf, { maxOutputLength: maxBytes });
  } catch (err) {
    const reason = errCode(err) === 'ERR_BUFFER_TOO_LARGE' ? `expands to more than ${limitText(maxBytes)}` : `not valid ${format.kind} data (${codeWord(err)})`;
    result.skipped.push(`${file} (compressed, not searched: ${reason})`);
    return;
  }
  if (compressionOf(inner, '')) {
    result.skipped.push(`${file} (compressed, not searched: it holds another compressed stream)`);
    return;
  }
  hit(search(inner, needles), `${file} (decompressed)`, true);
  result.scanned += 1;
}

// ------------------------------------------------------------------------------------------------- git

/**
 * The absolute path of `git` (../git-exec.mts findGit), found on PATH with the working folder, the PixelRiver project
 * that holds it and their git work trees left out, so a cloned repo cannot plant one. Null when there is none.
 */
export function findGit({ env = process.env, cwd = process.cwd() }: { env?: Record<string, string | undefined>; cwd?: string } = {}): string | null {
  return findGitOnPath(cwd, env, { exclude: untrustedRoots(cwd) });
}

const firstLine = (text: unknown) => String(text).split(/\r?\n/).find((l) => l.trim()) ?? '';
const oneLine = (text: unknown, max = 160) => firstLine(text).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, max);

type GitStart = { cwd: string; env: GitEnv; options?: string[] };
function startGit(program: GitProgram, args: string[], opts: GitStart & { stdin: true }): ChildProcessByStdio<Writable, Readable, Readable>;
function startGit(program: GitProgram, args: string[], opts: GitStart & { stdin: boolean }): ChildProcessByStdio<Writable | null, Readable, Readable>;
/**
 * Start git: `args` is the subcommand and its arguments, sent through gitArgv (no fsmonitor command, textconv filter
 * or external diff of the repository's config runs); `options` are git options that go before the subcommand.
 */
function startGit(program: GitProgram, args: string[], { cwd, env, stdin, options = [] }: GitStart & { stdin: boolean }) {
  try {
    return spawn(program.cmd, [...program.args, ...options, ...gitArgv(args)], { cwd, env, shell: false, windowsHide: true, stdio: [stdin ? 'pipe' : 'ignore', 'pipe', 'pipe'] }) as ChildProcessByStdio<Writable | null, Readable, Readable>;
  } catch (err) {
    throw cliErr(`git could not be started (${errCode(err)})`, 'git-failed', 'check that git runs: git --version');
  }
}

const timeoutError = (ms: number) => cliErr(`git did not answer within ${Math.round(ms / 1000)} s`, 'git-failed', 'run git status in the project to see what is wrong');

/**
 * Run git once: shell:false, no stdin, output capped at `limit` bytes (the child is killed through its handle
 * when it writes more), a timeout. `options`: git options before the subcommand (startGit). Resolves `{ code, stdout, stderr, truncated }`; rejects only when git cannot start.
 */
function runGit({ program, args, options = [], cwd, env, limit, timeoutMs = GIT_TIMEOUT_MS }: { program: GitProgram; args: string[]; options?: string[]; cwd: string; env: GitEnv; limit: number; timeoutMs?: number }) {
  return new Promise<{ code: number | null; stdout: Buffer; stderr: string; truncated: boolean }>((resolve, reject) => {
    let child: ReturnType<typeof startGit>;
    try {
      child = startGit(program, args, { cwd, env, stdin: false, options });
    } catch (err) {
      reject(err);
      return;
    }
    const out: Buffer[] = [];
    let size = 0;
    let truncated = false;
    let errText = '';
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    // A child that outlives its kill (or leaves a helper holding the pipes) must not hang the scan: stop reading.
    const stop = () => {
      child.kill(); // still running, so the handle is still ours
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const timer = setTimeout(() => {
      stop();
      done(() => reject(timeoutError(timeoutMs)));
    }, timeoutMs);
    timer.unref?.();
    child.stdout.on('data', (chunk) => {
      if (truncated) return;
      size += chunk.length;
      if (size > limit) {
        truncated = true;
        stop();
        done(() => resolve({ code: null, stdout: Buffer.alloc(0), stderr: errText, truncated: true }));
        return;
      }
      out.push(chunk);
    });
    child.stderr.on('data', (chunk) => {
      if (errText.length < 4096) errText += chunk.toString('utf8');
    });
    child.on('error', (err) => done(() => reject(cliErr(`git could not be run (${errCode(err)})`, 'git-failed', 'check that git runs: git --version'))));
    child.on('close', (code) => done(() => resolve({ code, stdout: Buffer.concat(out), stderr: errText, truncated })));
  });
}

/**
 * A parser for the output of `git cat-file --batch`: per requested object either `<oid> <type> <size>\n<size bytes>\n`
 * or `<name> missing\n`, in request order. `onItem(index, item)` gets `{ status: 'ok', data }` for a blob within
 * `maxBytes`, `{ status: 'large', size }` for a bigger one (its bytes are dropped as they arrive, never buffered),
 * `{ status: 'type', size }` for an object that is not a blob and `{ status: 'missing' }`.
 */
function frameParser({ maxBytes, onItem }: { maxBytes: number; onItem: (index: number, item: FrameItem) => void }) {
  const FOUND = /^[0-9a-f]{40,64} (blob|tree|commit|tag) (\d+)$/;
  let state = 'header';
  let head: Buffer[] = [];
  let headLen = 0;
  let index = 0;
  let mode: 'keep' | 'type' | 'large' = 'keep';
  let size = 0;
  let need = 0;
  let got = 0;
  let chunks: Buffer[] = [];
  const protocol = () => cliErr('git cat-file answered in a form PixelRiver does not understand', 'git-failed', 'update git, or scan the build folder instead: pixelriver scan dist');

  function header(line: string) {
    const m = FOUND.exec(line);
    if (m) {
      size = Number(m[2]);
      mode = m[1] !== 'blob' ? 'type' : size > maxBytes ? 'large' : 'keep';
      need = size + 1; // the object, then a newline
      got = 0;
      chunks = [];
      state = 'body';
    } else if (/ (missing|ambiguous)$/.test(line)) {
      onItem(index++, { status: 'missing' });
    } else {
      throw protocol();
    }
  }

  return {
    push(input: Buffer) {
      let buf = input;
      while (buf.length) {
        if (state === 'header') {
          const nl = buf.indexOf(10);
          if (nl === -1) {
            head.push(buf);
            headLen += buf.length;
            if (headLen > MAX_HEADER_BYTES) throw protocol();
            return;
          }
          head.push(buf.subarray(0, nl));
          buf = buf.subarray(nl + 1);
          const line = Buffer.concat(head).toString('utf8');
          head = [];
          headLen = 0;
          header(line);
        } else {
          const take = Math.min(need - got, buf.length);
          if (mode === 'keep') chunks.push(buf.subarray(0, take));
          got += take;
          buf = buf.subarray(take);
          if (got === need) {
            state = 'header';
            if (mode === 'keep') {
              const all = Buffer.concat(chunks);
              chunks = [];
              onItem(index++, { status: 'ok', data: all.subarray(0, size) });
            } else {
              onItem(index++, { status: mode, size });
            }
          }
        }
      }
    },
  };
}

/**
 * Read blobs from the index with ONE `git cat-file --batch`: `:0:<name>` lines on stdin, framed objects on stdout.
 * Any failure (git cannot start, a malformed answer, git ending early, no output for `idleMs`) kills the child
 * through its handle and rejects at once. Resolves when every name was answered.
 */
function catBatch({ program, names, cwd, env, maxBytes, idleMs, onItem }: { program: GitProgram; names: string[]; cwd: string; env: GitEnv; maxBytes: number; idleMs: number; onItem: (index: number, item: FrameItem) => void }) {
  return new Promise<void>((resolve, reject) => {
    let child: ChildProcessByStdio<Writable, Readable, Readable>;
    try {
      child = startGit(program, ['cat-file', '--batch'], { cwd, env, stdin: true });
    } catch (err) {
      reject(err);
      return;
    }
    let settled = false;
    let errText = '';
    let timer: NodeJS.Timeout | null = null;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const stop = () => {
      child.kill(); // still running, so the handle is still ours
      child.stdout.destroy();
      child.stderr.destroy();
      child.stdin.destroy();
    };
    const fail = (err: unknown) => {
      stop();
      finish(() => reject(err));
    };
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => fail(timeoutError(idleMs)), idleMs);
      timer.unref?.();
    };
    const parser = frameParser({
      maxBytes,
      onItem: (i, item) => {
        onItem(i, item);
        if (i + 1 === names.length) {
          finish(resolve);
          stop();
        }
      },
    });
    arm();
    child.stdout.on('data', (chunk) => {
      if (settled) return;
      try {
        parser.push(chunk);
      } catch (err) {
        fail(err instanceof CliError ? err : cliErr('git cat-file could not be read', 'git-failed', 'run git status in the project to see what is wrong'));
        return;
      }
      if (!settled) arm();
    });
    child.stderr.on('data', (chunk) => {
      if (errText.length < 4096) errText += chunk.toString('utf8');
    });
    child.stdin.on('error', () => {});
    child.on('error', (err) => fail(cliErr(`git could not be run (${errCode(err)})`, 'git-failed', 'check that git runs: git --version')));
    child.on('close', (code) => {
      if (!settled) fail(cliErr(`git stopped before it had read every staged file (exit ${code}${errText ? `: ${oneLine(errText)}` : ''})`, 'git-failed', 'run git status in the project to see what is wrong'));
    });
    child.stdin.end(Buffer.from(names.map((n) => `:0:${n}\n`).join(''), 'utf8'));
  });
}

// ------------------------------------------------------------------------------------------- reporting

function limitText(maxBytes: number) {
  const mib = 1024 * 1024;
  return maxBytes % mib === 0 ? `${maxBytes / mib} MB` : `${maxBytes} bytes`;
}

// -------------------------------------------------------------------------------------------- the scan

/**
 * Search files, or the git index, for stored key values.
 *
 * `paths` are files or folders (relative to `cwd`). With `staged`, they limit which staged files are read (none
 * given: every staged file); git reads them from the index, so the working copy is irrelevant. `secrets` is
 * `[{ name, value }]`; values shorter than 6 characters are ignored. Nothing in the result holds a value.
 *
 * Returns `{ hits, skipped, excluded, missing, scanned, secretsKnown }`:
 * - `hits` are `{ file, offset, credential }`, one per file and credential at the lowest byte offset, plus
 *   `decompressed: true` (and `file` named "<file> (decompressed)") for a hit inside gzip/brotli content, and
 *   `staged: true` for an index blob. `file` is relative to `cwd` with forward slashes (absolute when it lies
 *   outside it); for a staged blob it is the path relative to the REPOSITORY ROOT, as git reports it, whatever `cwd` is.
 * - `skipped` lists `"<file> (<reason>)"` for what could NOT be searched in full: over the size limit, a link,
 *   unreadable, compressed in a way that cannot be read. Anything in it makes the scan incomplete.
 * - `excluded` lists the `.git` / `node_modules` folders left out on purpose.
 * - `missing` lists requested paths that do not exist; `scanned` is the number of files searched in full. With no
 *   usable secret nothing is read: the files are only counted, and git is not started.
 *
 * `git` (an absolute path), `gitTimeoutMs` and `fs` (replacing the file operations `{ lstat, readdir, readFile }`) are for
 * tests; otherwise git is looked up (see `findGit`) and gets 60 s.
 */
export async function scanForSecrets({ paths = [], staged = false, secrets = [], cwd = process.cwd(), maxBytes = DEFAULT_MAX_BYTES, git, gitTimeoutMs = GIT_TIMEOUT_MS, env = process.env, platform = process.platform, fs: fsOps = {} }: {
  paths?: string[]; staged?: boolean; secrets?: Array<{ name: string; value: string }>; cwd?: string; maxBytes?: number;
  git?: string; gitTimeoutMs?: number; env?: Record<string, string | undefined>; platform?: string; fs?: { lstat?: Function; readdir?: Function; readFile?: Function };
} = {}): Promise<{ hits: Array<{ file: string; offset: number; credential: string; decompressed?: true; staged?: true }>; skipped: string[]; excluded: string[]; missing: string[]; scanned: number; secretsKnown: number }> {
  const fsx = { lstat: lstatSync, readdir: readdirSync, readFile: readFileSync, ...fsOps };
  const { needles, known } = buildNeedles(secrets);
  const root = path.resolve(cwd);
  const result: ScanResult = { hits: [], skipped: [], excluded: [], missing: [], scanned: 0, secretsKnown: known };

  if (staged) {
    if (needles.length > 0) await scanStaged({ needles, paths, root, maxBytes, git, gitTimeoutMs, env, platform, result });
  } else {
    for (const p of paths) scanPath({ requested: p, needles, root, maxBytes, fsx, result });
  }

  result.hits.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.credential < b.credential ? -1 : a.credential > b.credential ? 1 : 0));
  if (result.skipped.length > MAX_SKIPPED_LISTED) {
    const extra = result.skipped.length - MAX_SKIPPED_LISTED;
    result.skipped.length = MAX_SKIPPED_LISTED;
    result.skipped.push(`... and ${extra} more skipped`);
  }
  return result;
}

/** The name shown for a file: relative to `root` with forward slashes, absolute when it lies outside. */
function shown(root: string, abs: string) {
  const rel = path.relative(root, abs);
  if (rel === '') return '.';
  return !rel.startsWith('..') && !path.isAbsolute(rel) ? toPosix(rel) : toPosix(abs);
}

function scanPath({ requested, needles, root, maxBytes, fsx, result }: { requested: string; needles: Needle[]; root: string; maxBytes: number; fsx: ScanFs; result: ScanResult }) {
  const abs = path.resolve(root, requested);
  let st: Stats;
  try {
    st = fsx.lstat(abs);
  } catch (err) {
    if (errorCode(err) === 'ENOENT' || errorCode(err) === 'ENOTDIR') result.missing.push(String(requested));
    else result.skipped.push(`${shown(root, abs)} (unreadable: ${errCode(err)})`);
    return;
  }
  const stack: Array<{ abs: string; st: Stats; top?: boolean }> = [{ abs, st, top: true }];
  while (stack.length) {
    const { abs: cur, st: curSt, top } = stack.pop()!;
    const name = path.basename(cur);
    if (curSt.isSymbolicLink()) {
      result.skipped.push(`${shown(root, cur)} (symbolic link or junction, not followed)`);
    } else if (!top && EXCLUDED_DIRS.has(name)) {
      result.excluded.push(shown(root, cur));
    } else if (curSt.isDirectory()) {
      let names: unknown[];
      try {
        names = fsx.readdir(cur);
      } catch (err) {
        result.skipped.push(`${shown(root, cur)} (unreadable folder: ${errCode(err)})`);
        continue;
      }
      const kids: Array<{ abs: string; st: Stats }> = [];
      for (const n of [...names].map(String).sort()) {
        const child = path.join(cur, n);
        try {
          kids.push({ abs: child, st: fsx.lstat(child) });
        } catch (err) {
          result.skipped.push(`${shown(root, child)} (unreadable: ${errCode(err)})`);
        }
      }
      for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]); // popped in name order
    } else if (curSt.isFile()) {
      scanFile({ abs: cur, size: curSt.size, needles, root, maxBytes, fsx, result });
    } else {
      result.skipped.push(`${shown(root, cur)} (not a regular file)`);
    }
  }
}

function scanFile({ abs, size, needles, root, maxBytes, fsx, result }: { abs: string; size: number; needles: Needle[]; root: string; maxBytes: number; fsx: ScanFs; result: ScanResult }) {
  const file = shown(root, abs);
  if (Number.isFinite(size) && size > maxBytes) {
    result.skipped.push(`${file} (${size} bytes, larger than ${limitText(maxBytes)})`);
    return;
  }
  if (needles.length === 0) {
    result.scanned += 1; // nothing to look for: counted, not read
    return;
  }
  let buf: Buffer;
  try {
    buf = fsx.readFile(abs);
  } catch (err) {
    result.skipped.push(`${file} (unreadable: ${errCode(err)})`);
    return;
  }
  if (buf.length > maxBytes) {
    result.skipped.push(`${file} (${buf.length} bytes, larger than ${limitText(maxBytes)})`);
    return;
  }
  searchContent({ buf, file, name: abs, needles, maxBytes, staged: false, result });
}

async function scanStaged({ needles, paths, root, maxBytes, git, gitTimeoutMs, env, platform, result }: { needles: Needle[]; paths: string[]; root: string; maxBytes: number; git: string | undefined; gitTimeoutMs: number; env: GitEnv; platform: string; result: ScanResult }) {
  const gitFile = git ?? findGit({ env, cwd: root });
  if (!gitFile) {
    throw cliErr('git was not found on PATH (directories inside the project are not searched: a cloned repo could plant a program there)', 'git-not-found', 'install git, or scan the build folder instead: pixelriver scan dist');
  }
  let program;
  try {
    program = programFor(gitFile, { platform, env });
  } catch (err) {
    if (err instanceof CliError && err.details?.error?.code === 'batch-refused') {
      throw cliErr(`git resolves to ${oneLine(path.basename(gitFile), 80)}, a batch file that is not an npm shim, so the scan does not start it`, 'git-unsupported', 'put the real git program (git.exe) earlier on PATH');
    }
    throw err;
  }
  const genv = gitEnv(env);
  const pathspecs = paths.map((p) => toPosix(String(p)));

  // Outside a work tree `git diff` falls back to comparing two paths and answers "nothing", which must not read as
  // a clean scan: ask first.
  const inside = await runGit({ program, args: ['rev-parse', '--is-inside-work-tree'], cwd: root, env: genv, limit: 1024, timeoutMs: gitTimeoutMs });
  if (inside.code !== 0 || inside.stdout.toString('utf8').trim() !== 'true') {
    const notRepo = inside.code === 0 || /not a git repository/i.test(inside.stderr);
    throw cliErr(
      notRepo ? 'this folder is not inside a git work tree, so there is no index to scan' : `git could not tell whether this is a work tree (${oneLine(inside.stderr) || `exit ${inside.code}`})`,
      notRepo ? 'not-a-git-repo' : 'git-failed',
      notRepo ? 'run it inside the repository, or scan a folder: pixelriver scan dist' : 'run git status in the project to see what is wrong',
    );
  }

  // Paths staged for deletion are left out (--diff-filter=d): there is no blob to read. Pathspecs are literal.
  const listed = await runGit({
    program,
    // diff.relative=false: a user's diff.relative=true would list only the staged files under a subfolder cwd, relative
    // to it, and the scan would miss the rest (a false clean on the leak gate)
    options: ['-c', 'diff.relative=false', '--literal-pathspecs'],
    args: ['diff', '--cached', '--name-only', '-z', '--diff-filter=d', ...(pathspecs.length ? ['--', ...pathspecs] : [])],
    cwd: root,
    env: genv,
    limit: MAX_LIST_BYTES,
    timeoutMs: gitTimeoutMs,
  });
  if (listed.code !== 0 || listed.truncated) {
    throw cliErr(`git could not list the staged files${listed.truncated ? ' (too many)' : ` (${oneLine(listed.stderr) || `exit ${listed.code}`})`}`, 'git-failed', 'run git status in the project to see what is wrong');
  }
  const all = listed.stdout.toString('utf8').split('\0').filter(Boolean);

  // `cat-file --batch` reads one name per line: a name with a line break cannot be asked for.
  const names: string[] = [];
  for (const name of all) {
    if (/[\r\n]/.test(name)) result.skipped.push(`${name} (staged, a line break in its name: could not be read)`);
    else names.push(name);
  }
  if (names.length === 0) return;

  await catBatch({
    program,
    names,
    cwd: root,
    env: genv,
    maxBytes,
    idleMs: gitTimeoutMs,
    onItem: (i, item) => {
      const name = names[i];
      if (item.status === 'ok') searchContent({ buf: item.data, file: name, name, needles, maxBytes, staged: true, result });
      else if (item.status === 'large') result.skipped.push(`${name} (staged, ${item.size} bytes, larger than ${limitText(maxBytes)})`);
      else if (item.status === 'type') result.skipped.push(`${name} (staged, not a file)`);
      else result.skipped.push(`${name} (staged, could not be read from the index)`);
    },
  });
}

// ------------------------------------------------------------------------------------------- the secrets

/**
 * Every secret value this machine can resolve right now (all credential backends, plus the env vars the provider
 * cards name), in this process only, and the names of the recorded credentials that could not be read (they were
 * not searched for). A corrupt keys.json throws, so callers fail closed. When no credential is recorded
 * and no card env var is set, nothing is read from any store.
 */
export async function gatherSecrets({ projectRoot = null, home, env = process.env, cards, backends }: { projectRoot?: string | null; home?: string; env?: Record<string, string | undefined>; cards?: any; backends?: any } = {}): Promise<{ secrets: Array<{ name: string; value: string }>; unreadable: string[] }> {
  const dir = home ?? pixelriverHome(env);
  return allSecretsDetailed({
    cards: cards ?? loadCards({ home: dir, projectRoot }),
    home: dir,
    env,
    backends: backends ?? { os: osBackend({ env, home: dir }), env: envBackend({ env }), command: commandBackend({ env }) },
  });
}

// ---------------------------------------------------------------------------------------------- output

/** Terminal-safe text: control and format characters (a repo file name can hold them) become spaces. */
const safe = (s: unknown) => String(s).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');

/**
 * True when the scan did not look at everything it was asked to: something was skipped, or a credential could not
 * be read. (`excluded` folders are left out on purpose and do not count.)
 */
export function isIncomplete(res: { skipped: string[] }, unreadable: string[] = []) {
  return res.skipped.length > 0 || unreadable.length > 0;
}

/**
 * The text form of a scan result.
 * @param [opts] `unreadable`: credentials that could not be read
 */
export function renderScan(res: Awaited<ReturnType<typeof scanForSecrets>>, { staged = false, what, unreadable = [] }: { staged?: boolean; what?: string; unreadable?: string[] } = {}) {
  const target = what ?? (staged ? 'the staged files' : 'the files');
  const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`;
  const lines = [];
  if (res.hits.length) {
    lines.push(`LEAK: ${res.hits.length} stored key value${res.hits.length === 1 ? '' : 's'} found in ${target} (${files(res.scanned)} scanned):`);
    for (const h of res.hits) lines.push(`  ${safe(h.file)}:${h.offset} → ${safe(h.credential)}${h.staged ? ' (staged)' : ''}`);
    lines.push(
      staged
        ? 'Unstage the file, remove the key from it, and read the key from the environment or a server instead. A key committed once stays in history: rotate it.'
        : 'Game code must never hold a key. Remove it (generate assets at build time; for in-game AI use a server proxy), rebuild, and scan again. If it was shipped or committed anywhere, rotate the key.',
    );
  } else if (res.secretsKnown === 0 && unreadable.length) {
    lines.push(`No key could be read, so nothing was searched (${files(res.scanned)} found).`);
  } else if (res.secretsKnown === 0) {
    lines.push(`Nothing to look for: no key is stored and none is set in the environment, so no value was searched (${files(res.scanned)} found). See: pixelriver keys list`);
  } else {
    const k = `${res.secretsKnown} key${res.secretsKnown === 1 ? '' : 's'}`;
    lines.push(
      res.skipped.length
        ? `No stored key value found in the ${files(res.scanned)} of ${target} that could be searched (${k}).`
        : `No stored key value found in ${target} (${files(res.scanned)} scanned, ${k}).`,
    );
  }
  if (isIncomplete(res, unreadable)) {
    const why = [];
    if (res.skipped.length) why.push(`${files(res.skipped.length)} could not be searched (listed below)`);
    if (unreadable.length) why.push(`could not read ${unreadable.length === 1 ? 'credential' : 'credentials'} ${unreadable.map(safe).join(', ')}, so ${unreadable.length === 1 ? 'its key was' : 'their keys were'} not searched for (pixelriver keys test <name> shows why)`);
    lines.push(`INCOMPLETE: ${why.join('; ')}. This is not a clean result for everything.`);
  }
  if (res.skipped.length) {
    lines.push(`Not searched (${res.skipped.length}):`);
    for (const s of res.skipped) lines.push(`  ${safe(s)}`);
  }
  if (res.excluded?.length) lines.push(`Left out on purpose (not part of what ships): ${res.excluded.map(safe).join(', ')}`);
  return lines.join('\n');
}
