// Sandbox detection for the broker: a shell command under the Codex sandbox cannot open sockets (a test
// there saw `fetch` fail with EACCES), while a stdio MCP server can. When a request fails that way inside
// Codex, say so and name the remedies instead of a bare network error.
import { field } from '../guards.mts';
import { isLoopbackUrl } from './pathutil.mts';

/** Socket errors a sandbox gives for a connection it refuses to open. */
const BLOCKED_CODES = new Set(['EACCES', 'ENETUNREACH', 'EPERM']);
/** How deep to look through `cause` / `errors` chains for an error code. */
const MAX_DEPTH = 5;

const NETWORK_BLOCKED_FIX =
  'Shell commands in this Codex sandbox have no network. A single `pixelriver http` call: use the PixelRiver gateway ' +
  'MCP tool `service_http` instead (same arguments; it runs outside the shell sandbox). Any other command (a recipe ' +
  'step, `pixelriver image`, a judge): give shell commands network, by setting ' +
  '`sandbox_workspace_write.network_access = true` in the Codex config (workspace-write mode) or by approving the ' +
  'escalation when Codex asks to run the command outside the sandbox, then run it again.';

/**
 * Every string `code` on an error, its `cause` chain and any AggregateError `errors` (undici wraps the
 * socket error: `TypeError('fetch failed')` with the code on `cause`, or on each of `cause.errors`).
 */
export function errorCodes(err: unknown): string[] {
  const codes: string[] = [];
  const seen = new Set<unknown>();
  const walk = (e: unknown, depth: number): void => {
    if (!e || typeof e !== 'object' || seen.has(e) || depth > MAX_DEPTH) return;
    seen.add(e);
    const code = field(e, 'code');
    if (typeof code === 'string') codes.push(code);
    walk(field(e, 'cause'), depth + 1);
    const errors = field(e, 'errors');
    if (Array.isArray(errors)) for (const inner of errors) walk(inner, depth + 1);
  };
  walk(err, 0);
  return codes;
}

/**
 * The variables Codex itself sets for the commands it runs, as checked in Codex 0.153.1: `CODEX_CI=1` from its
 * unified_exec shell runner, `CODEX_SANDBOX` and `CODEX_SANDBOX_NETWORK_DISABLED` under its sandbox, and the
 * `CODEX_MANAGED_*` marks its npm/bun/pnpm launcher (bin/codex.js) passes on. `CODEX_THREAD_ID` is left out: the
 * 0.153.1 binary never sets it. A user-set `CODEX_HOME`, `CODEX_BIN` or `CODEX_API_KEY` is configuration, not a
 * Codex session. The codex host card (plugin/hosts/codex.json) detects Codex by the same names.
 */
export const CODEX_SESSION_ENV = Object.freeze([
  'CODEX_CI', 'CODEX_SANDBOX', 'CODEX_SANDBOX_NETWORK_DISABLED',
  'CODEX_MANAGED_BY_NPM', 'CODEX_MANAGED_BY_BUN', 'CODEX_MANAGED_BY_PNPM', 'CODEX_MANAGED_BY_VITE_PLUS', 'CODEX_MANAGED_PACKAGE_ROOT',
]);

/**
 * True when the environment looks like a Codex run: one of CODEX_SESSION_ENV is set to a non-empty value (Codex has no
 * network flag of its own). Names compare case-insensitively (Windows).
 */
export function inCodex(env: Record<string, string | undefined> = process.env) {
  const wanted = new Set(CODEX_SESSION_ENV);
  return Object.entries(env ?? {}).some(([k, v]) => wanted.has(k.toUpperCase()) && typeof v === 'string' && v.trim() !== '');
}

/**
 * `{ code: 'network-blocked', message, fix }` when a failed request looks like the Codex sandbox refusing the
 * socket: an error code in EACCES / ENETUNREACH / EPERM, or ECONNREFUSED to a non-loopback host (a refused
 * loopback connection just means nothing listens there), inside Codex (`inCodex(env)`).
 * Otherwise null. The message names the host only.
 * @param err what `fetch` rejected with
 * @param [opts] the request URL (needed for the ECONNREFUSED rule)
 */
export function networkBlocked(err: unknown, env: Record<string, string | undefined> = process.env, { url }: { url?: string | URL } = {}): { code: 'network-blocked'; message: string; fix: string } | null {
  if (!inCodex(env)) return null;
  const href = url instanceof URL ? url.href : typeof url === 'string' ? url : null;
  const codes = errorCodes(err);
  const refusedRemote = codes.includes('ECONNREFUSED') && href !== null && !isLoopbackUrl(href);
  const code = codes.find((c) => BLOCKED_CODES.has(c)) ?? (refusedRemote ? 'ECONNREFUSED' : null);
  if (!code) return null;
  let host = '';
  try {
    host = href ? new URL(href).host : '';
  } catch {
    host = '';
  }
  return {
    code: 'network-blocked',
    message: `network blocked: this shell cannot reach ${host || 'the vendor'} (${code}; the Codex sandbox blocks network for shell commands)`,
    fix: NETWORK_BLOCKED_FIX,
  };
}
