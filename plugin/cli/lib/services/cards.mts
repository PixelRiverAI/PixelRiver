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
import { placeholdersOf } from './templates.mts';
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
/** The longest `cost.ceiling` or `cost.creditMoney` (words said before a run). */
const COST_WORDS_MAX = 400;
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

/** The only keys of `auth`, of an `auth.fields[]` entry, of an `auth.check` / `auth.balance` request, of `mcp` and of `detect`. */
const AUTH_KEYS = Object.freeze(['kind', 'fields', 'headers', 'apiHosts', 'downloadHosts', 'denyParams', 'pathAllow', 'thirdPartyCode', 'check', 'balance', 'usage']);
const FIELD_KEYS = Object.freeze(['name', 'env', 'label', 'keyUrl']);
const CARD_REQUEST_KEYS = Object.freeze(['method', 'url', 'safe', 'valid', 'invalid', 'noKeyStatus', 'extract']);
const MCP_KEYS = Object.freeze(['url', 'command', 'args', 'name', 'transport', 'auth', 'env', 'match', 'appPort']);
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
/** A header name (also checked by card-requests.mts at runtime). */
export const HEADER_NAME_RE = /^[A-Za-z0-9_.-]+$/;
/** A `{field}` credential placeholder (global: use with matchAll, or take its `source`). */
export const PLACEHOLDER_RE = /\{([A-Za-z_][A-Za-z0-9_-]*)\}/g;
const SAFE_METHODS = ['GET', 'HEAD'];

/**
 * The method an `auth.check` / `auth.balance` request sends: GET when it names none, GET or HEAD, or any capitals method
 * when the request says `"safe": true`; null when the method is not allowed. The validator and the runtime share it.
 */
export function cardRequestMethod(request: Record<string, any>): string | null {
  const method = missing(request?.method) ? 'GET' : request.method;
  return typeof method === 'string' && (SAFE_METHODS.includes(method) || (request.safe === true && /^[A-Z]+$/.test(method))) ? method : null;
}

/** A card request's `valid` / `invalid` list: a non-empty array of HTTP status codes (integers 100-599). */
export const isStatusList = (list: unknown) => Array.isArray(list) && list.length > 0 && list.every((n) => Number.isInteger(n) && n >= 100 && n <= 599);
/** 4xx statuses that say nothing about a missing key (gone, timed out, rate-limited): never a request's noKeyStatus. */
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

/** A request's `extract` map (name to dot path), as `auth.check`, `auth.balance` and `auth.usage` hold it. */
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
 * `match` is checked by detection. `appPort`: the loopback TCP port the desktop app listens on while it is open and
 * its MCP add-on runs (a server that only relays to the app works only then). A card with both `url` and `command` and no
 * `transport` stays valid (older cards have that shape); `pixelriver services connect` refuses to guess between the two.
 * The server name (`mcp.name`, else the provider id) can never be a reserved one (the gateway's `pixelriver`).
 */
function validateMcp(errors: string[], mcp: Record<string, unknown>, card: Record<string, unknown>) {
  const id = card.id;
  checkKeys(errors, 'mcp', mcp, MCP_KEYS);
  checkUrl(errors, 'mcp.url', mcp.url);
  if (!missing(mcp.match) && !isStrList(mcp.match)) errors.push('type: mcp.match must be an array of non-empty strings');
  if (!missing(mcp.appPort) && !(Number.isInteger(mcp.appPort) && Number(mcp.appPort) >= 1024 && Number(mcp.appPort) <= 65535)) errors.push('type: mcp.appPort must be a whole number from 1024 to 65535');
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

  // check / balance requests
  for (const which of ['check', 'balance']) {
    const rec = auth[which];
    if (missing(rec)) continue;
    const at = `auth.${which}`;
    if (!isRecord(rec)) {
      errors.push(`type: ${at} must be an object or null`);
      continue;
    }
    checkKeys(errors, at, rec, CARD_REQUEST_KEYS);
    if (!missing(rec.safe) && typeof rec.safe !== 'boolean') errors.push(`type: ${at}.safe must be true or false`);
    checkExtract(errors, `${at}.extract`, rec.extract);
    checkUrl(errors, `${at}.url`, rec.url);
    const method = cardRequestMethod(rec) ?? rec.method;
    if (cardRequestMethod(rec) === null) errors.push(`method: ${at}.method must be GET or HEAD (anything else needs "safe": true)`);
    // the same rules the runtime applies (card-requests.mts), so a card that validates is never refused there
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
 * `ranges`, `size`, `note`). Outside the approval hash: they only queue, wait, classify an answer, size a request to
 * fit, or refuse before sending.
 */
function validateLimits(errors: string[], at: string, limits: unknown, { card }: { card: boolean }) {
  if (!isRecord(limits)) return void errors.push(`type: ${at} must be an object`);
  const allowed = card ? ['concurrent', 'note', 'bodyError', ...LIMIT_RULE_KEYS] : ['concurrent', 'ranges', 'size', 'note'];
  if (!card && !missing(limits.size)) {
    const s = limits.size;
    const whole = (v: unknown) => missing(v) || (isInt(v) && v >= 1);
    const px = isRecord(s) ? s.pixels : undefined;
    if (!isRecord(s) || Object.keys(s).some((k) => !['edge', 'ratio', 'multiple', 'pixels'].includes(k)) || !whole(s.edge) || !whole(s.multiple)
      || !(missing(s.ratio) || (typeof s.ratio === 'number' && s.ratio >= 1))
      || !(missing(px) || (Array.isArray(px) && px.length === 2 && px.every((n) => isInt(n) && n >= 1) && px[0] <= px[1]))) {
      errors.push(`type: ${at}.size must be { edge, ratio, multiple, pixels }: whole pixels, a ratio of at least 1, pixels as [min, max]`);
    }
  }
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

// ---------------------------------------------------------------------------------------------
// operations: a capability's runnable requests (services/operations.mts runs one)

/** An operation's name (`image-to-model`), and the name of one of its inputs, options, outputs or stages (a template word). */
const OPERATION_NAME_RE = /^[a-z][a-z0-9-]{0,40}$/;
const OP_WORD_RE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
/** A place in a JSON answer: dot segments (an object's key, or an array index); in a download's `from`, `[]` takes each item. */
const OP_PATH_RE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){0,9}$/;
const OP_EACH_PATH_RE = /^[A-Za-z0-9_-]+(?:\[\])?(?:\.[A-Za-z0-9_-]+(?:\[\])?){0,9}$/;
/** A job state as an answer holds it: any text but `|` (the broker's list separator), up to 64 characters. */
const OP_STATE_RE = /^[^|\u0000-\u001f]{1,64}$/;
const MAX_OPERATIONS = 16;
const MAX_OP_PORTS = 16;
const MAX_OP_OPTIONS = 48;
const MAX_OP_STAGES = 4;
/** The keys of an operation, and of its parts. */
export const OPERATION_KEYS = Object.freeze(['title', 'summary', 'status', 'paid', 'seconds', 'keptDays', 'count', 'inputs', 'options', 'outputs', 'uploads', 'stages', 'download', 'notRun', 'answer', 'idempotency']);
const OP_INPUT_KEYS = Object.freeze(['name', 'kind', 'list', 'optional', 'needs', 'send', 'formats', 'max']);
const OP_OPTION_KEYS = Object.freeze(['name', 'type', 'values', 'integer', 'min', 'max', 'side', 'rail', 'label', 'default', 'optional', 'map', 'own', 'rangeBy', 'unit', 'hint']);
const OP_OWN_KEYS = Object.freeze(['integer', 'prefix', 'min', 'max']);
/** The largest whole number a map sends or an own id takes. */
const OP_ID_MAX = 999_999_999;
/** The longest text a text option takes when its card names no `max`. */
const OP_TEXT_MAX = 20_000;
/** A word of an option's `map` (a clip's role: `idle`, `walk`), and the text after an own id's prefix. */
const OP_MAP_WORD_RE = /^[a-z][a-z0-9_-]{0,39}$/;
const OP_OWN_PREFIX_RE = /^[A-Za-z0-9_.:-]{1,32}$/;
const OP_OWN_REST_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const OP_OUTPUT_KEYS = Object.freeze(['name', 'kind', 'list', 'optional', 'promises']);
const OP_REQUEST_KEYS = Object.freeze(['method', 'url', 'body', 'form', 'headers']);
const OP_UPLOAD_KEYS = Object.freeze(['url', 'field', 'form', 'token', 'headers']);
const OP_STAGE_KEYS = Object.freeze(['name', 'create', 'job', 'poll', 'stop']);
const OP_STOP_KEYS = Object.freeze(['path', 'values', 'needs', 'words']);
const OP_POLL_KEYS = Object.freeze(['url', 'every', 'retryAfter', 'state', 'done', 'failed', 'expired', 'gone', 'error', 'headers']);
const OP_DOWNLOAD_KEYS = Object.freeze(['output', 'from', 'as', 'ext']);
const OP_NOT_RUN_KEYS = Object.freeze(['body', 'also', 'except', 'busy']);
const OP_RULE_KEYS = Object.freeze(['status', 'match', 'path']);
const OP_BUSY_KEYS = Object.freeze(['answers', 'tries', 'wait']);
const OP_ANSWER_KEYS = Object.freeze(['cost', 'model', 'keptUntil']);
export const OP_INPUT_KINDS = Object.freeze(['image', 'mesh', 'data', 'file', 'job'] as const);
export const OP_OUTPUT_KINDS = Object.freeze(['image', 'mesh', 'audio', 'data', 'file'] as const);
/** The file extensions of each kind of file an operation sends or writes (an input's file, a download's `ext`). */
export const OP_KIND_EXTS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif'],
  mesh: ['glb', 'gltf', 'fbx', 'obj'],
  audio: ['wav', 'mp3', 'ogg', 'flac', 'm4a', 'aac'],
  data: ['json'],
  file: ['zip', 'json', 'txt', 'csv', 'bin'],
});
/** How a file input goes to the provider: inside the JSON body as a data URI or as bare base64, as an upload's token, or as a multipart field. */
export const OP_SENDS = Object.freeze(['data-uri', 'base64', 'upload', 'form'] as const);
export const OP_OPTION_TYPES = Object.freeze(['text', 'number', 'boolean', 'choice', 'size', 'list'] as const);
const OP_RAILS = Object.freeze(['basic', 'advanced'] as const);
/** How a result comes back: a link on a download host, or inline base64 without or with a `data:` prefix. */
export const OP_DOWNLOAD_AS = Object.freeze(['url', 'base64', 'data-uri'] as const);
const OP_METHODS = Object.freeze(['POST', 'PUT', 'PATCH']);
/** Template words PixelRiver fills itself: an input or option may not take them. */
const OP_RESERVED = Object.freeze(['idempotency', 'tag', 'job', 'item', 'index']);
/** Header names fetch itself must own (framing and routing): the broker refuses them from every caller. */
export const RESERVED_HEADERS: ReadonlySet<string> = new Set(['host', 'content-length', 'transfer-encoding', 'connection']);
/**
 * Header names that change the form of a keyed answer (a coding fetch does not decode, another charset, a part of the
 * body): the broker refuses them on keyed requests, so an echoed key never reaches a file in a form its scan misses.
 */
export const ANSWER_FORM_HEADERS: ReadonlySet<string> = new Set(['accept-encoding', 'te', 'accept-charset', 'range', 'if-range']);
/** What an operation's approval leaves out: words a person reads, timings and the candidate mark (securityHash). */
const OP_UNHASHED = Object.freeze(['title', 'summary', 'seconds', 'status', 'keptDays']);
const OP_OPTION_UNHASHED = Object.freeze(['rail', 'label', 'unit', 'hint']);

type OpFacts = Record<string, boolean | number | string>;
/**
 * An answer rule: one HTTP status or several, and optionally the vendor's error code (`match`) as a whole word in the
 * answer's error field (`path`, else the operation's `notRun.body`), never anywhere else in the answer.
 */
export type OpRule = { status: number | number[]; match?: string; path?: string };
export type OpInput = {
  name: string; kind: (typeof OP_INPUT_KINDS)[number]; list?: boolean; optional?: boolean; needs?: OpFacts; send?: (typeof OP_SENDS)[number];
  /** The extensions the provider takes, of the kind's own; the most files a list input takes. */
  formats?: string[]; max?: number;
};
export type OpOption = {
  name: string; type: (typeof OP_OPTION_TYPES)[number]; values?: string[]; integer?: boolean; min?: number; max?: number; side?: { min: number; max: number };
  rail: (typeof OP_RAILS)[number]; label: string; default?: unknown; optional?: boolean;
  /** For the pages that show it: its unit (px, s, %), and what it does on hover (at most 60 characters). */
  unit?: string; hint?: string;
  /** A choice's or list's words, each to what is sent for it (a clip's role to the provider's clip id). */
  map?: Record<string, string | number>;
  /** The provider's own ids a mapped option also takes, sent as given: whole numbers, or text after a prefix. */
  own?: OpOwn;
  /** A number's range for each word of another choice option (a face budget by model); a word it does not name keeps `min`/`max`. */
  rangeBy?: OpRangeBy;
};
export type OpRangeBy = { option: string; ranges: Record<string, { min?: number; max?: number }> };
export type OpOwn = { integer?: true; prefix?: string; min?: number; max?: number };
export type OpOutput = { name: string; kind: (typeof OP_OUTPUT_KINDS)[number]; list?: boolean; optional?: boolean; promises?: OpFacts };
export type OpRequest = { method: string; url: string; body?: unknown; form?: Record<string, unknown>; headers?: Record<string, string> };
export type OpUpload = { url: string; field: string; form?: Record<string, string>; token: string; headers?: Record<string, string> };
export type OpPoll = { url: string; every: number; retryAfter?: boolean; state: string; done: string[]; failed: string[]; expired?: string[]; gone?: string; error?: string; headers?: Record<string, string> };
/**
 * Where a stage's last answer says the attempt ends there: on a word at `path` (`riggable: false`), or unless every
 * path of `needs` holds exactly its value (`riggable: true`, `rig_type: "biped"`; a missing one stops). The next stage
 * is not created.
 */
export type OpStop = { path?: string; values?: string[]; needs?: Record<string, boolean | number | string>; words: string };
export type OpStage = { name: string; create: OpRequest; job?: string; poll?: OpPoll; stop?: OpStop };
export type OpDownload = { output: string; from: string; as: (typeof OP_DOWNLOAD_AS)[number]; ext: string };
/**
 * A capability's runnable operation (`capabilities[].operations.<name>`) as validateCard proves it. Its contract:
 * `inputs`, `options`, `outputs`, `paid`, `seconds`, `count`, `status` (`candidate` until one live run proved it) and
 * `keptDays` (how long the provider keeps a job's result and lets it be chained). Its requests: `uploads` (one per
 * input sent as an upload), `stages` (each a create and, for a job, its poll; a `stop` ends the attempt on a word of
 * its answer) and `download` (what the last answer holds). `notRun` says which answers to a create mean nothing ran:
 * every 4xx, and a 2xx whose `body` field holds an error, unless `except` names it; also what `also` names; `busy`
 * answers are waited out and sent again. `answer` says where an answer holds the cost, the model and the end of
 * keeping; `idempotency` the header a vendor dedupes a resent create by.
 */
export type CardOperation = {
  title: string; summary?: string; status?: 'candidate'; paid: boolean; seconds: { usual: number; longest: number }; keptDays?: number; count?: string;
  inputs?: OpInput[]; options?: OpOption[]; outputs: OpOutput[]; uploads?: Record<string, OpUpload>; stages: OpStage[]; download: OpDownload[];
  notRun?: { body?: string; also?: OpRule[]; except?: OpRule[]; busy?: { answers: OpRule[]; tries: number; wait: number } };
  answer?: { cost?: { path: string; unit: 'credits' | 'usd' }; model?: string; keptUntil?: string };
  idempotency?: string;
};

const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** A name an object's prototype already has (`constructor`, `toString`): never a key of an operation's maps. */
const prototypeName = (v: string) => Object.hasOwn(Object.prototype, v);

/**
 * Why a value does not fit an operation option, or null when it does: the option's type, its `values`, its range
 * (`min`/`max` for a number, item counts for a list), whole numbers when `integer`, a size `WxH` with each side in
 * `side`, a text's longest length (`max`). A number with `rangeBy` takes the range of the word `chosen` gives the
 * option it names (the run's value or that option's default), else its own. The card's defaults are checked with it,
 * and so is every value a run gives (operations.mts).
 * @param chosen the values of the operation's other options, by name
 */
export function optionValueProblem(option: OptionShape, value: unknown, chosen: Record<string, unknown> = {}): string | null {
  const name = clip(option.name, 40);
  const values = Array.isArray(option.values) ? option.values : null;
  const by = rangeFor(option, chosen);
  const min = by ? by.min : option.min;
  const max = by ? by.max : option.max;
  const inRange = (n: number) => (!isFiniteNum(min) || n >= min) && (!isFiniteNum(max) || n <= max);
  const range = `${isFiniteNum(min) ? min : ''}..${isFiniteNum(max) ? max : ''}${by ? ` for ${by.word}` : ''}`;
  // a mapped choice or list: each word one the map has, or one of the provider's own ids (checked before anything is sent)
  if (isRecord(option.map) && (option.type === 'choice' || option.type === 'list')) {
    const map = option.map;
    const takes = () => `${name} takes ${Object.keys(map).map((k) => clip(k, 30)).join(', ')}${ownWords(option.own)}`;
    if (option.type === 'choice') return mappedItem(map, option.own, value) === null ? `${takes()}; "${clip(String(value), 40)}" is none of them` : null;
    if (!Array.isArray(value)) return `${takes()}, as a list`;
    const sent = value.map((v) => mappedItem(map, option.own, v));
    const bad = value.find((_, i) => sent[i] === null);
    if (bad !== undefined || sent.includes(null)) return `${takes()}; "${clip(String(bad), 40)}" is none of them`;
    if (new Set(sent).size !== sent.length) return `${name} names the same item twice`;
    return inRange(value.length) ? null : `${name} has ${value.length} items, outside ${range}`;
  }
  switch (option.type) {
    case 'text': {
      // no NUL: PixelRiver's own marks in a rendered request start with one; the length in characters, as providers count
      const longest = isFiniteNum(option.max) ? option.max : OP_TEXT_MAX;
      if (typeof value !== 'string' || value.includes('\u0000')) return `${name} takes text (no NUL)`;
      const length = [...value].length;
      return length <= longest ? null : `${name} has ${length} characters, more than the ${longest} it takes`;
    }
    case 'boolean':
      return typeof value === 'boolean' ? null : `${name} takes true or false`;
    case 'number':
      if (!isFiniteNum(value)) return `${name} takes a number`;
      if (option.integer === true && !Number.isInteger(value)) return `${name} takes a whole number`;
      return inRange(value) ? null : `${name} is ${value}, outside ${range}`;
    case 'choice':
      return typeof value === 'string' && values?.includes(value) ? null : `${name} takes one of ${values ? values.map((v) => clip(v, 30)).join(', ') : '(none)'}`;
    case 'size': {
      const m = typeof value === 'string' ? /^([1-9][0-9]{0,4})x([1-9][0-9]{0,4})$/.exec(value) : null;
      if (!m) return `${name} takes a size WxH (such as 512x512)`;
      const side = isRecord(option.side) ? option.side : {};
      const ok = (n: number) => (!isFiniteNum(side.min) || n >= side.min) && (!isFiniteNum(side.max) || n <= side.max);
      return ok(Number(m[1])) && ok(Number(m[2])) ? null : `${name} is ${value}, each side must be ${isFiniteNum(side.min) ? side.min : ''}..${isFiniteNum(side.max) ? side.max : ''}`;
    }
    case 'list':
      if (!Array.isArray(value) || !value.every((v) => (typeof v === 'string' && v.length <= 200 && !v.includes('\u0000')) || isFiniteNum(v))) return `${name} takes a list of words or numbers`;
      if (values && !value.every((v) => values.includes(v))) return `${name} takes items from ${values.map((v) => clip(v, 30)).join(', ')}`;
      return inRange(value.length) ? null : `${name} has ${value.length} items, outside ${range}`;
    default:
      return `${name} has an unknown type`;
  }
}

/** An option as optionValueProblem and optionSentValue read it (a card's, unchecked, or a pinned one). */
type OptionShape = { name: string; type: string; values?: unknown; integer?: unknown; min?: unknown; max?: unknown; side?: unknown; map?: unknown; own?: unknown; rangeBy?: unknown };

/** A number option's range for the word another option holds (`rangeBy`), or null when it names none for that word. */
function rangeFor(option: OptionShape, chosen: Record<string, unknown>): { min: unknown; max: unknown; word: string } | null {
  const by = option.rangeBy;
  if (option.type !== 'number' || !isRecord(by) || typeof by.option !== 'string' || !isRecord(by.ranges)) return null;
  const word = chosen[by.option];
  if (typeof word !== 'string' || !Object.hasOwn(by.ranges, word) || !isRecord(by.ranges[word])) return null;
  // a bound the word's range leaves out is the option's own
  const range = by.ranges[word];
  return { min: range.min ?? option.min, max: range.max ?? option.max, word: `${clip(by.option, 40)} ${clip(word, 40)}` };
}

/** How the provider's own ids are named in a refusal: whole numbers, or text after the prefix. */
function ownWords(own: unknown) {
  if (!isRecord(own)) return '';
  return own.integer === true ? ", or the provider's own ids (whole numbers)" : typeof own.prefix === 'string' ? `, or the provider's own ids (${clip(own.prefix, 32)}<name>)` : '';
}

/**
 * An item of a mapped option as it is sent: its word's value in the map, else one of the provider's own ids as
 * `own` allows (a whole number goes as a number, also when given as digits), else null.
 */
function mappedItem(map: Record<string, unknown>, own: unknown, item: unknown): string | number | null {
  if (typeof item === 'string' && OP_MAP_WORD_RE.test(item) && Object.hasOwn(map, item)) {
    const v = map[item];
    return typeof v === 'string' || isFiniteNum(v) ? v : null;
  }
  if (!isRecord(own)) return null;
  if (own.integer === true) {
    const n = typeof item === 'number' ? item : typeof item === 'string' && /^[0-9]{1,9}$/.test(item) ? Number(item) : NaN;
    return Number.isSafeInteger(n) && n >= 0 && n <= OP_ID_MAX && (!isFiniteNum(own.min) || n >= own.min) && (!isFiniteNum(own.max) || n <= own.max) ? n : null;
  }
  if (typeof own.prefix === 'string' && typeof item === 'string' && item.startsWith(own.prefix) && OP_OWN_REST_RE.test(item.slice(own.prefix.length))) return item;
  return null;
}

/**
 * The value an option sends for a value that fits it (optionValueProblem said null): a mapped choice's or list's
 * words as the map's values (a clip's role as the provider's clip id), the provider's own ids as given; any other
 * option's value as it is.
 */
export function optionSentValue(option: OptionShape, value: unknown): unknown {
  if (!isRecord(option.map) || !(option.type === 'choice' || option.type === 'list')) return value;
  const map = option.map;
  return Array.isArray(value) ? value.map((v) => mappedItem(map, option.own, v)) : mappedItem(map, option.own, value);
}

function checkOpFacts(errors: string[], at: string, facts: unknown) {
  if (missing(facts)) return;
  const ok = isRecord(facts) && Object.keys(facts).length <= 16
    && Object.entries(facts).every(([k, v]) => /^[A-Za-z]{1,40}$/.test(k) && (typeof v === 'boolean' || isFiniteNum(v) || (typeof v === 'string' && v.length > 0 && v.length <= 40)));
  if (!ok) errors.push(`operation: ${at} must map up to 16 fact names to true, false, a number or a word`);
}

/**
 * Answer rules: a status (`low`-599, or a list) and, with `match`, the path of the error field the word is read in (the
 * rule's own `path`, else the operation's `notRun.body`): a word is never matched anywhere else in an answer.
 */
function checkOpRules(errors: string[], at: string, rules: unknown, low: number, body: unknown) {
  if (missing(rules)) return;
  const statusOk = (n: unknown) => Number.isInteger(n) && (n as number) >= low && (n as number) <= 599 && !((n as number) >= 300 && (n as number) < 400);
  const ok = Array.isArray(rules) && rules.length > 0 && rules.length <= MAX_LIMIT_RULES && rules.every((r) => isRecord(r)
    && Object.keys(r).every((k) => OP_RULE_KEYS.includes(k))
    && (Array.isArray(r.status) ? r.status.length > 0 && r.status.every(statusOk) : statusOk(r.status))
    && (missing(r.match) || (typeof r.match === 'string' && LIMIT_MATCH_RE.test(r.match)))
    && (missing(r.path) || (typeof r.path === 'string' && OP_PATH_RE.test(r.path))));
  if (!ok) return void errors.push(`operation: ${at} must be a list of up to ${MAX_LIMIT_RULES} { status (${low}-599, or a list), match? (the vendor's error code), path? (the error field it is read in) }`);
  for (const [i, r] of rules.entries()) {
    if (isRecord(r) && !missing(r.match) && missing(r.path) && missing(body)) errors.push(`operation: ${at}[${i}].match needs the error field it is read in: the rule's path, or notRun.body`);
  }
}

/**
 * Literal extra headers on a request: names as HTTP tokens and never one the broker refuses (its own, the card's key
 * headers, the content type, the ones that change an answer's form), values plain text (never a template: no key reaches them).
 */
function checkOpHeaders(errors: string[], at: string, headers: unknown, auth: Record<string, unknown>) {
  if (missing(headers)) return;
  const authNames = new Set(Object.keys(isRecord(auth.headers) ? auth.headers : {}).map((n) => n.toLowerCase()));
  const refused = (k: string) => { const n = k.toLowerCase(); return RESERVED_HEADERS.has(n) || ANSWER_FORM_HEADERS.has(n) || authNames.has(n) || n === 'content-type'; };
  const ok = isRecord(headers) && Object.keys(headers).length <= 8
    && Object.entries(headers).every(([k, v]) => HEADER_NAME_RE.test(k) && !refused(k) && typeof v === 'string' && v.length <= 200 && !/[\u0000-\u001f\u007f]/.test(v) && !v.includes('{{'));
  if (!ok) errors.push(`operation: ${at} must map up to 8 header names to plain values (no template, no control character; never Host, Content-Length, Content-Type, the card's key headers or a header that changes an answer's form)`);
}

/**
 * An operation's address: a path (`/v1/tasks/{{job}}`, resolved against the card's first API host) or a full URL on
 * one of `hosts`; a template may fill path and query parts only, never the scheme, host or port.
 */
function checkOpUrl(errors: string[], at: string, url: unknown, hosts: unknown, role: string) {
  if (typeof url !== 'string' || !url || url.length > 2000 || /[\s#\\\u0000-\u001f\u007f]/.test(url)) return void errors.push(`operation: ${at} must be a path or URL without spaces, control characters, backslashes or #`);
  if (url.startsWith('/')) {
    if (url.startsWith('//')) return void errors.push(`operation: ${at} must be a path on the card's ${role}, not //host`);
    if (!Array.isArray(hosts) || !hosts.length) errors.push(`hosts: ${at} is a path, but the card has no ${role} to send it to`);
    return;
  }
  const authority = /^https?:\/\/[^/?]*/.exec(url);
  if (!authority || authority[0].includes('{{')) return void errors.push(`operation: ${at} must start with / or name its host (https://host/...), with no template in the scheme, host or port`);
  const u = parseUrl(url.replace(/\{\{[^}]*\}\}/g, 'x'));
  if (!u || u.username || u.password || (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOOPBACK_HOSTS.has(u.hostname)))) {
    return void errors.push(`https: ${at} must use https (http only for a loopback host)`);
  }
  if (!hostAllowed(u, hosts)) errors.push(`hosts: ${at} must be on the card's ${role} (auth.apiHosts)`);
}

/** Template words used in `tpl` that `known` does not hold: each an error naming where. */
function checkOpWords(errors: string[], at: string, tpl: unknown, known: ReadonlySet<string>) {
  for (const word of placeholdersOf(tpl)) {
    if (!known.has(word)) errors.push(`operation: ${at} uses {{${clip(word, 40)}}}, which is not an input, an option or a word PixelRiver fills there (idempotency, tag, job, <stage>.job, <size>.width, <size>.height, <input>.type)`);
  }
}

/** A form's literal values: never one starting with @, which a multipart form reads as a file to upload. */
function checkOpForm(errors: string[], at: string, form: unknown) {
  if (missing(form)) return;
  const values = isRecord(form) ? Object.values(form).flatMap((v) => (Array.isArray(v) ? v : [v])) : [];
  if (!isRecord(form) || values.some((v) => typeof v === 'string' && v.startsWith('@'))) errors.push(`operation: ${at} must map field names to values, none starting with @ (a form reads that as a file to upload)`);
}

function validateOperation(errors: string[], at: string, op: unknown, auth: Record<string, unknown>) {
  if (!isRecord(op)) return void errors.push(`operation: ${at} must be an object`);
  checkKeys(errors, at, op, OPERATION_KEYS);
  if (!isStr(op.title) || op.title.length > 80) errors.push(`required: ${at}.title (a short label, up to 80 characters)`);
  if (!missing(op.summary) && typeof op.summary !== 'string') errors.push(`type: ${at}.summary must be a string`);
  if (!missing(op.status) && op.status !== 'candidate') errors.push(`operation: ${at}.status is "candidate" (until one live run proves it) or absent`);
  if (typeof op.paid !== 'boolean') errors.push(`required: ${at}.paid (true when a run can spend money)`);
  const s = op.seconds;
  if (!isRecord(s) || !isFiniteNum(s.usual) || !isFiniteNum(s.longest) || s.usual <= 0 || s.usual > s.longest || s.longest > 86_400 || Object.keys(s).some((k) => k !== 'usual' && k !== 'longest')) {
    errors.push(`required: ${at}.seconds must be { usual, longest } in seconds (usual at most longest, longest at most 86400)`);
  }
  if (!missing(op.keptDays) && !(isFiniteNum(op.keptDays) && op.keptDays > 0 && op.keptDays <= 3650)) errors.push(`type: ${at}.keptDays must be a number of days from 0 to 3650`);

  // the contract: inputs, options, outputs (one namespace for inputs and options: both are template words)
  const words = new Set<string>(['tag']);
  const inputs = Array.isArray(op.inputs) ? op.inputs : [];
  const options = Array.isArray(op.options) ? op.options : [];
  const outputs = Array.isArray(op.outputs) ? op.outputs : [];
  const name = (where: string, v: unknown, seen: Set<string>) => {
    if (typeof v !== 'string' || !OP_WORD_RE.test(v)) return void errors.push(`operation: ${where}.name must match ${OP_WORD_RE}`);
    if (OP_RESERVED.includes(v) || prototypeName(v)) errors.push(`operation: ${where}.name "${v}" is a word PixelRiver fills or a reserved name (${OP_RESERVED.join(', ')}, constructor, toString...)`);
    if (seen.has(v)) errors.push(`operation: ${where}.name "${v}" is a duplicate`);
    seen.add(v);
  };
  if (!missing(op.inputs) && !(Array.isArray(op.inputs) && op.inputs.length <= MAX_OP_PORTS)) errors.push(`type: ${at}.inputs must be a list of up to ${MAX_OP_PORTS}`);
  const uploads = isRecord(op.uploads) ? op.uploads : {};
  const uploadWords = new Set<string>();
  inputs.forEach((input, i) => {
    const where = `${at}.inputs[${i}]`;
    if (!isRecord(input)) return void errors.push(`operation: ${where} must be an object`);
    checkKeys(errors, where, input, OP_INPUT_KEYS);
    name(where, input.name, words);
    if (!OP_INPUT_KINDS.some((k) => k === input.kind)) errors.push(`operation: ${where}.kind must be one of ${OP_INPUT_KINDS.join(', ')}`);
    for (const flag of ['list', 'optional']) if (!missing(input[flag]) && typeof input[flag] !== 'boolean') errors.push(`type: ${where}.${flag} must be true or false`);
    checkOpFacts(errors, `${where}.needs`, input.needs);
    // the files the provider takes: some of its kind's extensions, and the most files of a list
    const kindExts = OP_KIND_EXTS[String(input.kind)] ?? [];
    if (!missing(input.formats) && !(input.kind !== 'job' && Array.isArray(input.formats) && input.formats.length > 0 && input.formats.every((f) => typeof f === 'string' && kindExts.includes(f)) && new Set(input.formats).size === input.formats.length)) {
      errors.push(`operation: ${where}.formats is a list of extensions of its kind's (${kindExts.join(', ') || 'none'}), each once, on a file input only`);
    }
    if (!missing(input.max) && !(input.list === true && isInt(input.max) && input.max >= 1 && input.max <= 64)) errors.push(`operation: ${where}.max is the most files (1 to 64) a list input takes, on a list only`);
    if (input.kind === 'job') {
      if (!missing(input.send)) errors.push(`operation: ${where} is a job (its id goes in the template): it takes no send`);
      return;
    }
    // a file input also gives its media type
    if (typeof input.name === 'string') words.add(`${input.name}.type`);
    if (!OP_SENDS.some((k) => k === input.send)) {
      errors.push(`required: ${where}.send says how the file goes: ${OP_SENDS.join(', ')}`);
    } else if ((input.send === 'upload') !== (typeof input.name === 'string' && Object.hasOwn(uploads, input.name))) {
      errors.push(`operation: ${where}: an input sent as an upload has its uploads entry, and only such an input has one`);
    }
    if (input.send === 'upload' && typeof input.name === 'string') uploadWords.add(input.name).add(`${input.name}.type`);
  });
  if (!missing(op.options) && !(Array.isArray(op.options) && op.options.length <= MAX_OP_OPTIONS)) errors.push(`type: ${at}.options must be a list of up to ${MAX_OP_OPTIONS}`);
  const sizes: string[] = [];
  options.forEach((option, i) => {
    const where = `${at}.options[${i}]`;
    if (!isRecord(option)) return void errors.push(`operation: ${where} must be an object`);
    checkKeys(errors, where, option, OP_OPTION_KEYS);
    name(where, option.name, words);
    const type = option.type;
    if (!OP_OPTION_TYPES.some((t) => t === type)) return void errors.push(`operation: ${where}.type must be one of ${OP_OPTION_TYPES.join(', ')}`);
    if (type === 'size' && typeof option.name === 'string') sizes.push(option.name);
    if (!OP_RAILS.some((r) => r === option.rail)) errors.push(`required: ${where}.rail is basic (what the person came to decide) or advanced`);
    if (!isStr(option.label) || option.label.length > 24) errors.push(`required: ${where}.label (a short name, up to 24 characters)`);
    if (!missing(option.unit) && !(isStr(option.unit) && option.unit.length <= 8)) errors.push(`type: ${where}.unit is a short unit (px, s, %), up to 8 characters`);
    if (!missing(option.hint) && !(isStr(option.hint) && option.hint.length <= 60)) errors.push(`type: ${where}.hint says what it does on hover, up to 60 characters`);
    const mapped = !missing(option.map);
    if (mapped ? !missing(option.values)
      : type === 'choice' ? !(Array.isArray(option.values) && option.values.length > 0 && option.values.length <= 64 && option.values.every((v) => isStr(v) && v.length <= 64))
        : type === 'list' ? !missing(option.values) && !(Array.isArray(option.values) && option.values.length > 0 && option.values.length <= 256 && option.values.every((v) => isStr(v) && v.length <= 64))
          : !missing(option.values)) {
      errors.push(`operation: ${where}.values is the list of words a choice (or the items a list) takes, and only those have it (a mapped one takes its map's words instead)`);
    }
    // a choice's or list's words, each to what is sent (a clip's role to the provider's id); the provider's own ids beside them
    if (mapped) {
      const map = option.map;
      const ok = (type === 'choice' || type === 'list') && isRecord(map) && Object.keys(map).length > 0 && Object.keys(map).length <= 64
        && Object.entries(map).every(([k, v]) => OP_MAP_WORD_RE.test(k) && !prototypeName(k) && ((typeof v === 'string' && v.length > 0 && v.length <= 64 && !/[\u0000-\u001f\u007f]/.test(v)) || (isInt(v) && v >= 0 && v <= OP_ID_MAX)));
      if (!ok) errors.push(`operation: ${where}.map is on a choice or a list only: 1 to 64 words (lowercase, as ${OP_MAP_WORD_RE}) each to the text (up to 64 characters) or whole number (0 to ${OP_ID_MAX}) sent for it`);
    }
    if (!missing(option.own)) {
      const own = option.own;
      const id = (v: unknown) => isInt(v) && v >= 0 && v <= OP_ID_MAX;
      const ok = mapped && isRecord(own) && Object.keys(own).every((k) => OP_OWN_KEYS.includes(k))
        && ((own.integer === true && missing(own.prefix) && (missing(own.min) || id(own.min)) && id(own.max) && !(isInt(own.min) && isInt(own.max) && own.min > own.max))
          || (missing(own.integer) && typeof own.prefix === 'string' && OP_OWN_PREFIX_RE.test(own.prefix) && missing(own.min) && missing(own.max)));
      if (!ok) errors.push(`operation: ${where}.own is on a mapped option only: { integer: true, min?, max } (whole numbers from 0 to max, at most ${OP_ID_MAX}, sent as numbers) or { prefix } (text after it: letters, digits and _.:-)`);
    }
    if (!missing(option.integer) && !(option.integer === true && type === 'number')) errors.push(`operation: ${where}.integer is true on a number only`);
    for (const k of ['min', 'max']) if (!missing(option[k]) && !(isFiniteNum(option[k]) && (type === 'number' || type === 'list'))) {
      // a text's max: its longest length in characters
      if (k === 'max' && type === 'text' && isInt(option.max) && option.max >= 1 && option.max <= OP_TEXT_MAX) continue;
      errors.push(`operation: ${where}.${k} is a number on a number (its range) or a list (its item count) only, or a text's longest length (max, 1 to ${OP_TEXT_MAX})`);
    }
    // a number's range for each word of another choice option
    if (!missing(option.rangeBy)) {
      const by = option.rangeBy;
      const other = isRecord(by) ? options.find((o) => isRecord(o) && o.name === by.option) : undefined;
      const choices = isRecord(other) && other.type === 'choice' && Array.isArray(other.values) ? other.values : [];
      const ok = type === 'number' && isRecord(by) && Object.keys(by).every((k) => k === 'option' || k === 'ranges') && by.option !== option.name && choices.length > 0
        && isRecord(by.ranges) && Object.keys(by.ranges).length > 0 && Object.entries(by.ranges).every(([w, r]) => choices.includes(w) && isRecord(r)
          && Object.keys(r).length > 0 && Object.keys(r).every((k) => k === 'min' || k === 'max') && (missing(r.min) || isFiniteNum(r.min)) && (missing(r.max) || isFiniteNum(r.max))
          && !(isFiniteNum(r.min) && isFiniteNum(r.max) && r.min > r.max));
      if (!ok) errors.push(`operation: ${where}.rangeBy is on a number only: { option, ranges } where option names another choice option of the operation and ranges maps some of its values to { min?, max? }`);
    }
    if (isFiniteNum(option.min) && isFiniteNum(option.max) && option.min > option.max) errors.push(`operation: ${where}.min is above its max`);
    if (!missing(option.side)) {
      const side = option.side;
      const sideOk = type === 'size' && isRecord(side) && Object.keys(side).every((k) => k === 'min' || k === 'max') && isInt(side.min) && isInt(side.max) && side.min >= 1 && side.min <= side.max && side.max <= 65_536;
      if (!sideOk) errors.push(`operation: ${where}.side is { min, max } in pixels (whole numbers, 1 to 65536) on a size only`);
    }
    if (!missing(option.optional) && typeof option.optional !== 'boolean') errors.push(`type: ${where}.optional must be true or false`);
    if (!missing(option.default)) {
      // with the other options' defaults (a face budget's default within its default model's range)
      const defaults = Object.fromEntries(options.flatMap((o) => (isRecord(o) && typeof o.name === 'string' && !missing(o.default) ? [[o.name, o.default]] : [])));
      const problem = optionValueProblem({ ...option, name: String(option.name), type: String(type) }, option.default, defaults);
      if (problem) errors.push(`operation: ${where}.default does not fit: ${problem}`);
    }
  });
  if (!Array.isArray(op.outputs) || op.outputs.length < 1 || op.outputs.length > MAX_OP_PORTS) errors.push(`required: ${at}.outputs (1 to ${MAX_OP_PORTS})`);
  const outputKinds = new Map<string, unknown>();
  const outputNames = new Set<string>();
  outputs.forEach((output, i) => {
    const where = `${at}.outputs[${i}]`;
    if (!isRecord(output)) return void errors.push(`operation: ${where} must be an object`);
    checkKeys(errors, where, output, OP_OUTPUT_KEYS);
    name(where, output.name, outputNames);
    if (typeof output.name === 'string') outputKinds.set(output.name, output.kind);
    if (!OP_OUTPUT_KINDS.some((k) => k === output.kind)) errors.push(`operation: ${where}.kind must be one of ${OP_OUTPUT_KINDS.join(', ')}`);
    for (const flag of ['list', 'optional']) if (!missing(output[flag]) && typeof output[flag] !== 'boolean') errors.push(`type: ${where}.${flag} must be true or false`);
    checkOpFacts(errors, `${where}.promises`, output.promises);
  });
  if (!missing(op.count)) {
    const counted = options.find((o) => isRecord(o) && o.name === op.count);
    if (!isRecord(counted) || counted.type !== 'number' || counted.integer !== true) errors.push(`operation: ${at}.count names the whole-number option that says how many takes one call makes`);
  }

  // the requests
  const optionWords = new Set(options.flatMap((o) => (isRecord(o) && typeof o.name === 'string' ? [o.name] : [])));
  for (const size of sizes) for (const part of ['width', 'height']) words.add(`${size}.${part}`);
  if (!missing(op.idempotency)) {
    const n = typeof op.idempotency === 'string' ? op.idempotency : '';
    if (!(HEADER_NAME_RE.test(n) && n.length <= 64) || checkHeaderName(n, auth)) errors.push(`operation: ${at}.idempotency is the name of the header the vendor dedupes a resent create by (Idempotency-Key), never one the broker refuses`);
    words.add('idempotency');
  }
  if (!missing(op.uploads)) {
    if (!isRecord(op.uploads)) errors.push(`type: ${at}.uploads must be an object of input name to upload request`);
    for (const [input, up] of Object.entries(uploads)) {
      const where = `${at}.uploads.${clip(input, 40)}`;
      if (!inputs.some((x) => isRecord(x) && x.name === input && x.send === 'upload')) errors.push(`operation: ${where} names no input sent as an upload`);
      if (!isRecord(up)) {
        errors.push(`operation: ${where} must be an object`);
        continue;
      }
      checkKeys(errors, where, up, OP_UPLOAD_KEYS);
      checkOpUrl(errors, `${where}.url`, up.url, auth.apiHosts, 'API hosts');
      if (typeof up.field !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(up.field)) errors.push(`required: ${where}.field (the multipart field the file goes in)`);
      if (!missing(up.form) && !(isRecord(up.form) && Object.entries(up.form).every(([k, v]) => /^[A-Za-z0-9_.-]{1,64}$/.test(k) && typeof v === 'string'))) {
        errors.push(`operation: ${where}.form must map field names to text`);
      }
      checkOpForm(errors, `${where}.form`, up.form);
      checkOpWords(errors, `${where}`, { url: up.url, form: up.form }, new Set([...optionWords, 'tag']));
      if (typeof up.token !== 'string' || !OP_PATH_RE.test(up.token)) errors.push(`required: ${where}.token (where the upload's answer names the file: a dot path)`);
      checkOpHeaders(errors, `${where}.headers`, up.headers, auth);
    }
  }
  if (!Array.isArray(op.stages) || op.stages.length < 1 || op.stages.length > MAX_OP_STAGES) errors.push(`required: ${at}.stages (1 to ${MAX_OP_STAGES}: each a create and, for a job, its poll)`);
  const stageNames = new Set<string>();
  (Array.isArray(op.stages) ? op.stages : []).forEach((stage, i) => {
    const where = `${at}.stages[${i}]`;
    if (!isRecord(stage)) return void errors.push(`operation: ${where} must be an object`);
    checkKeys(errors, where, stage, OP_STAGE_KEYS);
    if (typeof stage.name !== 'string' || !OP_WORD_RE.test(stage.name) || prototypeName(stage.name)) errors.push(`operation: ${where}.name must match ${OP_WORD_RE} and not be a reserved name`);
    else if (stageNames.has(stage.name)) errors.push(`operation: ${where}.name "${stage.name}" is a duplicate`);
    const create = stage.create;
    if (!isRecord(create)) errors.push(`required: ${where}.create (the request that starts the stage)`);
    else {
      checkKeys(errors, `${where}.create`, create, OP_REQUEST_KEYS);
      if (!OP_METHODS.includes(String(create.method))) errors.push(`operation: ${where}.create.method must be one of ${OP_METHODS.join(', ')}`);
      checkOpUrl(errors, `${where}.create.url`, create.url, auth.apiHosts, 'API hosts');
      if (!missing(create.body) && !missing(create.form)) errors.push(`operation: ${where}.create sends a body or a form, not both`);
      if (!missing(create.form) && !(isRecord(create.form) && Object.keys(create.form).every((k) => /^[A-Za-z0-9_.[\]-]{1,64}$/.test(k)))) errors.push(`operation: ${where}.create.form must be an object of field name to template`);
      checkOpForm(errors, `${where}.create.form`, create.form);
      checkOpHeaders(errors, `${where}.create.headers`, create.headers, auth);
      checkOpWords(errors, `${where}.create`, { url: create.url, body: create.body, form: create.form }, words);
    }
    const hasJob = !missing(stage.job);
    if (hasJob && !(typeof stage.job === 'string' && OP_PATH_RE.test(stage.job))) errors.push(`operation: ${where}.job is where the create's answer names the job (a dot path)`);
    if (hasJob !== !missing(stage.poll)) errors.push(`operation: ${where}: a stage with a job polls it (job and poll go together)`);
    if (isRecord(stage.poll)) {
      const poll = stage.poll;
      const pw = `${where}.poll`;
      checkKeys(errors, pw, poll, OP_POLL_KEYS);
      checkOpUrl(errors, `${pw}.url`, poll.url, auth.apiHosts, 'API hosts');
      // a poll is sent again on a resume, where no upload is made: it never names one
      checkOpWords(errors, `${pw}.url`, poll.url, new Set([...words, 'job'].filter((w) => !uploadWords.has(w))));
      if (!(isFiniteNum(poll.every) && poll.every >= 1 && poll.every <= 600)) errors.push(`required: ${pw}.every (seconds between looks, 1 to 600)`);
      if (!missing(poll.retryAfter) && typeof poll.retryAfter !== 'boolean') errors.push(`type: ${pw}.retryAfter must be true or false`);
      if (typeof poll.state !== 'string' || !OP_PATH_RE.test(poll.state)) errors.push(`required: ${pw}.state (where the answer says the job's state: a dot path)`);
      const states: string[] = [];
      for (const key of ['done', 'failed', 'expired']) {
        const list = poll[key];
        if (missing(list) && key === 'expired') continue;
        if (!(Array.isArray(list) && list.length > 0 && list.length <= 16 && list.every((v) => typeof v === 'string' && OP_STATE_RE.test(v)))) errors.push(`required: ${pw}.${key} (the states that mean the job is ${key}: words without |)`);
        else states.push(...list);
      }
      if (new Set(states).size !== states.length) errors.push(`operation: ${pw}: a state is listed twice among done, failed and expired`);
      for (const key of ['error', 'gone']) if (!missing(poll[key]) && !(typeof poll[key] === 'string' && OP_PATH_RE.test(poll[key]))) errors.push(`type: ${pw}.${key} must be a dot path in the answer`);
      checkOpHeaders(errors, `${pw}.headers`, poll.headers, auth);
    } else if (!missing(stage.poll)) errors.push(`type: ${where}.poll must be an object`);
    if (!missing(stage.stop)) {
      const stop = stage.stop;
      // on a word at one path, or unless every path holds exactly its value
      const onWord = isRecord(stop) && missing(stop.needs) && typeof stop.path === 'string' && OP_PATH_RE.test(stop.path)
        && Array.isArray(stop.values) && stop.values.length > 0 && stop.values.length <= 16 && stop.values.every((v) => typeof v === 'string' && v.length > 0 && v.length <= 64);
      const unlessAll = isRecord(stop) && missing(stop.path) && missing(stop.values) && isRecord(stop.needs) && Object.keys(stop.needs).length > 0 && Object.keys(stop.needs).length <= 8
        && Object.entries(stop.needs).every(([p, v]) => OP_PATH_RE.test(p) && (typeof v === 'boolean' || isFiniteNum(v) || (typeof v === 'string' && v.length > 0 && v.length <= 64)));
      const ok = isRecord(stop) && Object.keys(stop).every((k) => OP_STOP_KEYS.includes(k)) && (onWord || unlessAll)
        && isStr(stop.words) && stop.words.length <= 200 && !/[\u0000-\u001f]/.test(stop.words);
      if (!ok) errors.push(`operation: ${where}.stop is { path, values, words } (the attempt ends on one of the values at path) or { needs, words } (it goes on only when every path holds exactly its value), and what to say`);
    }
    // a later stage may read this stage's job id
    if (typeof stage.name === 'string') {
      stageNames.add(stage.name);
      if (hasJob) words.add(`${stage.name}.job`);
    }
  });
  if (!Array.isArray(op.download) || op.download.length < 1 || op.download.length > MAX_OP_PORTS) errors.push(`required: ${at}.download (1 to ${MAX_OP_PORTS}: where the last answer holds each output)`);
  const downloaded = new Set<unknown>();
  (Array.isArray(op.download) ? op.download : []).forEach((d, i) => {
    const where = `${at}.download[${i}]`;
    if (!isRecord(d)) return void errors.push(`operation: ${where} must be an object`);
    checkKeys(errors, where, d, OP_DOWNLOAD_KEYS);
    if (typeof d.output !== 'string' || !outputNames.has(d.output)) errors.push(`operation: ${where}.output names one of the outputs`);
    downloaded.add(d.output);
    if (typeof d.from !== 'string' || !OP_EACH_PATH_RE.test(d.from)) errors.push(`required: ${where}.from (a dot path in the last answer, [] for each item)`);
    if (!OP_DOWNLOAD_AS.some((a) => a === d.as)) errors.push(`operation: ${where}.as must be one of ${OP_DOWNLOAD_AS.join(', ')}`);
    if (d.as === 'url' && !(Array.isArray(auth.downloadHosts) && auth.downloadHosts.length)) errors.push(`hosts: ${where} downloads a link, but the card has no auth.downloadHosts to fetch it from`);
    const exts = OP_KIND_EXTS[String(outputKinds.get(String(d.output)))] ?? [];
    if (typeof d.ext !== 'string' || !exts.includes(d.ext)) errors.push(`required: ${where}.ext is the extension written, one of its output kind's (${exts.join(', ') || 'none'})`);
  });
  for (const output of outputs) {
    if (isRecord(output) && output.optional !== true && typeof output.name === 'string' && !downloaded.has(output.name)) errors.push(`operation: ${at}.download has nothing for output "${output.name}"`);
  }
  if (!missing(op.notRun)) {
    const nr = op.notRun;
    if (!isRecord(nr)) errors.push(`type: ${at}.notRun must be an object`);
    else {
      checkKeys(errors, `${at}.notRun`, nr, OP_NOT_RUN_KEYS);
      if (!missing(nr.body) && !(typeof nr.body === 'string' && OP_PATH_RE.test(nr.body))) errors.push(`type: ${at}.notRun.body is the error field of an answer (a dot path)`);
      checkOpRules(errors, `${at}.notRun.also`, nr.also, 200, nr.body);
      checkOpRules(errors, `${at}.notRun.except`, nr.except, 200, nr.body);
      if (!missing(nr.busy)) {
        const b = nr.busy;
        if (!isRecord(b)) errors.push(`type: ${at}.notRun.busy must be an object`);
        else {
          checkKeys(errors, `${at}.notRun.busy`, b, OP_BUSY_KEYS);
          if (missing(b.answers)) errors.push(`required: ${at}.notRun.busy.answers`);
          checkOpRules(errors, `${at}.notRun.busy.answers`, b.answers, 400, nr.body);
          if (!(isInt(b.tries) && b.tries >= 1 && b.tries <= 5)) errors.push(`required: ${at}.notRun.busy.tries (how many times to send again, 1 to 5)`);
          if (!(isFiniteNum(b.wait) && b.wait >= 1 && b.wait <= 300)) errors.push(`required: ${at}.notRun.busy.wait (seconds before sending again when the answer has no Retry-After, 1 to 300)`);
        }
      }
    }
  }
  if (!missing(op.answer)) {
    const a = op.answer;
    if (!isRecord(a)) errors.push(`type: ${at}.answer must be an object`);
    else {
      checkKeys(errors, `${at}.answer`, a, OP_ANSWER_KEYS);
      if (!missing(a.cost) && !(isRecord(a.cost) && Object.keys(a.cost).every((k) => k === 'path' || k === 'unit') && typeof a.cost.path === 'string' && OP_PATH_RE.test(a.cost.path) && (a.cost.unit === 'credits' || a.cost.unit === 'usd'))) {
        errors.push(`operation: ${at}.answer.cost is { path, unit: credits or usd }: where an answer says what the job cost`);
      }
      for (const key of ['model', 'keptUntil']) if (!missing(a[key]) && !(typeof a[key] === 'string' && OP_PATH_RE.test(a[key]))) errors.push(`operation: ${at}.answer.${key} must be a dot path in the answer`);
    }
  }
}

/** A header name the broker refuses for this card (its own, the key headers, the content type, an answer's form): true when refused. */
function checkHeaderName(name: string, auth: Record<string, unknown>) {
  const n = name.toLowerCase();
  const authNames = new Set(Object.keys(isRecord(auth.headers) ? auth.headers : {}).map((k) => k.toLowerCase()));
  return RESERVED_HEADERS.has(n) || ANSWER_FORM_HEADERS.has(n) || authNames.has(n) || n === 'content-type';
}

/** A capability's `operations`: strict, every key an operation name. */
function validateOperations(errors: string[], at: string, operations: unknown, auth: Record<string, unknown>) {
  if (!isRecord(operations)) return void errors.push(`type: ${at} must be an object of operation name to operation`);
  const names = Object.keys(operations);
  if (!names.length || names.length > MAX_OPERATIONS) errors.push(`operation: ${at} holds 1 to ${MAX_OPERATIONS} operations`);
  for (const name of names) {
    if (!OPERATION_NAME_RE.test(name) || prototypeName(name)) errors.push(`operation: ${at}.${clip(name, 40)}: an operation name must match ${OPERATION_NAME_RE} and not be a reserved name`);
    validateOperation(errors, `${at}.${clip(name, 40)}`, operations[name], auth);
  }
}

/**
 * The problems of one operation as a run pins it (operations.mts checks a pinned copy again before running it): the
 * same rules validateCard applies, against the card's hosts.
 */
export function operationProblems(op: unknown, card: Record<string, unknown>): string[] {
  const errors: string[] = [];
  validateOperation(errors, 'operation', op, isRecord(card.auth) ? card.auth : {});
  return errors;
}

/**
 * A card's operations as lines a person and an agent read (`pixelriver services show`): per capability, each
 * operation's name, title, paid, candidate and unreviewed marks, its inputs, its options with their ranges and its
 * outputs, so a recipe can name what it may use. Empty for a card without operations.
 */
export function operationLines(card: { capabilities?: unknown; review?: unknown }): string[] {
  const lines: string[] = [];
  const text = (v: unknown, n = 60) => clip(String(v ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' '), n);
  const facts = (f: unknown) => (isRecord(f) && Object.keys(f).length ? ` ${Object.entries(f).map(([k, v]) => `${text(k, 20)} ${text(v, 20)}`).join(', ')}` : '');
  const optionText = (o: Record<string, unknown>) => {
    const range = o.type === 'size' && isRecord(o.side) ? ` ${o.side.min}..${o.side.max} a side`
      : o.type === 'choice' && Array.isArray(o.values) ? ` ${o.values.map((v) => text(v, 20)).join('|')}`
        : isFiniteNum(o.min) || isFiniteNum(o.max) ? ` ${isFiniteNum(o.min) ? o.min : ''}..${isFiniteNum(o.max) ? o.max : ''}${o.type === 'list' ? ' items' : ''}` : '';
    const dflt = missing(o.default) ? (o.optional === true ? ', optional' : '') : `, default ${text(JSON.stringify(o.default), 30)}`;
    // a mapped option's words (a clip's roles), and the provider's own ids beside them
    const words = isRecord(o.map) ? `, of ${Object.keys(o.map).map((k) => text(k, 20)).join('|')}${ownWords(o.own)}` : '';
    return `${text(o.name, 40)} (${text(o.type, 10)}${range}${words}${dflt}${o.rail === 'advanced' ? ', advanced' : ''})`;
  };
  // an unreviewed card's operations cannot run until the user approves the card
  const unreviewed = !missing(card.review) && card.review !== 'approved';
  for (const cap of Array.isArray(card.capabilities) ? card.capabilities : []) {
    if (!isRecord(cap) || !isRecord(cap.operations)) continue;
    lines.push(`operations of ${text(cap.id)} (a recipe step names ${text(cap.id)}:<name>)${unreviewed ? ', unreviewed: none runs until the user approves the card' : ''}:`);
    for (const [name, op] of Object.entries(cap.operations)) {
      if (!isRecord(op)) continue;
      const marks = [op.paid === true ? 'paid' : 'free', ...(op.status === 'candidate' ? ['candidate'] : []), ...(unreviewed ? ['unreviewed'] : [])];
      lines.push(`  ${text(name, 40)}: ${text(op.title, 80)} [${marks.join(', ')}]`);
      const inputs = (Array.isArray(op.inputs) ? op.inputs : []).filter(isRecord);
      if (inputs.length) lines.push(`    inputs: ${inputs.map((i) => `${text(i.name, 40)} (${text(i.kind, 10)}${i.list === true ? ' list' : ''}${i.optional === true ? ', optional' : ''}${facts(i.needs)})`).join('; ')}`);
      const options = (Array.isArray(op.options) ? op.options : []).filter(isRecord);
      if (options.length) lines.push(`    options: ${options.map(optionText).join('; ')}`);
      const outputs = (Array.isArray(op.outputs) ? op.outputs : []).filter(isRecord);
      lines.push(`    outputs: ${outputs.map((o) => `${text(o.name, 40)} (${text(o.kind, 10)}${o.list === true ? ' list' : ''}${facts(o.promises)})`).join('; ') || 'none'}`);
    }
  }
  return lines;
}

/** What an operation's approval covers: everything but its words, timings and candidate mark (OP_UNHASHED). */
function hashedOperation(op: unknown) {
  if (!isRecord(op)) return op;
  const kept: Record<string, unknown> = Object.fromEntries(Object.entries(op).filter(([k]) => !OP_UNHASHED.includes(k)));
  if (Array.isArray(op.options)) kept.options = op.options.map((o) => (isRecord(o) ? Object.fromEntries(Object.entries(o).filter(([k]) => !OP_OPTION_UNHASHED.includes(k))) : o));
  return kept;
}

/** The hash of what an operation's approval covers (hashedOperation), or null for one too deep to hash. */
export function operationHash(op: unknown): string | null {
  try {
    return createHash('sha256').update(canonical(hashedOperation(op))).digest('hex');
  } catch {
    return null;
  }
}

/**
 * Does a pinned operation equal the one the approved card holds now (`capability`'s operation `name`, as its approval
 * covers it)? A run sends a new create only then (operations.mts): a pin from before a card change, or a card that is
 * not approved now, sends none. Polls and downloads of a job a run logged go by the pin.
 */
export function pinMatchesCard(card: LoadedCard | null | undefined, capability: string, name: string, op: unknown): boolean {
  if (!card || card.review !== 'approved') return false;
  const cap = (card.capabilities ?? []).find((c) => c.id === capability);
  const ops = cap?.operations;
  if (!isRecord(ops) || !Object.hasOwn(ops, name)) return false;
  const want = operationHash(ops[name]);
  return want !== null && want === operationHash(op);
}

/**
 * The user's and the project's copies of shipped cards: each hides the shipped card of its id (`services status` and
 * `services show` say so, with the copy's path).
 */
export function hiddenShipped(cards: { providers: Map<string, LoadedCard>; seeds?: Map<string, LoadedCard> }): Array<{ id: string; layer: string; file: string }> {
  const seeds = cards.seeds ?? new Map();
  return [...cards.providers.values()].filter((c) => c.layer !== 'seed' && seeds.has(c.id)).map((c) => ({ id: c.id, layer: c.layer, file: c.file }));
}

/** The operations of a card's capabilities for its approval hash (capability id to name to operation), or null when none has any. */
function operationsSubject(capabilities: unknown): Record<string, unknown> | null {
  const subject: Record<string, unknown> = {};
  for (const cap of Array.isArray(capabilities) ? capabilities : []) {
    if (!isRecord(cap) || missing(cap.operations)) continue;
    const ops = cap.operations;
    subject[String(cap.id)] = isRecord(ops) ? Object.fromEntries(Object.entries(ops).map(([n, op]) => [n, hashedOperation(op)])) : ops;
  }
  return Object.keys(subject).length ? subject : null;
}

function validateCapabilities(errors: string[], card: { id?: unknown; auth?: unknown; capabilities: unknown[] }) {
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
        for (const k of ['ceiling', 'creditMoney']) {
          const v = cap.cost[k];
          if (!missing(v) && !(typeof v === 'string' && v.trim() !== '' && v.length <= COST_WORDS_MAX)) errors.push(`cost: ${at}.cost.${k} must be words, at most ${COST_WORDS_MAX} characters`);
        }
      }
    }
    if (!missing(cap.limits)) validateLimits(errors, `${at}.limits`, cap.limits, { card: false });
    if (!missing(cap.bodyMarks) && !(Array.isArray(cap.bodyMarks) && cap.bodyMarks.length > 0 && cap.bodyMarks.length <= 16 && cap.bodyMarks.every((m: unknown) => typeof m === 'string' && BODY_MARK_RE.test(m)))) {
      errors.push(`capability: ${at}.bodyMarks must be a list of up to 16 JSON key or type names (letters, digits and _ . -)`);
    }
    if (!missing(cap.operations)) validateOperations(errors, `${at}.operations`, cap.operations, isRecord(card.auth) ? card.auth : {});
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
        // docs.* are URLs; an object entry (docs.models) is a request definition, whose url (if any) is checked too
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
  cost?: (Record<string, unknown> & { tier?: 'free' | 'free-tier' | 'paid' | 'subscription' | null; source?: string | null; ceiling?: string; creditMoney?: string }) | null;
  limits?: Record<string, unknown> | null;
};

/** An `auth.check` / `auth.balance` request as validateCard proves it (CARD_REQUEST_KEYS; `method` is what cardRequestMethod allows). */
export type CardRequest = {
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
 * the rest of `plans[]` entries, `limits`, a `docs` object entry (`docs.models`) beyond its `url`, `detect.probe.expect`.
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
    check?: CardRequest | null;
    balance?: CardRequest | null;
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
    appPort?: number | null;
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
 * `detect.loggedIn`. Missing fields hash as null, except `mcp.name`, `mcp.transport`, `mcp.auth`, `mcp.env` and `mcp.appPort`
 * (what the host registers the server as, how it logs in, the settings it starts with and the port detection connects to) and `auth.denyParams`, `auth.pathAllow` (the parameters and
 * endpoints the broker refuses) and `auth.thirdPartyCode` (the disclosure that community models run), which are part of the subject only when the card sets them, so a card without them
 * keeps the hash it had before they existed (and dropping a restriction changes the hash). A capability's `operations`
 * (what PixelRiver sends for it: uploads, creates, polls, downloads, the idempotency header, the contract and the
 * answer rules) join the subject only when a capability has them; their titles, summaries, seconds, option rails and
 * labels, `status` and `keptDays` stay out. Changing any of them invalidates an approval;
 * changing anything else (name, notes, the rest of capabilities, docs, mcp.match, detect.env, ...) does not.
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
  for (const key of ['name', 'transport', 'auth', 'env', 'appPort']) if (mcp[key] !== undefined && mcp[key] !== null) subject[`mcp.${key}`] = mcp[key];
  for (const key of ['denyParams', 'pathAllow', 'thirdPartyCode']) if (auth[key] !== undefined && auth[key] !== null) subject[`auth.${key}`] = auth[key];
  // what a capability's operations send (a card without operations keeps the hash it had before they existed)
  const operations = operationsSubject(c.capabilities);
  if (operations) subject.operations = operations;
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
 * records by id even where a later layer replaced them (to show what a card replaces). `home: null` reads no home: no
 * user layer and no approvals (a test run that names no PixelRiver home).
 */
export function loadCards({ pluginRoot = PLUGIN_ROOT, home = pixelriverHome(), projectRoot = null }: { pluginRoot?: string; home?: string | null; projectRoot?: string | null } = {}): { providers: Map<string, LoadedCard>; seeds: Map<string, LoadedCard>; errors: Array<{ file: string; errors: string[] }> } {
  const layers = [{ layer: 'seed', dir: path.join(pluginRoot, 'services', 'providers') }];
  if (home !== null) layers.push({ layer: 'user', dir: homePaths(home).providersDir });
  if (projectRoot) layers.push({ layer: 'project', dir: projectPaths(projectRoot).providersDir });

  const approvals = home !== null ? readApprovals(home) : {};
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

/** The JSON Schema of one capability operation (`$defs.operation`): the shape validateOperation holds a card to. */
function operationSchema() {
  const path = { type: 'string', pattern: OP_PATH_RE.source };
  const rules = (low: number) => ({
    type: 'array',
    minItems: 1,
    maxItems: MAX_LIMIT_RULES,
    items: {
      type: 'object',
      required: ['status'],
      additionalProperties: false,
      properties: {
        status: { anyOf: [{ type: 'integer', minimum: low, maximum: 599 }, { type: 'array', items: { type: 'integer', minimum: low, maximum: 599 } }] },
        match: { type: 'string', pattern: LIMIT_MATCH_RE.source, description: "The vendor's error code, a whole word in the answer's error field." },
        path: { ...path, description: 'The error field the word is read in (else notRun.body).' },
      },
    },
  });
  const headers = { type: 'object', maxProperties: 8, additionalProperties: { type: 'string', maxLength: 200 }, description: 'Plain extra headers (no template).' };
  const facts = { type: 'object', maxProperties: 16, additionalProperties: { type: ['boolean', 'number', 'string'] } };
  return {
    type: 'object',
    required: ['title', 'paid', 'seconds', 'outputs', 'stages', 'download'],
    additionalProperties: false,
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 80, description: 'A short label.' },
      summary: { type: 'string' },
      status: { const: 'candidate', description: 'Until one live run proves the operation; absent once proven.' },
      paid: { type: 'boolean', description: 'true when a run can spend money.' },
      seconds: {
        type: 'object',
        required: ['usual', 'longest'],
        additionalProperties: false,
        properties: { usual: { type: 'number', exclusiveMinimum: 0 }, longest: { type: 'number', maximum: 86_400, description: 'How long a job may take before its poll stops (job-running).' } },
      },
      keptDays: { type: 'number', exclusiveMinimum: 0, maximum: 3650, description: "How long the provider keeps a job's result and lets it be chained." },
      count: { type: 'string', description: 'The whole-number option that says how many takes one call makes.' },
      inputs: {
        type: 'array',
        maxItems: MAX_OP_PORTS,
        items: {
          type: 'object',
          required: ['name', 'kind'],
          additionalProperties: false,
          properties: {
            name: { type: 'string', pattern: OP_WORD_RE.source, description: 'Its template word.' },
            kind: { enum: [...OP_INPUT_KINDS], description: 'job: the id of a job an earlier run made (a rig), not a file.' },
            list: { type: 'boolean' },
            optional: { type: 'boolean' },
            needs: { ...facts, description: 'Facts the file must have (format, width...).' },
            send: { enum: [...OP_SENDS], description: 'How a file goes: inside the JSON body as a data URI or bare base64, as the token its upload returned, or as a multipart field.' },
            formats: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'string', pattern: '^[a-z0-9]{1,8}$' }, description: "The file extensions the provider takes (of its kind's); another is refused before anything is sent." },
            max: { type: 'integer', minimum: 1, maximum: 64, description: "A list's most files; more are refused before anything is sent." },
          },
        },
      },
      options: {
        type: 'array',
        maxItems: MAX_OP_OPTIONS,
        items: {
          type: 'object',
          required: ['name', 'type', 'rail', 'label'],
          additionalProperties: false,
          properties: {
            name: { type: 'string', pattern: OP_WORD_RE.source, description: 'Its template word; a size also gives <name>.width and <name>.height.' },
            type: { enum: [...OP_OPTION_TYPES] },
            values: { type: 'array', items: { type: 'string' }, description: 'The words a choice takes, or the items a list may hold.' },
            integer: { const: true },
            min: { type: 'number', description: "A number's lowest value, or a list's fewest items." },
            max: { type: 'number', description: "A number's highest value, a list's most items, or a text's longest length in characters (1 to 20000; 20000 when unset)." },
            rangeBy: {
              type: 'object',
              required: ['option', 'ranges'],
              additionalProperties: false,
              description: "A number's range for each value of a choice option: a bound a value's range gives replaces the option's own; a bound it leaves out, and a value it does not list, keep the option's own.",
              properties: {
                option: { type: 'string', pattern: OP_WORD_RE.source, description: 'The choice option.' },
                ranges: {
                  type: 'object',
                  minProperties: 1,
                  maxProperties: 64,
                  description: 'A value of that choice to its range.',
                  propertyNames: { title: 'value' },
                  additionalProperties: { type: 'object', additionalProperties: false, properties: { min: { type: 'number' }, max: { type: 'number' } } },
                },
              },
            },
            side: { type: 'object', required: ['min', 'max'], additionalProperties: false, properties: { min: { type: 'integer', minimum: 1 }, max: { type: 'integer', maximum: 65_536 } }, description: "A size's side range in pixels." },
            rail: { enum: [...OP_RAILS], description: 'basic: what the person came to decide; advanced: what they turn when they dislike the result.' },
            label: { type: 'string', minLength: 1, maxLength: 24, description: 'A short name.' },
            unit: { type: 'string', minLength: 1, maxLength: 8, description: 'Its unit, as a page shows it beside the value (px, s, %).' },
            hint: { type: 'string', minLength: 1, maxLength: 60, description: 'What it does, said on hover.' },
            default: { description: 'The value used when a run gives none; it must fit.' },
            optional: { type: 'boolean', description: 'May be left unset: a body field that holds only it is then left out.' },
            map: {
              type: 'object',
              minProperties: 1,
              maxProperties: 64,
              propertyNames: { pattern: OP_MAP_WORD_RE.source },
              additionalProperties: { anyOf: [{ type: 'string', minLength: 1, maxLength: 64 }, { type: 'integer' }] },
              description: "A choice's or list's words, each to the text or whole number sent for it (a clip's role to the provider's clip id), instead of values: a word it lacks is refused before anything is sent, naming the words it has.",
            },
            own: {
              type: 'object',
              additionalProperties: false,
              description: "The provider's own ids a mapped option also takes, sent as given: { integer: true, max } (whole numbers, sent as numbers) or { prefix } (text after it).",
              properties: {
                integer: { const: true, description: 'Whole numbers from min (0 when unset) to max, sent as JSON numbers; max is required.' },
                prefix: { type: 'string', pattern: OP_OWN_PREFIX_RE.source, description: 'The text an id starts with (preset:); letters, digits and _.:- follow it.' },
                min: { type: 'integer', minimum: 0, maximum: OP_ID_MAX },
                max: { type: 'integer', minimum: 0, maximum: OP_ID_MAX },
              },
            },
          },
        },
      },
      outputs: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_OP_PORTS,
        items: {
          type: 'object',
          required: ['name', 'kind'],
          additionalProperties: false,
          properties: {
            name: { type: 'string', pattern: OP_WORD_RE.source },
            kind: { enum: [...OP_OUTPUT_KINDS] },
            list: { type: 'boolean' },
            optional: { type: 'boolean' },
            promises: { ...facts, description: 'Facts the file will have.' },
          },
        },
      },
      uploads: {
        type: 'object',
        description: 'Input name to its upload, sent before the first stage.',
        propertyNames: { pattern: OP_WORD_RE.source, title: 'input' },
        additionalProperties: {
          type: 'object',
          required: ['url', 'field', 'token'],
          additionalProperties: false,
          properties: {
            url: { type: 'string', description: 'A path, or a URL on an API host.' },
            field: { type: 'string', description: 'The multipart field the file goes in.' },
            form: { type: 'object', additionalProperties: { type: 'string' } },
            token: { ...path, description: 'Where the answer names the uploaded file.' },
            headers,
          },
        },
      },
      stages: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_OP_STAGES,
        items: {
          type: 'object',
          required: ['name', 'create'],
          additionalProperties: false,
          properties: {
            name: { type: 'string', pattern: OP_WORD_RE.source, description: 'A later stage reads its job id as {{<name>.job}}.' },
            create: {
              type: 'object',
              required: ['method', 'url'],
              additionalProperties: false,
              properties: {
                method: { enum: [...OP_METHODS] },
                url: { type: 'string', description: 'A path, or a URL on an API host; templates fill path and query parts only.' },
                body: { description: 'The JSON body template.' },
                form: { type: 'object', description: 'A multipart form template: field name to value.' },
                headers,
              },
            },
            job: { ...path, description: "Where the create's answer names the job." },
            stop: {
              type: 'object',
              required: ['words'],
              additionalProperties: false,
              description: "Where the stage's last answer says the attempt ends there: the next stage is not created. Either path and values (it ends on one of the values) or needs (it goes on only when every field holds exactly its value).",
              properties: {
                path,
                values: { type: 'array', minItems: 1, maxItems: 16, items: { type: 'string' }, description: 'The values (as text) that end it.' },
                needs: { type: 'object', minProperties: 1, maxProperties: 8, propertyNames: { pattern: OP_PATH_RE.source }, additionalProperties: { type: ['boolean', 'number', 'string'] }, description: 'A field of the answer to the value it must hold exactly; a missing field or another value ends it.' },
                words: { type: 'string', maxLength: 200, description: 'What to say.' },
              },
            },
            poll: {
              type: 'object',
              required: ['url', 'every', 'state', 'done', 'failed'],
              additionalProperties: false,
              properties: {
                url: { type: 'string', description: 'A path with {{job}}.' },
                every: { type: 'number', minimum: 1, maximum: 600, description: 'Seconds between looks.' },
                retryAfter: { type: 'boolean', description: 'Wait as Retry-After says when an answer sends it.' },
                state: { ...path, description: "Where an answer says the job's state; any state not listed is still open." },
                done: { type: 'array', minItems: 1, items: { type: 'string' } },
                failed: { type: 'array', minItems: 1, items: { type: 'string' } },
                expired: { type: 'array', minItems: 1, items: { type: 'string' }, description: "States that mean the job's result is no longer kept." },
                gone: { ...path, description: "Where a finished job's answer says its files are gone (read as expired)." },
                error: { ...path, description: "Where a failed job's answer says why." },
                headers,
              },
            },
          },
        },
      },
      download: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_OP_PORTS,
        items: {
          type: 'object',
          required: ['output', 'from', 'as', 'ext'],
          additionalProperties: false,
          properties: {
            output: { type: 'string' },
            from: { type: 'string', pattern: OP_EACH_PATH_RE.source, description: 'Where the last answer holds it ([] for each item).' },
            as: { enum: [...OP_DOWNLOAD_AS], description: 'A link on a download host, or inline base64 without or with a data: prefix.' },
            ext: { type: 'string', pattern: '^[a-z0-9]{1,8}$', description: "One of its output kind's extensions." },
          },
        },
      },
      notRun: {
        type: 'object',
        additionalProperties: false,
        description: 'Every 4xx answer to a create means nothing ran, and a 2xx whose body field holds an error; these are the exceptions.',
        properties: {
          body: { ...path, description: "A 2xx answer's error field: a value there means nothing ran." },
          also: { ...rules(200), description: 'Other answers that mean nothing ran.' },
          except: { ...rules(200), description: 'Answers of those that may have run.' },
          busy: {
            type: 'object',
            required: ['answers', 'tries', 'wait'],
            additionalProperties: false,
            description: 'Busy answers: nothing ran; wait and send again.',
            properties: { answers: rules(400), tries: { type: 'integer', minimum: 1, maximum: 5 }, wait: { type: 'number', minimum: 1, maximum: 300, description: 'Seconds, when the answer has no Retry-After.' } },
          },
        },
      },
      answer: {
        type: 'object',
        additionalProperties: false,
        properties: {
          cost: { type: 'object', required: ['path', 'unit'], additionalProperties: false, properties: { path, unit: { enum: ['credits', 'usd'] } }, description: 'Where an answer says what the job cost.' },
          model: { ...path, description: 'Where an answer names the model.' },
          keptUntil: { ...path, description: "Where an answer says until when the job's result is kept." },
        },
      },
      idempotency: { type: 'string', pattern: HEADER_NAME_RE.source, description: 'The header the vendor dedupes a resent create by.' },
    },
  };
}

/**
 * A JSON Schema (draft 2020-12) for provider cards, printed by `pixelriver services schema`. It states the
 * shape and vocabularies. Rules that need more than a schema can say (apiHosts membership,
 * placeholder placement, id prefixes, uniqueness) are enforced by `pixelriver services add`.
 */
export function cardJsonSchema() {
  const urlPattern = '^(https://\\S+|http://(127\\.0\\.0\\.1|localhost|\\[::1\\])(:[0-9]+)?([/?#]\\S*)?)$';
  const url = { type: 'string', pattern: urlPattern, description: 'https, or http for 127.0.0.1 / localhost / [::1] only' };
  const cardRequest = {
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
          check: { anyOf: [cardRequest, { type: 'null' }] },
          balance: { anyOf: [cardRequest, { type: 'null' }] },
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
          appPort: { type: 'integer', minimum: 1024, maximum: 65535, description: 'The loopback TCP port the desktop app listens on while it is open and its MCP add-on runs: `pixelriver services status` connects to it and reports a registered server whose app is closed as not-running.' },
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
      operation: operationSchema(),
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
              size: {
                type: 'object',
                additionalProperties: false,
                description: 'The picture sizes the vendor accepts, from its docs: the longest edge in pixels, the widest ratio of the long edge to the short, the multiple each edge is, the [min, max] pixel count. pixelriver image sizes an animated GIF\'s frames so their sheet fits.',
                properties: {
                  edge: { type: 'integer', minimum: 1 },
                  ratio: { type: 'number', minimum: 1 },
                  multiple: { type: 'integer', minimum: 1 },
                  pixels: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'integer', minimum: 1 } },
                },
              },
              note: { type: 'string' },
            },
          },
          example: { type: 'object', description: 'A request that works (method, url, query, body, out, capability, and then: the follow-up step): shown by pixelriver services show, never sent by PixelRiver.' },
          operations: {
            type: 'object',
            minProperties: 1,
            maxProperties: MAX_OPERATIONS,
            propertyNames: { pattern: OPERATION_NAME_RE.source, title: 'operation' },
            additionalProperties: { $ref: '#/$defs/operation' },
            description: 'What PixelRiver itself runs for this capability, by name: a recipe step names one (<capability id>:<operation name>). Strict: an unknown key is refused. Its requests are part of the approval.',
          },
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
              ceiling: { type: 'string', maxLength: COST_WORDS_MAX, description: 'Where the card cannot price a call in advance: what the provider publishes of the most one call can cost (a worst case from its docs), or that it publishes none, in words. Said beside "not known in advance" before a run; never a guessed figure.' },
              creditMoney: { type: 'string', maxLength: COST_WORDS_MAX, description: 'Where the capability is priced in credits and no one price of a credit holds for every plan (so the note states no "1 credit = $X"): why its credits are said without dollars, in words. Said once a provider before a run.' },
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
