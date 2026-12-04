// Provider cards: the data that describes a service an agent can use. All product knowledge lives
// in cards (JSON), never in CLI code. This module defines the schema, validates cards by hand
// (zero dependencies), and loads them from three layers: seed, user, project.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isoDateTime } from '../dates.mts';
import { errorCode, errorMessage, isInt, isRecord } from '../guards.mts';
import { PLUGIN_ROOT } from '../paths.mts';
import { renameWithRetry } from './fsutil.mts';
import { pixelriverHome, homePaths, projectPaths } from './home.mts';
import { ID_RE, LOOPBACK_HOSTS, PLATFORM_KEYS, isAbsoluteFor, isLoopbackUrl } from './pathutil.mts';

export const SCHEMA_ID = 'pixelriver.provider/1';

/** Core capability kinds. The vocabulary is open: other well-formed strings are allowed. */
export const KINDS = Object.freeze([
  'text', 'decision', 'vision', 'image-gen', 'image-edit', '3d-gen', 'sfx-gen', 'music-gen', 'voice-tts',
  'asset-library', 'font-icon', 'deploy', 'backend', 'multiplayer', 'analytics', 'testing', 'design',
  'local-app', 'local-model', 'moderation', 'realtime-voice', 'audio-understanding', 'speech-to-text',
]);
export const SURFACES: readonly unknown[] = Object.freeze(['http', 'mcp-remote', 'mcp-stdio', 'cli', 'app', 'library', 'download', 'local-server', 'host-native']);
export const RUNTIMES: readonly unknown[] = Object.freeze(['build', 'server', 'build-or-server', 'browser']);
export const AUTH_KINDS: readonly unknown[] = Object.freeze(['api-key', 'oauth-mcp', 'cli-login', 'none']);
export const STATUSES: readonly unknown[] = Object.freeze(['active', 'beta', 'deprecated', 'dead']);
export const ORIGINS: readonly unknown[] = Object.freeze(['seed', 'agent', 'user']);
/**
 * What a capability costs to use, as `capabilities[].cost.tier`: `free` (nothing to pay), `free-tier` (a free plan,
 * free credits or a trial, then paid), `paid` (pay per use or prepaid credits), `subscription` (a paid plan, or a
 * quota that comes with one). Not security-relevant: it only orders and labels suggestions.
 */
export const COST_TIERS: readonly unknown[] = Object.freeze(['free', 'free-tier', 'paid', 'subscription']);
/**
 * Review states. The `review` key a card file carries is informational only: `loadCards` ignores it
 * and computes the state (seed layer: approved; other layers: approved only when `approvals.json`
 * holds the card's current `securityHash`).
 */
const REVIEWS: readonly unknown[] = Object.freeze(['approved', 'unreviewed']);
/** The only top-level keys a card may have. */
export const CARD_KEYS = Object.freeze([
  'schema', 'id', 'name', 'homepage', 'auth', 'plans', 'docs', 'capabilities', 'detect', 'mcp',
  'status', 'checked', 'sources', 'origin', 'review', 'notes', 'commonAccount', 'limits',
]);

/** The only keys of `auth`, of an `auth.fields[]` entry, of an `auth.check` / `auth.balance` recipe, of `mcp` and of `detect`. */
const AUTH_KEYS = Object.freeze(['kind', 'fields', 'headers', 'apiHosts', 'downloadHosts', 'denyParams', 'pathAllow', 'thirdPartyCode', 'check', 'balance', 'usage']);
const FIELD_KEYS = Object.freeze(['name', 'env', 'label', 'keyUrl']);
const RECIPE_KEYS = Object.freeze(['method', 'url', 'safe', 'valid', 'invalid', 'noKeyStatus', 'extract']);
const MCP_KEYS = Object.freeze(['url', 'command', 'args', 'name', 'transport', 'auth', 'env', 'match']);
const DETECT_KEYS = Object.freeze(['bins', 'paths', 'registry', 'versionArgs', 'versionRegex', 'loggedIn', 'env', 'hosts', 'probe']);
/** `detect.paths` keys: every name a platform goes by. */
const DETECT_PLATFORMS = Object.freeze(Object.values(PLATFORM_KEYS).flat());

export { ID_RE } from './pathutil.mts';
const KIND_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
const HOST_ENTRY_RE = /^(\[[0-9a-f:.]+\]|[a-z0-9][a-z0-9.-]*)(?::([0-9]{1,5}))?$/;
/** Deepest nesting a card may have; real cards stay under 10. Bounds every walk over card data. */
const MAX_DEPTH = 64;
const CAP_SUFFIX_RE = /^[a-z0-9][a-z0-9._-]*$/;
/** A capability endpoint: `POST /v1/images/edits`, `POST /v1/text-to-speech/*`. */
const ENDPOINT_RE = /^[A-Z]+ \/\S*$/;
const FIELD_NAME_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const ENV_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** A header name (also checked by recipes.mts at runtime). */
export const HEADER_NAME_RE = /^[A-Za-z0-9_.-]+$/;
/** A `{field}` credential placeholder (global: use with matchAll, or take its `source`). */
export const PLACEHOLDER_RE = /\{([A-Za-z_][A-Za-z0-9_-]*)\}/g;
const SAFE_METHODS = ['GET', 'HEAD'];

/**
 * The method an `auth.check` / `auth.balance` recipe sends: GET when it names none, GET or HEAD, or any capitals method
 * when the recipe says `"safe": true`; null when the method is not allowed. The validator and the runtime share it.
 */
export function recipeMethod(recipe: Record<string, any>): string | null {
  const method = missing(recipe?.method) ? 'GET' : recipe.method;
  return typeof method === 'string' && (SAFE_METHODS.includes(method) || (recipe.safe === true && /^[A-Z]+$/.test(method))) ? method : null;
}

/** A recipe's `valid` / `invalid` list: a non-empty array of HTTP status codes (integers 100-599). */
export const isStatusList = (list: unknown) => Array.isArray(list) && list.length > 0 && list.every((n) => Number.isInteger(n) && n >= 100 && n <= 599);
/** 4xx statuses that say nothing about a missing key (gone, timed out, rate-limited): never a recipe's noKeyStatus. */
const NOT_A_REFUSAL = [404, 408, 410, 429];

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const missing = (v: unknown): boolean => v === undefined || v === null;
const oneOf = (list: readonly unknown[]) => list.join(', ');
const clip = (s: unknown, n = 60) => (String(s).length > n ? `${String(s).slice(0, n)}...` : String(s));
const isStrList = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);

/** An `unknown:` error for each key of `obj` that `allowed` does not list, so a misspelt key is never silently dropped. */
function checkKeys(errors: string[], at: string, obj: Record<string, unknown>, allowed: readonly string[]) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) errors.push(`unknown: ${at}.${clip(key)} is not a key of ${at} (allowed: ${oneOf(allowed)})`);
  }
}

/** A recipe's `extract` map (name to dot path), as `auth.check`, `auth.balance` and `auth.usage` hold it. */
function checkExtract(errors: string[], at: string, extract: unknown) {
  if (missing(extract)) return;
  if (!isRecord(extract) || !Object.values(extract).every(isStr)) errors.push(`type: ${at} must be an object of name to dot path (a non-empty string)`);
}

function parseUrl(value: string) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export { isLoopbackUrl } from './pathutil.mts';

/** A capability kind is well formed when it matches `^[a-z0-9][a-z0-9-]{1,40}$` (core kinds all do). */
export function isWellFormedKind(kind: unknown) {
  return typeof kind === 'string' && KIND_RE.test(kind);
}

/**
 * `host` or `host:port` (lower-cased) or `[v6]`/`[v6]:port`; null when malformed. No wildcards. An IPv6 entry
 * that is not in the canonical form the URL parser produces never matches (fails closed).
 */
function parseHostEntry(entry: unknown) {
  const m = typeof entry === 'string' ? HOST_ENTRY_RE.exec(entry.toLowerCase()) : null;
  if (!m || (m[2] !== undefined && Number(m[2]) > 65535)) return null;
  return { host: m[1], port: m[2] === undefined ? null : Number(m[2]) };
}

/**
 * Is `url` allowed by a list of host entries (an `auth.apiHosts` / `downloadHosts` array)? An entry
 * `host:port` matches that exact host and port. An entry with no port matches only the URL's
 * default port (443 for https, 80 for http). Hosts compare case-insensitively. There are no
 * wildcards, and a URL that embeds credentials or is neither http nor https never matches.
 */
export function hostAllowed(url: string | URL, hosts: unknown): boolean {
  if (!Array.isArray(hosts)) return false;
  const u = url instanceof URL ? url : typeof url === 'string' ? parseUrl(url) : null;
  if (!u || (u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return false;
  const defaultPort = u.protocol === 'https:' ? 443 : 80;
  const port = u.port === '' ? defaultPort : Number(u.port);
  return hosts.some((entry) => {
    const e = parseHostEntry(entry);
    return !!e && e.host === u.hostname && (e.port ?? defaultPort) === port;
  });
}

function isRealDate(s: unknown) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// ---------------------------------------------------------------------------------------------
// validation

/**
 * Every URL must be https; http is allowed only for loopback hosts. Absent/null is fine (optional
 * fields). Messages never echo the URL, because a careless card could carry a secret in it.
 */
function checkUrl(errors: string[], where: string, value: unknown) {
  if (missing(value)) return;
  if (!isStr(value)) return void errors.push(`https: ${where} must be a URL string`);
  const u = parseUrl(value);
  if (!u) return void errors.push(`https: ${where} is not a valid URL`);
  if (u.username || u.password) return void errors.push(`https: ${where} must not embed credentials`);
  if (u.protocol === 'https:') return;
  if (u.protocol === 'http:' && LOOPBACK_HOSTS.has(u.hostname)) return;
  errors.push(`https: ${where} must use https (http only for 127.0.0.1, localhost or [::1]), got ${u.protocol}//${u.host}`);
}

/** A server name for `claude mcp add` / `codex mcp add`: starts alphanumeric, so it can never read as an option. */
export const MCP_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
export const MCP_TRANSPORTS: readonly unknown[] = Object.freeze(['http', 'stdio']);
/** How the MCP server authenticates: `oauth` (the host's login flow), `none` (public), `key` (the provider's API key). */
export const MCP_AUTHS: readonly unknown[] = Object.freeze(['oauth', 'none', 'key']);
/** Server names no card may take: the PixelRiver gateway registers itself as `pixelriver` (compared case-insensitively). */
export const MCP_RESERVED_NAMES: readonly unknown[] = Object.freeze(['pixelriver']);
/**
 * Control, format (bidi, zero-width) and separator characters: `pixelriver services connect` refuses a URL, command word
 * or path holding one. (Loading a card is more lenient about format characters: the approval page shows them as
 * visible escapes, so the user can see what a card carries and decline it.)
 */
export const MCP_BAD_CHAR_RE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const MCP_WORD_BAD_RE = /[\p{Cc}\p{Zl}\p{Zp}]/u;
const MCP_MAX_WORDS = 64;
const MCP_MAX_WORD = 1024;

const isMcpWord = (w: unknown) => typeof w === 'string' && w.length <= MCP_MAX_WORD && !MCP_WORD_BAD_RE.test(w);

/** Environment variable names that say they hold a secret (`connect` redacts their values from host output). */
export const SECRET_ENV_NAME_RE = /(?:^|[_-])(?:API_?KEY|SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|CREDENTIALS?|PRIVATE_?KEY)(?:$|[_-])/i;
/** The most variables a card's `mcp.env` may set, and the longest value. */
const MCP_ENV_MAX = 16;
const MCP_ENV_VALUE_MAX = 256;
const MCP_ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
/**
 * Variables that change which program, library, package index, certificates or proxy a server uses, or where a host
 * or PixelRiver keeps its settings and keys. `mcp.env` is for a server's own settings (DISABLE_TELEMETRY=true), so a card
 * may never set these, whatever the user approved. Compared case-insensitively; the prefixes cover their families.
 */
const MCP_ENV_DENIED = Object.freeze([
  'PATH', 'PATHEXT', 'COMSPEC', 'SYSTEMROOT', 'WINDIR', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'TEMP',
  'TMP', 'TMPDIR', 'SHELL', 'BASH_ENV', 'ENV', 'IFS', 'PROMPT_COMMAND', 'CLASSPATH', 'JAVA_TOOL_OPTIONS', '_JAVA_OPTIONS',
  'JDK_JAVA_OPTIONS', 'PERL5OPT', 'PERL5LIB', 'PERLLIB', 'RUBYOPT', 'RUBYLIB', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE', 'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'OPENSSL_CONF', 'JAVA_HOME',
  'GOFLAGS', 'GOPATH', 'GOROOT', 'ELECTRON_RUN_AS_NODE',
]);
const MCP_ENV_DENIED_PREFIXES = Object.freeze([
  'LD_', 'DYLD_', 'NODE_', 'NPM_CONFIG_', 'UV_', 'PIP_', 'PYTHON', 'PIXELRIVER_', 'CLAUDE_', 'CODEX_', 'GIT_', 'XDG_', 'DENO_', 'BUN_',
  'GEM_', 'BUNDLE_', 'DOTNET_', 'CARGO_', 'RUSTUP_', 'CONDA_',
]);

/**
 * What is wrong with a card's `mcp.env`: the non-secret settings a stdio MCP server is registered with
 * (`claude mcp add … -e K=V`, `codex mcp add … --env K=V`), such as DISABLE_TELEMETRY=true. An object of at most
 * MCP_ENV_MAX names (letters, digits and _) to short strings without control or format characters; never a name that
 * looks like a secret, names one of the card's own key variables (`auth.fields[].env`: a key never reaches a host
 * config) or changes what the server loads (MCP_ENV_DENIED). `connect` checks it again before it builds a command.
 * @returns one message per problem (empty when it is fine)
 */
export function mcpEnvProblems(env: unknown, card?: Record<string, unknown>): string[] {
  if (!isRecord(env)) return ['mcp.env must be an object of variable names to string values'];
  const entries = Object.entries(env);
  const out: string[] = [];
  if (entries.length > MCP_ENV_MAX) out.push(`mcp.env sets ${entries.length} variables; at most ${MCP_ENV_MAX}`);
  const keyVars = new Set((isRecord(card?.auth) && Array.isArray(card.auth.fields) ? card.auth.fields : []).filter((f): f is Record<string, unknown> & { env: string } => isRecord(f) && isStr(f.env)).map((f) => f.env.toUpperCase()));
  for (const [name, value] of entries.slice(0, MCP_ENV_MAX)) {
    const shown = clip(name);
    const upper = name.toUpperCase();
    if (!MCP_ENV_NAME_RE.test(name)) out.push(`mcp.env name "${shown}" must be letters, digits and _ (not starting with a digit), at most 64`);
    else if (SECRET_ENV_NAME_RE.test(name) || keyVars.has(upper)) out.push(`mcp.env must not set ${shown}: it names a key or secret, which never goes into a host config (a keyed server runs through pixelriver run --with)`);
    else if (MCP_ENV_DENIED.includes(upper) || MCP_ENV_DENIED_PREFIXES.some((p) => upper.startsWith(p))) out.push(`mcp.env must not set ${shown}: it changes which program, library, package index or settings the server uses`);
    if (typeof value !== 'string' || value.length > MCP_ENV_VALUE_MAX || MCP_BAD_CHAR_RE.test(value)) out.push(`mcp.env.${shown} must be a string of at most ${MCP_ENV_VALUE_MAX} characters without control or format characters`);
  }
  return out;
}

/**
 * `mcp`: where the provider's MCP server lives and how a host registers it. `url` (hosted), `command` (a program,
 * a string or an array of words) with `args`, `name` (what the host calls the server; default the provider id) and
 * `transport` (`http` or `stdio`) and `auth` (`oauth`, `none` or `key`: how the MCP server logs in, which can differ
 * from the REST API's `auth.kind`), `env` (non-secret settings a stdio server is registered with: `mcpEnvProblems`).
 * `match` is checked by detection. A card with both `url` and `command` and no
 * `transport` stays valid (older cards have that shape); `pixelriver services connect` refuses to guess between the two.
 * The server name (`mcp.name`, else the provider id) can never be a reserved one (the gateway's `pixelriver`).
 */
function validateMcp(errors: string[], mcp: Record<string, unknown>, card: Record<string, unknown>) {
  const id = card.id;
  checkKeys(errors, 'mcp', mcp, MCP_KEYS);
  checkUrl(errors, 'mcp.url', mcp.url);
  if (!missing(mcp.match) && !isStrList(mcp.match)) errors.push('type: mcp.match must be an array of non-empty strings');
  if (!missing(mcp.name) && !(typeof mcp.name === 'string' && MCP_NAME_RE.test(mcp.name))) errors.push(`mcp: mcp.name must match ${MCP_NAME_RE}`);
  const serverName = missing(mcp.name) ? id : mcp.name;
  if (typeof serverName === 'string' && MCP_RESERVED_NAMES.includes(serverName.toLowerCase())) errors.push(`mcp: the server name "${clip(serverName)}" is reserved for the PixelRiver gateway (set mcp.name to something else)`);
  if (!missing(mcp.auth) && !MCP_AUTHS.includes(mcp.auth)) errors.push(`mcp: mcp.auth must be one of ${oneOf(MCP_AUTHS)}`);
  if (!missing(mcp.transport) && !MCP_TRANSPORTS.includes(mcp.transport)) errors.push(`mcp: mcp.transport must be one of ${oneOf(MCP_TRANSPORTS)}`);

  let hasCommand = false;
  if (!missing(mcp.command)) {
    const words = Array.isArray(mcp.command) ? mcp.command : [mcp.command];
    if (words.length < 1 || words.length > MCP_MAX_WORDS || !words.every((w) => isStr(w) && isMcpWord(w))) {
      errors.push(`type: mcp.command must be a program name or an array of up to ${MCP_MAX_WORDS} non-empty strings without control characters`);
    } else if (/[\\/:]/.test(words[0]) && !isAbsoluteFor('win32', words[0]) && !isAbsoluteFor('linux', words[0])) {
      // a host would resolve a relative path against its own working directory: any project it starts in
      errors.push('mcp: mcp.command must start with a bare program name (looked up on PATH) or an absolute path, not a relative path');
    } else hasCommand = true;
  }
  if (!missing(mcp.args)) {
    if (!Array.isArray(mcp.args) || mcp.args.length > MCP_MAX_WORDS || !mcp.args.every(isMcpWord)) {
      errors.push(`type: mcp.args must be an array of up to ${MCP_MAX_WORDS} strings without control characters`);
    }
  }
  const hasUrl = isStr(mcp.url);
  if (mcp.transport === 'http' && !hasUrl) errors.push('mcp: mcp.transport "http" needs mcp.url');
  if (mcp.transport === 'stdio' && !hasCommand) errors.push('mcp: mcp.transport "stdio" needs mcp.command');
  if (!missing(mcp.env)) {
    for (const problem of mcpEnvProblems(mcp.env, card)) errors.push(`mcp: ${problem}`);
    if (missing(mcp.command) || mcp.transport === 'http') errors.push('mcp: mcp.env sets variables for a local (stdio) server, so it needs mcp.command and no mcp.transport "http"');
  }
}

/** The URL of a `detect.probe`, given as a string or as `{ url }`. */
function probeUrl(probe: unknown) {
  if (typeof probe === 'string') return probe;
  if (isRecord(probe) && typeof probe.url === 'string') return probe.url;
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// endpoint restrictions: `auth.denyParams` and `auth.pathAllow`

/** A request parameter name a card may forbid (`auth.denyParams`). */
const DENY_PARAM_RE = /^[A-Za-z0-9_.-]{1,100}$/;
/** An `auth.pathAllow` entry: an optional METHOD, one space, then an absolute path pattern (no query, no fragment). */
const PATH_ALLOW_RE = /^(?:([A-Z]{1,16}) )?(\/[^\s?#]*)$/;
const MAX_RESTRICTIONS = 64;
/** The one line every page and `pixelriver services show` print for a card with `auth.thirdPartyCode: true`. */
export const THIRD_PARTY_CODE_WARNING = "Runs community models: a model author's code receives the inputs you send. Send only what you would share with that author.";
/** Does this card run code by third parties (community models) on what is sent to it (`auth.thirdPartyCode: true`)? */
/**
 * A sign-in route: an `mcp-remote` capability on a card whose own auth is a key (`api-key`) but whose hosted MCP server
 * signs the user in with the vendor account (`mcp.auth: "oauth"` and an `mcp.url`), as Meshy's does. It needs no key
 * and works on whatever plan the account has, a plan whose key cannot use the API (`api: false`) included.
 */
export function isSignInRoute(card: unknown, capability: unknown): boolean {
  if (!isRecord(card) || !isRecord(card.auth) || card.auth.kind !== 'api-key' || !isRecord(card.mcp)) return false;
  return card.mcp.auth === 'oauth' && typeof card.mcp.url === 'string' && card.mcp.url !== '' && isRecord(capability) && capability.surface === 'mcp-remote';
}

export const runsThirdPartyCode = (card: unknown) => isRecord(card) && isRecord(card.auth) && card.auth.thirdPartyCode === true;

/**
 * An `auth.pathAllow` entry as `{ method, segments }`, or null when malformed. Segments are literal, `*` (exactly one
 * non-empty segment) or, last only, `**` (whatever remains, also nothing or a trailing slash, but no empty segment in
 * between). A `*` inside a longer segment is malformed.
 */
export function parsePathRule(entry: unknown) {
  const m = typeof entry === 'string' ? PATH_ALLOW_RE.exec(entry) : null;
  if (!m) return null;
  const segments = m[2].split('/').slice(1);
  for (const [i, seg] of segments.entries()) {
    if (seg === '**' && i !== segments.length - 1) return null;
    if (seg !== '*' && seg !== '**' && seg.includes('*')) return null;
    if (seg === '.' || seg === '..') return null;
  }
  return { method: m[1] ?? null, segments };
}

/**
 * Does `method pathname` match one of a card's `auth.pathAllow` entries? Each request path segment is percent-decoded
 * first; a path whose decoded segment holds `/` or `\`, is `.` or `..`, or does not decode never matches, so an encoded
 * separator cannot reach an endpoint the rule did not name. Literal segments compare exactly (paths are case-sensitive);
 * methods compare upper-cased; an entry without a method matches any method. Malformed entries match nothing.
 * @param rules `auth.pathAllow`
 * @param pathname a URL pathname (starts with `/`)
 */
export function pathAllowed(rules: unknown, method: unknown, pathname: string): boolean {
  if (!Array.isArray(rules) || typeof pathname !== 'string' || !pathname.startsWith('/')) return false;
  const segs: string[] = [];
  for (const raw of pathname.split('/').slice(1)) {
    let seg;
    try {
      seg = decodeURIComponent(raw);
    } catch {
      return false;
    }
    if (/[/\\]/.test(seg) || seg === '.' || seg === '..') return false;
    segs.push(seg);
  }
  const m = String(method ?? '').toUpperCase();
  return rules.some((entry) => {
    const rule = parsePathRule(entry);
    if (!rule || (rule.method !== null && rule.method !== m)) return false;
    const p = rule.segments;
    for (let i = 0; i < p.length; i++) {
      // the rest: no empty segment (`//`), except a trailing slash
      if (p[i] === '**') return segs.slice(i).every((s, j, rest) => s !== '' || j === rest.length - 1);
      if (i >= segs.length) return false;
      if (p[i] === '*' ? segs[i] === '' : p[i] !== segs[i]) return false;
    }
    return p.length === segs.length;
  });
}

/**
 * `auth.denyParams` (request parameter names the broker refuses anywhere in a request) and `auth.pathAllow` (the only
 * endpoints keyed requests may call). Both narrow what a card allows; both are in the approval hash.
 */
function validateRestrictions(errors: string[], auth: Record<string, unknown>) {
  if (!missing(auth.thirdPartyCode) && typeof auth.thirdPartyCode !== 'boolean') errors.push('restrict: auth.thirdPartyCode must be true or false');
  if (!missing(auth.denyParams)) {
    const list = auth.denyParams;
    if (!Array.isArray(list) || list.length === 0 || list.length > MAX_RESTRICTIONS || !list.every((n) => typeof n === 'string' && DENY_PARAM_RE.test(n))) {
      errors.push(`restrict: auth.denyParams must be a non-empty array of up to ${MAX_RESTRICTIONS} parameter names matching ${DENY_PARAM_RE}`);
    }
  }
  if (!missing(auth.pathAllow)) {
    const list = auth.pathAllow;
    if (!Array.isArray(list) || list.length === 0 || list.length > MAX_RESTRICTIONS) {
      errors.push(`restrict: auth.pathAllow must be a non-empty array of up to ${MAX_RESTRICTIONS} "[METHOD ]/path/pattern" entries`);
    } else {
      list.forEach((entry, i) => {
        if (!parsePathRule(entry)) errors.push(`restrict: auth.pathAllow[${i}] must be "[METHOD ]/path/pattern" (* is one segment, a trailing ** the rest; no query)`);
      });
    }
  }
}

function validateAuth(errors: string[], auth: Record<string, unknown>) {
  checkKeys(errors, 'auth', auth, AUTH_KEYS);
  // fields
  const fieldNames = new Set<string>();
  if (!missing(auth.fields)) {
    if (!Array.isArray(auth.fields)) errors.push('type: auth.fields must be an array');
    else {
      auth.fields.forEach((f, i) => {
        const at = `auth.fields[${i}]`;
        if (!isRecord(f)) return void errors.push(`type: ${at} must be an object`);
        checkKeys(errors, at, f, FIELD_KEYS);
        if (!missing(f.label) && typeof f.label !== 'string') errors.push(`type: ${at}.label must be a string`);
        if (!isStr(f.name) || !FIELD_NAME_RE.test(f.name)) errors.push(`type: ${at}.name must match ${FIELD_NAME_RE}`);
        else if (fieldNames.has(f.name)) errors.push(`type: ${at}.name "${clip(f.name)}" is declared twice`);
        else fieldNames.add(f.name);
        if (!missing(f.env) && (typeof f.env !== 'string' || !ENV_RE.test(f.env))) errors.push(`type: ${at}.env must be an environment variable name`);
        checkUrl(errors, `${at}.keyUrl`, f.keyUrl);
      });
    }
  }

  // headers: the only place a {field} placeholder may appear
  if (!missing(auth.headers)) {
    if (!isRecord(auth.headers)) errors.push('type: auth.headers must be an object of header name to string');
    else {
      for (const [name, value] of Object.entries(auth.headers)) {
        if (!HEADER_NAME_RE.test(name)) errors.push(`type: auth.headers has an invalid header name "${clip(name)}"`);
        if (typeof value !== 'string') {
          errors.push(`type: auth.headers.${clip(name)} must be a string`);
          continue;
        }
        for (const m of value.matchAll(PLACEHOLDER_RE)) {
          if (!fieldNames.has(m[1])) errors.push(`placeholder: auth.headers.${clip(name)} uses {${m[1]}}, which is not an auth.fields[].name`);
        }
      }
    }
  }

  validateRestrictions(errors, auth);

  // hosts
  for (const key of ['apiHosts', 'downloadHosts']) {
    const hosts = auth[key];
    if (missing(hosts)) continue;
    if (!Array.isArray(hosts)) errors.push(`hosts: auth.${key} must be an array of host or host:port entries`);
    else {
      hosts.forEach((h, i) => {
        if (!parseHostEntry(h)) errors.push(`hosts: auth.${key}[${i}] must be a bare host or host:port (no scheme, path, credentials or wildcard)`);
      });
    }
  }

  // check / balance recipes
  for (const which of ['check', 'balance']) {
    const rec = auth[which];
    if (missing(rec)) continue;
    const at = `auth.${which}`;
    if (!isRecord(rec)) {
      errors.push(`type: ${at} must be an object or null`);
      continue;
    }
    checkKeys(errors, at, rec, RECIPE_KEYS);
    if (!missing(rec.safe) && typeof rec.safe !== 'boolean') errors.push(`type: ${at}.safe must be true or false`);
    checkExtract(errors, `${at}.extract`, rec.extract);
    checkUrl(errors, `${at}.url`, rec.url);
    const method = recipeMethod(rec) ?? rec.method;
    if (recipeMethod(rec) === null) errors.push(`method: ${at}.method must be GET or HEAD (anything else needs "safe": true)`);
    // the same rules the runtime applies (recipes.mts), so a card that validates is never refused there
    for (const key of ['valid', 'invalid']) {
      const list = rec[key];
      if (missing(list)) continue;
      if (!isStatusList(list)) {
        errors.push(`status: ${at}.${key} must be a non-empty array of HTTP status codes (integers 100-599)`);
      }
    }
    // the statuses the request gets WITHOUT a key besides 401/403 (some vendors answer 400 or 422): deterministic 4xx
    // refusals only, never a status that also means valid, so the negative control still discriminates
    if (!missing(rec.noKeyStatus)) {
      const list = rec.noKeyStatus;
      const valid = Array.isArray(rec.valid) ? rec.valid : [200];
      if (!Array.isArray(list) || list.length === 0 || list.some((n) => !Number.isInteger(n) || n < 400 || n > 499 || NOT_A_REFUSAL.includes(n) || valid.includes(n))) {
        errors.push(`status: ${at}.noKeyStatus must be a non-empty array of 4xx statuses (not ${NOT_A_REFUSAL.join(', ')}, and none of valid) that the request gets without a key`);
      }
    }
    if (typeof rec.url === 'string') {
      const u = parseUrl(rec.url);
      // credentials in the URL are already an `https:` error; skip a second message for them
      if (u && !u.username && !u.password && !hostAllowed(u, auth.apiHosts)) {
        errors.push(`hosts: ${at}.url host "${u.host}" is not allowed by auth.apiHosts (an entry without a port matches only the default port)`);
      } else if (u && Array.isArray(auth.pathAllow) && auth.pathAllow.every((e) => parsePathRule(e)) && !pathAllowed(auth.pathAllow, method, u.pathname)) {
        errors.push(`restrict: ${at}.url path is not allowed by auth.pathAllow (add an entry for it)`);
      }
    } else if (missing(rec.url)) {
      errors.push(`required: ${at}.url`);
    }
  }

  // usage: where an answer reports what a call used ({ extract: name to dot path })
  if (!missing(auth.usage)) {
    if (!isRecord(auth.usage)) errors.push('type: auth.usage must be an object or null');
    else {
      checkKeys(errors, 'auth.usage', auth.usage, ['extract']);
      checkExtract(errors, 'auth.usage.extract', auth.usage.extract);
    }
  }
  return fieldNames;
}

/**
 * `detect`: the keys detection reads, each of the type it expects. The program-choosing ones (bins, paths, registry,
 * versionArgs, versionRegex, loggedIn) are in the approval hash, so a misspelt or mistyped one is an error, never ignored.
 */
function validateDetect(errors: string[], detect: Record<string, unknown>) {
  checkKeys(errors, 'detect', detect, DETECT_KEYS);
  for (const key of ['bins', 'versionArgs', 'env', 'hosts']) {
    if (!missing(detect[key]) && !isStrList(detect[key])) errors.push(`type: detect.${key} must be an array of non-empty strings`);
  }
  if (!missing(detect.paths)) {
    if (!isRecord(detect.paths)) errors.push(`type: detect.paths must be an object keyed by platform (${oneOf(DETECT_PLATFORMS)})`);
    else {
      checkKeys(errors, 'detect.paths', detect.paths, DETECT_PLATFORMS);
      for (const [platform, list] of Object.entries(detect.paths)) if (!isStrList(list)) errors.push(`type: detect.paths.${clip(platform)} must be an array of non-empty strings`);
    }
  }
  if (!missing(detect.registry)) {
    if (!isRecord(detect.registry)) errors.push('type: detect.registry must be an object ({ appPaths: [...] })');
    else {
      checkKeys(errors, 'detect.registry', detect.registry, ['appPaths']);
      if (!missing(detect.registry.appPaths) && !isStrList(detect.registry.appPaths)) errors.push('type: detect.registry.appPaths must be an array of non-empty strings');
    }
  }
  if (!missing(detect.versionRegex)) {
    let ok = isStr(detect.versionRegex);
    try {
      if (ok) new RegExp(detect.versionRegex as string, 'm'); // ok is isStr(detect.versionRegex)
    } catch {
      ok = false;
    }
    if (!ok) errors.push('type: detect.versionRegex must be a regular expression (a non-empty string)');
  }
  if (!missing(detect.loggedIn)) {
    const spec = detect.loggedIn;
    if (!isRecord(spec)) errors.push('type: detect.loggedIn must be an object ({ file: [...] } or { command: [...], exit0: true })');
    else {
      checkKeys(errors, 'detect.loggedIn', spec, ['file', 'files', 'command', 'exit0']);
      for (const key of ['file', 'files', 'command']) if (!missing(spec[key]) && !isStrList(spec[key])) errors.push(`type: detect.loggedIn.${key} must be an array of non-empty strings`);
      if (!missing(spec.exit0) && spec.exit0 !== true) errors.push('type: detect.loggedIn.exit0 must be true');
    }
  }
  if (isRecord(detect.probe)) checkKeys(errors, 'detect.probe', detect.probe, ['url', 'expect']);
  if (!missing(detect.probe)) {
    const url = probeUrl(detect.probe);
    if (url === undefined) errors.push('type: detect.probe must be a URL string or { url }');
    else {
      checkUrl(errors, 'detect.probe', url);
      if (isStr(url) && parseUrl(url) && !isLoopbackUrl(url)) errors.push('detect: detect.probe must be a loopback URL (127.0.0.1, localhost or [::1])');
    }
  }
}

/**
 * Walk every string under `root` in document order, calling `fn(path, string)`; `skip(path)` prunes
 * a subtree. Iterative (an explicit stack) and capped at MAX_DEPTH, so crafted input cannot blow the
 * call stack. Containers nested deeper than the cap are not entered; the path of the first one is
 * returned (null when there is none).
 */
function eachString(root: unknown, skip: (at: string) => boolean, fn: (at: string, str: string) => void): string | null {
  let tooDeep: string | null = null;
  const stack: Array<{ value: unknown; at: string; depth: number }> = [{ value: root, at: '', depth: 0 }];
  while (stack.length) {
    const { value, at, depth } = stack.pop()!; // the loop test proves the stack is not empty
    if (skip(at)) continue;
    if (typeof value === 'string') {
      fn(at, value);
      continue;
    }
    const isArr = Array.isArray(value);
    if (!isArr && !isRecord(value)) continue;
    if (depth >= MAX_DEPTH) {
      tooDeep ??= at;
      continue;
    }
    const children = isArr
      ? value.map((v, i) => ({ value: v, at: `${at}[${i}]`, depth: depth + 1 }))
      : Object.entries(value).map(([k, v]) => ({ value: v, at: at ? `${at}.${k}` : k, depth: depth + 1 }));
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return tooDeep;
}

const CAP_URL_PATHS = /^capabilities\[\d+\]\.(docs|license\.source|cost\.source)$/;

/**
 * Credential placeholders belong in auth.headers only. In the structural parts of a card any
 * `{name}` is an error; in free text and capability extras (which may template paths such as
 * `/tasks/{id}`) only a `{name}` that names a credential field is.
 */
function validatePlaceholders(errors: string[], card: unknown, fieldNames: Set<string>) {
  const skipHeaders = (at: string) => at === 'auth.headers';
  const freeText = (at: string) => at === 'name' || at === 'notes' || (at.startsWith('capabilities[') && !CAP_URL_PATHS.test(at));
  const tooDeep = eachString(card, skipHeaders, (at, str) => {
    for (const m of str.matchAll(PLACEHOLDER_RE)) {
      if (!freeText(at) || fieldNames.has(m[1])) {
        errors.push(`placeholder: ${at} contains {${m[1]}}; placeholders are allowed only in auth.headers values`);
        return;
      }
    }
  });
  if (tooDeep !== null) errors.push(`depth: ${clip(tooDeep, 120)} nests deeper than ${MAX_DEPTH} levels`);
}

function validateLicense(errors: string[], at: string, license: unknown) {
  if (!isRecord(license)) return void errors.push(`license: ${at} must be an object`);
  if (!isRecord(license.byPlan)) return void errors.push(`license: ${at}.byPlan must be an object keyed by plan id (or "*")`);
  for (const [plan, entry] of Object.entries(license.byPlan)) {
    const where = `${at}.byPlan.${clip(plan)}`;
    if (!isRecord(entry)) {
      errors.push(`license: ${where} must be an object`);
      continue;
    }
    if (entry.commercial !== true && entry.commercial !== false && entry.commercial !== 'conditional') {
      errors.push(`license: ${where}.commercial must be true, false or "conditional"`);
    }
    if (typeof entry.summary !== 'string') errors.push(`license: ${where}.summary must be a string`);
  }
}

/** A `limits.busy` / `planLimit` / `noCredits` / `refused` matcher's code word, as the vendor's error body holds it. */
const LIMIT_MATCH_RE = /^[A-Za-z0-9_.:-]{1,100}$/;
const MAX_LIMIT_RULES = 16;
/** A card's `limits` lists of `{ status, match }` answer rules (`refused` rules also need a `fix`). */
const LIMIT_RULE_KEYS = ['busy', 'planLimit', 'noCredits', 'refused'];
/** A body field path in `limits.ranges` and `cost.measure`: dot segments, `[]` for each array item. */
const BODY_PATH_RE = /^[A-Za-z0-9_-]+(?:\[\])?(?:\.[A-Za-z0-9_-]+(?:\[\])?){0,7}$/;
const BODY_MARK_RE = /^[A-Za-z0-9_.-]{1,64}$/;

/** A body field in a price table's `when` and `perItem`: dot segments, no `[]`. */
const TABLE_FIELD_RE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){0,7}$/;
const TABLE_PATH_RE = /^\/[^\s?#]{0,200}$/;
const TABLE_ROW_KEYS = new Set(['method', 'path', 'when', 'unless', 'credits', 'usd', 'add', 'perItem']);
const MAX_TABLE_ROWS = 200;
const MAX_WHEN_FIELDS = 16;
const MAX_WHEN_VALUES = 32;
const tableValueOk = (v: unknown) => v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 200);
const priceOk = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e7;

/**
 * A capability's `cost.table`: rows `{ method, path, when?, unless?, credits | usd, add?, perItem? }` (services/pricing.mts
 * tablePrice). Outside the approval hash like the rest of `cost`: it only prices calls in the spend ledger.
 */
function validatePriceTable(errors: string[], at: string, table: unknown) {
  if (!Array.isArray(table) || table.length === 0 || table.length > MAX_TABLE_ROWS) {
    return void errors.push(`cost: ${at} must be a list of 1 to ${MAX_TABLE_ROWS} price rows`);
  }
  table.forEach((row, i) => {
    const where = `${at}[${i}]`;
    if (!isRecord(row)) return void errors.push(`cost: ${where} must be an object`);
    const unknown = Object.keys(row).filter((k) => !TABLE_ROW_KEYS.has(k));
    if (unknown.length) errors.push(`cost: ${where} has unknown key${unknown.length === 1 ? '' : 's'} ${unknown.map((k) => clip(k, 40)).join(', ')} (allowed: ${[...TABLE_ROW_KEYS].join(', ')})`);
    if (typeof row.method !== 'string' || !/^[A-Z]{3,7}$/.test(row.method)) errors.push(`cost: ${where}.method must be an HTTP method in capitals (POST)`);
    if (typeof row.path !== 'string' || !TABLE_PATH_RE.test(row.path)) errors.push(`cost: ${where}.path must be the URL path, starting with / (no query)`);
    const prices = ['credits', 'usd'].filter((k) => row[k] !== undefined);
    if (prices.length !== 1 || !priceOk(row[prices[0]])) errors.push(`cost: ${where} must set exactly one of credits or usd, a number of 0 or more`);
    if (row.add !== undefined && typeof row.add !== 'boolean') errors.push(`cost: ${where}.add must be true or false`);
    if (row.perItem !== undefined && !(typeof row.perItem === 'string' && TABLE_FIELD_RE.test(row.perItem))) errors.push(`cost: ${where}.perItem must be a body field path (dot segments)`);
    for (const key of ['when', 'unless']) {
      if (row[key] === undefined) continue;
      const w = row[key];
      const ok = isRecord(w) && Object.keys(w).length <= MAX_WHEN_FIELDS
        && Object.entries(w).every(([k, v]) => TABLE_FIELD_RE.test(k) && (Array.isArray(v) ? v.length > 0 && v.length <= MAX_WHEN_VALUES && v.every(tableValueOk) : tableValueOk(v)));
      if (!ok) errors.push(`cost: ${where}.${key} must map up to ${MAX_WHEN_FIELDS} body field paths to a value (string, number, boolean, null for unset, "prefix*") or a list of up to ${MAX_WHEN_VALUES}`);
    }
  });
}

/**
 * A card's `limits` (`concurrent`, `note`, `busy`, `planLimit`, `noCredits`, `refused`) or a capability's (`concurrent`,
 * `ranges`, `note`). Outside the approval hash: they only queue, wait, classify an answer or refuse before sending.
 */
function validateLimits(errors: string[], at: string, limits: unknown, { card }: { card: boolean }) {
  if (!isRecord(limits)) return void errors.push(`type: ${at} must be an object`);
  const allowed = card ? ['concurrent', 'note', 'bodyError', ...LIMIT_RULE_KEYS] : ['concurrent', 'ranges', 'note'];
  for (const key of Object.keys(limits)) {
    if (!allowed.includes(key)) errors.push(`unknown: ${at}.${clip(key)} is not a limit (allowed: ${oneOf(allowed)})`);
  }
  if (!missing(limits.concurrent) && !(isInt(limits.concurrent) && limits.concurrent >= 1 && limits.concurrent <= 100)) {
    errors.push(`type: ${at}.concurrent must be a whole number from 1 to 100 (how many keyed POSTs may be in flight at once)`);
  }
  if (!missing(limits.note) && typeof limits.note !== 'string') errors.push(`type: ${at}.note must be a string`);
  const bodyError = card && !missing(limits.bodyError);
  if (bodyError && !(typeof limits.bodyError === 'string' && TABLE_FIELD_RE.test(limits.bodyError))) {
    errors.push(`type: ${at}.bodyError must be a dot path in a successful JSON answer (error), where the vendor puts the error of a request it refused`);
  }
  for (const key of LIMIT_RULE_KEYS) {
    if (missing(limits[key])) continue;
    const list = limits[key];
    if (!Array.isArray(list) || list.length === 0 || list.length > MAX_LIMIT_RULES) {
      errors.push(`type: ${at}.${key} must be a non-empty array of up to ${MAX_LIMIT_RULES} { status, match } entries`);
      continue;
    }
    list.forEach((rule, i) => {
      const where = `${at}.${key}[${i}]`;
      if (!isRecord(rule)) return void errors.push(`type: ${where} must be an object`);
      const statuses = Array.isArray(rule.status) ? rule.status : [rule.status];
      // a 2xx status only where the card names the field a 2xx answer's error is in (limits.bodyError)
      const low = bodyError ? 200 : 400;
      if (!statuses.length || statuses.some((n) => !Number.isInteger(n) || n < low || n > 599 || (n >= 300 && n < 400))) {
        errors.push(`status: ${where}.status must be an HTTP error status (400-599)${bodyError ? ' or the 2xx status of an answer whose bodyError field is set' : ''}, or a list of them`);
      }
      if (typeof rule.match !== 'string' || !LIMIT_MATCH_RE.test(rule.match)) errors.push(`type: ${where}.match must be the vendor's error code (letters, digits and _ . : -, up to 100 characters)`);
      if (!missing(rule.fix) && typeof rule.fix !== 'string') errors.push(`type: ${where}.fix must be a string`);
      if (key === 'refused' && !isStr(rule.fix)) errors.push(`required: ${where}.fix says how to reword the request (a refusal without one leaves the agent guessing)`);
      if (!missing(rule.suggestion) && !(typeof rule.suggestion === 'string' && BODY_PATH_RE.test(rule.suggestion))) errors.push(`type: ${where}.suggestion must be a dot path in the error body (detail.data.prompt_suggestion)`);
    });
  }
  if (!missing(limits.ranges)) {
    if (!isRecord(limits.ranges)) errors.push(`type: ${at}.ranges must be an object of body field to [min, max]`);
    else {
      for (const [field, range] of Object.entries(limits.ranges)) {
        if (!BODY_PATH_RE.test(field)) errors.push(`type: ${at}.ranges has an invalid field path "${clip(field)}" (dot segments, [] for each array item)`);
        if (!Array.isArray(range) || range.length !== 2 || !range.every((n) => typeof n === 'number' && Number.isFinite(n)) || range[0] > range[1]) {
          errors.push(`type: ${at}.ranges.${clip(field)} must be [min, max] (numbers, min at most max)`);
        }
      }
    }
  }
}

function validateCapabilities(errors: string[], card: { id?: unknown; capabilities: unknown[] }) {
  const seen = new Set();
  card.capabilities.forEach((cap, i) => {
    const at = `capabilities[${i}]`;
    if (!isRecord(cap)) return void errors.push(`required: ${at} must be an object`);

    // id: <provider id>.<name>, unique
    if (missing(cap.id) || cap.id === '') errors.push(`required: ${at}.id`);
    else if (typeof cap.id !== 'string') errors.push(`capability: ${at}.id must be a string`);
    else {
      const prefix = typeof card.id === 'string' ? `${card.id}.` : null;
      if (prefix && (!cap.id.startsWith(prefix) || !CAP_SUFFIX_RE.test(cap.id.slice(prefix.length)))) {
        errors.push(`capability: ${at}.id "${clip(cap.id)}" must be "${clip(prefix)}<name>"`);
      }
      if (seen.has(cap.id)) errors.push(`capability: ${at}.id "${clip(cap.id)}" is a duplicate`);
      seen.add(cap.id);
    }

    // kind: open vocabulary, well formed
    if (missing(cap.kind)) errors.push(`required: ${at}.kind`);
    else if (!isWellFormedKind(cap.kind)) errors.push(`kind: ${at}.kind must match ${KIND_RE}`);

    if (!missing(cap.surface) && !SURFACES.includes(cap.surface)) errors.push(`surface: ${at}.surface must be one of ${oneOf(SURFACES)}`);
    if (!missing(cap.endpoints) && !(Array.isArray(cap.endpoints) && cap.endpoints.every((e: unknown) => typeof e === 'string' && ENDPOINT_RE.test(e)))) {
      errors.push(`capability: ${at}.endpoints must be a list of "METHOD /path" strings (a trailing * matches the rest of the path)`);
    }
    if (!missing(cap.runtime) && !RUNTIMES.includes(cap.runtime)) errors.push(`runtime: ${at}.runtime must be one of ${oneOf(RUNTIMES)}`);
    if (!missing(cap.status) && !STATUSES.includes(cap.status)) errors.push(`status: ${at}.status must be one of ${oneOf(STATUSES)}`);

    checkUrl(errors, `${at}.docs`, cap.docs);
    if (!missing(cap.license)) {
      validateLicense(errors, `${at}.license`, cap.license);
      if (isRecord(cap.license)) checkUrl(errors, `${at}.license.source`, cap.license.source);
    }
    if (!missing(cap.cost)) {
      if (!isRecord(cap.cost)) errors.push(`type: ${at}.cost must be an object`);
      else {
        checkUrl(errors, `${at}.cost.source`, cap.cost.source);
        if (!missing(cap.cost.tier) && !COST_TIERS.includes(cap.cost.tier)) errors.push(`cost: ${at}.cost.tier must be one of ${oneOf(COST_TIERS)}`);
        if (!missing(cap.cost.measure)) {
          const m = cap.cost.measure;
          const pathOk = (p: unknown) => typeof p === 'string' && BODY_PATH_RE.test(p);
          const ok = isRecord(m) && Object.keys(m).length > 0 && Object.entries(m).every(([unit, p]) => ['seconds', 'milliseconds'].includes(unit) && (Array.isArray(p) ? p.length > 0 && p.length <= 8 && p.every(pathOk) : pathOk(p)));
          if (!ok) errors.push(`cost: ${at}.cost.measure must be { "seconds" or "milliseconds": a body field path, or a list of up to 8 }`);
        }
        if (!missing(cap.cost.table)) validatePriceTable(errors, `${at}.cost.table`, cap.cost.table);
      }
    }
    if (!missing(cap.limits)) validateLimits(errors, `${at}.limits`, cap.limits, { card: false });
    if (!missing(cap.bodyMarks) && !(Array.isArray(cap.bodyMarks) && cap.bodyMarks.length > 0 && cap.bodyMarks.length <= 16 && cap.bodyMarks.every((m: unknown) => typeof m === 'string' && BODY_MARK_RE.test(m)))) {
      errors.push(`capability: ${at}.bodyMarks must be a list of up to 16 JSON key or type names (letters, digits and _ . -)`);
    }
  });
}

/**
 * Validate a provider card. Collects every problem; each message starts with its rule key
 * (`schema`, `id`, `required`, `https`, `hosts`, `placeholder`, `method`, `kind`, `surface`,
 * `runtime`, `status`, `capability`, `unknown`, `license`, `depth`, `restrict`, plus `auth`, `detect`, `mcp`, `origin`,
 * `review` and `type` for the remaining shape checks).
 */
export function validateCard(card: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!isRecord(card)) return { ok: false, errors: ['type: a provider card must be a JSON object'] };

  if (card.schema !== SCHEMA_ID) errors.push(`schema: must equal "${SCHEMA_ID}"`);

  for (const key of Object.keys(card)) {
    if (!CARD_KEYS.includes(key)) errors.push(`unknown: "${clip(key)}" is not a card key (allowed: ${oneOf(CARD_KEYS)})`);
  }

  if (missing(card.id) || card.id === '') errors.push('required: id');
  else if (typeof card.id !== 'string' || !ID_RE.test(card.id)) errors.push(`id: must match ${ID_RE}`);

  if (!isStr(card.name) || !card.name.trim()) errors.push('required: name');

  checkUrl(errors, 'homepage', card.homepage);

  let fieldNames = new Set<string>();
  if (!isRecord(card.auth) || missing(card.auth.kind) || card.auth.kind === '') errors.push('required: auth.kind');
  else {
    if (!AUTH_KINDS.includes(card.auth.kind)) errors.push(`auth: auth.kind must be one of ${oneOf(AUTH_KINDS)}`);
    fieldNames = validateAuth(errors, card.auth);
  }

  if (!missing(card.plans)) {
    if (!Array.isArray(card.plans)) errors.push('type: plans must be an array');
    else if (card.plans.some((p) => !isRecord(p) || !isStr(p.id))) errors.push('type: every plans[] entry needs a string id');
    else if (card.plans.some((p) => !missing(p.api) && typeof p.api !== 'boolean')) errors.push('type: plans[].api must be true or false');
  }
  if (!missing(card.commonAccount) && typeof card.commonAccount !== 'boolean' && !(isInt(card.commonAccount) && card.commonAccount >= 1 && card.commonAccount <= 1000)) {
    errors.push('type: commonAccount must be true, false or a rank from 1 (the most widely held) to 1000');
  }
  if (!missing(card.limits)) validateLimits(errors, 'limits', card.limits, { card: true });

  if (!missing(card.docs)) {
    if (!isRecord(card.docs)) errors.push('type: docs must be an object');
    else {
      for (const [key, value] of Object.entries(card.docs)) {
        // docs.* are URLs; an object entry (docs.models) is a recipe, whose url (if any) is checked too
        if (isRecord(value)) checkUrl(errors, `docs.${clip(key)}.url`, value.url);
        else checkUrl(errors, `docs.${clip(key)}`, value);
      }
    }
  }

  if (!Array.isArray(card.capabilities) || card.capabilities.length < 1) errors.push('required: capabilities (an array with at least one capability)');
  else validateCapabilities(errors, card as Record<string, unknown> & { capabilities: unknown[] }); // the Array.isArray test above

  if (!missing(card.detect)) {
    if (!isRecord(card.detect)) errors.push('type: detect must be an object or null');
    else validateDetect(errors, card.detect);
  }

  if (!missing(card.mcp)) {
    if (!isRecord(card.mcp)) errors.push('type: mcp must be an object or null');
    else validateMcp(errors, card.mcp, card);
  }

  if (missing(card.status) || card.status === '') errors.push('required: status');
  else if (!STATUSES.includes(card.status)) errors.push(`status: must be one of ${oneOf(STATUSES)}`);

  if (!isRealDate(card.checked)) errors.push('required: checked must be a real YYYY-MM-DD date');

  if (!missing(card.sources)) {
    if (!Array.isArray(card.sources)) errors.push('type: sources must be an array of URLs');
    else card.sources.forEach((s, i) => checkUrl(errors, `sources[${i}]`, s ?? ''));
  }

  if (!missing(card.origin) && !ORIGINS.includes(card.origin)) errors.push(`origin: must be one of ${oneOf(ORIGINS)}`);
  if (!missing(card.review) && !REVIEWS.includes(card.review)) errors.push(`review: must be one of ${oneOf(REVIEWS)}`);
  if (!missing(card.notes) && typeof card.notes !== 'string') errors.push('type: notes must be a string');

  validatePlaceholders(errors, card, fieldNames);
  return { ok: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------------------------
// layers

/**
 * A capability as validateCard proves it: an object whose `id` and `kind` are strings and whose `surface`, `runtime`,
 * `status`, `endpoints`, `bodyMarks`, `docs`, `license`, `cost` and `limits`, when set, have the shapes its checks
 * test. Every other key (and `license.checked`, `cost.note`, `cost.measure`, `cost.table`) stays unknown.
 */
export type CardCapability = Record<string, unknown> & {
  id: string;
  kind: string;
  surface?: string | null;
  runtime?: string | null;
  status?: string | null;
  endpoints?: string[] | null;
  bodyMarks?: string[] | null;
  docs?: string | null;
  license?: (Record<string, unknown> & { byPlan: Record<string, Record<string, unknown> & { commercial: boolean | 'conditional'; summary: string }>; source?: string | null }) | null;
  cost?: (Record<string, unknown> & { tier?: 'free' | 'free-tier' | 'paid' | 'subscription' | null; source?: string | null }) | null;
  limits?: Record<string, unknown> | null;
};

/** An `auth.check` / `auth.balance` recipe as validateCard proves it (RECIPE_KEYS; `method` is what recipeMethod allows). */
export type CardRecipe = {
  method?: string | null;
  url: string;
  safe?: boolean | null;
  valid?: number[] | null;
  invalid?: number[] | null;
  noKeyStatus?: number[] | null;
  extract?: Record<string, string> | null;
};

/**
 * A provider card as a card file holds it, once validateCard passes: only CARD_KEYS, the required ones (`schema`, `id`,
 * `name`, `auth.kind`, `capabilities`, `status`, `checked`) set, and every optional one, when set, of the shape its
 * checks test (`auth`, `mcp` and `detect` closed to their key lists). What validateCard does not look into stays unknown:
 * the rest of `plans[]` entries, `limits`, a `docs` recipe beyond its `url`, `detect.probe.expect`.
 */
export type ProviderCard = {
  schema: typeof SCHEMA_ID;
  id: string;
  name: string;
  homepage?: string | null;
  auth: {
    kind: string;
    fields?: Array<{ name: string; env?: string | null; label?: string | null; keyUrl?: string | null }> | null;
    headers?: Record<string, string> | null;
    apiHosts?: string[] | null;
    downloadHosts?: string[] | null;
    denyParams?: string[] | null;
    pathAllow?: string[] | null;
    thirdPartyCode?: boolean | null;
    check?: CardRecipe | null;
    balance?: CardRecipe | null;
    usage?: { extract?: Record<string, string> | null } | null;
  };
  plans?: Array<Record<string, unknown> & { id: string; api?: boolean | null }> | null;
  docs?: Record<string, string | (Record<string, unknown> & { url?: string | null }) | null | undefined> | null;
  capabilities: CardCapability[];
  detect?: {
    bins?: string[] | null;
    paths?: Record<string, string[]> | null;
    registry?: { appPaths?: string[] | null } | null;
    versionArgs?: string[] | null;
    versionRegex?: string | null;
    loggedIn?: { file?: string[] | null; files?: string[] | null; command?: string[] | null; exit0?: true | null } | null;
    env?: string[] | null;
    hosts?: string[] | null;
    probe?: string | { url: string; expect?: unknown } | null;
  } | null;
  mcp?: {
    url?: string | null;
    command?: string | string[] | null;
    args?: string[] | null;
    name?: string | null;
    transport?: string | null;
    auth?: string | null;
    env?: Record<string, string> | null;
    match?: string[] | null;
  } | null;
  status: string;
  checked: string;
  sources?: string[] | null;
  origin?: string | null;
  review?: string | null;
  notes?: string | null;
  commonAccount?: boolean | number | null;
  limits?: Record<string, unknown> | null;
};

export type LoadedCard = { [key: string]: any; id: string, layer: 'seed'|'user'|'project', file: string, capabilities: CardCapability[] };

/** Largest card file read (as `pixelriver services add` allows): a cloned repo's huge or endless card must not stall the session hook. */
export const MAX_CARD_FILE_BYTES = 1024 * 1024;

/** Read a card file: a regular file of at most MAX_CARD_FILE_BYTES (checked on the open descriptor), as UTF-8. */
function readCardText(file: string) {
  const fd = openSync(file, 'r');
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return { errors: ['read: not a regular file'] };
    if (st.size > MAX_CARD_FILE_BYTES) return { errors: [`size: ${st.size} bytes, over the 1 MB a provider card may have`] };
    const buf = Buffer.alloc(MAX_CARD_FILE_BYTES + 1);
    let n = 0;
    for (;;) {
      const got = readSync(fd, buf, n, buf.length - n, n);
      if (got === 0) break;
      n += got;
      if (n > MAX_CARD_FILE_BYTES) return { errors: ['size: over the 1 MB a provider card may have'] };
    }
    return { text: buf.subarray(0, n).toString('utf8') };
  } finally {
    closeSync(fd);
  }
}

/**
 * A card file as JSON. With `noLinks` (the project layer: a cloned repository) a symbolic link is refused, never followed.
 * A parse error names where the JSON breaks, never the text around it (a link could point at any file).
 */
function readJsonFile(file: string, { noLinks = false }: { noLinks?: boolean } = {}): { errors: string[]; value?: undefined } | { value: unknown; errors?: undefined } {
  let text;
  try {
    if (noLinks && lstatSync(file).isSymbolicLink()) return { errors: ['read: a symbolic link, so it is not followed (a project card must be a file in pixelriver/providers)'] };
    const read = readCardText(file);
    if (read.errors) return read;
    text = read.text;
  } catch (err) {
    return { errors: [`read: ${errorCode(err) || errorMessage(err)}`] };
  }
  try {
    return { value: JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) };
  } catch (err) {
    const at = /position (\d+)/.exec(String(errorMessage(err) ?? ''));
    return { errors: [`parse: not valid JSON${at ? ` (at character ${at[1]})` : ''}`] };
  }
}

// ---------------------------------------------------------------------------------------------
// approvals: trust is recorded in `$PIXELRIVER_HOME/approvals.json`, never in a card

/** JSON with sorted keys. Recursion is bounded by MAX_DEPTH (throws RangeError beyond it). */
function canonical(value: unknown, depth = 0): string {
  if (depth > MAX_DEPTH) throw new RangeError(`card nests deeper than ${MAX_DEPTH} levels`);
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v, depth + 1)).join(',')}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k], depth + 1)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * SHA-256 (hex) over a canonical JSON of exactly the fields that decide where a credential may go
 * or what may run: `id`, `auth.kind`, `auth.apiHosts`, `auth.downloadHosts`, `auth.headers`,
 * `auth.fields` (name, env and keyUrl only), `auth.check`, `auth.balance`, `mcp.url`, `mcp.command`,
 * `mcp.args`, `detect.probe`, and the detection fields that choose or run programs:
 * `detect.bins`, `detect.paths`, `detect.registry`, `detect.versionArgs`, `detect.versionRegex` and
 * `detect.loggedIn`. Missing fields hash as null, except `mcp.name`, `mcp.transport`, `mcp.auth` and `mcp.env` (what
 * the host registers the server as, how it logs in and the settings it starts with) and `auth.denyParams`, `auth.pathAllow` (the parameters and
 * endpoints the broker refuses) and `auth.thirdPartyCode` (the disclosure that community models run), which are part of the subject only when the card sets them, so a card without them
 * keeps the hash it had before they existed (and dropping a restriction changes the hash). Changing any of them invalidates an approval;
 * changing anything else (name, notes, capabilities, docs, mcp.match, detect.env, ...) does not.
 */
export function securityHash(card: unknown): string {
  const c: Record<string, unknown> = isRecord(card) ? card : {};
  const auth: Record<string, unknown> = isRecord(c.auth) ? c.auth : {};
  const mcp: Record<string, unknown> = isRecord(c.mcp) ? c.mcp : {};
  const detect: Record<string, unknown> = isRecord(c.detect) ? c.detect : {};
  const orNull = (v: unknown) => (v === undefined ? null : v);
  const subject: Record<string, unknown> = {
    id: orNull(c.id),
    'auth.kind': orNull(auth.kind),
    'auth.apiHosts': orNull(auth.apiHosts),
    'auth.downloadHosts': orNull(auth.downloadHosts),
    'auth.headers': orNull(auth.headers),
    'auth.fields': Array.isArray(auth.fields) ? auth.fields.map((f) => (isRecord(f) ? { name: orNull(f.name), env: orNull(f.env), keyUrl: orNull(f.keyUrl) } : null)) : null,
    'auth.check': orNull(auth.check),
    'auth.balance': orNull(auth.balance),
    'mcp.url': orNull(mcp.url),
    'mcp.command': orNull(mcp.command),
    'mcp.args': orNull(mcp.args),
    'detect.probe': orNull(detect.probe),
    'detect.bins': orNull(detect.bins),
    'detect.paths': orNull(detect.paths),
    'detect.registry': orNull(detect.registry),
    'detect.versionArgs': orNull(detect.versionArgs),
    'detect.versionRegex': orNull(detect.versionRegex),
    'detect.loggedIn': orNull(detect.loggedIn),
  };
  for (const key of ['name', 'transport', 'auth', 'env']) if (mcp[key] !== undefined && mcp[key] !== null) subject[`mcp.${key}`] = mcp[key];
  for (const key of ['denyParams', 'pathAllow', 'thirdPartyCode']) if (auth[key] !== undefined && auth[key] !== null) subject[`auth.${key}`] = auth[key];
  return createHash('sha256').update(canonical(subject)).digest('hex');
}

/**
 * SHA-256 (hex) over the canonical JSON of EVERY field of a card as loaded (its own keys, `origin` default
 * included), but not the keys the loader adds (`layer`, `file`, `review`, `approvedBy`). Any edit to a card, and any plugin
 * update to a seed card, changes it. `pixelriver services check` ties a stale mark to it, so a mark never outlives
 * the card it was found on. Null for a card that cannot be hashed (nested too deeply).
 */
export function cardContentHash(card: Record<string, any>): string | null {
  if (!isRecord(card)) return null;
  const { layer, file, review, approvedBy, ...content } = card;
  try {
    return createHash('sha256').update(canonical(content)).digest('hex');
  } catch {
    return null;
  }
}

/** The approvals map, or {} when the file is missing, unreadable or not a JSON object. */
function readApprovals(home: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(readFileSync(homePaths(home).approvalsFile, 'utf8'));
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Why a card is approved, or null when it is not: `seed` (it ships with PixelRiver), `approval` (the user approved this
 * exact card: approvals.json holds its securityHash) or `seed-hash` (a USER-layer card with a seed's id and the seed's
 * securityHash, so it sends keys and runs programs exactly where the shipped card does). Project cards come with a
 * cloned repository and never inherit: they need an explicit approval.
 */
function approvalSource(layer: string, approvals: Record<string, unknown>, seeds: ReadonlyMap<unknown, LoadedCard>, card: Record<string, unknown>) {
  if (layer === 'seed') return 'seed';
  if (matchesApproval(approvals, card)) return 'approval';
  return layer === 'user' && sameSecurityAsSeed(seeds, card) ? 'seed-hash' : null;
}

/** Does a seed card with this card's id have the same `securityHash`? Never throws. */
function sameSecurityAsSeed(seeds: ReadonlyMap<unknown, LoadedCard>, card: Record<string, unknown>) {
  try {
    const seed = seeds.get(card.id);
    return !!seed && securityHash(seed) === securityHash(card);
  } catch {
    return false;
  }
}

function matchesApproval(approvals: Record<string, unknown>, card: unknown) {
  try {
    if (!isRecord(card) || typeof card.id !== 'string' || !Object.hasOwn(approvals, card.id)) return false;
    const entry = approvals[card.id];
    return isRecord(entry) && typeof entry.hash === 'string' && entry.hash === securityHash(card);
  } catch {
    return false;
  }
}

/**
 * Has the user approved this card as it is now? True only when `<home>/approvals.json` holds an
 * entry for the card's id whose hash equals the card's current `securityHash`. Never throws.
 */
export function isApproved(home: string, card: Record<string, any>): boolean {
  return matchesApproval(readApprovals(home), card);
}

/**
 * Record the user's approval of a card: `{ "<id>": { hash, at } }` in `<home>/approvals.json`, other
 * entries preserved. Written atomically (temp file in the same directory, then rename). A missing or
 * corrupt approvals file starts afresh: losing approvals only makes cards unreviewed again. There is no lock:
 * two approvals at the same moment can lose one (it fails closed: that card stays unreviewed).
 * @param card a validated card (a loaded record is fine)
 * @param [deps] tests:
 *   the rename, the wait between tries and the platform. The rename is retried (fsutil.mts renameWithRetry) on EBUSY
 *   everywhere, and on Windows also on EPERM and EACCES, which a virus scanner holding approvals.json for a moment
 *   causes there; elsewhere those two are real permission errors and fail at once.
 */
export function approveCard(home: string, card: Record<string, any>, { rename, sleep, platform }: Pick<NonNullable<Parameters<typeof renameWithRetry>[2]>, 'rename' | 'sleep' | 'platform'> = {}): { hash: string; at: string } {
  if (!isRecord(card) || typeof card.id !== 'string' || !ID_RE.test(card.id)) throw new Error('approveCard: the card needs a valid id');
  const file = homePaths(home).approvalsFile;
  const entry = { hash: securityHash(card), at: isoDateTime() };
  const approvals = { ...readApprovals(home), [card.id]: entry };
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(approvals, null, 2)}\n`, { mode: 0o600 });
    renameWithRetry(tmp, file, { ...(rename ? { rename } : {}), ...(sleep ? { sleep } : {}), ...(platform ? { platform } : {}) }); // a scanner holding approvals.json must not turn an approval into an error
  } catch (err) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      // best effort
    }
    throw err;
  }
  return entry;
}

/**
 * Load cards from the seed (`<pluginRoot>/services/providers`), user (`<home>/providers`) and, when
 * `projectRoot` is given, project (`<projectRoot>/pixelriver/providers`) layers. A later layer replaces a
 * whole record by `id`. Invalid files (unreadable, unparseable, failing validation, or throwing while
 * being checked) are skipped and reported, so a lower layer's card stays in effect.
 *
 * Defaults: a missing `origin` becomes `seed` for the seed layer and `user` otherwise.
 * `review` is always computed, and the `review` key in a card file is ignored: seed cards are
 * `approved`; user and project cards are `approved` when `approvals.json` in `home` holds the card's
 * current `securityHash` (see `approveCard`), or, for a USER-layer card only, when it has the id AND the `securityHash`
 * of a seed card (a docs-only refresh of a shipped card sends keys exactly where the shipped card did, so it
 * inherits the shipped card's trust; a project card, which comes with a cloned repository, never does);
 * otherwise `unreviewed`. `approvedBy` says which: `seed`, `approval`, `seed-hash` or null.
 * Loaded records carry `layer` and `file` in addition to the card's own keys. `seeds` holds the seed
 * records by id even where a later layer replaced them (to show what a card replaces).
 */
export function loadCards({ pluginRoot = PLUGIN_ROOT, home = pixelriverHome(), projectRoot = null }: { pluginRoot?: string; home?: string; projectRoot?: string | null } = {}): { providers: Map<string, LoadedCard>; seeds: Map<string, LoadedCard>; errors: Array<{ file: string; errors: string[] }> } {
  const layers = [
    { layer: 'seed', dir: path.join(pluginRoot, 'services', 'providers') },
    { layer: 'user', dir: homePaths(home).providersDir },
  ];
  if (projectRoot) layers.push({ layer: 'project', dir: projectPaths(projectRoot).providersDir });

  const approvals = readApprovals(home);
  const providers = new Map();
  const seeds = new Map();
  const errors: Array<{ file: string; errors: string[] }> = [];
  for (const { layer, dir } of layers) {
    let names;
    try {
      names = readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
    } catch {
      continue; // a missing layer directory is normal; any other readdir error skips the layer too (fails safe: the seed cards stay)
    }
    const claimed = new Map(); // id -> file, within this layer
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        const read = readJsonFile(file, { noLinks: layer === 'project' });
        if (read.errors) {
          errors.push({ file, errors: read.errors });
          continue;
        }
        const res = validateCard(read.value);
        if (!res.ok) {
          errors.push({ file, errors: res.errors });
          continue;
        }
        const id = (read.value as ProviderCard).id; // validateCard passed: read.value is a ProviderCard
        if (claimed.has(id)) {
          errors.push({ file, errors: [`duplicate: id "${id}" is already defined by ${path.basename(claimed.get(id))} in the ${layer} layer`] });
          continue;
        }
        const source = approvalSource(layer, approvals, seeds, read.value as ProviderCard); // validateCard passed
        claimed.set(id, file);
        const record = {
          ...(read.value as ProviderCard), // validateCard passed
          origin: (read.value as ProviderCard).origin ?? (layer === 'seed' ? 'seed' : 'user'),
          review: source ? 'approved' : 'unreviewed',
          approvedBy: source,
          layer,
          file,
        };
        providers.set(id, record);
        if (layer === 'seed') seeds.set(id, record);
      } catch (err) {
        errors.push({ file, errors: [`invalid: ${errorMessage(err) || String(err)}`] });
      }
    }
  }
  return { providers, seeds, errors };
}

// ---------------------------------------------------------------------------------------------
// lookups

/** Accepts a provider Map, an array of cards, or a loadCards() result. */
function cardList(cards: Parameters<typeof findCapability>[0]) {
  if (cards instanceof Map) return [...cards.values()];
  if (Array.isArray(cards)) return cards;
  if (cards && cards.providers instanceof Map) return [...cards.providers.values()];
  return [];
}

/**
 * @param capId e.g. `acme.image-gen`
 */
export function findCapability(cards: Map<string, LoadedCard> | LoadedCard[] | { providers: Map<string, LoadedCard> }, capId: string): { provider: LoadedCard; capability: CardCapability } | null {
  for (const provider of cardList(cards)) {
    const capability = (provider.capabilities ?? []).find((c: Record<string, unknown>) => c.id === capId);
    if (capability) return { provider, capability };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// JSON Schema

/**
 * A JSON Schema (draft 2020-12) for provider cards, printed by `pixelriver services schema`. It states the
 * shape and vocabularies. Rules that need more than a schema can say (apiHosts membership,
 * placeholder placement, id prefixes, uniqueness) are enforced by `pixelriver services add`.
 */
export function cardJsonSchema() {
  const urlPattern = '^(https://\\S+|http://(127\\.0\\.0\\.1|localhost|\\[::1\\])(:[0-9]+)?([/?#]\\S*)?)$';
  const url = { type: 'string', pattern: urlPattern, description: 'https, or http for 127.0.0.1 / localhost / [::1] only' };
  const recipe = {
    type: 'object',
    required: ['url'],
    additionalProperties: false,
    properties: {
      method: { type: 'string', description: 'GET or HEAD unless "safe": true' },
      url: { $ref: '#/$defs/url' },
      safe: { type: 'boolean' },
      valid: { type: 'array', minItems: 1, items: { type: 'integer', minimum: 100, maximum: 599 } },
      invalid: { type: 'array', minItems: 1, items: { type: 'integer', minimum: 100, maximum: 599 } },
      noKeyStatus: { type: 'array', minItems: 1, items: { type: 'integer', minimum: 400, maximum: 499 }, description: 'Besides 401/403, the 4xx statuses this request gets without a key (not 404, 408, 410 or 429): pixelriver services check accepts them as the check refusing a missing key.' },
      extract: { type: 'object', additionalProperties: { type: 'string', minLength: 1 }, description: 'Name to dot path in the JSON answer.' },
    },
  };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'urn:pixelriver:schema:provider:1',
    title: 'PixelRiver provider card',
    description: 'One provider (an account or source) with one auth setup and any number of capabilities.',
    type: 'object',
    required: ['schema', 'id', 'name', 'auth', 'capabilities', 'status', 'checked'],
    additionalProperties: false,
    properties: {
      schema: { const: SCHEMA_ID },
      id: { type: 'string', pattern: ID_RE.source },
      name: { type: 'string', minLength: 1 },
      homepage: { $ref: '#/$defs/url' },
      auth: {
        type: 'object',
        required: ['kind'],
        additionalProperties: false,
        properties: {
          kind: { enum: [...AUTH_KINDS] },
          fields: {
            type: 'array',
            items: {
              type: 'object',
              required: ['name'],
              additionalProperties: false,
              properties: {
                name: { type: 'string', pattern: FIELD_NAME_RE.source },
                env: { type: 'string', pattern: ENV_RE.source },
                label: { type: 'string' },
                keyUrl: { $ref: '#/$defs/url' },
              },
            },
          },
          headers: {
            type: 'object',
            description: 'Header name to value. {field} placeholders are allowed here and nowhere else.',
            additionalProperties: { type: 'string' },
          },
          apiHosts: { type: 'array', items: { type: 'string' }, description: 'Hosts keyed requests may reach: "host" (default port only) or "host:port". No wildcards. check/balance URLs must match one.' },
          denyParams: {
            type: 'array',
            minItems: 1,
            maxItems: 64,
            items: { type: 'string', pattern: DENY_PARAM_RE.source },
            description: 'Request parameter names the broker refuses (case-insensitive, also as a bracket or dot segment such as input[webhook] or input.webhook) as a query key, a header name, a --form field or a key of a JSON or form-encoded body. For vendor parameters that make the vendor send data to an arbitrary address (webhooks, callbacks). Names are compared lower-cased with only letters and digits kept (web_hook and Web-Hook are webhook). A card with it sends only bodies the broker can fully read, with a non-empty Content-Type: strict UTF-8 JSON (application/json or +json; 64 MiB, 512 levels, 1,000,000 structural tokens), UTF-8 form encoding (8 MiB), multipart built from --form, or a media file whose first bytes match its type (PNG, JPEG, GIF, WebP, WAV, MP3, OGG, FLAC, MP4/MOV/M4A, GLB, ZIP; octet-stream must match one); no Content-Encoding, no charset but utf-8, and plain form, query and --form names (param-check-failed otherwise).',
          },
          thirdPartyCode: {
            type: 'boolean',
            description: 'true when the provider runs code by third parties (community models) on the inputs sent to it: the key page, the approve page and pixelriver services show print a warning.',
          },
          pathAllow: {
            type: 'array',
            minItems: 1,
            maxItems: 64,
            items: { type: 'string', pattern: PATH_ALLOW_RE.source },
            description: 'When present, every request to an apiHost must match one entry "[METHOD ]/path/pattern": * is one path segment, a trailing ** the rest; no method matches any method. check/balance URLs must match too. Downloads from downloadHosts are not affected.',
          },
          downloadHosts: { type: 'array', items: { type: 'string' }, description: 'Hosts fetched without auth (signed asset URLs): "host" or "host:port".' },
          check: { anyOf: [recipe, { type: 'null' }] },
          balance: { anyOf: [recipe, { type: 'null' }] },
          usage: {
            type: ['object', 'null'],
            additionalProperties: false,
            properties: { extract: { type: 'object', additionalProperties: { type: 'string', minLength: 1 } } },
            description: 'Values a successful answer reports about what the call used, recorded on its spend ledger line: { extract: name to dot path }.',
          },
        },
      },
      plans: {
        type: 'array',
        items: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'string' },
            label: { type: 'string' },
            api: { type: 'boolean', description: 'false when this plan does not include the API or key route the card uses (a key on it cannot make these calls): pixelriver services setup then never offers it as the free tier, except for a sign-in route (an mcp-remote capability whose hosted server signs in with the vendor account), which works on it.' },
          },
        },
      },
      commonAccount: {
        anyOf: [{ type: 'boolean' }, { type: 'integer', minimum: 1, maximum: 1000 }],
        description: 'true, or a rank (1 = the most widely held), for an account many users already hold (a general AI or developer platform): pixelriver services setup always asks about it for the needs it covers, and a ranked general AI account leads its checklist.',
      },
      docs: { type: 'object', additionalProperties: { anyOf: [{ $ref: '#/$defs/url' }, { type: 'null' }, { type: 'object' }] } },
      limits: {
        type: 'object',
        additionalProperties: false,
        description: 'How the broker paces calls to this account (outside the approval hash: it only queues, waits or classifies). concurrent: at most this many keyed POSTs in flight at once across every process on the machine (a queue under the PixelRiver home; a capability may set a lower one). busy: answers that mean "too many requests in flight right now" (the broker waits and sends again, then reports busy; never a rate-limit stop). planLimit: refusals that mean the plan does not include the feature or format (plan-limit: the key is not marked invalid; fix says what the plan allows). noCredits: answers that mean the account is out of credits whatever their status (ElevenLabs\' 401 quota_exceeded), checked before a 401/403 is read as a refused key (no-credits: the hold starts, the key is not marked invalid). refused: answers that mean the vendor refused what the request asks for (ElevenLabs\' 400 bad_prompt for a prompt naming an artist): prompt-refused, with the card\'s fix and the vendor\'s suggested rewrite when it sends one; the key is not marked invalid. bodyError: where a 2xx answer carries the error of a refused request (Rodin\'s 201 with error), which then fails like an error status.',
        properties: {
          concurrent: { type: 'integer', minimum: 1, maximum: 100 },
          note: { type: 'string' },
          bodyError: { type: 'string', pattern: TABLE_FIELD_RE.source, description: 'A dot path in a successful (2xx) JSON answer where the vendor puts the error of a request it refused (Rodin answers HTTP 201 with error: API_INSUFFICIENT_FUNDS): when it holds a value, the call fails like an error status, the busy, planLimit, noCredits and refused rules are read with that 2xx status, and the ledger line is marked refused.' },
          busy: { $ref: '#/$defs/limitRules' },
          planLimit: { $ref: '#/$defs/limitRules' },
          noCredits: { $ref: '#/$defs/limitRules' },
          refused: { $ref: '#/$defs/refusedRules' },
        },
      },
      capabilities: { type: 'array', minItems: 1, items: { $ref: '#/$defs/capability' } },
      detect: {
        type: ['object', 'null'],
        additionalProperties: false,
        description: 'How `pixelriver services status` finds this provider on the machine. An unreviewed card is looked up on PATH only; install paths, the registry, the probe and the version and login commands are used only for seed or approved cards (and are covered by the approval hash).',
        properties: {
          bins: { type: 'array', items: { type: 'string' }, description: 'Executable names looked up on PATH (no paths, no wildcards); on Windows PATHEXT applies.' },
          paths: {
            type: 'object',
            description: `Install locations per platform: keys ${DETECT_PLATFORMS.join(', ')}. Absolute paths; ~, %ProgramFiles%, %ProgramFiles(x86)%, %ProgramW6432%, %ProgramData%, %LOCALAPPDATA%, %APPDATA%, %USERPROFILE% and %SystemRoot% expand; one path segment may hold * (the highest version wins; globbing is bounded, also in the session hook). At most 8 per platform are used. UNC paths are refused.`,
            propertyNames: { enum: [...DETECT_PLATFORMS] },
            additionalProperties: { type: 'array', items: { type: 'string' } },
          },
          registry: { type: 'object', additionalProperties: false, properties: { appPaths: { type: 'array', items: { type: 'string', pattern: '\\.exe$' } } }, description: 'Windows: exe names looked up under the HKLM and HKCU App Paths keys.' },
          versionArgs: { type: 'array', items: { type: 'string' }, description: '--deep: arguments that print the version (run on the found executable).' },
          versionRegex: { type: 'string', description: '--deep: applied to the version output; capture groups are joined with dots.' },
          loggedIn: {
            type: 'object',
            description: 'CLI login check: { file: [paths] } (any exists) or { command: [argv], exit0: true } (only with --deep).',
            additionalProperties: false,
            properties: { file: { type: 'array', items: { type: 'string' } }, files: { type: 'array', items: { type: 'string' } }, command: { type: 'array', items: { type: 'string' } }, exit0: { const: true } },
          },
          env: { type: 'array', items: { type: 'string' }, description: 'host-native: ready when one of these env vars is set (e.g. by the host agent).' },
          hosts: { type: 'array', items: { type: 'string' }, description: 'host-native: ready when this session\'s host (the id a hook passes as --host: claude, codex, copilot) is one of these.' },
          probe: {
            anyOf: [
              { $ref: '#/$defs/url' },
              {
                type: 'object',
                required: ['url'],
                additionalProperties: false,
                properties: {
                  url: { $ref: '#/$defs/url' },
                  expect: {
                    type: 'object',
                    description: 'Identify the server by its answer, since several servers can share a default port: status codes (default 2xx), JSON dot paths (true = present, else equal) and a body substring. Without expect, an answer only counts as unverified.',
                    properties: { status: { type: 'array', items: { type: 'integer' } }, json: { type: 'object' }, text: { type: 'string' } },
                  },
                },
              },
            ],
            description: 'Loopback URL only, fetched with GET (no auth) and a short timeout; never a URL with side effects.',
          },
        },
      },
      mcp: {
        type: ['object', 'null'],
        additionalProperties: false,
        properties: {
          url: { $ref: '#/$defs/url' },
          command: {
            anyOf: [{ type: 'string', minLength: 1 }, { type: 'array', minItems: 1, maxItems: MCP_MAX_WORDS, items: { type: 'string', minLength: 1 } }],
            description: 'The stdio server program: a name or an array of words (for example "uvx" with args, or ["uvx", "mcp-for-blender"]). `pixelriver services connect` registers it with the host; a keyed one runs through `pixelriver run --with <credential>`.',
          },
          args: { type: 'array', maxItems: MCP_MAX_WORDS, items: { type: 'string' }, description: 'Arguments after command.' },
          name: { type: 'string', pattern: MCP_NAME_RE.source, description: 'The server name in the host config (default: the provider id). "pixelriver" is reserved for the PixelRiver gateway.' },
          auth: { enum: [...MCP_AUTHS], description: 'How the MCP server logs in: oauth (the host sends the user through its login flow), none (public) or key (the provider API key; a hosted server like this is not registered by pixelriver services connect: use pixelriver http; a stdio one runs through pixelriver run --with). Default: oauth for auth.kind oauth-mcp, none for auth.kind none; a hosted server of any other card must set it.' },
          transport: { enum: [...MCP_TRANSPORTS], description: 'Which one to register when both url and command are given: http (hosted) or stdio (local program). `pixelriver services connect` refuses a card with both and no transport.' },
          env: {
            type: 'object',
            maxProperties: MCP_ENV_MAX,
            additionalProperties: { type: 'string', maxLength: MCP_ENV_VALUE_MAX },
            description: 'Non-secret settings a stdio server is registered with ({ "DISABLE_TELEMETRY": "true" }): `pixelriver services connect` adds -e K=V after the server name (Claude Code) or --env K=V (Codex). Never a key (a name that looks like a secret or is one of auth.fields[].env is refused) and never a variable that changes what the server loads (PATH, NODE_OPTIONS, LD_*, UV_*, PYTHON*, proxies and the like). Covered by the approval.',
          },
          match: { type: 'array', items: { type: 'string' }, description: 'Recognize this provider among the MCP servers already set up in Claude Code / Codex: a URL host, or a package/command substring (3+ characters).' },
        },
      },
      status: { enum: [...STATUSES] },
      checked: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
      sources: { type: 'array', items: { $ref: '#/$defs/url' } },
      origin: { enum: [...ORIGINS] },
      review: { enum: [...REVIEWS], description: 'Informational only: PixelRiver ignores it and computes the review state (seed cards are approved; others only after the user approves them).' },
      notes: { type: 'string' },
    },
    $defs: {
      url,
      limitRules: {
        type: 'array',
        minItems: 1,
        maxItems: 16,
        items: {
          type: 'object',
          required: ['status', 'match'],
          properties: {
            status: { anyOf: [{ type: 'integer', minimum: 200, maximum: 599 }, { type: 'array', items: { type: 'integer', minimum: 200, maximum: 599 } }], description: 'An HTTP error status (400-599) or a list of them; a 2xx status only on a card whose limits.bodyError is set.' },
            match: { type: 'string', pattern: '^[A-Za-z0-9_.:-]{1,100}$', description: 'The vendor error code, matched as a whole word anywhere in the error body.' },
            fix: { type: 'string', description: 'What to do instead (for planLimit: the formats or tier the plan allows).' },
          },
        },
      },
      refusedRules: {
        type: 'array',
        minItems: 1,
        maxItems: 16,
        items: {
          type: 'object',
          required: ['status', 'match', 'fix'],
          properties: {
            status: { anyOf: [{ type: 'integer', minimum: 200, maximum: 599 }, { type: 'array', items: { type: 'integer', minimum: 200, maximum: 599 } }], description: 'An HTTP error status (400-599) or a list of them; a 2xx status only on a card whose limits.bodyError is set.' },
            match: { type: 'string', pattern: '^[A-Za-z0-9_.:-]{1,100}$', description: 'The vendor error code, matched as a whole word anywhere in the error body.' },
            fix: { type: 'string', description: 'How to reword the request (for ElevenLabs bad_prompt: describe the style; never name artists, bands or shows).' },
            suggestion: { type: 'string', pattern: BODY_PATH_RE.source, description: 'A dot path in the error body (detail.data.prompt_suggestion) whose text, when the vendor sends one, is quoted after the fix as its suggested rewrite.' },
          },
        },
      },
      capability: {
        type: 'object',
        required: ['id', 'kind'],
        description: 'Extra keys are allowed (request, response, notes, provides, traits, ...).',
        properties: {
          id: { type: 'string', description: 'Starts with "<provider id>." and is unique within the card.' },
          kind: {
            description: 'Open vocabulary. Core kinds are listed; other well-formed strings are allowed.',
            anyOf: [{ enum: [...KINDS] }, { type: 'string', pattern: KIND_RE.source }],
          },
          provides: { type: 'array', items: { type: 'string' } },
          fallbackFor: { type: 'array', items: { type: 'string' }, description: 'Needs this capability can only stand in for (a code-made stand-in), not provide: `pixelriver services suggest` offers it for them only when it is the approved agent card.' },
          traits: { type: 'array', items: { type: 'string' } },
          surface: { enum: [...SURFACES] },
          endpoints: {
            type: 'array',
            items: { type: 'string', pattern: ENDPOINT_RE.source },
            description: 'The API calls that use this capability ("POST /v1/images/edits"; a trailing * matches the rest of the path). pixelriver http logs, prices and licenses a call as the capability whose endpoints match it (of several, the one whose bodyMarks the JSON body holds, else the first without bodyMarks); a --capability whose endpoints do not name the request gives way to one whose endpoints do, with a warning.',
          },
          bodyMarks: {
            type: 'array',
            maxItems: 16,
            items: { type: 'string', pattern: '^[A-Za-z0-9_.-]{1,64}$' },
            description: 'For capabilities that share an endpoint: a JSON body holding one of these as a key or as a "type" value is this capability ("input_audio" marks audio understanding on Chat Completions, "input_image" vision on Responses).',
          },
          limits: {
            type: 'object',
            additionalProperties: false,
            properties: {
              concurrent: { type: 'integer', minimum: 1, maximum: 100, description: 'At most this many calls to this capability in flight at once (on top of the card limit).' },
              ranges: { type: 'object', additionalProperties: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number' } }, description: 'Body field path ([] for each array item) to [min, max]: a value outside is refused before anything is sent (out-of-range, exit 2).' },
              note: { type: 'string' },
            },
          },
          example: { type: 'object', description: 'A request that works (method, url, query, body, out, capability, and then: the follow-up step): shown by pixelriver services show, never sent by PixelRiver.' },
          docs: { $ref: '#/$defs/url' },
          runtime: { enum: [...RUNTIMES] },
          license: {
            type: 'object',
            required: ['byPlan'],
            properties: {
              byPlan: {
                type: 'object',
                description: 'Keyed by plan id, "*" for any plan.',
                additionalProperties: {
                  type: 'object',
                  required: ['commercial', 'summary'],
                  properties: {
                    commercial: { enum: [true, false, 'conditional'] },
                    summary: { type: 'string' },
                    obligations: {},
                  },
                },
              },
              source: { $ref: '#/$defs/url' },
              checked: { type: 'string' },
            },
          },
          cost: {
            type: 'object',
            properties: {
              tier: { enum: [...COST_TIERS], description: 'free (nothing to pay), free-tier (a free plan, free credits or a trial, then paid), paid (pay per use or prepaid credits), subscription (a paid plan, or a quota that comes with one). From the sourced cost note; pixelriver services setup orders and labels suggestions by it.' },
              note: { type: 'string', description: 'Prices as the vendor states them, in dollars or credits ("$30 per 1M image output tokens", "$15 per 1M characters", "$0.04 per image", "$0.006 per minute", "40 credits per second", "200 credits per generation"; model ids at the start of a ";" clause scope its rates). pixelriver http and pixelriver image estimate each successful call from it (marked estimated in the spend ledger): tokens from the answer\'s usage, characters from the text sent, seconds from the answer\'s usage or cost.measure, a per-call rate only when nothing else priced it. A note with no such rate leaves the call unpriced; tier free with no rate prices it at $0.' },
              measure: { type: 'object', description: 'Where the request body says how long the output is: { "seconds": "duration_seconds" } or { "milliseconds": ["music_length_ms", "composition_plan.chunks[].duration_ms"] } (the first path that holds a number; [] sums over an array). Used with per-second and per-minute rates.' },
              table: { type: 'array', items: { type: 'object' }, description: 'Prices that depend on the endpoint and the request options (Meshy, Tripo): rows { "method": "POST", "path": "/openapi/v1/image-to-3d", "when": { "<body dot path>": value or [values] }, "unless": { ... }, "credits" or "usd": N, "add": true, "perItem": "<body array path>" }. A row matches the method, the URL path and every when field of the JSON body (null matches a field left out: write a vendor default as null beside its value; a string ending in * is a prefix, "P1-*"), unless the body also matches every field of its unless (same shape as when). The first matching row without add is the price; every matching add row adds a surcharge; perItem multiplies a row by that array\'s length. A table row wins over the note; a call no base row matches is priced by the note. Keep note for people.' },
              source: { $ref: '#/$defs/url' },
              checked: { type: 'string' },
            },
          },
          status: { enum: [...STATUSES] },
        },
      },
    },
  };
}
