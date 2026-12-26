// Path rules that service detection (detect.mts), recorded app paths (apppaths.mts) and the host config readers
// (hostconfig.mts) share, so they agree on what a local absolute path is, which `detect.paths` keys belong to a
// platform, how a card's one-`*` file name pattern matches, and how an environment variable is read; and the id and
// loopback rules of the service cards (cards.mts re-exports them), which the hooks reach without loading cards.mts.

/** Provider ids (card ids, credential names, page names). */
export const ID_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** The first argument names the account. Only the provider's own account can omit the card id. */
export function keyAddCommand(name: string, provider: string): string {
  if (!ID_RE.test(name) || !ID_RE.test(provider)) return 'pixelriver services status';
  return `pixelriver keys add ${name}${name === provider ? '' : ` --provider ${provider}`}`;
}

// The hosts a card may reach over plain http: exactly these three. probe.mts classifyHost, which guards outgoing
// requests, is wider (it also counts *.localhost and all of 127.0.0.0/8 as loopback).
export const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** True for http(s) URLs whose host is 127.0.0.1, localhost or [::1] (any port). */
export function isLoopbackUrl(value: unknown) {
  let u: URL | null = null;
  try {
    u = typeof value === 'string' ? new URL(value) : null;
  } catch {
    u = null;
  }
  return !!u && (u.protocol === 'http:' || u.protocol === 'https:') && LOOPBACK_HOSTS.has(u.hostname);
}

/** The `detect.paths` keys each platform reads (`win`/`mac` are accepted spellings). */
export const PLATFORM_KEYS: Readonly<Record<string, string[]>> = Object.freeze({ win32: ['win32', 'win', 'windows'], darwin: ['darwin', 'mac', 'macos'], linux: ['linux'] });

const DRIVE_ABSOLUTE = /^[A-Za-z]:[\\/]/;

/** `\\server\share`, `//server/share`, `\\?\…`, `\\.\…`: anything that could reach the network (SMB) or a device. */
export const isUncLike = (p: string) => /^[\\/]{2}/.test(p);

/** Drive-absolute on win32 (never UNC or relative), `/…` elsewhere. */
export function isAbsoluteFor(platform: string, p: unknown) {
  if (typeof p !== 'string' || p === '' || isUncLike(p)) return false;
  return platform === 'win32' ? DRIVE_ABSOLUTE.test(p) : p.startsWith('/');
}

/**
 * A pattern segment (`*` matches any run of characters; nothing else is special) as an anchored RegExp, case-insensitive
 * on Windows and macOS, whose file systems are.
 */
export function globRegex(segment: string, platform: string) {
  const source = String(segment).split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp(`^${source}$`, platform === 'win32' || platform === 'darwin' ? 'i' : '');
}

/** An environment variable by its exact name, else case-insensitively (Windows names are). */
export function envGet(env: Record<string, string | undefined> | null | undefined, name: string) {
  if (!env) return undefined;
  if (env[name] !== undefined) return env[name];
  const key = Object.keys(env).find((k) => k.toUpperCase() === name.toUpperCase());
  return key === undefined ? undefined : env[key];
}
