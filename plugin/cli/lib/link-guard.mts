// The linked-folder delete guard. A scratch worktree such as .pixelriver/prev-<sha> whose node_modules is a junction to
// the game's real node_modules loses nothing when the worktree is deleted, unless the delete goes through the link:
// then the game's node_modules is emptied and every gate after it fails on a missing vite. The PreToolUse hook (shell
// tools) refuses only the deletes that go through a link:
// - on Windows, `git worktree remove` of a worktree that holds a junction or symbolic link whose target lies outside it
//   (Git for Windows follows a junction; measured on Windows 11); a worktree named by a glob, a variable or nothing
//   (xargs) counts as every worktree of that repo it can name. On macOS and Linux git removes a symbolic link without
//   following it (measured with git 2.43 on Linux), so the command is allowed there;
// - `rm -r` (or `find … -delete`) of a link written with a trailing slash (`rm -rf node_modules/`, on every OS): the
//   slash makes rm go through the link and delete the files of what it points at;
// - any recursive delete of a path under a link (`rm -rf <copy>/node_modules/vite`, `node_modules/*`,
//   `Remove-Item <copy>\node_modules\* -Recurse`, `find <copy>/node_modules/ -mindepth 1 -delete`): it deletes the
//   files of what the link points at; the link itself, named alone, is still removed as before.
// Not refused (each kept the target's files on Windows 11): rm -rf without the slash, Remove-Item -Recurse (pwsh 7.6
// and Windows PowerShell 5.1), cmd rmdir /s, node fs.rmSync recursive, rimraf. The refusal names the link and the step
// that removes only the link for the shell in use (Bash: rm "<link>"; PowerShell: (Get-Item -LiteralPath "<link>").Delete();
// Windows PowerShell 5.1's Remove-Item without -Recurse stops on a prompt).
// Paths are read the way the shell wrote them: Git Bash's /c/... (and /mnt/c, /cygdrive/c) are drive paths on
// Windows, `cd` and `git -C` move where relative paths point, and a command run through a shell (`bash -lc "…"`,
// `zsh -c`, `pwsh -Command`, `cmd /c`) is read inside. PowerShell has no backslash escape, and single quotes have none
// in any shell. Links are looked for a few levels deep (node_modules first), never followed, within a bounded number of
// entries and time.
// A command that creates a node_modules junction or symlink gets one line: inside the project the link is not needed
// (node and npm resolve node_modules upward), and on Windows the link must go before `git worktree remove`.
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { foldCase, foldsCase, stripHeredocs } from './paths.mts';

/** How deep under the deleted folder links are looked for, how many entries at most, and for how long. */
export const SCAN_DEPTH = 4;
export const SCAN_ENTRIES = 5000;
export const SCAN_MS = 400;
/** The most worktrees of one repo checked for a `git worktree remove` whose argument names no single folder, and the total time. */
export const MAX_WORKTREES = 32;
const WORKTREES_MS = 1500;

/** Heredoc bodies, PowerShell here-strings and commit messages: data, not commands (as pre-tool.mts stripInert). */
function inert(command: string) {
  return stripHeredocs(command, ' ')
    .replace(/@(['"])\r?\n[\s\S]*?\r?\n\1@/g, ' ')
    .replace(/(\s(?:-m|--message))(=|\s+)("(?:[^"\\]|\\.)*"|'[^']*')/g, '$1$2MSG');
}

/**
 * Shell words of one command segment, quotes removed: a quoted path with spaces stays one word, and quoted and bare
 * parts that touch are one word (`"$COPY"/node_modules/`). Inside double quotes a backslash escapes the next character,
 * except in PowerShell (`powershell`), whose escape is the backtick.
 */
export function words(segment: string, { powershell = false }: { powershell?: boolean } = {}) {
  const s = String(segment);
  const out: string[] = [];
  let cur: string | null = null;
  // whether a quote character is escaped depends only on the characters right before it, so once one kind of quote
  // finds no closing partner, no later quote of that kind has one either: each kind is searched to the end at most once
  const closable: Record<string, boolean> = { '"': true, "'": true };
  const closeOf = (i: number) => {
    const q = s[i];
    if (!closable[q]) return -1;
    for (let k = i + 1; k < s.length; k++) {
      if (s[k] !== q) continue;
      if (q === "'" || !(escapedBy(s, k, '`') || (!powershell && escapedBy(s, k, '\\')))) return k;
    }
    closable[q] = false;
    return -1;
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (/\s/.test(c)) {
      if (cur !== null) out.push(cur);
      cur = null;
    } else if (c === '"' || c === "'") {
      const end = closeOf(i);
      // a quote that never closes is dropped, and what follows it is read as bare text
      if (end < 0) continue;
      cur = (cur ?? '') + s.slice(i + 1, end);
      i = end;
    } else cur = (cur ?? '') + c;
  }
  if (cur !== null) out.push(cur);
  return out;
}

/** Is the character at `i` escaped by the run of `ch` right before it (an odd number of them)? */
function escapedBy(s: string, i: number, ch: string) {
  let n = 0;
  for (let k = i - 1; k >= 0 && s[k] === ch; k--) n += 1;
  return n % 2 === 1;
}
const escaped = (s: string, i: number) => escapedBy(s, i, '\\');

/**
 * The command's segments: split at ; & && || | and line breaks outside quotes (heredocs and messages dropped first; the
 * `&` of a redirection such as 2>&1 or &> is no split). A single-quoted string ends at the next single quote in every
 * shell; a backslash escapes a double quote except in PowerShell (`powershell`).
 */
export function segments(command: string, { powershell = false }: { powershell?: boolean } = {}) {
  const s = inert(command);
  const out: string[] = [];
  let cur = '';
  let q: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      cur += c;
      if (c === q && (q === "'" || powershell || !escaped(s, i))) q = null;
      continue;
    }
    if (c === '"' || c === "'") {
      q = c;
      cur += c;
      continue;
    }
    const amp = c === '&' && s[i - 1] !== '>' && s[i + 1] !== '>';
    if (c === '\n' || c === ';' || amp || c === '|') {
      out.push(cur);
      cur = '';
      if ((c === '&' || c === '|') && s[i + 1] === c) i += 1;
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

/** A command word's program name: its last path part without a Windows .exe (`/bin/rm` is rm, `C:\Git\bin\bash.exe` is bash). */
const programOf = (w: unknown) => String(w ?? '').split(/[\\/]/).pop()!.replace(/\.exe$/i, ''); // a split always gives one part or more

/** sudo and env options that take the next word as their value (`sudo -u me`, `env -u NAME`). */
const SUDO_VALUE_RE = /^-[ugpCDrtUTR]$/;
const ENV_VALUE_RE = /^-[uCS]$/;

/**
 * The words of a segment with what only runs the rest taken off the front: a subshell's `(`, the loop and branch
 * keywords (do, then, else, `{`, `!`), sudo/env (with their options)/command/exec/nohup/time/timeout <n>, xargs and its
 * flags, and NAME=value assignments. A program written with its folder or a Windows .exe (`/bin/rm`, `/usr/bin/sudo`,
 * `git.exe`) counts as its name.
 */
export function commandWords(segment: string, o: { powershell?: boolean } = {}) {
  let w = words(segment, o);
  if (w[0]?.startsWith('(') && w[0] !== '(') w = [w[0].replace(/^\(+/, ''), ...w.slice(1)];
  // the `)` that closes a subshell is no part of the last word
  if (w.length && /\)$/.test(w.at(-1)!) && !w.at(-1)!.includes('(')) w = [...w.slice(0, -1), w.at(-1)!.replace(/\)+$/, '')].filter((x) => x !== '');
  for (;;) {
    const h = w[0] ?? '';
    const prog = programOf(h);
    if (/^(?:sudo|env)$/i.test(prog)) {
      const takes = /^sudo$/i.test(prog) ? SUDO_VALUE_RE : ENV_VALUE_RE;
      w = w.slice(1);
      while (w.length && /^-/.test(w[0]) && w[0] !== '-') w = w.slice(takes.test(w[0]) ? 2 : 1);
    } else if (/^(?:\(|\{|!|do|then|else)$/i.test(h) || /^(?:command|exec|nohup|time)$/i.test(prog) || /^\w+=/.test(h)) w = w.slice(1);
    else if (/^timeout$/i.test(prog)) w = w.slice(/^\d/.test(w[1] ?? '') ? 2 : 1);
    else if (/^xargs$/i.test(prog)) {
      w = w.slice(1);
      while (w.length && /^-/.test(w[0])) w = w.slice(/^-[IdEnLPs]$/.test(w[0]) ? 2 : 1);
    } else break;
  }
  return w;
}

const lower = (w: unknown) => String(w).toLowerCase();
const isFlag = (w: string) => /^-{1,2}[A-Za-z]/.test(w) || /^\/[A-Za-z]$/.test(w);
const onWindows = (platform?: string) => (platform ?? process.platform) === 'win32';

/**
 * A path as the OS reads it: on Windows, Git Bash's `/c/x`, `/mnt/c/x` and `/cygdrive/c/x` are `C:\x`; `~` is the
 * home folder. Anything else is returned as written.
 */
export function nativePath(p: string, { platform, home }: { platform?: string; home?: string } = {}) {
  let s = String(p ?? '');
  const h = home ?? process.env.USERPROFILE ?? process.env.HOME ?? null;
  if (h && /^~(?=[\\/]|$)/.test(s)) s = h + s.slice(1);
  if (!onWindows(platform)) return s;
  const m = /^\/(?:mnt\/|cygdrive\/)?([A-Za-z])(?=\/|$)(.*)$/.exec(s);
  return m ? `${m[1].toUpperCase()}:${m[2] ? m[2].replace(/\//g, '\\') : '\\'}` : s;
}

const isAbs = (p: string) => path.isAbsolute(p) || /^[A-Za-z]:/.test(p);

/** One recursive delete a command makes (recursiveDeletes). */
export type DeletedPath = { form: string; path: string; arg: string; base: string | null };

/**
 * The folders a command deletes recursively, each with the form that deletes it: git worktree remove, rm -r/-rf,
 * Remove-Item -Recurse (and its aliases), rmdir /s, rd /s, rimraf, and node -e / python -c code that calls rmSync, rm
 * or rmdirSync with recursive (or shutil.rmtree). Paths as written, Git Bash drive paths made native, a `cd` or
 * `git -C` before them applied; `base` is the folder relative paths resolve in when one moved it (else null: the
 * command's cwd); `arg` the path exactly as written. A `git worktree remove` fed its path by xargs has the path ""
 * (no single folder). `powershell`: the command is PowerShell's (no backslash escape in double quotes).
 */
export function recursiveDeletes(command: string, o: { platform?: string; home?: string; base?: string | null; powershell?: boolean } = {}): DeletedPath[] {
  const out: DeletedPath[] = [];
  // a `cd <dir>` earlier in the same command moves where later relative paths point
  let base = o.base ?? null;
  const native = (p: string) => nativePath(p, o);
  // joined by the rules of the platform the command runs on
  const pathOf = onWindows(o.platform) ? path.win32 : path.posix;
  const moved = (p: string, from: string | null = base) => {
    const n = native(p);
    return from && !isAbs(n) ? pathOf.join(from, n) : n;
  };
  const push = (form: string, p: string, from: string | null = base) => out.push({ form, path: p === '' ? '' : moved(p, from), arg: p, base: from });
  const ps = { powershell: o.powershell === true };
  for (const seg of segments(command, ps)) {
    let w = commandWords(seg, ps);
    if (/^(?:cd|chdir|pushd|set-location|sl)$/i.test(w[0] ?? '') && w[1] && !/^-/.test(w.at(-1)!)) {
      base = moved(w.at(-1)!);
      continue;
    }
    // a prefix that runs the rest: cmd /c, pwsh -Command, bash -c (also -lc, -ec…), zsh, dash and ksh the same
    if (/^cmd(?:\.exe)?$/i.test(programOf(w[0])) && /^\/[cCkK]$/.test(w[1] ?? '')) w = commandWords(w.slice(2).join(' '));
    const shell = programOf(w[0]);
    const posixShell = /^(?:bash|sh|zsh|dash|ksh)(?:\.exe)?$/i.test(shell);
    if (posixShell || /^(?:pwsh|powershell)(?:\.exe)?$/i.test(shell)) {
      // PowerShell takes -c or -Command only: a combined-flag pattern would read `-Exec Bypass` as one
      const at = w.findIndex((x, i) => i > 0 && (posixShell ? /^-[A-Za-z]*c[A-Za-z]*$/.test(x) : /^-(?:c|command)$/i.test(x)));
      if (at >= 0) {
        out.push(...recursiveDeletes(w.slice(at + 1).join(' '), { ...o, base, powershell: !posixShell }));
        continue;
      }
    }
    const head = lower(programOf(w[0]));
    const args = w.slice(1);
    if (head === 'git') {
      const k = args.findIndex((x, i) => x === 'worktree' && args[i + 1] === 'remove');
      const c = args.findIndex((x) => x === '-C');
      const from = c >= 0 && c < k && args[c + 1] ? moved(args[c + 1]) : base;
      if (k < 0) continue;
      const paths = args.slice(k + 2).filter((x) => !isFlag(x));
      if (!paths.length) push('git worktree remove', '', from);
      for (const p of paths) push('git worktree remove', p, from);
      continue;
    }
    if (head === 'rm' && args.some((x) => /^-[a-zA-Z]*[rR][a-zA-Z]*$/.test(x) || x === '--recursive' || /^-recurse$/i.test(x))) {
      for (const p of args.filter((x) => !isFlag(x))) push('rm -r', p);
      continue;
    }
    if (/^(?:remove-item|ri|rm|del|erase|rmdir|rd)$/.test(head) && args.some((x) => /^-r(?:ecurse)?$/i.test(x))) {
      // -Path/-LiteralPath name it; else the words that are no flag and follow no flag that takes a value
      const named = args.findIndex((x) => /^-(?:path|literalpath)$/i.test(x));
      const takesValue = (x: string | undefined) => /^-(?:filter|include|exclude|credential|stream)$/i.test(x ?? '');
      const paths = named >= 0 ? [args[named + 1]] : args.filter((x, i) => !/^-/.test(x) && !takesValue(args[i - 1]));
      for (const p of paths.filter(Boolean)) push('Remove-Item -Recurse', p);
      continue;
    }
    if (/^(?:rmdir|rd)$/.test(head) && args.some((x) => /^\/s$/i.test(x))) {
      for (const p of args.filter((x) => !/^\/[a-zA-Z]$/.test(x))) push(`${head} /s`, p);
      continue;
    }
    // find <start…> … -delete (or -exec rm …): its start paths, the words before the first test or action
    if (head === 'find' && (args.includes('-delete') || (args.includes('-exec') && args.some((x) => /^rm$/i.test(x))))) {
      for (const p of args) {
        if (/^[-(!]/.test(p)) break;
        push('find -delete', p);
      }
      continue;
    }
    if (head === 'rimraf' || (head === 'npx' && lower(args[0] ?? '') === 'rimraf')) {
      for (const p of (head === 'npx' ? args.slice(1) : args).filter((x) => !isFlag(x))) push('rimraf', p);
      continue;
    }
    if (/^(?:node|python3?|py)(?:\.exe)?$/.test(head)) {
      const at = args.findIndex((x) => /^-(?:e|c|-eval|p)$/.test(x));
      const code = at >= 0 ? args[at + 1] ?? '' : '';
      for (const m of String(code).matchAll(/\b(?:rmSync|rmdirSync|rm|rmdir|rimraf)\s*\(\s*(['"`])([^'"`]+)\1([^)]*)\)/g)) {
        if (/recursive\s*:\s*true/.test(m[3]) || /rimraf/.test(m[0])) push(`${head} ${m[0].split('(')[0].trim()} recursive`, m[2]);
      }
      for (const m of String(code).matchAll(/\bshutil\.rmtree\s*\(\s*r?(['"])([^'"]+)\1/g)) push(`${head} shutil.rmtree`, m[2]);
    }
  }
  return out;
}

/**
 * Is `child` inside `parent` (or the same folder)? Compared without case where the file system ignores it (paths.mts
 * foldCase: Windows and macOS).
 * @param [platform] whose case rule applies (tests); the paths are resolved by this machine's rules
 */
export function within(child: string, parent: string, platform: string = process.platform) {
  const rel = path.relative(foldCase(path.resolve(parent), platform), foldCase(path.resolve(child), platform));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * The links under a folder whose target lies outside it: `{ link, target }`, node_modules looked at first,
 * at most SCAN_DEPTH levels, SCAN_ENTRIES entries and SCAN_MS; links are never followed. `incomplete` when a bound cut
 * the walk short. A folder that does not exist (or is itself a link) has none.
 * @param dir absolute
 */
export function outsideLinks(dir: string, { depth = SCAN_DEPTH, entries = SCAN_ENTRIES, ms = SCAN_MS, now = () => Date.now() } = {}) {
  const found: Array<{ link: string; target: string }> = [];
  let seen = 0;
  const end = now() + ms;
  let incomplete = false;
  let real: string;
  try {
    if (lstatSync(dir).isSymbolicLink()) return { found, incomplete };
    real = realpathSync.native(dir);
  } catch {
    return { found, incomplete };
  }
  const check = (p: string) => {
    let target;
    try {
      target = readlinkSync(p);
    } catch {
      return;
    }
    const abs = path.resolve(path.dirname(p), target.replace(/^\\\\\?\\/, ''));
    if (!within(abs, dir) && !within(abs, real)) found.push({ link: p, target: abs });
  };
  const queue: Array<[string, number]> = [[dir, 0]];
  while (queue.length) {
    const [d, level] = queue.shift()!;
    let list;
    try {
      list = readdirSync(d, { withFileTypes: true });
    } catch {
      continue;
    }
    // node_modules first: the link a copy or a worktree most often holds
    list.sort((a, b) => +(b.name === 'node_modules') - +(a.name === 'node_modules'));
    for (const e of list) {
      if (++seen > entries || now() > end) {
        incomplete = true;
        return { found, incomplete };
      }
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) check(p);
      else if (e.isDirectory() && level + 1 < depth && e.name !== '.git') queue.push([p, level + 1]);
    }
  }
  return { found, incomplete };
}

/**
 * The linked worktrees of the git repository that holds `dir` (the main checkout left out: git never removes it),
 * read from the repository's own files (<common git dir>/worktrees/<name>/gitdir), no git process. [] outside a repo.
 * @param dir absolute
 */
export function repoWorktrees(dir: string): string[] {
  let d = path.resolve(dir);
  let gitDir = null;
  for (let i = 0; i < 64; i++) {
    const g = path.join(d, '.git');
    try {
      const st = statSync(g);
      if (st.isDirectory()) gitDir = g;
      else {
        const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(g, 'utf8'));
        if (m) gitDir = path.resolve(d, m[1]);
      }
    } catch {
      // no .git here
    }
    if (gitDir) break;
    const up = path.dirname(d);
    if (up === d) return [];
    d = up;
  }
  if (!gitDir) return [];
  let common = gitDir;
  try {
    common = path.resolve(gitDir, readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim());
  } catch {
    // the main repository's own git dir
  }
  const out: string[] = [];
  try {
    for (const e of readdirSync(path.join(common, 'worktrees'), { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      try {
        const g = readFileSync(path.join(common, 'worktrees', e.name, 'gitdir'), 'utf8').trim();
        if (g) out.push(path.dirname(path.resolve(g)));
      } catch {
        // a worktree record without its gitdir file
      }
      if (out.length >= MAX_WORKTREES) break;
    }
  } catch {
    // no linked worktrees
  }
  return out;
}

/** Does a path argument name no single folder the guard can read: a glob, a variable or a command substitution? */
const unresolved = (p: string) => p === '' || /[*?[\]{}$`]|%\w+%/.test(p);

/**
 * A glob path (absolute) as a regex over native absolute paths (* ? and [..] within one name), or null with a variable.
 * It ignores case where the file system does (paths.mts foldsCase: Windows and macOS).
 */
export function globRe(p: string, platform: string = process.platform) {
  if (!p || /[$`]|%\w+%/.test(p)) return null;
  const SEP = String.raw`[\\/]`;
  const NAME = String.raw`[^\\/]`;
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === '*') re += `${NAME}*`;
    else if (c === '?') re += NAME;
    else if (c === '[' && p.indexOf(']', i + 1) > i) {
      re += NAME;
      i = p.indexOf(']', i + 1);
    } else if (c === '/' || c === '\\') re += SEP;
    else re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}${SEP}?$`, foldsCase(platform) ? 'i' : '');
}

/** The worktrees a path names that does not exist as written: git also takes a worktree's unique last path parts. */
function byTail(worktrees: string[], arg: string) {
  const tail = String(arg).replace(/^\.?[\\/]+/, '').replace(/[\\/]+$/, '').split(/[\\/]+/).filter((x) => x && x !== '.');
  if (!tail.length || tail.includes('..')) return [];
  return worktrees.filter((w) => {
    const parts = path.resolve(w).split(/[\\/]+/);
    return tail.length <= parts.length && tail.every((t, i) => foldCase(parts[parts.length - tail.length + i]) === foldCase(t));
  });
}

/**
 * The command that removes only the link, for the shell in use: Bash (Git Bash or a POSIX shell) `rm "<link>"` with no
 * -r and no trailing slash; PowerShell `(Get-Item -LiteralPath "<link>").Delete()` (pwsh 7 and Windows PowerShell 5.1;
 * 5.1's Remove-Item without -Recurse stops on a prompt). Another tool gets both.
 */
export function unlinkCommand(link: string, tool: string | null = null) {
  const bashPath = String(link).replace(/\\/g, '/').replace(/\/+$/, '');
  const bash = `rm "${bashPath}" (no -r, no trailing slash)`;
  const ps = `(Get-Item -LiteralPath "${String(link).replace(/[\\/]+$/, '')}").Delete()`;
  if (tool === 'Bash') return bash;
  if (tool === 'PowerShell') return ps;
  return `${bash} in Bash, ${ps} in PowerShell`;
}

/**
 * The shell whose unlink step a refusal names: the tool when the host names the shell exactly (Claude Code), Bash on
 * macOS and Linux (a host that calls every shell "Bash" runs a POSIX shell there), else null (both steps).
 */
function shellToSay({ tool = null, exact = false, platform }: { tool?: string | null; exact?: boolean; platform?: string } = {}) {
  if (exact) return tool;
  return onWindows(platform) ? null : 'Bash';
}

const isLink = (p: string) => {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

/**
 * The nearest link or junction among the folders a deleted path goes through below `top` (never `top` itself or
 * above it, never the deleted path itself: removing a link alone is safe), or null. `rm -rf link/vite`,
 * `rm -rf link/*` and `Remove-Item link\* -Recurse` delete the files of what the link points at.
 */
function linkAbove(abs: string, top: string): string | null {
  let a = path.dirname(abs);
  for (let i = 0; i < 32; i++) {
    if (!within(a, top) || within(top, a)) return null;
    if (isLink(a)) return a;
    const up = path.dirname(a);
    if (up === a) return null;
    a = up;
  }
  return null;
}

const realOf = (p: string) => {
  try {
    return realpathSync.native(p);
  } catch {
    return '';
  }
};

/** linkedDeleteReason's options: the command's folder, the project root, the shell tool and the platform. */
type LinkedDeleteOptions = { cwd: string; root?: string | null; tool?: string | null; exact?: boolean; platform?: string };
/**
 * The deny reason for a delete that goes through a link (git worktree remove of a worktree holding a link to
 * outside it; rm -r or find -delete of a link written with a trailing slash; any recursive delete of a path under a
 * link, such as node_modules/vite or node_modules/* of a linked node_modules), or null.
 * @param o the command's
 *   folder (the payload's cwd, else the project root), the project root (a path written absolute into it is checked
 *   too), the shell tool the host named (Bash or PowerShell) and `exact` when that name says which shell runs it
 *   (Claude Code; Codex and Copilot call every shell "Bash")
 */
export function linkedDeleteReason(command: string, { cwd, root = null, tool = null, exact = false, platform }: LinkedDeleteOptions = {} as LinkedDeleteOptions) { // as LinkedDeleteOptions: the default has no cwd; every caller passes one (hooks/pre-tool.mts:739)
  const started = Date.now();
  const say = shellToSay({ tool, exact, platform });
  for (const d of recursiveDeletes(command, { platform, powershell: exact && tool === 'PowerShell' })) {
    const from = path.resolve(cwd, d.base ?? '.');
    const slashForm = d.form === 'rm -r' || d.form === 'find -delete';
    if (slashForm && !(exact && tool === 'PowerShell') && /[\\/]\.?$/.test(d.arg)) {
      // a trailing slash (or /.) makes rm and find go through a link into what it points at; without it rm removes the link
      const shown = d.path.replace(/(?:[\\/]\.?)+$/, '');
      const bare = path.resolve(cwd, shown);
      if (isLink(bare)) {
        const target = realOf(bare);
        return `PixelRiver: refused: ${d.form} on ${d.arg}: ${shown} is a link or junction${target ? ` to ${target}` : ''}, and the trailing slash makes ${d.form === 'rm -r' ? 'rm' : 'find'} go through it and delete the files it points at (a game's node_modules is lost this way). To remove the link alone: ${unlinkCommand(shown, 'Bash')}.`;
      }
    }
    if (d.form !== 'git worktree remove') {
      // a path under a link: whatever deletes it deletes the files of what the link points at
      if (!d.path) continue;
      const abs = path.resolve(cwd, d.path);
      const link = linkAbove(abs, from) ?? (root && root !== from ? linkAbove(abs, path.resolve(root)) : null);
      if (!link) continue;
      const target = realOf(link);
      return `PixelRiver: refused: ${d.form} on ${d.arg} goes through ${link}, a link or junction${target ? ` to ${target}` : ''}: it would delete files of what the link points at (a game's node_modules is lost this way). To remove the link alone: ${unlinkCommand(link, say)}; to delete inside the real folder, name that folder by its own path.`;
    }
    // git follows a junction (or link) only on Windows; on macOS and Linux it removes the link itself
    if (!onWindows(platform)) continue;
    const named = !unresolved(d.path) ? path.resolve(cwd, d.path) : null;
    let dirs;
    let how = '';
    if (named && existsSync(named)) dirs = [named];
    else {
      // a glob, a variable, xargs, or a path git reads as a worktree's last path parts: the worktrees of the repo it can name
      const all = repoWorktrees(from);
      const re = d.path && !named ? globRe(path.resolve(from, d.path)) : null;
      dirs = named ? byTail(all, d.arg) : all.filter((w) => !re || re.test(w));
      how = !d.path ? ' (its path comes from the input: any worktree of this repo, among them %W)' : named ? ' (git reads it as the worktree %W)' : ` (it can name ${dirs.length === 1 ? 'the worktree' : 'worktrees of this repo, among them'} %W)`;
    }
    for (const dir of dirs) {
      if (Date.now() - started > WORKTREES_MS) break;
      const { found } = outsideLinks(dir);
      if (!found.length) continue;
      const l = found[0];
      const more = found.length > 1 ? ` (and ${found.length - 1} more: ${found.slice(1, 3).map((x) => path.relative(dir, x.link)).join(', ')}${found.length > 3 ? ', …' : ''})` : '';
      const on = d.arg || '(the worktrees its input names)';
      return `PixelRiver: refused: git worktree remove on ${on}${how.replace('%W', dir)} would follow the link ${l.link} into ${l.target}${more} and delete what it points at (a game's node_modules is lost this way). Remove the link itself first: ${unlinkCommand(l.link, say)}; then run git worktree remove again.`;
    }
  }
  return null;
}

/**
 * The context line for a command that links a node_modules folder (mklink /J or /D, New-Item -ItemType Junction or
 * SymbolicLink, ln -s, fs.symlinkSync), or null. On macOS and Linux, where git worktree remove never follows a link,
 * only a link inside the project gets one (it is not needed).
 * @param o (tool, exact and
 *   platform as linkedDeleteReason)
 */
export function nodeModulesLinkLine(command: string, { cwd, root, tool = null, exact = false, platform }: { cwd: string; root: string; tool?: string | null; exact?: boolean; platform?: string }) {
  const say = shellToSay({ tool, exact, platform });
  const ps = { powershell: exact && tool === 'PowerShell' };
  let link = null;
  for (const seg of segments(command, ps)) {
    const w = commandWords(seg, ps);
    const i = w.findIndex((x) => /^mklink$/i.test(x));
    if (i >= 0) {
      const rest = w.slice(i + 1).filter((x) => !/^\/[a-zA-Z]$/.test(x));
      if (rest[0] && /node_modules[\\/]?$/i.test(rest[0])) link = rest[0];
    }
    if (/^new-item$/i.test(w[0] ?? '') && w.some((x) => /^(?:junction|symboliclink)$/i.test(x))) {
      const at = w.findIndex((x) => /^-path$/i.test(x));
      const p = at >= 0 ? w[at + 1] : w.slice(1).find((x) => !/^-/.test(x) && !/^(?:junction|symboliclink)$/i.test(x));
      if (p && /node_modules[\\/]?$/i.test(p)) link = p;
    }
    if (/^ln$/.test(w[0] ?? '') && w.some((x) => /^-[a-zA-Z]*s[a-zA-Z]*$/.test(x))) {
      const rest = w.slice(1).filter((x) => !/^-/.test(x));
      const p = rest.at(-1);
      if (p && /node_modules[\\/]?$/i.test(p)) link = p;
    }
    for (const m of seg.matchAll(/\bsymlinkSync\s*\(\s*(['"`])[^'"`]+\1\s*,\s*(['"`])([^'"`]+)\2/g)) if (/node_modules[\\/]?$/i.test(m[3])) link = m[3];
    if (link) break;
  }
  if (!link) return null;
  const abs = path.resolve(cwd, nativePath(link, { platform }));
  const inside = root && within(abs, root);
  const needless = `PixelRiver: this links ${link} inside the project: not needed (node and npm resolve node_modules upward, so a copy or worktree under the project, e.g. .pixelriver/prev-<sha>, already finds ${path.join(root ?? '', 'node_modules')})`;
  if (!onWindows(platform)) return inside ? `${needless}. Drop the link.` : null;
  return inside
    ? `${needless}, and git worktree remove follows the link and empties the real one. Drop the link; if you keep it, remove the link itself first (${unlinkCommand(link, say)}) before git worktree remove.`
    : `PixelRiver: ${link} links a node_modules outside the project: remove the link itself first (${unlinkCommand(link, say)}) before git worktree remove on the copy, or git follows it and empties the real node_modules.`;
}
