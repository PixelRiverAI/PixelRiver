// Read-only views of the MCP servers the agent's hosts already have: Claude Code (`~/.claude.json` user and
// local scopes, the project's `.mcp.json`), Codex (`$CODEX_HOME/config.toml`), and the files a user edits by hand for
// Copilot CLI (`$COPILOT_HOME/mcp-config.json`), Cursor (`~/.cursor/mcp.json`, the project's `.cursor/mcp.json`) and
// VS Code (the project's `.vscode/mcp.json`). Only server names, URL
// origins (scheme, host and port: a path, query, fragment or userinfo may hold a token, so none of them is
// kept) and commands/args come out: env values and headers in these files may hold secrets and are never
// read into the result. The readers never throw.
import { readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { errorCode, isRecord } from '../guards.mts';
import { foldCase } from '../paths.mts';
import { envGet } from './pathutil.mts';

export type ClaudeServer = { name: string, scope?: 'user'|'local'|'project', url?: string, command?: string, args?: string[] };
export type CodexServer = { name: string, url?: string, command?: string, args?: string[] };
export type ReadError = { source: string, message: string };

/** Config files bigger than this are skipped (a real ~/.claude.json is a few MB). */
const MAX_CONFIG_BYTES = 64 * 1024 * 1024;

const isNonEmpty = (v: unknown): v is string => typeof v === 'string' && v !== '';

/** An absolute directory from an env var, else null (a relative value could point into a cloned repo). */
function absoluteDirFromEnv(env: Record<string, string | undefined>, name: string) {
  const raw = envGet(env, name);
  const value = typeof raw === 'string' ? raw.trim() : '';
  return value && path.isAbsolute(value) ? value : null;
}

/**
 * Claude Code's global config: `$CLAUDE_CONFIG_DIR/.claude.json` when that variable is an absolute path,
 * else `~/.claude.json`.
 */
export function claudeConfigPath({ env = process.env, userHome = os.homedir() }: { env?: Record<string, string | undefined>; userHome?: string } = {}) {
  const dir = absoluteDirFromEnv(env, 'CLAUDE_CONFIG_DIR');
  return dir ? path.join(dir, '.claude.json') : path.join(userHome, '.claude.json');
}

/**
 * Codex's user config: `$CODEX_HOME/config.toml` when that variable is an absolute path, else
 * `~/.codex/config.toml`.
 */
export function codexConfigPath({ env = process.env, userHome = os.homedir() }: { env?: Record<string, string | undefined>; userHome?: string } = {}) {
  const dir = absoluteDirFromEnv(env, 'CODEX_HOME');
  return path.join(dir ?? path.join(userHome, '.codex'), 'config.toml');
}

/** The file's text without a BOM, or null (missing, unreadable, too big). Unexpected failures are recorded. */
function readText(file: string, errors?: ReadError[]) {
  try {
    if (statSync(file).size > MAX_CONFIG_BYTES) {
      errors?.push({ source: file, message: 'skipped: larger than 64 MB' });
      return null;
    }
    const text = readFileSync(file, 'utf8');
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  } catch (err) {
    if (errorCode(err) !== 'ENOENT' && errorCode(err) !== 'ENOTDIR') errors?.push({ source: file, message: `could not be read (${errorCode(err) || 'error'})` });
    return null;
  }
}

/**
 * JSON with comments (VS Code's settings format) as plain JSON text: `//` and `/* *\/` comments become spaces and a
 * comma before a closing `}` or `]` is dropped. Strings are copied as they are, so a `//` inside a URL stays.
 */
export function stripJsonComments(text: string) {
  const src = String(text);
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n' && src[i] !== '\r') i++;
    } else if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const close = end < 0 ? src.length : end + 2;
      // line breaks stay, so a parser's line numbers still match the file
      out += src.slice(i, close).replace(/[^\r\n]/g, ' ');
      i = close;
    } else {
      out += c;
      i++;
    }
  }
  // strings are opaque to this pass too: a comma before a closing bracket counts only outside them
  let cleaned = '';
  for (let k = 0; k < out.length; k++) {
    const c = out[k];
    if (c === '"') {
      let j = k + 1;
      while (j < out.length && out[j] !== '"') j += out[j] === '\\' ? 2 : 1;
      cleaned += out.slice(k, j + 1);
      k = j;
    } else if (c === ',' && /^\s*[}\]]/.test(out.slice(k + 1))) {
      // a trailing comma: dropped
    } else {
      cleaned += c;
    }
  }
  return cleaned;
}

/**
 * A config file as parsed JSON, or null (missing, unreadable, malformed: recorded in `errors`). `comments`: the file
 * is JSON with comments (stripJsonComments first).
 */
function readJson(file: string, errors?: ReadError[], { comments = false }: { comments?: boolean } = {}): unknown {
  const text = readText(file, errors);
  if (text === null) return null;
  try {
    return JSON.parse(comments ? stripJsonComments(text) : text);
  } catch {
    // the parser message quotes the file, which may hold secrets: never echo it
    errors?.push({ source: file, message: comments ? 'is not valid JSON (comments and trailing commas are allowed)' : 'is not valid JSON' });
    return null;
  }
}

/**
 * Only the URL's origin (`https://host[:port]`): a path, query, fragment or userinfo can carry a token (some
 * MCP URLs embed one in the path). Undefined when it does not parse (for example a `${VAR}` template) or has
 * no origin (a non-web scheme).
 */
export function scrubUrl(value: unknown): string | undefined {
  if (!isNonEmpty(value)) return undefined;
  try {
    const origin = new URL(value).origin;
    return origin && origin !== 'null' ? origin : undefined;
  } catch {
    return undefined;
  }
}

/** What serverEntry builds: a server with its scope when one is given. */
type ServerEntry = { name: string; scope?: ClaudeServer['scope']; url?: string; command?: string; args?: string[] };

/** One server: name (and scope), scrubbed url, command, args. Nothing else is copied. */
function serverEntry(name: string, scope: ClaudeServer['scope'], raw: Record<string, unknown>) {
  const out: ServerEntry = scope ? { name, scope } : { name };
  const url = scrubUrl(raw.url);
  if (url) out.url = url;
  if (isNonEmpty(raw.command)) out.command = raw.command;
  if (Array.isArray(raw.args) && raw.args.every((a) => typeof a === 'string')) out.args = [...raw.args];
  return out;
}

function serversOf(map: unknown, scope: ClaudeServer['scope']) {
  if (!isRecord(map)) return [];
  return Object.entries(map)
    .filter(([name, raw]) => isNonEmpty(name) && isRecord(raw))
    .map(([name, raw]) => serverEntry(name, scope, raw as Record<string, unknown>)); // the filter above proves raw a record
}

/**
 * The comparable form of a project path key: forward slashes, no duplicate or trailing slash, and on
 * Windows lower case (Claude stores `D:/Work/Game`; the project root may be `d:\work\game\`).
 */
export function normalizeProjectKey(p: string, platform: string) {
  let s = String(p).replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  while (s.length > 1 && s.endsWith('/')) s = s.slice(0, -1);
  return platform === 'win32' ? s.toLowerCase() : s;
}

/**
 * MCP servers Claude Code has for this project: `mcpServers` at the top of `claudeJson` (scope `user`),
 * `projects[<projectRoot>].mcpServers` (scope `local`; the key is matched after `normalizeProjectKey`) and
 * `<projectRoot>/.mcp.json` (scope `project`; `mcpJson` overrides its location). Never throws: a missing or
 * malformed file contributes nothing (and, when `errors` is given, a malformed one is recorded there).
 */
export function readClaudeMcp({ claudeJson, projectRoot = null, mcpJson, platform = process.platform, errors }: { claudeJson?: string; projectRoot?: string | null; mcpJson?: string; platform?: string; errors?: ReadError[] } = {}): ClaudeServer[] {
  const out: ServerEntry[] = [];
  try {
    const cfg = isNonEmpty(claudeJson) ? readJson(claudeJson, errors) : null;
    if (isRecord(cfg)) {
      out.push(...serversOf(cfg.mcpServers, 'user'));
      if (isNonEmpty(projectRoot) && isRecord(cfg.projects)) {
        const want = normalizeProjectKey(projectRoot, platform);
        const key = Object.keys(cfg.projects).find((k) => normalizeProjectKey(k, platform) === want);
        if (key !== undefined && isRecord(cfg.projects[key])) out.push(...serversOf(cfg.projects[key].mcpServers, 'local'));
      }
    }
    const projectFile = isNonEmpty(mcpJson) ? mcpJson : isNonEmpty(projectRoot) ? path.join(projectRoot, '.mcp.json') : null;
    if (projectFile) {
      const pj = readJson(projectFile, errors);
      if (isRecord(pj)) out.push(...serversOf(pj.mcpServers, 'project'));
    }
  } catch {
    // never throws; whatever was read so far stands
  }
  return out;
}

/** One config file of a host `pixelriver services connect` does not register with. */
export type OtherHostFile = { host: 'copilot' | 'cursor' | 'vscode'; scope: 'user' | 'project'; file: string; key: 'mcpServers' | 'servers'; comments?: boolean };

/**
 * The MCP config files of the hosts `pixelriver services connect` does not register with (the user adds servers there
 * by hand): Copilot CLI's `$COPILOT_HOME/mcp-config.json` (when that variable is an absolute path, else
 * `~/.copilot/mcp-config.json`), Cursor's `~/.cursor/mcp.json` and `<projectRoot>/.cursor/mcp.json` (both
 * `mcpServers`), and VS Code's `<projectRoot>/.vscode/mcp.json` (`servers`; JSON with comments, as VS Code writes its
 * settings files: `comments: true`).
 */
export function otherHostMcpFiles({ env = process.env, userHome = os.homedir(), projectRoot = null }: { env?: Record<string, string | undefined>; userHome?: string; projectRoot?: string | null } = {}): OtherHostFile[] {
  const copilot = absoluteDirFromEnv(env, 'COPILOT_HOME') ?? path.join(userHome, '.copilot');
  const files: OtherHostFile[] = [
    { host: 'copilot', scope: 'user', file: path.join(copilot, 'mcp-config.json'), key: 'mcpServers' },
    { host: 'cursor', scope: 'user', file: path.join(userHome, '.cursor', 'mcp.json'), key: 'mcpServers' },
  ];
  if (isNonEmpty(projectRoot)) {
    files.push({ host: 'cursor', scope: 'project', file: path.join(projectRoot, '.cursor', 'mcp.json'), key: 'mcpServers' });
    files.push({ host: 'vscode', scope: 'project', file: path.join(projectRoot, '.vscode', 'mcp.json'), key: 'servers', comments: true });
  }
  return files;
}

/**
 * MCP servers in the files otherHostMcpFiles names, each tagged with its `host` and `scope`. Never throws: a missing
 * or malformed file contributes nothing (and, when `errors` is given, a malformed one is recorded there).
 */
export function readOtherHostMcp({ env = process.env, userHome = os.homedir(), projectRoot = null, errors }: { env?: Record<string, string | undefined>; userHome?: string; projectRoot?: string | null; errors?: ReadError[] } = {}): Array<{ name: string; host: string; scope?: string; url?: string; command?: string; args?: string[] }> {
  const out: Array<ServerEntry & { host: string }> = [];
  for (const { host, scope, file, key, comments } of otherHostMcpFiles({ env, userHome, projectRoot })) {
    try {
      const cfg = readJson(file, errors, { comments: comments === true });
      if (isRecord(cfg)) out.push(...serversOf(cfg[key], scope).map((s) => ({ ...s, host })));
    } catch {
      // never throws; whatever was read so far stands
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ TOML

/*
 * A deliberately minimal TOML reader. It recognizes only `[mcp_servers.<name>]` / `[mcp_servers."<name>"]`
 * table headers and, inside them, `command = "…"`, `url = "…"` and `args = ["…", …]` (basic or literal
 * strings; an args array may span lines). Everything else is skipped, but multi-line strings, multi-line
 * arrays and inline tables are tracked so that their contents are never taken for a header or a key.
 */

const BARE_KEY_RE = /[A-Za-z0-9_-]/;
const ESCAPES: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' };

/** A string read at some place in a line: its value and where it ends. */
type TomlString = { value: string; end: number };

/** A basic string starting at s[i] === '"'; null when it is not closed on this line or has a bad escape. */
function basicString(s: string, i: number): TomlString | null {
  let out = '';
  for (let j = i + 1; j < s.length; j++) {
    const c = s[j];
    if (c === '"') return { value: out, end: j + 1 };
    if (c !== '\\') {
      out += c;
      continue;
    }
    const e = s[j + 1];
    if (e in ESCAPES) {
      out += ESCAPES[e];
      j += 1;
    } else if (e === 'u' || e === 'U') {
      const n = e === 'u' ? 4 : 8;
      const hex = s.slice(j + 2, j + 2 + n);
      if (!new RegExp(`^[0-9A-Fa-f]{${n}}$`).test(hex)) return null;
      const cp = Number.parseInt(hex, 16);
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return null;
      out += String.fromCodePoint(cp);
      j += 1 + n;
    } else {
      return null;
    }
  }
  return null;
}

/** A literal string starting at s[i] === "'"; null when it is not closed on this line. */
function literalString(s: string, i: number): TomlString | null {
  const end = s.indexOf("'", i + 1);
  return end < 0 ? null : { value: s.slice(i + 1, end), end: end + 1 };
}

function skipWs(s: string, i: number) {
  while (i < s.length && (s[i] === ' ' || s[i] === '\t')) i++;
  return i;
}

/** One key segment (bare, "basic" or 'literal') at s[i]. */
function keySegment(s: string, i: number) {
  if (s[i] === '"') return basicString(s, i);
  if (s[i] === "'") return literalString(s, i);
  let j = i;
  while (j < s.length && BARE_KEY_RE.test(s[j])) j++;
  return j > i ? { value: s.slice(i, j), end: j } : null;
}

/** A dotted key at s[i], stopping before `stop`; null when malformed. */
function dottedKey(s: string, i: number, stop: string) {
  const segments: string[] = [];
  let j = skipWs(s, i);
  for (;;) {
    const seg = keySegment(s, j);
    if (!seg) return null;
    segments.push(seg.value);
    j = skipWs(s, seg.end);
    if (s[j] === '.') {
      j = skipWs(s, j + 1);
      continue;
    }
    return s[j] === stop ? { segments, end: j } : null;
  }
}

/** After a value: only whitespace and an optional comment may follow. */
function restIsEmpty(s: string, i: number) {
  const j = skipWs(s, i);
  return j >= s.length || s[j] === '#';
}

/**
 * Track bracket/brace depth over `s` (strings and comments skipped) starting from `depth`.
 * Returns the new depth, or -1 when a string opens but does not close on this line.
 */
function scanDepth(s: string, depth: number) {
  let d = depth;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '#') break;
    if (c === '"' || c === "'") {
      if (s.startsWith(c.repeat(3), i)) {
        const close = s.indexOf(c.repeat(3), i + 3);
        if (close < 0) return -1;
        i = close + 2;
        continue;
      }
      const str = c === '"' ? basicString(s, i) : literalString(s, i);
      if (!str) return -1;
      i = str.end - 1;
      continue;
    }
    if (c === '[' || c === '{') d++;
    else if (c === ']' || c === '}') d--;
  }
  return d;
}

/** `[ "a", 'b', … ]` (may span lines, comments allowed) to an array of strings; null for anything else. */
function stringArray(text: string) {
  let i = skipWs(text, 0);
  if (text[i] !== '[') return null;
  const out: string[] = [];
  i++;
  let expectValue = true;
  while (i < text.length) {
    const c = text[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      i++;
    } else if (c === '#') {
      const nl = text.indexOf('\n', i);
      i = nl < 0 ? text.length : nl;
    } else if (c === ',') {
      if (expectValue) return null;
      expectValue = true;
      i++;
    } else if (c === ']') {
      return restIsEmpty(text, i + 1) || text.slice(i + 1).trim() === '' ? out : null;
    } else if (c === '"' || c === "'") {
      if (!expectValue || text.startsWith(c.repeat(3), i)) return null;
      const str = c === '"' ? basicString(text, i) : literalString(text, i);
      if (!str) return null;
      out.push(str.value);
      expectValue = false;
      i = str.end;
    } else {
      return null; // a number, a nested array, an inline table, …
    }
  }
  return null;
}

/** One step of tomlEntries: a table header (`key` null), or a key of `table` with its string or array of strings. */
type TomlEntry = { table: string[]; key: string[] | null; value?: string | string[] };

/**
 * The table headers of a TOML text and its keys whose value is a one-line string or an array of strings (which may span
 * lines), in order. Every other value is skipped whole, and so are the keys under an [[array of tables]] or a header
 * that does not read.
 */
function* tomlEntries(text: string): Generator<TomlEntry> {
  let table: string[] | null = [];
  let multiline: string | null = null; // closing delimiter of an open multi-line string
  let pending: { key: string[] | null; text: string; depth: number } | null = null; // an open multi-line array / inline table
  for (const raw of String(text).split(/\r?\n|\r/)) {
    if (multiline) {
      if (raw.includes(multiline)) multiline = null;
      continue;
    }
    if (pending) {
      pending.text += `\n${raw}`;
      pending.depth = scanDepth(raw, pending.depth);
      if (pending.depth > 0) continue;
      const arr: string[] | null = pending.depth === 0 && pending.key && table ? stringArray(pending.text) : null; // below 0: malformed, dropped
      if (arr && table) yield { table, key: pending.key, value: arr };
      pending = null;
      continue;
    }
    const line = raw.replace(/^[ \t]+/, '');
    if (line === '' || line[0] === '#') continue;

    if (line[0] === '[') {
      table = null;
      if (line[1] === '[') continue; // [[array of tables]]
      const header = dottedKey(line, 1, ']');
      if (!header || !restIsEmpty(line, header.end + 1)) continue;
      table = header.segments;
      yield { table, key: null };
      continue;
    }

    const key = dottedKey(line, 0, '=');
    if (!key) continue;
    const v = skipWs(line, key.end + 1);
    const c = line[v];
    if (c === '"' || c === "'") {
      const triple = c.repeat(3);
      if (line.startsWith(triple, v)) {
        if (!line.includes(triple, v + 3)) multiline = triple;
        continue;
      }
      const str = c === '"' ? basicString(line, v) : literalString(line, v);
      if (table && str && restIsEmpty(line, str.end)) yield { table, key: key.segments, value: str.value };
      continue;
    }
    if (c === '[' || c === '{') {
      const depth = scanDepth(line.slice(v), 0);
      if (depth > 0) {
        pending = { key: c === '[' ? key.segments : null, text: line.slice(v), depth };
      } else if (depth === 0 && c === '[') {
        const arr = stringArray(line.slice(v));
        if (table && arr) yield { table, key: key.segments, value: arr };
      }
    }
  }
}

/**
 * The folders a Codex config.toml text lets sandboxed commands write besides the one Codex started in
 * (`sandbox_workspace_write.writable_roots`). [] when it names none or does not read.
 */
export function codexWritableRoots(text: string): string[] {
  const roots: string[] = [];
  try {
    for (const { table, key, value } of tomlEntries(text)) {
      if (key && Array.isArray(value) && [...table, ...key].join('\0') === 'sandbox_workspace_write\0writable_roots') roots.push(...value);
    }
  } catch {
    // never throws; whatever was read so far stands
  }
  return roots;
}

/**
 * The entry of Codex's writable_roots that opens PixelRiver's own folder to sandboxed commands: one that holds the folder,
 * is it, or lies in it. Null when none does. That folder holds the user's approvals and the launcher that runs outside
 * the sandbox (home-access.mts).
 */
export function codexOpensHome(home: string, { env = process.env, userHome = os.homedir() }: { env?: Record<string, string | undefined>; userHome?: string } = {}): { file: string; root: string } | null {
  const file = codexConfigPath({ env, userHome });
  const inside = (child: string, parent: string) => {
    const rel = path.relative(foldCase(path.resolve(parent)), foldCase(path.resolve(child)));
    return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
  };
  const root = codexWritableRoots(readText(file) ?? '').map((r) => r.replace(/^\\\\\?\\/, '')).find((r) => path.isAbsolute(r) && (inside(home, r) || inside(r, home)));
  return root === undefined ? null : { file, root };
}

/** What the agent tells the user when codexOpensHome finds an entry, in one line. */
export const codexHomeOpenLine = (found: { file: string; root: string }) =>
  `PixelRiver safety: writable_roots in ${found.file} lets Codex's sandboxed commands change PixelRiver's own folder (${found.root}), which holds the user's approvals and the launcher that runs outside the sandbox. Tell the user and suggest removing that entry: PixelRiver works without it.`;

/**
 * The servers in a Codex config.toml text (see the reader notes above). Never throws.
 */
export function parseCodexMcpServers(text: string): CodexServer[] {
  const servers: Map<string, CodexServer> = new Map();
  let current: CodexServer | null = null;
  try {
    for (const { table, key, value } of tomlEntries(text)) {
      if (key === null) {
        current = null;
        if (table.length !== 2 || table[0] !== 'mcp_servers' || table[1] === '') continue;
        current = servers.get(table[1]) ?? { name: table[1] };
        servers.set(table[1], current);
        continue;
      }
      // a key written before the first header, or under another table, is no server's
      if (!current || table[0] !== 'mcp_servers' || table[1] !== current.name || key.length !== 1) continue;
      if (key[0] === 'args' && Array.isArray(value)) current.args ??= value;
      else if (key[0] === 'command' && isNonEmpty(value)) current.command ??= value;
      else if (key[0] === 'url' && current.url === undefined) {
        const url = scrubUrl(value);
        if (url) current.url = url;
      }
    }
  } catch {
    // never throws; whatever was read so far stands
  }
  return [...servers.values()].map((s) => {
    const out: CodexServer = { name: s.name };
    if (s.url) out.url = s.url;
    if (s.command) out.command = s.command;
    if (s.args) out.args = s.args;
    return out;
  });
}

/**
 * MCP servers in a Codex `config.toml` (`[mcp_servers.<name>]` tables). Never throws: a missing or unreadable
 * file gives []. Only name, scrubbed url, command and args are returned.
 */
export function readCodexMcp({ configToml, errors }: { configToml?: string; errors?: ReadError[] } = {}): CodexServer[] {
  if (!isNonEmpty(configToml)) return [];
  const text = readText(configToml, errors);
  return text === null ? [] : parseCodexMcpServers(text);
}
