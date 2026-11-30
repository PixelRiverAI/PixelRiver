// Idempotent <!-- pixelriver:begin --> … <!-- pixelriver:end --> block in AGENTS.md / CLAUDE.md.
import { existsSync, lstatSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { CliError } from './output.mts';
import { isInsideRel } from './paths.mts';
import { writeFileAtomic } from './services/fsutil.mts';

export const BEGIN = '<!-- pixelriver:begin -->';
export const END = '<!-- pixelriver:end -->';
/** A UTF-8 byte order mark, written as an escape so an edit or a copy cannot lose the invisible character. */
const BOM = String.fromCharCode(0xfeff);

/**
 * Insert or replace the PixelRiver block. An existing block is replaced where it stands, and the text around it is
 * kept as it is (except that duplicate blocks are removed and a dangling begin marker is dropped). A new block goes at
 * the top, after the file's own "# " title when it starts with one, in every agent doc alike (Claude Code reads
 * CLAUDE.md whole, so the top costs it nothing): the file's leading blank lines, the blank lines after its title and
 * its trailing white space become one blank line around the block and one line end at the end; the words are kept.
 * @param content existing file content ('' for a new file)
 * @param text block text without markers
 */
export function upsertBlock(content: string, text: string): string {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const block = [BEGIN, ...text.replace(/\r\n?/g, '\n').trim().split('\n'), END].join(eol);

  const first = content.indexOf(BEGIN);
  const firstEnd = first >= 0 ? content.indexOf(END, first + BEGIN.length) : -1;

  if (first >= 0 && firstEnd >= 0) {
    const before = content.slice(0, first);
    let after = content.slice(firstEnd + END.length);
    after = removeBlocks(after);
    return before + block + after;
  }
  let base = content;
  if (first >= 0) {
    // Dangling begin marker (end marker lost): drop just the marker, keep everything else.
    base = content.slice(0, first) + content.slice(first + BEGIN.length).replace(/^[ \t]*\r?\n/, '');
  }
  const bom = base.startsWith(BOM) ? BOM : '';
  const own = base.slice(bom.length).replace(/^(?:[ \t]*\r?\n)+/, '').replace(/\s+$/, '');
  if (!own) return `${bom}${block}${eol}`;
  // a new block goes first, after the file's own H1 title: Codex reads only the first project_doc_max_bytes (32 KiB)
  // of the AGENTS.md text, so a block placed after a long file of the project's own rules is cut or never read
  const title = /^#[ \t][^\r\n]*/.exec(own);
  if (!title) return `${bom}${block}${eol}${eol}${own}${eol}`;
  const rest = own.slice(title[0].length).replace(/^\s+/, '');
  return `${bom}${title[0]}${eol}${eol}${block}${eol}${rest ? `${eol}${rest}${eol}` : ''}`;
}

function removeBlocks(text: string): string {
  let out = text;
  for (;;) {
    const b = out.indexOf(BEGIN);
    if (b < 0) return out;
    const e = out.indexOf(END, b + BEGIN.length);
    if (e < 0) return out.slice(0, b) + out.slice(b + BEGIN.length);
    out = out.slice(0, b).replace(/[ \t]*\r?\n?$/, '') + out.slice(e + END.length);
  }
}

/** Whether `content` holds text of its own outside the PixelRiver block (a project's own rules, not just the block). */
export function hasOwnText(content: unknown): boolean {
  return removeBlocks(String(content)).trim().length > 0;
}

/**
 * Codex's default project_doc_max_bytes: the bytes of AGENTS.md text it reads, over all the AGENTS.md files from the
 * project root (the nearest folder above with a .git entry) down to the folder it runs in, root first; the file that
 * crosses the limit is cut there and later ones are skipped. A folder's AGENTS.override.md is read instead of its
 * AGENTS.md. Source: openai/codex codex-rs/config/src/config_toml.rs DEFAULT_PROJECT_DOC_MAX_BYTES = 32 * 1024, and
 * codex-rs/core/src/agents_md.rs read_agents_md and agents_md_paths (checked 2026-11-15).
 */
export const CODEX_DOC_MAX_BYTES = 32_768;

const isFile = (file: string): boolean => {
  try {
    return statSync(file).isFile(); // Codex follows links
  } catch {
    return false;
  }
};

/**
 * Where the PixelRiver block in `<gameRoot>/AGENTS.md` sits in the AGENTS.md text Codex reads in that folder: `start`
 * is the begin marker's byte and `end` the byte just past the end marker, counted over the files Codex reads before it (`before`, root first, each with its
 * bytes; a file that is only white space adds nothing, as in Codex). `override` names an AGENTS.override.md in the game
 * folder, which Codex reads instead of AGENTS.md. Null when AGENTS.md holds no complete block.
 */
export function codexBlockReach(gameRoot: string): { start: number; end: number; limit: number; before: Array<{ rel: string; bytes: number }>; override: string | null } | null {
  const root = path.resolve(gameRoot);
  let own;
  try {
    own = readFileSync(path.join(root, 'AGENTS.md'));
  } catch {
    return null;
  }
  const text = own.toString('utf8');
  const at = text.indexOf(BEGIN);
  const endAt = at >= 0 ? text.indexOf(END, at + BEGIN.length) : -1;
  if (endAt < 0) return null;
  let top: string | null = null;
  for (let d = root; ; d = path.dirname(d)) {
    if (existsSync(path.join(d, '.git'))) {
      top = d;
      break;
    }
    if (path.dirname(d) === d) break;
  }
  const dirs: string[] = [];
  for (let d = root; ; d = path.dirname(d)) {
    dirs.unshift(d);
    if (top === null || d === top || path.dirname(d) === d) break;
  }
  const before = [];
  let bytes = 0;
  for (const d of dirs.slice(0, -1)) {
    const file = ['AGENTS.override.md', 'AGENTS.md'].map((n) => path.join(d, n)).find(isFile);
    if (!file) continue;
    let data;
    try {
      data = readFileSync(file);
    } catch {
      continue; // Codex fails on a file it cannot read; nothing here says more than that
    }
    if (!data.toString('utf8').trim()) continue;
    before.push({ rel: path.relative(root, file).split(path.sep).join('/'), bytes: data.length });
    bytes += data.length;
  }
  const override = isFile(path.join(root, 'AGENTS.override.md')) ? 'AGENTS.override.md' : null;
  return { start: bytes + Buffer.byteLength(text.slice(0, at)), end: bytes + Buffer.byteLength(text.slice(0, endAt + END.length)), limit: CODEX_DOC_MAX_BYTES, before, override };
}

/**
 * The warning for a PixelRiver block Codex does not read whole (`codexBlockReach`), or null when it reads it: the block
 * ends past CODEX_DOC_MAX_BYTES, or an AGENTS.override.md replaces AGENTS.md.
 */
export function codexReachWarning(reach: ReturnType<typeof codexBlockReach>): string | null {
  if (!reach) return null;
  if (reach.override) return `Codex reads ${reach.override} instead of AGENTS.md in this folder, so it never reads the PixelRiver block: copy the block (${BEGIN} to ${END}) into ${reach.override}, or remove ${reach.override}`;
  if (reach.end <= reach.limit) return null;
  const chain = reach.before.length ? ` (after ${reach.before.map((b) => `${b.rel}, ${b.bytes} bytes`).join('; ')})` : '';
  return `AGENTS.md's PixelRiver block ends at byte ${reach.end} of the AGENTS.md text Codex reads${chain}, past Codex's ${reach.limit}-byte default (project_doc_max_bytes), so Codex never reads ${reach.start >= reach.limit ? 'any of it' : `its last ${reach.end - reach.limit} bytes`}: trim the project's own rules above the block, or raise project_doc_max_bytes in Codex's config.toml`;
}

const refuse = (message: string, code: string, fix: string) => new CliError(message, 1, { error: { code, fix } });

/**
 * The file's state for writing the block, checked without following any link: the file and each folder between `root`
 * and it are lstat'ed (the root itself is not: the user may reach their project through a link). A link anywhere in
 * that path (a symbolic link or, on Windows, a junction) is refused with `agents-doc-symlink`, as `pixelriver services
 * licenses --write` refuses a linked CREDITS.md; a file with other hard links (the same file is also somewhere else,
 * perhaps outside the project) with `agents-doc-hardlink`; something there that is not a regular file with
 * `agents-doc-not-file`.
 * @param file absolute path
 * @param root absolute path
 * @returns whether the file is there
 */
function checkPath(file: string, root: string): boolean {
  const rel = path.relative(root, file);
  const inside = isInsideRel(rel);
  const parts = inside ? rel.split(path.sep) : [path.basename(file)];
  let current = inside ? root : path.dirname(file);
  const shown = (n: number) => parts.slice(0, n).join('/');
  const doc = shown(parts.length);
  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]);
    let st;
    try {
      st = lstatSync(current);
    } catch (err) {
      const code = err instanceof Error && 'code' in err && typeof err.code === 'string' ? err.code : null;
      if (code === 'ENOENT' || code === 'ENOTDIR') return false;
      throw refuse(`${shown(i + 1)} could not be inspected (${code || 'error'}), so the PixelRiver block was not written`, 'agents-doc-unreadable', `check the permissions of ${current}`);
    }
    const last = i === parts.length - 1;
    if (st.isSymbolicLink()) {
      if (last) throw refuse(`${doc} is a symbolic link or junction, so the PixelRiver block was not written through it`, 'agents-doc-symlink', 'replace it with a normal file, then run pixelriver init again');
      throw refuse(
        `${doc} is in ${shown(i + 1)}, a symbolic link or junction, so the PixelRiver block was not written through it`,
        'agents-doc-symlink',
        `replace ${shown(i + 1)} with a normal folder, then run pixelriver init again`,
      );
    }
    if (last && !st.isFile()) throw refuse(`${doc} is not a regular file, so the PixelRiver block was not written`, 'agents-doc-not-file', 'remove or rename it, then run pixelriver init again');
    if (last && st.nlink > 1) {
      throw refuse(`${doc} is a hard link (the same file is also somewhere else), so the PixelRiver block was not written into it`, 'agents-doc-hardlink', 'replace it with a normal file (a copy), then run pixelriver init again');
    }
  }
  return true;
}

/**
 * Write the block into `file`, never through a link (checkPath: a CliError with `agents-doc-symlink`,
 * `agents-doc-hardlink` or `agents-doc-not-file`, and nothing is read or written).
 * @param file absolute path
 * @param text block text without markers
 * @param [opts] the project root: the folders between it and `file` are checked too (default: the
 *   file's own folder, so only the file itself is)
 */
export function upsertBlockFile(file: string, text: string, { root = path.dirname(file) }: { root?: string } = {}): 'created' | 'updated' | 'unchanged' {
  const exists = checkPath(path.resolve(file), path.resolve(root));
  const before = exists ? readFileSync(file, 'utf8') : '';
  const after = upsertBlock(before, text);
  if (exists && after === before) return 'unchanged';
  mkdirSync(path.dirname(file), { recursive: true });
  // a temp file renamed over it: an interrupted run never leaves the agent doc half written
  writeFileAtomic(file, after);
  return exists ? 'updated' : 'created';
}
