// YAML frontmatter parse/stringify for OKF pages. Never throws on bad input.
import { CORE_SCHEMA, load, loadAll } from '../vendor/js-yaml.mjs';
import { errorMessage, field } from './guards.mts';

/** OKF-first key order used when writing frontmatter. */
const KEY_ORDER = ['type', 'title', 'description', 'tags', 'status', 'generated', 'verified', 'sources', 'stale_after'];

// CORE schema: no implicit timestamps, so dates stay plain strings (JSON-safe, stable round-trips).
const SCHEMA = CORE_SCHEMA;
const OPEN_RE = /^---[ \t]*$/;
const CLOSE_RE = /^(---|\.\.\.)[ \t]*$/;

/** Normalize BOM + CRLF/CR line endings to LF. */
export function normalizeText(text: unknown): string {
  let s = String(text ?? '');
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  return s.replace(/\r\n?/g, '\n');
}

export function parseFrontmatter(text: string): { data: Record<string, any>; body: string; error: null | { message: string; line: number } } {
  const src = normalizeText(text);
  const lines = src.split('\n');
  if (!OPEN_RE.test(lines[0])) return { data: {}, body: src, error: null };

  let close = -1;
  for (let i = 1; i < lines.length; i++) {
    if (CLOSE_RE.test(lines[i])) {
      close = i;
      break;
    }
  }
  if (close < 0) {
    return {
      data: {},
      body: src,
      error: { message: 'Frontmatter is not closed: add a "---" line after the YAML block', line: 1 },
    };
  }

  const yamlLines = lines.slice(1, close);
  const body = lines.slice(close + 1).join('\n');
  let data;
  try {
    // a block with no document (empty, or comments only) is no keys: js-yaml 5's load() throws on that, so it is told
    // apart with loadAll() first; one document goes through load(), which also refuses a second one
    const yamlText = yamlLines.join('\n');
    data = loadAll(yamlText, { schema: SCHEMA }).length === 0 ? undefined : load(yamlText, { schema: SCHEMA });
  } catch (e) {
    const markLine = field(field(e, 'mark'), 'line');
    const yamlLine = typeof markLine === 'number' ? markLine : 0;
    const line = Math.min(yamlLine, Math.max(yamlLines.length - 1, 0)) + 2; // +1 for the '---' line, +1 for 1-based
    const reason = field(e, 'reason') || errorMessage(e) || 'parse error';
    const offending = yamlLines[line - 2] ?? '';
    // Hint only for plain `key: value` lines whose value is an unquoted scalar containing ": ".
    const plain = /^\s*[A-Za-z0-9_.-]+:[ \t]+([^\s"'{[].*)$/.exec(offending);
    const hint = plain && /:\s/.test(plain[1]) ? ' — quote values that contain ": " (e.g. title: "Neon Arena: Redux")' : '';
    return { data: {}, body, error: { message: `Invalid YAML frontmatter at line ${line}: ${reason}${hint}`, line } };
  }
  if (data === null || data === undefined) return { data: {}, body, error: null };
  if (typeof data !== 'object' || Array.isArray(data)) {
    return { data: {}, body, error: { message: 'Frontmatter must be a YAML mapping of "key: value" lines', line: 2 } };
  }
  return { data, body, error: null };
}

/** Top-level keys whose text is a sentence: always in quotes, as the templates write it. */
const QUOTED_KEYS = new Set(['description']);
/** A plain word or a few of them: letters, digits, `_ . / -`, single spaces, a letter first. */
const BARE_WORD_RE = /^[A-Za-z][A-Za-z0-9_./-]*(?: [A-Za-z0-9_./-]+)*$/;
/** Words YAML reads as something other than text. */
const NOT_TEXT_RE = /^(?:true|false|null|yes|no|on|off|y|n)$/i;
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
/** Characters a YAML reader refuses or reads as a line break when they stand unescaped. */
const ESCAPE_RE = /[\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]/g;

const isBareWord = (s: string) => BARE_WORD_RE.test(s) && !NOT_TEXT_RE.test(s);
/** Text as a YAML double-quoted scalar (JSON's escapes are YAML's). */
const quoted = (s: string) => JSON.stringify(s).replace(ESCAPE_RE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const keyText = (k: string) => (KEY_RE.test(k) && !NOT_TEXT_RE.test(k) ? k : quoted(k));

/**
 * One value on one line, in flow style: text double-quoted (bare when `bare` and it is plain words), a list as
 * `[a, b]` with plain words bare, a mapping as `{ k: "v" }` with every text quoted.
 */
function valueText(value: unknown, bare = false): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return bare && isBareWord(value) ? value : quoted(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : Number.isNaN(value) ? '.nan' : value > 0 ? '.inf' : '-.inf';
  if (Array.isArray(value)) return `[${value.map((v) => valueText(v, true)).join(', ')}]`;
  if (typeof value === 'object') {
    const pairs = Object.entries(value).map(([k, v]) => `${keyText(k)}: ${valueText(v)}`);
    return pairs.length ? `{ ${pairs.join(', ')} }` : '{}';
  }
  return quoted(String(value));
}

/**
 * Frontmatter in the dialect of the wiki templates, then the body: one key per line in OKF order; plain words bare
 * (`type: Core Loop`, `status: draft`, `title: Tech stack`) and any other text double-quoted, a description always;
 * lists and mappings in flow style (`tags: [decision, bake-off]`, `generated: { by: "…", at: "…" }`); and one blank
 * line between the closing `---` and the body.
 */
export function stringifyFrontmatter(data: Record<string, any>, body: string = ''): string {
  const ordered = orderKeys(sanitize(data ?? {}));
  const keys = Object.keys(ordered);
  const text = String(body ?? '');
  if (keys.length === 0) return text;
  const lines = keys.map((k) => `${keyText(k)}: ${valueText(ordered[k], !QUOTED_KEYS.has(k))}`);
  return `---\n${lines.join('\n')}\n---\n${text === '' || text.startsWith('\n') ? '' : '\n'}${text}`;
}

function orderKeys(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of KEY_ORDER) if (k in data) out[k] = data[k];
  for (const k of Object.keys(data)) if (!(k in out)) out[k] = data[k];
  return out;
}

function sanitize(value: Record<string, unknown>): Record<string, unknown>;
function sanitize(value: unknown): unknown;
function sanitize(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.filter((v) => v !== undefined).map(sanitize);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = sanitize(v);
    return out;
  }
  return value;
}
